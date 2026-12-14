//! The shell: the app's managed state, the entry that decides which window shows, and the status window shown,
//! saying why.

use crate::system;
use crate::windows::{self, MAIN, STATUS};
use gravit_desktop_core::entry::{
    decide, landing, Landing, Step, Trigger, Why, LOAD_TIMEOUT, PROBE_TIMEOUT,
};
use gravit_desktop_core::facts::{Facts, Mode, FACE_PROBE_PATH};
use gravit_desktop_core::fence::download_place;
use gravit_desktop_core::probe::answers;
use gravit_desktop_core::signin::{fingerprint, last_link, redact, with_fragment};
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::thread;
use tauri::{AppHandle, Manager, Url};

/// Where an entry stands.
enum Entry {
    /// Deciding: the probe and the log are being read.
    Deciding,
    /// `main` is loading the link whose fingerprint this is, for an entry `trigger` started; `id` tells this
    /// load's timer from another's.
    Loading {
        id: u64,
        fingerprint: u64,
        trigger: Trigger,
    },
}

/// The app's state, managed by Tauri: the facts, the uid, the home directory, the last `Why`, the fingerprint of
/// the link the face last refused, the entry under way and the downloads under way.
pub struct Shell {
    facts: Mutex<Facts>,
    pub uid: u32,
    pub home: PathBuf,
    why: Mutex<Why>,
    refused: Mutex<Option<u64>>,
    /// The entry under way, if any: one at a time.
    entry: Mutex<Option<Entry>>,
    /// The id the next load takes.
    loads: Mutex<u64>,
    /// Where each download under way is written, by its URL, in the order they were asked for.
    downloads: Mutex<HashMap<String, VecDeque<PathBuf>>>,
    /// Held while Start runs, so two presses never run at once.
    starting: Mutex<()>,
    drill: bool,
    /// The built configuration's identifier: the facts are read again for it.
    identifier: String,
}

/// A lock, even one a panicking thread left poisoned: the values it guards are plain and always whole.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl Shell {
    pub fn new(facts: Facts, uid: u32, home: PathBuf, identifier: String) -> Self {
        let drill = matches!(facts.mode, Mode::Drill { .. });
        Shell {
            facts: Mutex::new(facts),
            uid,
            home,
            why: Mutex::new(Why::NotAnswering),
            refused: Mutex::new(None),
            entry: Mutex::new(None),
            loads: Mutex::new(0),
            downloads: Mutex::new(HashMap::new()),
            starting: Mutex::new(()),
            drill,
            identifier,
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

    /// The facts read now, kept as the shell's; the last ones when they cannot be read.
    pub fn facts_now(&self) -> Facts {
        match system::facts_now(&self.identifier) {
            Ok(facts) => {
                *lock(&self.facts) = facts.clone();
                facts
            }
            Err(_) => self.facts(),
        }
    }

    /// Why the status window is, or was last, shown.
    pub fn why(&self) -> Why {
        *lock(&self.why)
    }

    fn refused(&self) -> Option<u64> {
        *lock(&self.refused)
    }

    fn set_refused(&self, fingerprint: Option<u64>) {
        *lock(&self.refused) = fingerprint;
    }

    /// Takes the entry for one caller: false when one is under way.
    fn begin_entry(&self) -> bool {
        let mut entry = lock(&self.entry);
        if entry.is_some() {
            return false;
        }
        *entry = Some(Entry::Deciding);
        true
    }

    /// The entry ends without a load.
    fn end_entry(&self) {
        *lock(&self.entry) = None;
    }

    /// The entry `trigger` started goes on to load the link with this fingerprint; the load's id.
    fn loading(&self, fingerprint: u64, trigger: Trigger) -> u64 {
        let id = {
            let mut loads = lock(&self.loads);
            *loads += 1;
            *loads
        };
        *lock(&self.entry) = Some(Entry::Loading {
            id,
            fingerprint,
            trigger,
        });
        id
    }

    /// Whether `main` is loading an entry's link.
    pub fn is_loading(&self) -> bool {
        matches!(*lock(&self.entry), Some(Entry::Loading { .. }))
    }

    /// Ends the load under way, `id`'s only when one is given: the link's fingerprint and what started the
    /// entry, or `None` when no such load is under way.
    fn end_load(&self, id: Option<u64>) -> Option<(u64, Trigger)> {
        let mut entry = lock(&self.entry);
        match *entry {
            Some(Entry::Loading {
                id: under_way,
                fingerprint,
                trigger,
            }) if id.is_none_or(|id| id == under_way) => {
                *entry = None;
                Some((fingerprint, trigger))
            }
            _ => None,
        }
    }

    /// The place a download from `url` is written: in `dir` under `name`, never over a file there and never on a
    /// place handed out and still pending, two downloads of one name asked for close together included. It is
    /// pending until the download ends.
    pub fn place_download(&self, url: &Url, dir: &Path, name: &str) -> PathBuf {
        let mut downloads = lock(&self.downloads);
        let place = download_place(dir, name, &|p: &Path| {
            p.symlink_metadata().is_ok() || downloads.values().flatten().any(|q| q == p)
        });
        downloads
            .entry(url.to_string())
            .or_default()
            .push_back(place.clone());
        place
    }

    /// The place of the earliest download from `url` still under way, which has ended.
    pub fn download_ended(&self, url: &Url) -> Option<PathBuf> {
        let mut downloads = lock(&self.downloads);
        let places = downloads.get_mut(url.as_str())?;
        let place = places.pop_front();
        if places.is_empty() {
            downloads.remove(url.as_str());
        }
        place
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

/// How the status window is shown. Only `Front` activates the app: what the poll leads to never takes the
/// person away from another app.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Show {
    /// The poll's own answer: the reason kept and traced when it changes. A window the person hid stays hidden;
    /// one that does not exist is made and shown, not brought to the front.
    Quiet,
    /// The outcome of an entry the poll started: made and shown when it is not showing, never activates the
    /// app; its reason traced even when it already said so.
    Say,
    /// The launch, a person's asking, or the outcome of an entry they started: shown and brought to the front,
    /// the app activated; its reason traced even when it already said so.
    Front,
}

impl Show {
    /// How an entry's outcome shows: brought to the front unless the poll started the entry.
    fn outcome(trigger: Trigger) -> Show {
        if trigger == Trigger::Poll {
            Show::Say
        } else {
            Show::Front
        }
    }
}

/// Runs `f` on the main thread: here when this is it, else sent there.
fn on_main(app: &AppHandle, f: impl FnOnce(&AppHandle) + Send + 'static) {
    if thread::current().name() == Some("main") {
        f(app);
    } else {
        let handle = app.clone();
        if let Err(e) = app.run_on_main_thread(move || f(&handle)) {
            eprintln!("gravit: the main thread could not be reached: {e}");
        }
    }
}

/// Hands `f` to `run_on_main_thread`. On the main thread Tauri runs it there and then, inline, not after what the
/// thread is doing; that is safe for a window's hooks because `destroy()` itself is always queued, so no hook's
/// window is destroyed under it.
fn after(app: &AppHandle, f: impl FnOnce(&AppHandle) + Send + 'static) {
    let handle = app.clone();
    if let Err(e) = app.run_on_main_thread(move || f(&handle)) {
        eprintln!("gravit: the main thread could not be reached: {e}");
    }
}

/// Shows the status window, made if it does not exist, saying why. Runs on the main thread: called from any
/// other, it is sent there.
pub fn show_status(app: &AppHandle, why: Why, show: Show) {
    on_main(app, move |app| show_status_here(app, why, show));
}

fn show_status_here(app: &AppHandle, why: Why, show: Show) {
    let shell = app.state::<Shell>();
    let before = std::mem::replace(&mut *lock(&shell.why), why);
    let existed = app.get_webview_window(STATUS);
    let made = existed.is_none();
    let window = match existed {
        Some(window) => window,
        None => match windows::build_status(app) {
            Ok(window) => window,
            Err(e) => {
                eprintln!("gravit: the status window could not be made: {e}");
                return;
            }
        },
    };
    let showing = window.is_visible().unwrap_or(false);
    let show_now = !showing && (made || show != Show::Quiet);
    if show_now {
        // `show` orders the window in without activating the app; only `set_focus` activates it.
        if let Err(e) = window.show() {
            eprintln!("gravit: the status window could not be shown: {e}");
            return;
        }
        shell.trace(&format!("window {STATUS} shown"));
    }
    if show == Show::Front {
        let _ = window.set_focus();
    }
    if show_now || before != why || show != Show::Quiet {
        shell.trace(&format!("status why={}", why_word(why)));
    }
}

/// Shows `main`, traced when it was hidden; brought to the front, the app activated, only when `front`. Whether
/// `main` is showing now: false when there is no `main` or it could not be shown.
pub fn show_main(app: &AppHandle, front: bool) -> bool {
    let Some(main) = app.get_webview_window(MAIN) else {
        return false;
    };
    if !main.is_visible().unwrap_or(false) {
        if let Err(e) = main.show() {
            eprintln!("gravit: the face's window could not be shown: {e}");
            return false;
        }
        app.state::<Shell>().trace(&format!("window {MAIN} shown"));
    }
    if front {
        let _ = main.set_focus();
    }
    true
}

fn destroy(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.destroy();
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

/// The face's last sign-in link in its log; none when the log cannot be read.
fn link_in_log(facts: &Facts) -> Option<Url> {
    let mut log = File::open(&facts.log).ok()?;
    last_link(&mut log, facts.port).ok().flatten()
}

/// Tries to open the face's page, never two at once: the facts now, the face's probe, the log's last link, and
/// `core`'s decision. The status window says why when the page cannot be opened; otherwise `main` loads the link
/// — made on it when there is no `main`, navigated to it, keeping its screen, when there is — and the load ends
/// in `landed` when the page commits, or in a timeout after `LOAD_TIMEOUT`: the face did not answer the page. Blocking: the probe waits up to `PROBE_TIMEOUT`.
pub fn enter(app: &AppHandle, trigger: Trigger) {
    let shell = app.state::<Shell>();
    if !shell.begin_entry() {
        return;
    }
    let facts = shell.facts_now();
    let answering = answers(facts.port, FACE_PROBE_PATH, PROBE_TIMEOUT);
    let link = if answering { link_in_log(&facts) } else { None };
    match decide(trigger, answering, link.as_ref(), shell.refused()) {
        Step::Status(why) => {
            shell.end_entry();
            let show = if trigger == Trigger::Poll {
                Show::Quiet
            } else {
                Show::Front
            };
            show_status(app, why, show);
        }
        Step::Enter(link) => load(app, &shell, link, trigger),
    }
}

/// `main` loads the link, and a timer starts.
fn load(app: &AppHandle, shell: &Shell, link: Url, trigger: Trigger) {
    let id = shell.loading(fingerprint(&link), trigger);
    match app.get_webview_window(MAIN) {
        Some(main) => {
            let fragment = main
                .url()
                .ok()
                .and_then(|u| u.fragment().map(str::to_owned));
            let link = with_fragment(&link, fragment.as_deref());
            shell.trace(&format!("enter navigate {}", redact(&link)));
            if let Err(e) = main.navigate(link) {
                eprintln!("gravit: the face's window could not load its page: {e}");
            }
        }
        None => {
            shell.trace(&format!("enter create {}", redact(&link)));
            on_main(app, move |app| {
                if let Err(e) = windows::build_main(app, link) {
                    eprintln!("gravit: the face's window could not be made: {e}");
                }
            });
        }
    }
    let handle = app.clone();
    thread::spawn(move || {
        thread::sleep(LOAD_TIMEOUT);
        timed_out(&handle, id);
    });
}

/// The load `id` did not commit in time: the face did not answer the page, as a face that does not answer. `status` is made before `main` goes, and
/// brought to the front only when the poll did not start the entry.
fn timed_out(app: &AppHandle, id: u64) {
    let shell = app.state::<Shell>();
    let Some((_, trigger)) = shell.end_load(Some(id)) else {
        return;
    };
    shell.trace("landed timeout -");
    after(app, move |app| {
        show_status_here(app, Why::NotAnswering, Show::outcome(trigger));
        destroy(app, MAIN);
    });
}

/// A load in `main` committed at `url`: its address final, its subresources not waited for. While an entry's
/// load is under way: on the face without a token, signed in — `main` shows and `status` goes once it does;
/// still carrying the token, refused — the link is remembered, `status` says so and `main` goes. Either window
/// is brought to the front only when the poll did not start the entry. A load that commits anywhere else, or
/// when no entry's is under way, changes nothing.
pub fn landed(app: &AppHandle, url: &Url) {
    let shell = app.state::<Shell>();
    let landing = landing(url, shell.facts().port);
    if landing == Landing::Elsewhere {
        return;
    }
    let Some((fingerprint, trigger)) = shell.end_load(None) else {
        return;
    };
    match landing {
        Landing::SignedIn => {
            shell.trace(&format!("landed signed-in {}", redact(url)));
            shell.set_refused(None);
            after(app, move |app| {
                // `status` goes only when `main` shows: the app is never left with no window.
                if show_main(app, trigger != Trigger::Poll) {
                    destroy(app, STATUS);
                }
            });
        }
        Landing::Refused => {
            shell.trace(&format!("landed refused {}", redact(url)));
            shell.set_refused(Some(fingerprint));
            after(app, move |app| {
                show_status_here(app, Why::Refused, Show::outcome(trigger));
                destroy(app, MAIN);
            });
        }
        Landing::Elsewhere => {}
    }
}
