//! Serialize cold creation, hide, expiry and reopening outside UI callbacks.
//! The worker blocks indefinitely when no hidden-window deadline is pending.
use crate::error::{msg, Result};
use std::{
    sync::mpsc::{self, Receiver, RecvTimeoutError, Sender},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};

const IDLE: Duration = Duration::from_secs(60);
type Prepared = Sender<std::result::Result<tauri::WebviewWindow, String>>;
enum Request {
    Open,
    Toggle,
    Hide,
    Prepare(Prepared),
    Ready(u64),
    Destroyed,
    Stop,
}
pub struct Service(Sender<Request>);

#[derive(Default)]
struct Lease {
    generation: u64,
    deadline: Option<Instant>,
    awaiting: Option<u64>,
    destroying: bool,
    reopen: bool,
}
impl Lease {
    fn invalidate(&mut self) {
        self.generation += 1;
        self.deadline = None;
        self.awaiting = None;
    }
    fn open(&mut self) -> bool {
        self.invalidate();
        self.reopen = self.destroying;
        !self.destroying
    }
    fn toggle_pending(&mut self) {
        self.invalidate();
        self.reopen = !self.reopen;
    }
    fn hide(&mut self, now: Instant) {
        self.invalidate();
        self.reopen = false;
        if !self.destroying {
            self.deadline = Some(now + IDLE);
        }
    }
    fn expire(&mut self, now: Instant) -> Option<u64> {
        if self.deadline.is_some_and(|deadline| deadline <= now) {
            self.deadline = None;
            self.awaiting = Some(self.generation);
            return self.awaiting;
        }
        None
    }
    fn ready(&mut self, generation: u64) -> bool {
        if self.awaiting != Some(generation) || self.destroying {
            return false;
        }
        self.invalidate();
        self.destroying = true;
        true
    }
    fn destroyed(&mut self) -> bool {
        let reopen = self.reopen;
        self.invalidate();
        self.destroying = false;
        self.reopen = false;
        reopen
    }
}
impl Service {
    pub fn start(app: tauri::AppHandle) -> Result<Self> {
        let (sender, receiver) = mpsc::channel();
        std::thread::Builder::new()
            .name("nabbit-tray-lifecycle".into())
            .spawn(move || worker(app, receiver))?;
        Ok(Self(sender))
    }
    fn send(&self, request: Request) -> Result<()> {
        self.0
            .send(request)
            .map_err(|_| msg("Tray lifecycle stopped"))
    }
    pub fn open(&self) -> Result<()> {
        self.send(Request::Open)
    }
    pub fn toggle(&self) -> Result<()> {
        self.send(Request::Toggle)
    }
    pub fn hide(&self) -> Result<()> {
        self.send(Request::Hide)
    }
    pub fn destroyed(&self) {
        let _ = self.send(Request::Destroyed);
    }
    pub fn stop(&self) {
        let _ = self.send(Request::Stop);
    }
    // Only the owned acceptance worker needs synchronous hidden preparation.
    // Never call this from a Tauri UI callback (WebView2 construction blocks).
    pub fn prepare(&self) -> Result<tauri::WebviewWindow> {
        let (sender, receiver) = mpsc::channel();
        self.send(Request::Prepare(sender))?;
        receiver
            .recv()
            .map_err(|_| msg("Tray preparation stopped"))?
            .map_err(msg)
    }
}
#[tauri::command]
pub fn tray_idle_ready(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    generation: u64,
) -> Result<()> {
    if window.label() != "main" {
        return Err(msg("Only the tray can acknowledge its idle deadline"));
    }
    app.state::<Service>().send(Request::Ready(generation))
}
fn create(app: &tauri::AppHandle) -> Result<tauri::WebviewWindow> {
    if let Some(window) = app.get_webview_window("main") {
        return Ok(window);
    }
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .ok_or_else(|| msg("Main window configuration is missing"))?;
    Ok(tauri::WebviewWindowBuilder::from_config(app, config)?
        .focused(false)
        .focusable(!crate::island::acceptance_session())
        .build()?)
}
pub(crate) fn acceptance_visibility(window: &tauri::WebviewWindow, visible: bool) -> Result<bool> {
    #[cfg(windows)]
    if crate::island::acceptance_session() {
        let hwnd = window.hwnd()?.0 as isize;
        // Like the island's owned acceptance windows, use an explicit
        // nonactivating show. A normal framework show can acquire foreground
        // even when focusable(false) supplied WS_EX_NOACTIVATE.
        window.app_handle().run_on_main_thread(move || unsafe {
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                ShowWindow, SW_HIDE, SW_SHOWNOACTIVATE,
            };
            ShowWindow(
                hwnd as windows_sys::Win32::Foundation::HWND,
                if visible { SW_SHOWNOACTIVATE } else { SW_HIDE },
            );
        })?;
        return Ok(true);
    }
    let _ = (window, visible);
    Ok(false)
}
fn hide(window: &tauri::WebviewWindow) -> Result<()> {
    if !acceptance_visibility(window, false)? {
        window.hide()?;
    }
    Ok(())
}
fn worker(app: tauri::AppHandle, receiver: Receiver<Request>) {
    let mut lease = Lease::default();
    let mut pending = Vec::<Prepared>::new();
    // On platforms that eagerly construct main, its initial hidden lifetime
    // gets the same deadline as a later hide.
    if app.get_webview_window("main").is_some() {
        lease.hide(Instant::now());
    }
    loop {
        let request = if let Some(deadline) = lease.deadline {
            receiver.recv_timeout(deadline.saturating_duration_since(Instant::now()))
        } else {
            receiver.recv().map_err(|_| RecvTimeoutError::Disconnected)
        };
        let request = match request {
            Ok(Request::Stop) | Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {
                if let Some(generation) = lease.expire(Instant::now()) {
                    if let Some(window) = app.get_webview_window("main") {
                        // No acknowledgement means retain the window. A busy,
                        // loading or unresponsive frontend must never lose work.
                        let _ = window.emit("tray:idle", generation);
                    }
                }
                continue;
            }
            Ok(request) => request,
        };
        let result = (|| -> Result<()> {
            match request {
                Request::Toggle if lease.destroying => lease.toggle_pending(),
                Request::Toggle
                    if app
                        .get_webview_window("main")
                        .is_some_and(|window| window.is_visible().unwrap_or(false)) =>
                {
                    if let Some(window) = app.get_webview_window("main") {
                        hide(&window)?;
                    }
                    lease.hide(Instant::now());
                    crate::notify_tack_visibility(&app);
                }
                Request::Open | Request::Toggle => {
                    if lease.open() {
                        crate::reveal_popover(&create(&app)?)?;
                    }
                }
                Request::Hide => {
                    if let Some(window) = app.get_webview_window("main") {
                        hide(&window)?;
                        lease.hide(Instant::now());
                    } else {
                        lease.invalidate();
                        lease.reopen = false;
                    }
                    crate::notify_tack_visibility(&app);
                }
                Request::Prepare(sender) => {
                    if lease.destroying {
                        pending.push(sender);
                    } else {
                        let result = create(&app);
                        if result
                            .as_ref()
                            .is_ok_and(|window| !window.is_visible().unwrap_or(true))
                        {
                            lease.hide(Instant::now());
                        }
                        let _ = sender.send(result.map_err(|error| error.to_string()));
                    }
                }
                Request::Ready(generation) => {
                    if let Some(window) = app.get_webview_window("main") {
                        if !window.is_visible()? && lease.ready(generation) {
                            if let Err(error) = window.destroy() {
                                lease.destroying = false;
                                return Err(error.into());
                            }
                        }
                    }
                }
                Request::Destroyed => {
                    // RunEvent::Destroyed arrives after Tauri removes the old
                    // label. Wait for it before recreating the same label.
                    let reopen = lease.destroyed();
                    if reopen || !pending.is_empty() {
                        let result = create(&app);
                        for sender in pending.drain(..) {
                            let _ =
                                sender.send(result.as_ref().cloned().map_err(ToString::to_string));
                        }
                        let window = result?;
                        if reopen {
                            crate::reveal_popover(&window)?;
                        } else {
                            lease.hide(Instant::now());
                        }
                    }
                }
                Request::Stop => unreachable!(),
            }
            Ok(())
        })();
        if let Err(error) = result {
            eprintln!("Tray lifecycle: {error}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hidden_deadline_is_sixty_seconds_and_only_fires_once() {
        let now = Instant::now();
        let mut lease = Lease::default();
        assert!(lease.expire(now + IDLE).is_none());
        lease.hide(now);
        assert!(lease.expire(now + IDLE - Duration::from_nanos(1)).is_none());
        let generation = lease.expire(now + IDLE).unwrap();
        assert!(lease.expire(now + 2 * IDLE).is_none());
        assert!(!lease.ready(generation + 1));
        assert!(lease.ready(generation));
        assert!(!lease.ready(generation));
    }
    #[test]
    fn reopen_and_second_hide_reject_old_frontend_acknowledgements() {
        let now = Instant::now();
        let mut lease = Lease::default();
        lease.hide(now);
        let old = lease.expire(now + IDLE).unwrap();
        assert!(lease.open());
        assert!(!lease.ready(old));
        lease.hide(now + IDLE);
        assert!(!lease.ready(old));
        let current = lease.expire(now + 2 * IDLE).unwrap();
        assert!(lease.ready(current));
    }
    #[test]
    fn opening_during_destruction_waits_for_destroyed_and_latest_intent_wins() {
        let now = Instant::now();
        let mut lease = Lease::default();
        lease.hide(now);
        let generation = lease.expire(now + IDLE).unwrap();
        assert!(lease.ready(generation));
        assert!(!lease.open());
        assert!(!lease.open());
        assert!(lease.destroyed());
        assert!(lease.open());
        lease.hide(now);
        let generation = lease.expire(now + IDLE).unwrap();
        assert!(lease.ready(generation));
        assert!(!lease.open());
        lease.hide(now);
        assert!(!lease.destroyed());
        assert!(lease.deadline.is_none());
    }
    #[test]
    fn repeated_toggles_during_destruction_cancel_each_other() {
        let now = Instant::now();
        let mut lease = Lease::default();
        lease.hide(now);
        let generation = lease.expire(now + IDLE).unwrap();
        assert!(lease.ready(generation));
        lease.toggle_pending();
        assert!(lease.reopen);
        lease.toggle_pending();
        assert!(!lease.destroyed());
        assert!(lease.deadline.is_none());
    }
}
