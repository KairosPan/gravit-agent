//! The entry: what the app does when it tries to open the face's page, and how a load of the main window ended.

use crate::fence::is_face;
use crate::signin::fingerprint;
use std::time::Duration;
use url::Url;

/// How long a probe of a service waits for an answer.
pub const PROBE_TIMEOUT: Duration = Duration::from_millis(1500);
/// How often the status page's state is probed again.
pub const POLL: Duration = Duration::from_secs(2);
/// How long a load of the face's page may take before it counts as failed.
pub const LOAD_TIMEOUT: Duration = Duration::from_secs(10);

/// Why the status page is shown instead of the face.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Why {
    /// The face does not answer on its port.
    NotAnswering,
    /// The face answers, but its log holds no sign-in link of its own.
    NoLink,
    /// The face answers, but it refused the link the log holds.
    Refused,
}

/// What made the app try to enter.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    /// The app started.
    Launch,
    /// The status page's periodic probe.
    Poll,
    /// The status page's "try again".
    TryAgain,
    /// A reload asked for in the main window.
    Reload,
}

/// What the app does next.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Step {
    /// Show the status page, saying why.
    Status(Why),
    /// Load this link in the main window.
    Enter(Url),
}

/// `answers`: the face answered its probe. `link`: the face's sign-in link from its log, if any.
/// `refused`: the fingerprint of the link the face last refused. Only the poll leaves a refused link alone.
pub fn decide(trigger: Trigger, answers: bool, link: Option<&Url>, refused: Option<u64>) -> Step {
    if !answers {
        return Step::Status(Why::NotAnswering);
    }
    let Some(link) = link else {
        return Step::Status(Why::NoLink);
    };
    if trigger == Trigger::Poll && refused == Some(fingerprint(link)) {
        Step::Status(Why::Refused)
    } else {
        Step::Enter(link.clone())
    }
}

/// How a load of `main` ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Landing {
    /// On the face, without a `token` parameter: the face took the link and dropped it from the address.
    SignedIn,
    /// On the face, still carrying a `token` parameter: the face did not take the link.
    Refused,
    /// Anywhere else.
    Elsewhere,
}

/// How a load of `main` ended: on the face without a `token` parameter, on the face with one, or anywhere else.
pub fn landing(url: &Url, port: u16) -> Landing {
    if !is_face(url, port) {
        Landing::Elsewhere
    } else if url.query_pairs().any(|(key, _)| key == "token") {
        Landing::Refused
    } else {
        Landing::SignedIn
    }
}
