//! Explicit-operation source checks. There is no idle watcher or content read.
use super::paths::{self, Facts};
use crate::error::{msg, Result};
use std::{fs::File, path::Path};

pub fn name(path: &Path) -> Result<()> {
    let filename = path
        .file_name()
        .ok_or_else(|| msg("Choose a file"))?
        .to_string_lossy()
        .to_lowercase();
    if [".crdownload", ".part", ".tmp"]
        .iter()
        .any(|suffix| filename.ends_with(suffix))
        || filename.contains(".part-frag")
    {
        Err(msg("This file is still downloading or temporary. Wait for it to finish, then choose it again."))
    } else {
        Ok(())
    }
}
pub struct Guard {
    _file: File,
}
fn guard(facts: &Facts) -> Result<Guard> {
    name(Path::new(&facts.path))?;
    let path = paths::checked(&facts.path)?;
    #[cfg(windows)]
    let file = {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_READ_DATA, FILE_SHARE_DELETE,
            FILE_SHARE_READ,
        };
        // Windows exempts attribute-only handles from sharing checks. Resident
        // files need data access (without reading) to deny writers. Placeholders
        // stay metadata-only and use the bounded quiet-period comparison.
        let access = if facts.attributes & (paths::RECALL | 0x1000) != 0 {
            FILE_READ_ATTRIBUTES
        } else {
            FILE_READ_ATTRIBUTES | FILE_READ_DATA
        };
        std::fs::OpenOptions::new()
            .access_mode(access)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
    };
    #[cfg(not(windows))]
    let file = File::open(path);
    let file = file.map_err(|error| {
        if matches!(error.raw_os_error(), Some(32 | 33)) {
            msg("This file is open for writing in another app. Close it or wait for the download to finish.")
        } else { error.into() }
    })?;
    Ok(Guard { _file: file })
}
pub fn sources(before: &[Facts]) -> Result<Vec<Guard>> {
    sources_using(before, paths::facts)
}
pub(super) fn sources_using(
    before: &[Facts],
    probe: impl Fn(&str) -> Result<Facts>,
) -> Result<Vec<Guard>> {
    let guards = before.iter().map(guard).collect::<Result<Vec<_>>>()?;
    settle_using(before, probe, || {
        std::thread::sleep(std::time::Duration::from_millis(180))
    })?;
    Ok(guards)
}
pub(super) fn settle_using(
    before: &[Facts],
    probe: impl Fn(&str) -> Result<Facts>,
    wait: impl FnOnce(),
) -> Result<()> {
    for facts in before {
        name(Path::new(&facts.path))?;
    }
    if before.is_empty() {
        return Ok(());
    }
    // One quiet interval for the whole batch, never one delay per file.
    wait();
    for facts in before {
        if probe(&facts.path)? != *facts {
            return Err(msg(
                "A source file is still changing. Wait for it to finish, then choose it again.",
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_batch_has_one_quiet_interval_and_temporary_sources_never_reach_the_probe() {
        let sources: Vec<_> = (0..180)
            .map(|i| Facts {
                path: format!("C:/owned/source-{i}.bin"),
                directory: false,
                bytes: 42,
                modified: 1,
                attributes: 0,
                volume: "fixture".into(),
                network: false,
                cloud: false,
            })
            .collect();
        let waits = std::cell::Cell::new(0);
        settle_using(
            &sources,
            |path| Ok(sources.iter().find(|f| f.path == path).unwrap().clone()),
            || waits.set(waits.get() + 1),
        )
        .unwrap();
        assert_eq!(waits.get(), 1);
        for suffix in [".crdownload", ".PART", ".TmP", ".part-Frag17"] {
            let mut source = sources[0].clone();
            source.path.push_str(suffix);
            assert!(settle_using(
                &[source],
                |_| panic!("temporary sources must not be probed"),
                || panic!("temporary sources must not wait")
            )
            .is_err());
        }
    }
    #[test]
    fn an_owned_file_growing_during_the_quiet_interval_is_rejected_by_metadata() {
        let folder = std::env::temp_dir().join(format!("nabbit-settle-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&folder).unwrap();
        let path = folder.join("growing.bin");
        std::fs::write(&path, b"first").unwrap();
        let before = paths::facts(&paths::display(&path)).unwrap();
        let growing = b"still growing, not a complete source";
        let error = settle_using(&[before], paths::facts, || {
            std::fs::write(&path, growing).unwrap()
        })
        .unwrap_err();
        assert!(error.to_string().contains("still changing"));
        assert_eq!(
            std::fs::metadata(&path).unwrap().len(),
            growing.len() as u64
        );
        std::fs::remove_dir_all(folder).unwrap();
    }
    #[cfg(windows)]
    #[test]
    fn metadata_guard_rejects_writers_allows_rename_and_releases_its_sharing_restriction() {
        use std::os::windows::fs::OpenOptionsExt;
        let folder =
            std::env::temp_dir().join(format!("nabbit-source-guard-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&folder).unwrap();
        let path = folder.join("source.bin");
        std::fs::write(&path, b"owned bytes").unwrap();
        let guards = sources(&[paths::facts(&paths::display(&path)).unwrap()]).unwrap();
        assert!(std::fs::OpenOptions::new()
            .write(true)
            .share_mode(7)
            .open(&path)
            .is_err());
        let output = folder.join("renamed.bin");
        std::fs::rename(&path, &output).unwrap();
        assert_eq!(std::fs::metadata(&output).unwrap().len(), 11);
        drop(guards);
        let writer = std::fs::OpenOptions::new()
            .write(true)
            .share_mode(7)
            .open(&output)
            .unwrap();
        assert!(sources(&[paths::facts(&paths::display(&output)).unwrap()]).is_err());
        drop(writer);
        drop(sources(&[paths::facts(&paths::display(&output)).unwrap()]).unwrap());
        std::fs::remove_dir_all(folder).unwrap();
    }
}
