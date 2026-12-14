//! The commands the status page calls. Each does its blocking work on a blocking thread, off the async runtime's
//! workers; each decision is `core`'s.

use crate::shell::{enter, Shell};
use crate::system;
use gravit_desktop_core::entry::{Trigger, PROBE_TIMEOUT};
use gravit_desktop_core::facts::{Facts, FACE_PROBE_PATH};
use gravit_desktop_core::launchd::{job, print_args, start_plan, Job};
use gravit_desktop_core::probe::answers;
use gravit_desktop_core::report::{report, Report};
use tauri::{AppHandle, Manager};

/// `work` on a blocking thread, with the app; its answer, or the runtime's words when the thread failed.
async fn blocking<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&AppHandle) -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || work(&app))
        .await
        .map_err(|e| e.to_string())
}

/// The face's job as launchd knows it. launchctl is asked only when the plist exists, which is never so in drill
/// mode.
fn job_now(shell: &Shell, facts: &Facts) -> Job {
    if !facts.installed {
        return job(false, false, "");
    }
    let (ok, out) = system::launchctl(&print_args(shell.uid));
    job(facts.installed, ok, &out)
}

/// What the status page draws: the three probes, the face's job, and why the page is shown. When the face
/// answers, an entry follows.
#[tauri::command]
pub async fn status(app: AppHandle) -> Result<Report, String> {
    blocking(app, |app| {
        let shell = app.state::<Shell>();
        let facts = shell.facts_now();
        let (face, account, market) = system::probe_all(&facts);
        if face {
            enter(app, Trigger::Poll);
        }
        let job = job_now(&shell, &facts);
        report(&facts, face, account, market, job, shell.why())
    })
    .await
}

/// Starts the face: the plan is made at the press, from the job and the probe then, and run in order. The first
/// call that fails ends it with launchctl's words. One press at a time: a second waits, then plans again.
#[tauri::command]
pub async fn start(app: AppHandle) -> Result<(), String> {
    blocking(app, |app| {
        let shell = app.state::<Shell>();
        let _one = shell.starting();
        let facts = shell.facts_now();
        let face = answers(facts.port, FACE_PROBE_PATH, PROBE_TIMEOUT);
        let job = job_now(&shell, &facts);
        for call in start_plan(job, face, shell.uid, &facts.plist) {
            shell.trace(&format!("start {}", call.join(" ")));
            if shell.drill() {
                continue;
            }
            let (ok, words) = system::launchctl(&call);
            if !ok {
                return Err(words.trim().to_string());
            }
        }
        Ok(())
    })
    .await?
}

/// Shows the face's error log in the Finder.
#[tauri::command]
pub async fn reveal_log(app: AppHandle) -> Result<(), String> {
    blocking(app, |app| {
        let shell = app.state::<Shell>();
        let facts = shell.facts_now();
        system::reveal(&shell, &facts.err_log);
    })
    .await
}

/// Tries the entry again, by hand.
#[tauri::command]
pub async fn try_again(app: AppHandle) -> Result<(), String> {
    blocking(app, |app| enter(app, Trigger::TryAgain)).await
}
