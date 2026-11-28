use super::*;
use crate::download::{
    options::DownloadOptions,
    presets::{self, Preset},
};

impl Database {
    /// Reading/remembering a preset is independent of staging or enqueuing media.
    pub fn download_preset(&self, url: &str, fallback_quality: &str) -> Result<Preset> {
        let site = presets::site_key(url)?;
        let raw: Option<String> = self
            .conn
            .lock()
            .map_err(|_| msg("database lock poisoned"))?
            .query_row(
                "SELECT options_json FROM download_presets WHERE site=?1",
                params![site],
                |r| r.get(0),
            )
            .optional()?;
        match raw {
            Some(raw) => presets::from_options(&serde_json::from_str::<DownloadOptions>(&raw)?),
            None => presets::from_options(&DownloadOptions::from_legacy(
                fallback_quality,
                "video",
                None,
            )?),
        }
    }
    pub fn remember_download_preset(&self, url: &str, options: &DownloadOptions) -> Result<Preset> {
        let site = presets::site_key(url)?;
        let preset = presets::from_options(options)?;
        let value = serde_json::to_string(&preset.options)?;
        self.conn.lock().map_err(|_|msg("database lock poisoned"))?.execute("INSERT INTO download_presets(site,options_json,updated_at) VALUES(?1,?2,?3) ON CONFLICT(site) DO UPDATE SET options_json=excluded.options_json,updated_at=excluded.updated_at",params![site,value,Utc::now().to_rfc3339()])?;
        Ok(preset)
    }
    pub fn insert_download_and_preset(&self, job: &DownloadJob, remember: bool) -> Result<()> {
        self.insert_download_batch(std::slice::from_ref(job), remember, &job.url)
    }
    pub fn insert_download_batch(
        &self,
        jobs: &[DownloadJob],
        remember: bool,
        site_url: &str,
    ) -> Result<()> {
        self.store_download_batch(jobs, remember, site_url, false)
    }
    /// Only an explicit enqueue uses this guard. Imports/restoration can retain
    /// existing history, while every manager entry point shares one transaction.
    pub fn enqueue_download_batch(
        &self,
        jobs: &[DownloadJob],
        remember: bool,
        site_url: &str,
    ) -> Result<()> {
        self.store_download_batch(jobs, remember, site_url, true)
    }
    fn store_download_batch(
        &self,
        jobs: &[DownloadJob],
        remember: bool,
        site_url: &str,
        check_queue: bool,
    ) -> Result<()> {
        let job = jobs
            .first()
            .ok_or_else(|| msg("Choose at least one video."))?;
        let options = job.options.as_ref().map(|o| o.normalized()).transpose()?;

        let preset = if remember {
            Some((
                presets::site_key(site_url)?,
                serde_json::to_string(
                    &presets::from_options(
                        options
                            .as_ref()
                            .ok_or_else(|| msg("Choose options to remember."))?,
                    )?
                    .options,
                )?,
            ))
        } else {
            None
        };
        let settings = check_queue.then(|| self.get_settings()).transpose()?;
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| msg("database lock poisoned"))?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if let Some(settings) = &settings {
            check_download_queue(&tx, jobs, settings, None)?;
        }
        for job in jobs {
            let options_json = job
                .options
                .as_ref()
                .map(|o| o.normalized())
                .transpose()?
                .as_ref()
                .map(serde_json::to_string)
                .transpose()?;
            tx.execute("INSERT INTO downloads(id,url,title,thumbnail,status,progress,speed,eta,output_path,error,quality,playlist_mode,playlist_range,created_at,updated_at,options_json) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)",params![job.id,job.url,job.title,job.thumbnail,job.status,job.progress,job.speed,job.eta,job.output_path,job.error,job.quality,job.playlist_mode,job.playlist_range,job.created_at.to_rfc3339(),job.updated_at.to_rfc3339(),options_json])?;
        }
        if let Some((site, value)) = preset {
            tx.execute("INSERT INTO download_presets(site,options_json,updated_at) VALUES(?1,?2,?3) ON CONFLICT(site) DO UPDATE SET options_json=excluded.options_json,updated_at=excluded.updated_at",params![site,value,Utc::now().to_rfc3339()])?;
        }
        tx.commit()?;
        Ok(())
    }
    pub fn requeue_download(&self, job: &DownloadJob) -> Result<()> {
        let settings = self.get_settings()?;
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| msg("database lock poisoned"))?;
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        check_download_queue(&tx, std::slice::from_ref(job), &settings, Some(&job.id))?;
        super::write_download_job(&tx, job)?;
        tx.commit()?;
        Ok(())
    }
}

fn queue_key(job: &DownloadJob, settings: &super::models::AppSettings) -> Result<(String, String)> {
    let options = match &job.options {
        Some(options) => options.clone(),
        None => DownloadOptions::from_legacy(
            &job.quality,
            &job.playlist_mode,
            job.playlist_range.as_deref(),
        )?,
    }
    .with_defaults(&settings.output_dir, &settings.filename_template)?;
    Ok((
        crate::capture::web_url(&job.url)?,
        serde_json::to_string(&options)?,
    ))
}
fn check_download_queue(
    conn: &Connection,
    jobs: &[DownloadJob],
    settings: &super::models::AppSettings,
    except: Option<&str>,
) -> Result<()> {
    let mut keys = std::collections::HashSet::new();
    let mut statement = conn.prepare("SELECT id,url,title,thumbnail,status,progress,speed,eta,output_path,error,quality,playlist_mode,playlist_range,created_at,updated_at,options_json FROM downloads WHERE status IN ('queued','running','paused','interrupted','failed')")?;
    for existing in statement.query_map([], super::row_to_download_job)? {
        let existing = existing?;
        if except == Some(existing.id.as_str())
            || existing.status == "failed" && !crate::download::deferred::eligible(&existing)
        {
            continue;
        }
        keys.insert(queue_key(&existing, settings)?);
    }
    for job in jobs {
        if !keys.insert(queue_key(job, settings)?) {
            return Err(msg(
                "This link is already in the queue with these options. Use its existing download.",
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "download_presets_tests.rs"]
mod tests;
