//! Names describe the two visible activities, including text omitted by the
//! compact artwork. Hidden and queued contents are never exposed here.
use super::{
    activity::{ActivityEvent as E, View},
    input::Gate,
};
fn file(value: &str) -> &str {
    value.rsplit(['\\', '/']).next().unwrap_or(value)
}
fn percent(value: f64) -> String {
    if value.is_finite() {
        format!("{}%", value.clamp(0., 100.).round())
    } else {
        "progress unknown".into()
    }
}
fn time(value: u32) -> String {
    format!("{}:{:02}", value / 60, value % 60)
}
fn describe(event: &E) -> String {
    match event {
        E::VolumeChanged { percent, muted } => {
            if *muted {
                "Volume muted".into()
            } else {
                format!("Volume {percent}%")
            }
        }
        E::LinkDetected { title, site, .. } => {
            format!("Link copied: {}", title.as_deref().unwrap_or(site))
        }
        E::DownloadProgress {
            title,
            percent: value,
            ..
        } => format!("Downloading {title}, {}", percent(*value)),
        E::DownloadDone { path, .. } => format!("Download complete: {}", file(path)),
        E::DownloadFailed { error, .. } => format!("Download failed: {}", error.compact_title()),
        E::MediaChanged {
            title,
            artist,
            playing,
            ..
        } => format!(
            "{}: {title}, {artist}",
            if *playing { "Playing" } else { "Paused" }
        ),
        E::TimerTick {
            remaining_s, label, ..
        } => format!("Timer {label}, {} remaining", time(*remaining_s)),
        E::TimerPaused {
            remaining_s, label, ..
        } => format!("Timer {label}, paused at {}", time(*remaining_s)),
        E::TimerEnded { .. } => "Timer finished".into(),
        E::PrivacyChanged { mic, camera } => {
            let mut active = Vec::new();
            if !mic.is_empty() {
                active.push(format!("Microphone in use by {}", mic.join(", ")));
            }
            if !camera.is_empty() {
                active.push(format!("Camera in use by {}", camera.join(", ")));
            }
            active.join(". ")
        }
        E::PowerChanged {
            percent: value,
            charging,
            plugged_in,
        } => format!(
            "Battery{}, {}",
            value.map(|value| format!(" {value}%")).unwrap_or_default(),
            if *charging {
                "charging"
            } else if *plugged_in == Some(true) {
                "plugged in"
            } else if *plugged_in == Some(false) {
                "on battery"
            } else {
                "power status unknown"
            }
        ),
        E::NoteSaved { destination, .. } => format!("Note saved to {destination}"),
        E::LinkSaved { title, .. } => format!("Link saved: {title}"),
        E::ToolJob {
            label,
            percent: value,
            state,
            ..
        } => format!("{label}, {} ({state:?})", percent(*value)),
        E::ToolResult { path, .. } => format!("Result: {}", file(path)),
        E::FilesMoved {
            count,
            destination,
            verb,
            undoable,
            ..
        } => format!(
            "{verb:?} {count} files to {}{}",
            file(destination),
            if *undoable { ". Undo available" } else { "" }
        ),
        _ => "Activity".into(),
    }
}
pub fn tooltip(view: Option<&View>) -> String {
    let Some(view) = view else {
        return "Nabbit island. Idle".into();
    };
    if view.gate == Gate::Hidden {
        return "Nabbit island. Hidden".into();
    }
    let mut parts = vec!["Nabbit island".to_string()];
    if let Some(item) = &view.primary {
        parts.push(describe(&item.event));
    } else {
        parts.push("Idle".into());
    }
    if let Some(item) = &view.bubble {
        parts.push(format!("Also {}", describe(&item.event)));
    }
    parts
        .join(". ")
        .chars()
        .map(|ch| if ch.is_control() { ' ' } else { ch })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
pub fn name(view: Option<&View>) -> String {
    tooltip(view).chars().take(2048).collect()
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::island::activity::{Item, Kind};
    fn view(event: E) -> View {
        View {
            label: "island".into(),
            gate: Gate::Visible,
            primary: Some(Item {
                id: "owned".into(),
                category: Kind::Download,
                event,
                alert: false,
                bubble_only: false,
            }),
            bubble: None,
            queue: vec![],
            fullscreen: false,
            user_hidden: false,
            focus_mode: false,
        }
    }
    #[test]
    fn names_include_full_titles_media_metadata_and_secondary_progress() {
        let mut v = view(E::MediaChanged {
            session_id: "m".into(),
            title: "موسيقى ✨".into(),
            artist: "Artist".into(),
            playing: true,
            timeline: None,
            art: None,
        });
        v.bubble = Some(Item {
            id: "d".into(),
            category: Kind::Download,
            event: E::DownloadProgress {
                job_id: "d".into(),
                title: "Very long title".repeat(10),
                percent: 62.,
                speed: None,
                eta: None,
            },
            alert: false,
            bubble_only: true,
        });
        let text = name(Some(&v));
        assert!(text.contains("Playing: موسيقى ✨, Artist"));
        assert!(text.contains("Also Downloading Very long title"));
        assert!(text.ends_with("62%"));
        if let E::MediaChanged { title, .. } = &mut v.primary.as_mut().unwrap().event {
            *title = "Changed without new artwork".into();
        }
        assert!(name(Some(&v)).contains("Changed without new artwork"));
    }
    #[test]
    fn hidden_or_queued_payloads_never_leak_and_window_names_are_bounded() {
        let mut v = view(E::LinkSaved {
            card_id: "x".into(),
            title: "private payload".into(),
        });
        v.gate = Gate::Hidden;
        assert_eq!(name(Some(&v)), "Nabbit island. Hidden");
        v.gate = Gate::Visible;
        v.queue.push(v.primary.take().unwrap());
        assert_eq!(name(Some(&v)), "Nabbit island. Idle");
        v.primary = Some(Item {
            id: "x".into(),
            category: Kind::Link,
            event: E::LinkSaved {
                card_id: "x".into(),
                title: "word\0\n".repeat(1000),
            },
            alert: false,
            bubble_only: false,
        });
        let text = name(Some(&v));
        assert!(!text.chars().any(char::is_control));
        assert!(text.chars().count() <= 2048);
        let full = tooltip(Some(&v));
        assert!(full.chars().count() > 2048);
        assert!(!full.chars().any(char::is_control));
        assert_eq!(
            full,
            format!(
                "Nabbit island. Link saved: {}",
                vec!["word"; 1000].join(" ")
            )
        );
    }
}
