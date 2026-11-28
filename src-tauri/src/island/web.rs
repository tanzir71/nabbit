//! Larger WebView ownership. Constructors run off the Windows callback thread.
use super::*;
use crate::island::{
    activity::{Snapshot as ActivitySnapshot, View},
    presentation,
    surface::{Mode, Session},
};
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Instruction {
    ready: bool,
    keyboard: Option<crate::island::keyboard::Hint>,
    focus_tab: Option<String>,
    label: String,
    generation: u64,
    state: Mode,
    owner: &'static str,
    shape: Shape,
    preferences: Preferences,
    reduced_motion: bool,
    width: f32,
    height: f32,
    snapshot: ActivitySnapshot,
}
pub(super) fn base(view: Option<&View>) -> Mode {
    match view {
        Some(view) if view.gate == Gate::Hidden => Mode::Hidden,
        Some(view) if view.primary.is_some() => Mode::Live,
        Some(view) if view.gate == Gate::Faded => Mode::Faded,
        _ => Mode::Idle,
    }
}
pub(super) fn reduced_motion() -> bool {
    let mut enabled = 1i32;
    unsafe {
        SystemParametersInfoW(
            SPI_GETCLIENTAREAANIMATION,
            0,
            (&mut enabled as *mut i32).cast(),
            0,
        );
    }
    enabled == 0
        || super::super::acceptance_session()
            && std::env::var("NABBIT_ACCEPTANCE_REDUCED_MOTION").as_deref() == Ok("1")
}
impl Manager {
    pub fn outgoing_drag(&self, label: &str, active: bool) -> Result<(), String> {
        let mut state = lock(&self.state);
        let surface = state.surfaces.get_mut(label).ok_or("Island was removed")?;
        if active && (surface.state != Mode::Expanded || !surface.web_allocated) {
            return Err("Open Files before dragging".into());
        }
        surface.outgoing_drag = active;
        if active {
            surface.pending = None;
        }
        drop(state);
        self.watcher.wake();
        Ok(())
    }
    pub fn open_capture_review(&self) -> Result<bool, String> {
        let snapshot = self
            .app
            .state::<Arc<crate::island::activity_bus::Bus>>()
            .snapshot();
        let mut state = lock(&self.state);
        if state.recovery.blocked() {
            return Ok(false);
        }
        let monitor = state
            .desktop
            .monitors
            .iter()
            .find(|m| m.bounds.contains(state.desktop.cursor));
        let mut hosts: Vec<_> = state.hosts.values().collect();
        hosts.sort_by_key(|h| h.placement.label.as_str());
        let label = hosts
            .iter()
            .filter(|h| {
                snapshot.views.iter().any(|v| {
                    v.label == h.placement.label && v.gate != Gate::Hidden && !v.fullscreen
                })
            })
            .min_by_key(|h| !monitor.is_some_and(|m| m.id == h.placement.monitor_id))
            .map(|h| h.placement.label.clone());
        let Some(label) = label else { return Ok(false) };
        let surface = state.surfaces.entry(label).or_default();
        surface.focus_tab = Some("nab".into());
        surface.pending = Some(Mode::Expanded);
        for input in state.inputs.values_mut() {
            input.dirty = true;
        }
        drop(state);
        self.watcher.wake();
        Ok(true)
    }
    pub(super) fn position_surface(&self, placement: &Placement) -> Result<(), String> {
        if let Some(window) = self.app.get_webview_window(&placement.label) {
            self.place_web(&window, placement)?;
        }
        Ok(())
    }
    fn place_web(
        &self,
        window: &tauri::WebviewWindow,
        placement: &Placement,
    ) -> Result<(), String> {
        window
            .set_position(tauri::PhysicalPosition::new(
                placement.bounds.x,
                placement.bounds.y,
            ))
            .map_err(|e| e.to_string())?;
        window
            .set_size(tauri::PhysicalSize::new(
                placement.bounds.width,
                placement.bounds.height,
            ))
            .map_err(|e| e.to_string())?;
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        let actual = unsafe { GetDpiForWindow(hwnd as HWND) } as f64 / 96.0;
        window
            .set_zoom(placement.render_scale / actual)
            .map_err(|e| e.to_string())?;
        // The native compact HWND remains shown until the web paint ack.
        // Keep the larger surface above it, including after DPI repositioning.
        if unsafe {
            SetWindowPos(
                hwnd as HWND,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
            )
        } == 0
        {
            return Err(std::io::Error::last_os_error().to_string());
        }
        Ok(())
    }
    fn surface_disconnected(&self, label: &str, hwnd: isize) {
        let snapshot = self
            .app
            .state::<Arc<crate::island::activity_bus::Bus>>()
            .snapshot();
        let mut state = lock(&self.state);
        let compact = if state.recovery.blocked() {
            Mode::Hidden
        } else {
            base(snapshot.views.iter().find(|view| view.label == label))
        };
        let Some(surface) = state.surfaces.get_mut(label) else {
            return;
        };
        if surface.web_hwnd != hwnd {
            return;
        }
        surface.web_hwnd = 0;
        if !surface.web_allocated {
            // Destruction can finish after a new open was requested. Wake the
            // pending allocation now that the old registration is gone.
            if let Some(input) = state.inputs.get_mut(label) {
                input.dirty = true;
            }
            drop(state);
            self.watcher.wake();
            return;
        }
        surface.web_allocated = false;
        surface.web_owner = false;
        surface.opening = false;
        surface.request(compact);
        let host = state.hosts.get(label).cloned();
        if let Some(input) = state.inputs.get_mut(label) {
            input.web = false;
            input.dirty = true;
        }
        drop(state);
        self.release_keyboard(label);
        if let Some(host) = host {
            GRAPHICS.with(|graphics| {
                if let Some(renderer) = graphics.borrow_mut().get_mut(&host.hwnd) {
                    let _ = renderer.native_owner(true);
                }
            });
        }
        self.watcher.wake();
    }
    pub fn surface_instruction(&self, label: &str) -> Result<Instruction, String> {
        let snapshot = self
            .app
            .state::<Arc<super::super::activity_bus::Bus>>()
            .snapshot();
        let state = lock(&self.state);
        let host = state
            .hosts
            .get(label)
            .ok_or("Only an active island can request a surface")?;
        let default = Session::default();
        let surface = state.surfaces.get(label).unwrap_or(&default);
        let scene = presentation::compact(
            snapshot.views.iter().find(|view| view.label == label),
            host.placement.shape,
        );
        Ok(Instruction {
            ready: surface.web_allocated,
            keyboard: surface
                .web_allocated
                .then(|| state.keyboard.hint(label))
                .flatten(),
            focus_tab: surface.focus_tab.clone(),
            label: label.into(),
            generation: surface.generation,
            state: surface.state,
            owner: if surface.state.compact() {
                "native"
            } else {
                "webview"
            },
            shape: host.placement.shape,
            preferences: state.preferences.clone(),
            reduced_motion: reduced_motion(),
            width: scene.width,
            height: scene.height,
            snapshot,
        })
    }
    pub fn request_surface(&self, label: &str, next: Mode) -> Result<(), String> {
        if next != Mode::Expanded {
            if let Some(files) = self.app.try_state::<Arc<crate::files::Service>>() {
                files.watches.close(label, None);
            }
        }
        let mut state = lock(&self.state);
        if state.recovery.blocked() && !next.compact() {
            return Err("Island is unavailable while the session is inactive".into());
        }
        if !state.hosts.contains_key(label) {
            return Err("Only an active island can request a surface".into());
        }
        state
            .surfaces
            .entry(label.into())
            .or_default()
            .request_explicit(next);
        if let Some(input) = state.inputs.get_mut(label) {
            input.dirty = true;
        }
        drop(state);
        self.watcher.wake();
        Ok(())
    }
    pub fn file_surface_active(&self, label: &str) -> bool {
        let state = lock(&self.state);
        let open = !state.recovery.blocked()
            && state.surfaces.get(label).is_some_and(|surface| {
                surface.web_allocated
                    && matches!(surface.state, Mode::Peek | Mode::Expanded | Mode::Drop)
            });
        drop(state);
        open && self
            .app
            .state::<Arc<super::super::activity_bus::Bus>>()
            .snapshot()
            .views
            .iter()
            .any(|view| {
                view.label == label
                    && !view.fullscreen
                    && view.gate != super::super::input::Gate::Hidden
            })
    }
    pub fn surface_ack(&self, label: &str, generation: u64) -> Result<(), String> {
        let this = current().ok_or("Island manager is unavailable")?;
        let label = label.to_owned();
        self.app
            .run_on_main_thread(move || {
                let result = (|| -> Result<(), String> {
                    let (destroy, hwnd) = {
                        let mut state = lock(&this.state);
                        let host = state.hosts.get(&label).ok_or("Island was removed")?.clone();
                        let surface = state
                            .surfaces
                            .get_mut(&label)
                            .ok_or("Missing surface session")?;
                        if !surface.acknowledge(generation) {
                            return Ok(());
                        }
                        surface.focus_tab = None;
                        (!surface.web_owner, host.hwnd)
                    };
                    GRAPHICS.with(|graphics| {
                        graphics
                            .borrow_mut()
                            .get_mut(&hwnd)
                            .ok_or("Missing renderer".to_string())?
                            .native_owner(destroy)
                            .map_err(|e| e.to_string())
                    })?;
                    if destroy {
                        this.release_keyboard(&label);
                        if let Some(window) = this.app.get_webview_window(&label) {
                            window.destroy().map_err(|e| e.to_string())?;
                        }
                        let mut state = lock(&this.state);
                        let rect = state
                            .compact_motion
                            .get(&label)
                            .map(|(m, t)| m.at(t.elapsed().as_secs_f64()))
                            .map(|g| crate::island_interaction::Rect {
                                x: g.x() as f64 - 8.0,
                                y: g.top as f64 - 8.0,
                                w: g.width as f64 + 16.0,
                                h: g.height as f64 + 16.0,
                            });
                        if let Some(input) = state.inputs.get_mut(&label) {
                            input.web = false;
                            input.dirty = true;
                            if let Some(rect) = rect {
                                input.model.hitrect = Some(rect);
                            }
                            input.clear_web_drag();
                        }
                    }
                    if !destroy {
                        this.acquire_keyboard(&label)?;
                    }
                    this.watcher.wake();
                    Ok(())
                })();
                if let Err(error) = result {
                    lock(&this.state).error = Some(error);
                }
            })
            .map_err(|e| e.to_string())
    }
    pub fn stage_drop(
        &self,
        label: &str,
        payload: serde_json::Value,
        zone: &str,
    ) -> Result<(), String> {
        let payload: crate::island::surface::DropPayload =
            serde_json::from_value(payload).map_err(|_| "Invalid drop payload")?;
        payload.validate(zone)?;
        let mut state = lock(&self.state);
        if !state.hosts.contains_key(label) {
            return Err("Island was removed".into());
        }
        state.drop_drafts.insert(
            label.into(),
            serde_json::json!({"zone":zone,"payload":payload}),
        );
        Ok(())
    }
    pub fn drop_draft(&self, label: &str) -> Option<serde_json::Value> {
        lock(&self.state).drop_drafts.get(label).cloned()
    }
    #[allow(clippy::too_many_arguments)]
    pub(super) fn sample_surface(
        &self,
        state: &mut State,
        label: &str,
        inside: bool,
        dragging: bool,
        left: bool,
        now: u64,
        view: Option<&View>,
    ) -> bool {
        let mode = if state.recovery.blocked() {
            Mode::Hidden
        } else {
            base(view)
        };
        let surface = state.surfaces.entry(label.into()).or_default();
        surface.sample_with_hover(
            inside,
            dragging,
            left,
            now,
            mode,
            state.preferences.peek_on_hover_ms,
        );
        if view.is_some_and(|view| view.fullscreen) && !surface.state.compact() {
            surface.pending = Some(mode);
        }
        surface.pending.is_some()
    }
    pub(super) fn flush_surfaces(&self) -> Result<(), String> {
        let snapshot = self
            .app
            .state::<Arc<super::super::activity_bus::Bus>>()
            .snapshot();
        let hosts: Vec<_> = lock(&self.state).hosts.values().cloned().collect();
        let reduced = reduced_motion();
        for host in hosts {
            let label = &host.placement.label;
            let registered = self.app.get_webview_window(label).is_some();
            let view = snapshot.views.iter().find(|view| &view.label == label);
            let blocked = lock(&self.state).recovery.blocked();
            let compact = if blocked { Mode::Hidden } else { base(view) };
            let (changed, open, allocated, native_owner, closing, pin_view) = {
                let mut state = lock(&self.state);
                let surface = state.surfaces.entry(label.clone()).or_default();
                let requested = surface.pending.take();
                let desired = if compact == Mode::Hidden || view.is_some_and(|view| view.fullscreen)
                {
                    compact
                } else {
                    requested.unwrap_or(if surface.state.compact() {
                        compact
                    } else {
                        surface.state
                    })
                };
                let desired =
                    if desired == Mode::Peek && view.and_then(|v| v.primary.as_ref()).is_none() {
                        compact
                    } else {
                        desired
                    };
                let closing = !surface.state.compact() && desired.compact();
                let changed = surface.request(desired);
                let open = surface.can_allocate(registered);
                if open {
                    surface.opening = true;
                }
                (
                    changed,
                    open,
                    surface.web_allocated,
                    blocked || !surface.web_owner,
                    closing,
                    desired == Mode::Expanded,
                )
            };
            if !pin_view {
                if let Some(files) = self.app.try_state::<Arc<crate::files::Service>>() {
                    files.watches.close(label, None);
                }
            }
            // The inactive desktop cannot be relied on to acknowledge a CSS
            // transition. Tear down its web content without waiting for JS.
            if blocked && allocated {
                self.release_keyboard(label);
                if let Some(window) = self.app.get_webview_window(label) {
                    window.destroy().map_err(|e| e.to_string())?;
                }
            }
            let scene = presentation::compact(view, host.placement.shape);
            self.accessible_name(
                label,
                host.hwnd,
                if blocked {
                    "Nabbit island. Hidden".into()
                } else if native_owner {
                    super::super::accessibility::name(view)
                } else {
                    "Nabbit island. Expanded contents".into()
                },
                if blocked {
                    "Nabbit island. Hidden".into()
                } else if !native_owner {
                    "Nabbit island. Expanded contents".into()
                } else {
                    super::super::accessibility::tooltip(view)
                },
            )?;
            if closing {
                self.release_keyboard(label);
                if let Some(visibility) = lock(&self.state).visibility.get_mut(label) {
                    visibility.release();
                }
            }
            let motion = GRAPHICS.with(|graphics| -> Result<_, String> {
                let mut graphics = graphics.borrow_mut();
                let renderer = graphics.get_mut(&host.hwnd).ok_or("Missing renderer")?;
                renderer
                    .compact(&host.placement, &scene, reduced)
                    .map_err(|e| e.to_string())?;
                renderer
                    .native_owner(native_owner)
                    .map_err(|e| e.to_string())?;
                Ok((renderer.geometry(), renderer.commits))
            })?;
            {
                let mut state = lock(&self.state);
                if let Some(geometry) = motion.0 {
                    let target = crate::island::motion::Geometry::from(&scene);
                    if state.compact_motion.get(label).is_none_or(|(m, _)| {
                        m.to.width != target.width
                            || m.to.height != target.height
                            || m.to.top != target.top
                            || m.to.primary != target.primary
                    }) {
                        state.compact_motion.insert(
                            label.clone(),
                            (
                                crate::island::motion::Motion::new(geometry, target, reduced),
                                Instant::now(),
                            ),
                        );
                    }
                    if let Some(input) = state.inputs.get_mut(label) {
                        if !input.web {
                            input.model.hitrect = Some(crate::island_interaction::Rect {
                                x: geometry.x() as f64 - 8.0,
                                y: geometry.top as f64 - 8.0,
                                w: geometry.width as f64 + 16.0,
                                h: geometry.height as f64 + 16.0,
                            });
                        }
                    }
                }
                if let Some(value) = state.hosts.get_mut(label) {
                    value.commits = motion.1;
                }
            }
            if open {
                let this = current().ok_or("Island manager is unavailable")?;
                let label = label.clone();
                std::thread::Builder::new()
                    .name("nabbit-island-webview".into())
                    .spawn(move || {
                        if let Err(error) = this.build_surface(&label) {
                            let mut state = lock(&this.state);
                            if let Some(surface) = state.surfaces.get_mut(&label) {
                                surface.opening = false;
                            }
                            state.error = Some(error);
                        }
                    })
                    .map_err(|e| e.to_string())?;
            } else if changed && allocated {
                // A cold drag can leave before the page has prepared any web
                // geometry. Native still owns the paint, so there is no web
                // transition to wait for. Do not retain an unready view waiting
                // for an acknowledgement from a page that never opened.
                let unprepared_close = closing
                    && native_owner
                    && !lock(&self.state)
                        .inputs
                        .get(label)
                        .is_some_and(|input| input.web);
                if unprepared_close {
                    let generation = lock(&self.state).surfaces[label].generation;
                    self.surface_ack(label, generation)?;
                    continue;
                }
                if let Some(window) = self.app.get_webview_window(label) {
                    let _ =
                        window.emit("nabbit://island-surface", self.surface_instruction(label)?);
                }
            }
        }
        Ok(())
    }
    fn build_surface(self: &Arc<Self>, label: &str) -> Result<(), String> {
        if self.app.get_webview_window(label).is_some() {
            return Err("An island webview already exists".into());
        }
        let placement = lock(&self.state)
            .hosts
            .get(label)
            .ok_or("Island was removed")?
            .placement
            .clone();
        let window = tauri::WebviewWindowBuilder::new(
            &self.app,
            label,
            tauri::WebviewUrl::App("island.html".into()),
        )
        .title("Nabbit island")
        .inner_size(720.0, 460.0)
        .transparent(true)
        .background_color(tauri::webview::Color(0, 0, 0, 0))
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .no_redirection_bitmap(true)
        .disable_drag_drop_handler()
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
        window
            .set_position(tauri::PhysicalPosition::new(
                placement.bounds.x,
                placement.bounds.y,
            ))
            .map_err(|e| e.to_string())?;
        window
            .set_size(tauri::PhysicalSize::new(
                placement.bounds.width,
                placement.bounds.height,
            ))
            .map_err(|e| e.to_string())?;
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        let weak = Arc::downgrade(self);
        let closed_label = label.to_owned();
        window.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(manager) = weak.upgrade() {
                    manager.surface_disconnected(&closed_label, hwnd);
                }
            }
        });
        let actual = unsafe { GetDpiForWindow(hwnd as HWND) } as f64 / 96.0;
        window
            .set_zoom(placement.render_scale / actual)
            .map_err(|e| e.to_string())?;
        window
            .set_ignore_cursor_events(true)
            .map_err(|e| e.to_string())?;
        crate::island::files::install(&window).map_err(|e| e.to_string())?;
        crate::files::drop::install(&window);
        let this = self.clone();
        let label = label.to_owned();
        self.app
            .run_on_main_thread(move || {
                let result = (|| -> Result<(), String> {
                    let mut state = lock(&this.state);
                    if state.recovery.blocked()
                        || !state.hosts.contains_key(&label)
                        || state
                            .surfaces
                            .get(&label)
                            .is_none_or(|surface| surface.state.compact())
                    {
                        if let Some(surface) = state.surfaces.get_mut(&label) {
                            surface.opening = false;
                        }
                        drop(state);
                        window.destroy().map_err(|e| e.to_string())?;
                        return Ok(());
                    }
                    let surface = state
                        .surfaces
                        .get_mut(&label)
                        .ok_or("Missing surface session")?;
                    surface.opening = false;
                    surface.web_allocated = true;
                    surface.web_hwnd = hwnd;
                    if let Some(input) = state.inputs.get_mut(&label) {
                        input.dirty = true;
                    }
                    drop(state);
                    let placement = lock(&this.state)
                        .hosts
                        .get(&label)
                        .ok_or("Island was removed")?
                        .placement
                        .clone();
                    this.place_web(&window, &placement)?;
                    unsafe {
                        ShowWindow(hwnd as HWND, SW_SHOWNOACTIVATE);
                    }
                    crate::notify_tack_visibility(&this.app);
                    window
                        .emit("nabbit://island-surface", this.surface_instruction(&label)?)
                        .map_err(|e| e.to_string())?;
                    this.watcher.wake();
                    Ok(())
                })();
                if let Err(error) = result {
                    lock(&this.state).error = Some(error);
                }
            })
            .map_err(|e| e.to_string())
    }
    pub(super) fn native_media(
        &self,
        hwnd: isize,
        x: f64,
        y: f64,
        wheel: Option<(i16, bool)>,
    ) -> bool {
        let state = lock(&self.state);
        if wheel.is_some() && !state.preferences.scroll_to_change_volume {
            return false;
        }
        let Some(host) = state.hosts.values().find(|host| host.hwnd == hwnd) else {
            return false;
        };
        let label = &host.placement.label;
        if state
            .inputs
            .get(label)
            .is_none_or(|input| input.web || input.gate != Gate::Visible)
        {
            return false;
        }
        let snapshot = self
            .app
            .state::<Arc<crate::island::activity_bus::Bus>>()
            .snapshot();
        let scene = presentation::compact(
            snapshot.views.iter().find(|v| &v.label == label),
            host.placement.shape,
        );
        let x = x / host.placement.render_scale - (720.0 - f64::from(scene.width)) / 2.0;
        let y = y / host.placement.render_scale - f64::from(scene.top);
        if !crate::media::pill_hit(
            x,
            y,
            f64::from(scene.primary_width),
            f64::from(scene.height),
            f64::from(scene.radius),
        ) {
            return false;
        }
        drop(state);
        let steps = wheel.map(|(delta, _)| {
            lock(&self.media_wheel)
                .entry(hwnd)
                .or_default()
                .steps(delta)
        });
        let app = self.app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let service = app.state::<Arc<crate::media::Service>>();
            let result = if let Some(steps) = steps {
                (0..steps.unsigned_abs()).try_for_each(|_| {
                    service.perform(crate::media::Action::VolumeStep {
                        direction: steps.signum() as i8,
                        fine: wheel.is_some_and(|(_, fine)| fine),
                    })
                })
            } else {
                service.toggle()
            };
            if let Err(error) = result {
                let _ = app.emit("nabbit://media-error", error);
            }
        });
        true
    }
    pub(super) fn native_click(&self, hwnd: isize, point: LPARAM) {
        let host = lock(&self.state)
            .hosts
            .iter()
            .find(|(_, host)| host.hwnd == hwnd)
            .map(|(_, host)| host.clone());
        if let Some(host) = host {
            let label = &host.placement.label;
            let snapshot = self
                .app
                .state::<Arc<crate::island::activity_bus::Bus>>()
                .snapshot();
            let view = snapshot.views.iter().find(|view| &view.label == label);
            let scene = presentation::compact(view, host.placement.shape);
            let x = (point as u16 as i16) as f32 / host.placement.render_scale as f32
                - (720.0 - scene.width) / 2.0;
            let y = ((point as u32 >> 16) as u16 as i16) as f32
                / host.placement.render_scale as f32
                - scene.top;
            let button=scene.primary.iter().any(|draw|matches!(draw,presentation::Draw::Button{x:left,width,..} if (5.0..=27.0).contains(&y)&&x>=*left&&x<=*left+*width));
            if button {
                if let Some(crate::island::activity::Item {
                    event: crate::island::activity::ActivityEvent::FilesMoved { op_id, .. },
                    ..
                }) = view.and_then(|view| view.primary.as_ref())
                {
                    let app = self.app.clone();
                    let id = op_id.clone();
                    let owner = host.hwnd;
                    tauri::async_runtime::spawn_blocking(move || {
                        if let Err(error) =
                            crate::files::commands::undo_from_native(app.clone(), id, owner)
                        {
                            let _ = app.emit("capture:error", error.to_string());
                        }
                    });
                    return;
                }
                if let Some(crate::island::activity::Item {
                    event: crate::island::activity::ActivityEvent::LinkDetected { url, .. },
                    ..
                }) = view.and_then(|view| view.primary.as_ref())
                {
                    let app = self.app.clone();
                    let url = url.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        let state = app.state::<crate::AppState>();
                        match state.downloads.enqueue_remembered(url) {
                            Ok(job) => {
                                crate::capture::download_started(&app, &job.url);
                            }
                            Err(error) => {
                                let _ = app.emit("capture:error", error.to_string());
                            }
                        }
                    });
                    return;
                }
                if let Some(crate::island::activity::Item {
                    event: crate::island::activity::ActivityEvent::DownloadDone { job_id, .. },
                    ..
                }) = view.and_then(|view| view.primary.as_ref())
                {
                    let app = self.app.clone();
                    let id = job_id.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Err(error) = crate::commands::download::open_download(
                            app.state::<crate::AppState>(),
                            id,
                        )
                        .await
                        {
                            let _ = app.emit("capture:error", error.to_string());
                        }
                    });
                    return;
                }
            }
            let item = if x > scene.primary_width && view.is_some_and(|view| view.bubble.is_some())
            {
                view.and_then(|view| view.bubble.as_ref())
            } else if button {
                view.and_then(|view| view.primary.as_ref())
            } else {
                None
            };
            if let Some(item) = item {
                use crate::island::activity::ActivityEvent;
                let tab = match item.event {
                    ActivityEvent::NoteSaved { .. } | ActivityEvent::LinkSaved { .. } => "notes",
                    ActivityEvent::MediaChanged { .. } | ActivityEvent::VolumeChanged { .. } => {
                        "media"
                    }
                    ActivityEvent::TimerTick { .. }
                    | ActivityEvent::TimerPaused { .. }
                    | ActivityEvent::TimerEnded { .. } => "timer",
                    ActivityEvent::FilesMoved { .. }
                    | ActivityEvent::ToolJob { .. }
                    | ActivityEvent::ToolResult { .. } => "files",
                    _ => "nab",
                };
                lock(&self.state)
                    .surfaces
                    .entry(label.clone())
                    .or_default()
                    .focus_tab = Some(tab.into());
            }
            let _ = self.request_surface(label, Mode::Expanded);
            let _ = self.request_keyboard_focus(label, crate::island::keyboard::Target::Tab);
        }
    }
}
