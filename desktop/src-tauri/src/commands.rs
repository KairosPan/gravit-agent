//! The commands the status page calls. Each runs off the main thread; each decision is `core`'s.

use crate::shell::Shell;
use crate::system;
use gravit_desktop_core::entry::PROBE_TIMEOUT;
use gravit_desktop_core::facts::{Facts, FACE_PROBE_PATH};
use gravit_desktop_core::launchd::{job, print_args, start_plan, Job};
use gravit_desktop_core::probe::answers;
use gravit_desktop_core::report::{report, Report};
use tauri::State;

/// The facts read now, kept as the shell's; the last ones when they cannot be read.
fn facts(shell: &Shell) -> Facts {
    match system::facts_now() {
        Ok(facts) => {
            shell.set_facts(facts.clone());
            facts
        }
        Err(_) => shell.facts(),
    }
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

/// What the status page draws: the three probes, the face's job, and why the page is shown.
#[tauri::command(async)]
pub fn status(shell: State<'_, Shell>) -> Report {
    let facts = facts(&shell);
    let (face, account, market) = system::probe_all(&facts);
    let job = job_now(&shell, &facts);
    report(&facts, face, account, market, job, shell.why())
}

/// Starts the face: the plan is made at the press, from the job and the probe then, and run in order. The first
/// call that fails ends it with launchctl's words. One press at a time: a second waits, then plans again.
#[tauri::command(async)]
pub fn start(shell: State<'_, Shell>) -> Result<(), String> {
    let _one = shell.starting();
    let facts = facts(&shell);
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
}

/// Shows the face's error log in the Finder.
#[tauri::command(async)]
pub fn reveal_log(shell: State<'_, Shell>) {
    let facts = facts(&shell);
    system::reveal(&shell, &facts.err_log);
}

/// Tries the entry again. The entry is the next task's; until then, nothing.
#[tauri::command(async)]
pub fn try_again() {}
