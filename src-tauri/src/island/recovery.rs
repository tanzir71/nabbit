//! Event-only recovery policy. It never creates a second cursor/sync worker.
use serde::{Deserialize, Serialize};
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Event {
    DesktopChanged,
    ExplorerRestarted,
    SessionConnected,
    SessionDisconnected,
    Suspend,
    ResumeAutomatic,
    ResumeUser,
    ResumeCritical,
    ClockChanged,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recovery {
    pub interactive: bool,
    pub suspended: bool,
    pub resumes: u64,
    automatic_resume: bool,
}
impl Default for Recovery {
    fn default() -> Self {
        Self {
            interactive: true,
            suspended: false,
            resumes: 0,
            automatic_resume: false,
        }
    }
}
#[derive(Default, Debug, PartialEq, Eq)]
pub struct Actions {
    pub desktop: bool,
    pub topmost: bool,
    pub reset_input: bool,
    pub wake_services: bool,
    pub clock: bool,
}
impl Recovery {
    pub fn blocked(&self) -> bool {
        !self.interactive || self.suspended
    }
    // Session availability is stronger than fullscreen alert preferences.
    pub fn gate(&self, activity: super::input::Gate) -> super::input::Gate {
        if self.blocked() {
            super::input::Gate::Hidden
        } else {
            activity
        }
    }
    pub fn event(&mut self, event: Event) -> Actions {
        use Event::*;
        match event {
            DesktopChanged | ExplorerRestarted => Actions {
                desktop: true,
                topmost: true,
                ..Default::default()
            },
            SessionDisconnected => {
                self.interactive = false;
                Actions {
                    desktop: true,
                    reset_input: true,
                    ..Default::default()
                }
            }
            SessionConnected => {
                self.interactive = true;
                Actions {
                    desktop: true,
                    topmost: true,
                    reset_input: true,
                    wake_services: true,
                    ..Default::default()
                }
            }
            Suspend => {
                self.suspended = true;
                self.automatic_resume = false;
                Actions {
                    desktop: true,
                    reset_input: true,
                    ..Default::default()
                }
            }
            ResumeAutomatic | ResumeUser | ResumeCritical => {
                let duplicate = matches!(event, ResumeUser) && self.automatic_resume;
                self.suspended = false;
                self.automatic_resume = matches!(event, ResumeAutomatic);
                if duplicate {
                    return Actions::default();
                }
                self.resumes += 1;
                Actions {
                    desktop: true,
                    topmost: true,
                    reset_input: true,
                    wake_services: true,
                    ..Default::default()
                }
            }
            ClockChanged => Actions {
                clock: true,
                ..Default::default()
            },
        }
    }
}
#[cfg(windows)]
pub(super) struct SessionWatch(isize);
#[cfg(windows)]
impl SessionWatch {
    pub fn new(hwnd: isize) -> Result<Self, String> {
        use windows_sys::Win32::System::RemoteDesktop::{
            WTSRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
        };
        if unsafe { WTSRegisterSessionNotification(hwnd as _, NOTIFY_FOR_THIS_SESSION) } == 0 {
            Err(std::io::Error::last_os_error().to_string())
        } else {
            Ok(Self(hwnd))
        }
    }
}
#[cfg(windows)]
impl Drop for SessionWatch {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::System::RemoteDesktop::WTSUnRegisterSessionNotification(
                self.0 as _,
            );
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn session_lock_disconnect_and_suspend_stay_blocked_until_the_matching_recovery() {
        let mut state = Recovery::default();
        assert!(!state.blocked());
        assert!(state.event(Event::SessionDisconnected).reset_input);
        assert!(state.blocked());
        state.event(Event::ResumeAutomatic);
        assert!(state.blocked());
        assert!(state.event(Event::SessionConnected).wake_services);
        assert!(!state.blocked());
        state.event(Event::Suspend);
        assert!(state.blocked());
        assert!(state.event(Event::ResumeAutomatic).wake_services);
        assert!(!state.blocked());
        let count = state.resumes;
        assert!(!state.event(Event::ResumeUser).wake_services);
        assert_eq!(state.resumes, count);
        state.event(Event::Suspend);
        assert!(state.event(Event::ResumeUser).wake_services);
        assert_eq!(state.resumes, count + 1);
    }
    #[test]
    fn geometry_shell_and_clock_events_request_only_the_required_bounded_work() {
        let mut state = Recovery::default();
        for event in [Event::DesktopChanged, Event::ExplorerRestarted] {
            let actions = state.event(event);
            assert!(actions.desktop && actions.topmost);
            assert!(!actions.wake_services);
        }
        assert_eq!(
            state.event(Event::ClockChanged),
            Actions {
                clock: true,
                ..Default::default()
            }
        );
    }
    #[test]
    fn session_gate_cannot_be_overridden_by_an_alert_or_user_wake() {
        use super::super::input::Gate;
        let mut state = Recovery::default();
        for event in [Event::SessionDisconnected, Event::Suspend] {
            state.event(event);
            for gate in [Gate::Visible, Gate::Faded, Gate::Hidden] {
                assert_eq!(state.gate(gate), Gate::Hidden);
            }
        }
        state.event(Event::SessionConnected);
        assert_eq!(state.gate(Gate::Visible), Gate::Hidden);
        state.event(Event::ResumeAutomatic);
        assert_eq!(state.gate(Gate::Visible), Gate::Visible);
        assert_eq!(state.gate(Gate::Faded), Gate::Faded);
    }
}
