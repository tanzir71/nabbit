use super::{
    parse::MAX_BOOKMARKS,
    sources::{self, Discovery, Roots, Source},
    store::{ImportResult, Options, Plan},
};
use crate::{
    db::Database,
    error::{msg, Result},
    notes::sync_store::Context,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use uuid::Uuid;
#[derive(Default)]
pub struct Service(Mutex<State>);
#[derive(Default)]
struct State {
    sessions: HashMap<String, Session>,
    plans: HashMap<String, (String, Plan, Arc<super::control::Control>)>,
}
struct Session {
    owner: String,
    at: Instant,
    sources: HashMap<String, Source>,
    files: Vec<String>,
    preview_generation: u64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub session_id: String,
    pub sources: Vec<Source>,
    pub read_files: Vec<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PreviewRequest {
    pub session_id: String,
    pub source_ids: Vec<String>,
    pub expected_scope: Option<Context>,
    pub options: Options,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub plan_id: String,
    pub eligible: usize,
    pub duplicates: usize,
    pub skipped: usize,
    pub total: usize,
    pub files: Vec<String>,
    pub scope: Option<Context>,
}
impl Service {
    pub fn discover(&self, owner: &str, roots: &Roots) -> Result<Catalog> {
        self.catalog(owner, sources::discover(roots)?)
    }
    fn catalog(&self, owner: &str, discovery: Discovery) -> Result<Catalog> {
        let mut state = self
            .0
            .lock()
            .map_err(|_| msg("Bookmark import state is unavailable"))?;
        state
            .sessions
            .retain(|_, s| s.at.elapsed() < Duration::from_secs(30 * 60));
        let active = state.sessions.keys().cloned().collect::<HashSet<_>>();
        state.plans.retain(|_, (session, _, control)| {
            let keep = active.contains(session);
            if !keep {
                control.cancel();
            }
            keep
        });
        if state.sessions.len() >= 8 {
            return Err(msg(
                "Close another bookmark import before opening a new one",
            ));
        }
        let session_id = Uuid::new_v4().to_string();
        state.sessions.insert(
            session_id.clone(),
            Session {
                owner: owner.into(),
                at: Instant::now(),
                preview_generation: 0,
                sources: discovery
                    .sources
                    .iter()
                    .map(|s| (s.id.clone(), s.clone()))
                    .collect(),
                files: discovery.read_files.clone(),
            },
        );
        Ok(Catalog {
            session_id,
            sources: discovery.sources,
            read_files: discovery.read_files,
        })
    }
    /// Only the native picker (or an injected fixture picker) supplies this path.
    pub fn add_html(&self, owner: &str, session: &str, path: &Path) -> Result<Catalog> {
        {
            let state = self
                .0
                .lock()
                .map_err(|_| msg("Bookmark import state is unavailable"))?;
            if !state
                .sessions
                .get(session)
                .is_some_and(|s| s.owner == owner)
            {
                return Err(msg("Rescan bookmark sources before selecting a file"));
            }
        }
        let incoming = sources::selected_html(path)?;
        let mut state = self
            .0
            .lock()
            .map_err(|_| msg("Bookmark import state is unavailable"))?;
        let current = state
            .sessions
            .get_mut(session)
            .filter(|s| s.owner == owner)
            .ok_or_else(|| msg("Rescan bookmark sources before selecting a file"))?;
        for source in incoming.sources {
            current.sources.insert(source.id.clone(), source);
        }
        current.files.extend(incoming.read_files);
        current.files.sort();
        current.files.dedup();
        let mut sources = current.sources.values().cloned().collect::<Vec<_>>();
        sources.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(Catalog {
            session_id: session.into(),
            sources,
            read_files: current.files.clone(),
        })
    }
    pub fn preview(&self, db: &Database, owner: &str, request: PreviewRequest) -> Result<Preview> {
        let mut state = self
            .0
            .lock()
            .map_err(|_| msg("Bookmark import state is unavailable"))?;
        let session = state
            .sessions
            .get_mut(&request.session_id)
            .filter(|s| s.owner == owner)
            .ok_or_else(|| msg("Rescan bookmark sources before importing"))?;
        session.preview_generation = session.preview_generation.saturating_add(1);
        let generation = session.preview_generation;
        let mut seen = HashSet::new();
        let mut bookmarks = Vec::new();
        let mut skipped = 0;
        let mut files = Vec::new();
        for id in request.source_ids {
            if !seen.insert(id.clone()) {
                return Err(msg("A bookmark source is selected twice"));
            }
            let source = session
                .sources
                .get(&id)
                .filter(|s| s.error.is_none())
                .ok_or_else(|| msg("A selected bookmark source is unavailable"))?;
            bookmarks.extend_from_slice(&source.parsed.bookmarks);
            skipped += source.skipped;
            files.extend_from_slice(&source.files);
            if bookmarks.len() > MAX_BOOKMARKS {
                return Err(msg(
                    "Select fewer sources: one import supports up to 25,000 links",
                ));
            }
        }
        files.sort();
        files.dedup();
        let plan = Plan {
            id: Uuid::new_v4().to_string(),
            scope: request.expected_scope,
            options: request.options,
            bookmarks,
            skipped,
            files,
        };
        // A different import may hold SQLite. Cancellation and window teardown
        // must still reach their plan controls while this preview waits.
        drop(state);
        let (eligible, duplicates) = db.preview_bookmarks(&plan)?;
        let mut state = self
            .0
            .lock()
            .map_err(|_| msg("Bookmark import state is unavailable"))?;
        if !state
            .sessions
            .get(&request.session_id)
            .is_some_and(|session| {
                session.owner == owner && session.preview_generation == generation
            })
        {
            return Err(msg(
                "This preview was replaced or its window closed. Preview again.",
            ));
        }
        let result = Preview {
            plan_id: plan.id.clone(),
            eligible,
            duplicates,
            skipped,
            total: plan.bookmarks.len(),
            files: plan.files.clone(),
            scope: plan.scope.clone(),
        };
        // Only keep the latest preview in this session; another window owns its
        // own session. A committed receipt remains durable after release.
        state.plans.retain(|_, (id, _, control)| {
            if id == &request.session_id {
                control.cancel();
                false
            } else {
                true
            }
        });
        state.plans.insert(
            plan.id.clone(),
            (request.session_id, plan, Arc::new(Default::default())),
        );
        Ok(result)
    }
    pub fn commit(
        &self,
        db: &Database,
        owner: &str,
        id: &str,
        scope: Option<&Context>,
        progress: impl FnMut(usize, usize),
    ) -> Result<ImportResult> {
        let plan = {
            let state = self
                .0
                .lock()
                .map_err(|_| msg("Bookmark import state is unavailable"))?;
            state.plans.get(id).and_then(|(session, plan, control)| {
                state
                    .sessions
                    .get(session)
                    .filter(|s| s.owner == owner)
                    .map(|_| (plan.clone(), control.clone()))
            })
        };
        if let Some((plan, control)) = plan {
            if plan.scope.as_ref() != scope {
                return Err(msg(
                    "The workspace changed. Review the destination and preview again.",
                ));
            }
            db.import_bookmarks_cancellable(&plan, &control, progress)
        } else {
            db.bookmark_imports(scope)?
                .into_iter()
                .find(|r| r.id == id)
                .ok_or_else(|| msg("Preview these bookmark files again before importing"))
        }
    }
    pub fn cancel(&self, owner: &str, id: &str, scope: Option<&Context>) -> Result<bool> {
        let state = self
            .0
            .lock()
            .map_err(|_| msg("Bookmark import state is unavailable"))?;
        let Some((session, plan, control)) = state.plans.get(id) else {
            return Ok(false);
        };
        if !state
            .sessions
            .get(session)
            .is_some_and(|session| session.owner == owner)
            || plan.scope.as_ref() != scope
        {
            return Err(msg(
                "This bookmark import belongs to another window or workspace",
            ));
        }
        Ok(control.cancel())
    }
    pub fn release(&self, owner: &str, session: &str) -> Result<()> {
        let mut state = self
            .0
            .lock()
            .map_err(|_| msg("Bookmark import state is unavailable"))?;
        if state
            .sessions
            .get(session)
            .is_some_and(|s| s.owner == owner)
        {
            state.sessions.remove(session);
            state.plans.retain(|_, (id, _, control)| {
                if id == session {
                    control.cancel();
                    false
                } else {
                    true
                }
            });
        }
        Ok(())
    }
    pub fn close_owner(&self, owner: &str) -> Result<usize> {
        let mut state = self
            .0
            .lock()
            .map_err(|_| msg("Bookmark import state is unavailable"))?;
        let removed = state
            .sessions
            .iter()
            .filter(|(_, session)| session.owner == owner)
            .map(|(id, _)| id.clone())
            .collect::<HashSet<_>>();
        state.sessions.retain(|id, _| !removed.contains(id));
        state.plans.retain(|_, (session, _, control)| {
            if removed.contains(session) {
                control.cancel();
                false
            } else {
                true
            }
        });
        Ok(removed.len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::mpsc, thread};

    fn catalog(service: &Service, owner: &str) -> Catalog {
        service
            .catalog(
                owner,
                Discovery {
                    sources: vec![Source {
                        id: "owned-fixture".into(),
                        name: "Owned bookmarks".into(),
                        browser: "Fixture".into(),
                        files: vec![],
                        links: 1,
                        folders: 0,
                        skipped: 0,
                        error: None,
                        parsed: super::super::parse::Parsed {
                            bookmarks: vec![super::super::parse::Bookmark {
                                title: "Owned bookmark".into(),
                                url: "https://example.invalid/owned".into(),
                                labels: vec![],
                                created_at: None,
                            }],
                            ..Default::default()
                        },
                    }],
                    read_files: vec![],
                },
            )
            .unwrap()
    }
    fn request(catalog: &Catalog) -> PreviewRequest {
        PreviewRequest {
            session_id: catalog.session_id.clone(),
            source_ids: vec![catalog.sources[0].id.clone()],
            expected_scope: None,
            options: Options::default(),
        }
    }
    // Reaching a generation while SQLite is locked also proves the service
    // mutex is available to cancellation and native window destruction.
    fn reached(service: &Service, session: &str, generation: u64) -> bool {
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            if service.0.try_lock().is_ok_and(|state| {
                state
                    .sessions
                    .get(session)
                    .is_some_and(|s| s.preview_generation == generation)
            }) {
                return true;
            }
            thread::sleep(Duration::from_millis(5));
        }
        false
    }
    #[test]
    fn window_destruction_cancels_all_its_plans_even_while_other_previews_wait_for_sqlite() {
        let folder = std::env::temp_dir().join(format!("nabbit-owner-close-{}", Uuid::new_v4()));
        let db = Database::open(&folder).unwrap();
        let service = Arc::new(Service::default());
        let main = catalog(&service, "main");
        let main2 = catalog(&service, "main");
        let settings = catalog(&service, "settings");
        let first = service.preview(&db, "main", request(&main)).unwrap();
        let second = service.preview(&db, "main", request(&main2)).unwrap();
        let controls = {
            let state = service.0.lock().unwrap();
            [
                state.plans[&first.plan_id].2.clone(),
                state.plans[&second.plan_id].2.clone(),
            ]
        };
        let guard = db.conn.lock().unwrap();
        let waiting = [("main", &main), ("settings", &settings)].map(|(owner, catalog)| {
            let (service, db, request) = (service.clone(), db.clone(), request(catalog));
            thread::spawn(move || service.preview(&db, owner, request))
        });
        let main_reached = reached(&service, &main.session_id, 2);
        let settings_reached = reached(&service, &settings.session_id, 1);
        let (send, receive) = mpsc::channel();
        let closer = {
            let service = service.clone();
            thread::spawn(move || send.send(service.close_owner("main").unwrap()).unwrap())
        };
        let closed = receive.recv_timeout(Duration::from_secs(2));
        drop(guard); // Always unblock and join the workers before asserting.
        let [main_result, settings_result] = waiting.map(|worker| worker.join().unwrap());
        closer.join().unwrap();
        assert!(
            main_reached && settings_reached,
            "Preview held the service lock while waiting for SQLite"
        );
        assert_eq!(closed.unwrap(), 2);
        assert!(main_result.is_err());
        assert!(controls.iter().all(|control| control.cancelled()));
        let plan = settings_result.unwrap();
        assert_eq!(service.close_owner("main").unwrap(), 0);
        assert_eq!(
            service
                .commit(&db, "settings", &plan.plan_id, None, |_, _| {})
                .unwrap()
                .imported,
            1
        );
        assert_eq!(service.close_owner("settings").unwrap(), 1);
        drop(db);
        std::fs::remove_dir_all(folder).unwrap();
    }
    #[test]
    fn an_older_sqlite_blocked_preview_cannot_replace_the_newer_selection() {
        let folder = std::env::temp_dir().join(format!("nabbit-preview-order-{}", Uuid::new_v4()));
        let db = Database::open(&folder).unwrap();
        let service = Arc::new(Service::default());
        let catalog = catalog(&service, "main");
        let guard = db.conn.lock().unwrap();
        let spawn = || {
            let (service, db, request) = (service.clone(), db.clone(), request(&catalog));
            thread::spawn(move || service.preview(&db, "main", request))
        };
        let older = spawn();
        let first_reached = reached(&service, &catalog.session_id, 1);
        let newer = spawn();
        let second_reached = reached(&service, &catalog.session_id, 2);
        drop(guard);
        let older = older.join().unwrap();
        let newer = newer.join().unwrap();
        assert!(first_reached && second_reached);
        assert!(older.is_err());
        let newer = newer.unwrap();
        assert_eq!(service.0.lock().unwrap().plans.len(), 1);
        assert_eq!(
            service
                .commit(&db, "main", &newer.plan_id, None, |_, _| {})
                .unwrap()
                .imported,
            1
        );
        drop(db);
        std::fs::remove_dir_all(folder).unwrap();
    }
}
