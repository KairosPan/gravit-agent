//! The shell: the app's managed state, and the status window shown, saying why.

use crate::windows;
use gravit_desktop_core::entry::Why;
use gravit_desktop_core::facts::{Facts, Mode};
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};
use tauri::{AppHandle, Manager};

/// The app's state, managed by Tauri: the facts, the uid, the home directory, the last `Why` and the fingerprint
/// of the link the face last refused.
pub struct Shell {
    facts: Mutex<Facts>,
    pub uid: u32,
    /// The entry's, which reads the face's log; not read yet.
    #[allow(dead_code)]
    pub home: PathBuf,
    why: Mutex<Why>,
    /// The entry's; not read yet.
    #[allow(dead_code)]
    refused: Mutex<Option<u64>>,
    /// Held while Start runs, so two presses never run at once.
    starting: Mutex<()>,
    drill: bool,
}

/// A lock, even one a panicking thread left poisoned: the values it guards are plain and always whole.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl Shell {
    pub fn new(facts: Facts, uid: u32, home: PathBuf) -> Self {
        let drill = matches!(facts.mode, Mode::Drill { .. });
        Shell {
            facts: Mutex::new(facts),
            uid,
            home,
            why: Mutex::new(Why::NotAnswering),
            refused: Mutex::new(None),
            starting: Mutex::new(()),
            drill,
        }
    }

    /// The app runs against a drill's stand-in.
    pub fn drill(&self) -> bool {
        self.drill
    }

    /// The facts last read.
    pub fn facts(&self) -> Facts {
        lock(&self.facts).clone()
    }

    /// The facts read now replace the last ones.
    pub fn set_facts(&self, facts: Facts) {
        *lock(&self.facts) = facts;
    }

    /// Why the status window is, or was last, shown.
    pub fn why(&self) -> Why {
        *lock(&self.why)
    }

    /// The fingerprint of the link the face last refused.
    #[allow(dead_code)]
    pub fn refused(&self) -> Option<u64> {
        *lock(&self.refused)
    }

    #[allow(dead_code)]
    pub fn set_refused(&self, fingerprint: Option<u64>) {
        *lock(&self.refused) = fingerprint;
    }

    /// Held for the length of one Start: a second press waits here.
    pub fn starting(&self) -> MutexGuard<'_, ()> {
        lock(&self.starting)
    }

    /// One `trace <line>` on stderr, in drill mode only.
    pub fn trace(&self, line: &str) {
        if self.drill {
            eprintln!("trace {line}");
        }
    }
}

/// Shows the status window, made if it does not exist, saying why. Traced when it is shown and when its reason
/// changes. Runs on the main thread: called from any other, it is sent there.
pub fn show_status(app: &AppHandle, why: Why) {
    if std::thread::current().name() == Some("main") {
        show_status_here(app, why);
    } else {
        let handle = app.clone();
        if let Err(e) = app.run_on_main_thread(move || show_status_here(&handle, why)) {
            eprintln!("gravit: the status window could not be shown: {e}");
        }
    }
}

fn show_status_here(app: &AppHandle, why: Why) {
    let shell = app.state::<Shell>();
    let before = std::mem::replace(&mut *lock(&shell.why), why);
    let window = match app.get_webview_window(windows::STATUS) {
        Some(window) => window,
        None => match windows::build_status(app) {
            Ok(window) => window,
            Err(e) => {
                eprintln!("gravit: the status window could not be made: {e}");
                return;
            }
        },
    };
    let shown = window.is_visible().unwrap_or(false);
    if !shown {
        if let Err(e) = window.show() {
            eprintln!("gravit: the status window could not be shown: {e}");
            return;
        }
        let _ = window.set_focus();
        shell.trace(&format!("window {} shown", windows::STATUS));
    }
    if !shown || before != why {
        shell.trace(&format!("status why={}", why_word(why)));
    }
}

/// The reason as the trace and the page name it: `not-answering`, `no-link`, `refused`.
fn why_word(why: Why) -> &'static str {
    match why {
        Why::NotAnswering => "not-answering",
        Why::NoLink => "no-link",
        Why::Refused => "refused",
    }
}
