//! Running jobs retain their engine files until their process trees finish.
//! Candidate downloads and validation may run concurrently; publication waits
//! for a quiet boundary, then excludes new users for the short file swap.
use std::sync::{Arc, Condvar, Mutex, OnceLock};

#[derive(Default)]
struct State {
    users: usize,
    publishing: bool,
}
#[derive(Default)]
struct Gate {
    state: Mutex<State>,
    changed: Condvar,
}
pub(crate) struct Lease {
    gate: Arc<Gate>,
    publishing: bool,
}
impl Gate {
    fn acquire(self: &Arc<Self>, publishing: bool) -> Lease {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        while state.publishing || (publishing && state.users != 0) {
            state = self.changed.wait(state).unwrap_or_else(|e| e.into_inner());
        }
        if publishing {
            state.publishing = true;
        } else {
            state.users += 1;
        }
        Lease {
            gate: self.clone(),
            publishing,
        }
    }
}
impl Drop for Lease {
    fn drop(&mut self) {
        let mut state = self.gate.state.lock().unwrap_or_else(|e| e.into_inner());
        if self.publishing {
            state.publishing = false;
        } else {
            state.users -= 1;
        }
        self.gate.changed.notify_all();
    }
}
fn gate() -> &'static Arc<Gate> {
    static GATE: OnceLock<Arc<Gate>> = OnceLock::new();
    GATE.get_or_init(Default::default)
}
pub(crate) fn usage() -> Lease {
    gate().acquire(false)
}
pub(crate) fn publication() -> Lease {
    gate().acquire(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::mpsc, time::Duration};

    #[test]
    fn nested_and_parallel_users_finish_before_publication_and_new_jobs_wait_during_swap() {
        let gate = Arc::new(Gate::default());
        let job = gate.acquire(false);
        let probe = gate.acquire(false);
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let publisher = gate.clone();
        let worker = std::thread::spawn(move || {
            let _swap = publisher.acquire(true);
            entered_tx.send(()).unwrap();
            release_rx.recv().unwrap();
        });
        drop(probe);
        assert!(entered_rx.recv_timeout(Duration::from_millis(50)).is_err());
        // Nested probes can join an already running job while an update waits.
        drop(gate.acquire(false));
        drop(job);
        entered_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        let (started_tx, started_rx) = mpsc::channel();
        let reader = gate.clone();
        let next = std::thread::spawn(move || {
            let _job = reader.acquire(false);
            started_tx.send(()).unwrap();
        });
        assert!(started_rx.recv_timeout(Duration::from_millis(50)).is_err());
        release_tx.send(()).unwrap();
        worker.join().unwrap();
        started_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        next.join().unwrap();
        assert_eq!(gate.state.lock().unwrap().users, 0);
        assert!(!gate.state.lock().unwrap().publishing);
    }
}
