//! The report: the one value the status page is given to draw. It carries no link, no token and no path.

use crate::entry::Why;
use crate::facts::{Facts, Mode, ACCOUNT_PORT, MARKET_PORT};
use crate::launchd::Job;

/// One service on the status page: its name, its loopback address, and whether it answered its probe.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Row {
    pub name: &'static str,
    pub address: String,
    pub answers: bool,
}

/// What the status page draws.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub face: Row,
    pub account: Row,
    pub market: Row,
    pub job: Job,
    pub why: Why,
    /// The page offers to start the face.
    pub can_start: bool,
    /// The app runs against a drill's stand-in, not the installed service.
    pub drill: bool,
    /// The face's error log's file name alone, never its path.
    pub err_log_name: String,
}

fn row(name: &'static str, port: u16, answers: bool) -> Row {
    Row {
        name,
        address: format!("127.0.0.1:{port}"),
        answers,
    }
}

/// `face`, `account`, `market`: whether each answered its probe. `job`: the face's job as launchd knows it.
/// `why`: the reason last shown; a face that does not answer now is said not answering, whatever it was.
///
/// Start is offered only for the installed service, its plist there, the face not answering, and a job launchd
/// can start: `NotLoaded` or `Loaded`.
pub fn report(
    facts: &Facts,
    face: bool,
    account: bool,
    market: bool,
    job: Job,
    why: Why,
) -> Report {
    let service = facts.mode == Mode::Service;
    Report {
        face: row("face", facts.port, face),
        account: row("Account", ACCOUNT_PORT, account),
        market: row("Market", MARKET_PORT, market),
        job,
        why: if face { why } else { Why::NotAnswering },
        can_start: service
            && facts.installed
            && !face
            && matches!(job, Job::NotLoaded | Job::Loaded),
        drill: !service,
        err_log_name: facts
            .err_log
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
    }
}
