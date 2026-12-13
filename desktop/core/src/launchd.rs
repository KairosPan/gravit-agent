//! What `launchctl print` said about the face's job, and the launchctl calls that start it. Nothing here runs
//! launchctl: the shell runs the calls these functions plan.

use crate::facts::FACE_LABEL;
use std::path::Path;

/// The face's job, as launchd knows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Job {
    /// No plist in `~/Library/LaunchAgents`.
    NotInstalled,
    /// The plist exists, but launchd does not know the job.
    NotLoaded,
    /// launchd knows the job; it is not running.
    Loaded,
    /// launchd knows the job and it is running.
    Running,
}

/// `installed`: the plist exists. `print_ok` and `print_out`: how `launchctl print gui/<uid>/com.gravit.face` ended and
/// what it printed. Running only when the first `state = ` line reads `running`, as service.ts parseLaunchctlPrint.
pub fn job(installed: bool, print_ok: bool, print_out: &str) -> Job {
    if !installed {
        Job::NotInstalled
    } else if !print_ok {
        Job::NotLoaded
    } else if first_state(print_out) == Some("running") {
        Job::Running
    } else {
        Job::Loaded
    }
}

/// The rest of the line after the first `state = `, trimmed: what service.ts reads with `/state = (.+)/`.
fn first_state(print_out: &str) -> Option<&str> {
    const KEY: &str = "state = ";
    let at = print_out.find(KEY)? + KEY.len();
    let rest = &print_out[at..];
    let line = rest.split('\n').next().unwrap_or(rest).trim();
    (!line.is_empty()).then_some(line)
}

/// The user's GUI domain: `gui/<uid>`.
fn domain(uid: u32) -> String {
    format!("gui/{uid}")
}

/// The face's job in that domain: `gui/<uid>/com.gravit.face`.
fn target(uid: u32) -> String {
    format!("gui/{uid}/{FACE_LABEL}")
}

/// The arguments of `launchctl print` for the face's job.
pub fn print_args(uid: u32) -> Vec<String> {
    vec!["print".to_string(), target(uid)]
}

/// The launchctl calls that start the face, in order; empty when there is nothing to do.
///
/// Nothing when something already answers on the face's port, when the job is running, or when it is not
/// installed (installing is `npm run service`'s). A loaded job is kickstarted; a job launchd does not know is
/// enabled and bootstrapped from `plist`. Never `kickstart -k` and never `bootout`: a start stops nothing.
pub fn start_plan(job: Job, answers: bool, uid: u32, plist: &Path) -> Vec<Vec<String>> {
    if answers {
        return vec![];
    }
    match job {
        Job::NotInstalled | Job::Running => vec![],
        Job::Loaded => vec![vec!["kickstart".to_string(), target(uid)]],
        Job::NotLoaded => vec![
            vec!["enable".to_string(), target(uid)],
            vec![
                "bootstrap".to_string(),
                domain(uid),
                plist.to_string_lossy().into_owned(),
            ],
        ],
    }
}
