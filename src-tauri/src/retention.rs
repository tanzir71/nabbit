use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

use crate::db::Database;
use tauri::Emitter;

pub struct Worker {
    shutdown: Arc<AtomicBool>,
    thread: thread::Thread,
}
impl Worker {
    pub fn stop(&self) {
        self.shutdown.store(true, Ordering::Relaxed);
        self.thread.unpark();
    }
}
fn spawn(
    shutdown: Arc<AtomicBool>,
    interval: Duration,
    mut collect: impl FnMut() + Send + 'static,
) -> Worker {
    let stopped = shutdown.clone();
    let worker = thread::Builder::new()
        .name("nabbit-retention-gc".into())
        .spawn(move || {
            while !stopped.load(Ordering::Relaxed) {
                collect();
                let deadline = Instant::now() + interval;
                while !stopped.load(Ordering::Relaxed) {
                    let remaining = deadline.saturating_duration_since(Instant::now());
                    if remaining.is_zero() {
                        break;
                    }
                    // Unpark on shutdown; spurious wakes retain the original
                    // deadline instead of triggering early collection.
                    thread::park_timeout(remaining);
                }
            }
        })
        .expect("spawn retention worker");
    Worker {
        shutdown,
        thread: worker.thread().clone(),
    }
}
pub fn spawn_retention_gc(
    app: tauri::AppHandle,
    db: Database,
    shutdown: Arc<AtomicBool>,
) -> Worker {
    spawn(
        shutdown,
        Duration::from_secs(60 * 60 * 3),
        move || match db.run_retention_gc() {
            Ok(count) if count > 0 => {
                let _ = app.emit("clipboard:changed", ());
            }
            Err(error) => eprintln!("retention GC error: {error}"),
            _ => {}
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn startup_collection_and_deadline_survive_an_early_wake() {
        let (sender, receiver) = mpsc::channel();
        let worker = spawn(
            Arc::new(AtomicBool::new(false)),
            Duration::from_millis(150),
            move || {
                sender.send(Instant::now()).unwrap();
            },
        );
        let first = receiver.recv_timeout(Duration::from_secs(2)).unwrap();
        worker.thread.unpark();
        assert!(receiver.recv_timeout(Duration::from_millis(50)).is_err());
        let second = receiver.recv_timeout(Duration::from_secs(2)).unwrap();
        worker.stop();
        assert!(second.duration_since(first) >= Duration::from_millis(150));
        assert!(receiver.recv_timeout(Duration::from_secs(2)).is_err());
    }

    #[test]
    fn shutdown_interrupts_a_three_hour_wait_without_collecting_again() {
        let (sender, receiver) = mpsc::channel();
        let worker = spawn(
            Arc::new(AtomicBool::new(false)),
            Duration::from_secs(10800),
            move || {
                sender.send(()).unwrap();
            },
        );
        receiver.recv_timeout(Duration::from_secs(2)).unwrap();
        worker.stop();
        assert!(matches!(
            receiver.recv_timeout(Duration::from_secs(2)),
            Err(mpsc::RecvTimeoutError::Disconnected)
        ));
    }
}
