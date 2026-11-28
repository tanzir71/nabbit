//! Cancellation is linearized before SQLite commit, not after a UI promise.
use crate::error::{msg, Result};
use std::sync::atomic::{AtomicU8, Ordering};
const IDLE: u8 = 0;
const RUNNING: u8 = 1;
const CANCELLED: u8 = 2;
const COMMITTING: u8 = 3;
const FINISHED: u8 = 4;

#[derive(Default)]
pub struct Control(AtomicU8);
impl Control {
    pub fn cancel(&self) -> bool {
        let mut state = self.0.load(Ordering::Acquire);
        loop {
            if state == CANCELLED {
                return true;
            }
            if !matches!(state, IDLE | RUNNING) {
                return false;
            }
            match self.0.compare_exchange_weak(
                state,
                CANCELLED,
                Ordering::AcqRel,
                Ordering::Acquire,
            ) {
                Ok(_) => return true,
                Err(next) => state = next,
            }
        }
    }
    pub fn cancelled(&self) -> bool {
        self.0.load(Ordering::Acquire) == CANCELLED
    }
    pub fn start(&self) -> Result<bool> {
        match self
            .0
            .compare_exchange(IDLE, RUNNING, Ordering::AcqRel, Ordering::Acquire)
        {
            Ok(_) | Err(FINISHED) => Ok(true), // A finished plan only replays its durable receipt.
            Err(CANCELLED) => Ok(false),
            _ => Err(msg("This bookmark import is already running")),
        }
    }
    pub fn seal(&self) -> bool {
        self.0
            .compare_exchange(RUNNING, COMMITTING, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
    }
    pub fn finish(&self, committed: bool) {
        let state = self.0.load(Ordering::Acquire);
        if matches!(state, RUNNING | COMMITTING) {
            // Preserve a concurrent cancellation instead of resetting it to idle.
            let _ = self.0.compare_exchange(
                state,
                if committed { FINISHED } else { IDLE },
                Ordering::AcqRel,
                Ordering::Acquire,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancel_before_start_during_work_and_after_commit_have_distinct_outcomes() {
        let queued = Control::default();
        assert!(queued.cancel());
        assert!(!queued.start().unwrap());
        let running = Control::default();
        assert!(running.start().unwrap());
        assert!(running.start().is_err());
        assert!(running.cancel());
        assert!(!running.seal());
        running.finish(false);
        assert!(running.cancelled());
        let sealed = Control::default();
        assert!(sealed.start().unwrap());
        assert!(sealed.seal());
        assert!(!sealed.cancel());
        sealed.finish(true);
        assert!(!sealed.cancel());
        assert!(sealed.start().unwrap());
        let retry = Control::default();
        assert!(retry.start().unwrap());
        retry.finish(false);
        assert!(retry.start().unwrap());
    }
}
