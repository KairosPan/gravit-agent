//! The fence: which navigations stay in which window, what a request for a new window becomes, and where a
//! download is written. The main window keeps the face's own pages, the status window its bundled page; what a
//! person may open elsewhere goes to the browser, and everything else is dropped.

use std::path::{Path, PathBuf};
use url::Url;

/// The app's two windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Window {
    /// `main`: the face.
    Main,
    /// `status`: the bundled page shown while the face is not there.
    Status,
}

/// What becomes of a navigation in a window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Navigation {
    /// The window's own page: it loads there.
    Stay,
    /// Not the window's: opened in the default browser (or mail app) instead.
    Browser(Url),
    /// Neither: nothing loads anywhere.
    Drop,
}

/// What becomes of a page's request for a new window: no window is ever made.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NewWindow {
    /// Nothing opens.
    Refuse,
    /// Opened in the default browser (or mail app).
    Browser(Url),
    /// The face's own page: loaded in the main window.
    InMain(Url),
}

/// The name a download takes when its suggested one has no usable last component.
const FALLBACK_NAME: &str = "download";

/// The face's page on `port`: scheme http, host 127.0.0.1, that port. An origin test, not a link's validation: a
/// userinfo part (`http://u:p@127.0.0.1:3090/`) does not change whose page it is, so it stays, where
/// `signin::face_link` refuses such a link. They differ on purpose.
pub fn is_face(url: &Url, port: u16) -> bool {
    url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port_or_known_default() == Some(port)
}

/// The app's bundled page: `tauri://localhost`.
pub fn is_bundled(url: &Url) -> bool {
    url.scheme() == "tauri" && url.host_str() == Some("localhost")
}

/// A URL a person may be sent out to: http, https or mailto.
fn is_outside(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto")
}

/// Each window keeps only its own page; the other window's page is dropped; an http, https or mailto URL goes
/// to the browser; anything else (javascript, file, blob, about, data, other schemes) is dropped.
pub fn navigation(window: Window, url: &Url, port: u16) -> Navigation {
    let own = match window {
        Window::Main => is_face(url, port),
        Window::Status => is_bundled(url),
    };
    if own {
        Navigation::Stay
    } else if is_face(url, port) || is_bundled(url) {
        Navigation::Drop
    } else if is_outside(url) {
        Navigation::Browser(url.clone())
    } else {
        Navigation::Drop
    }
}

/// The face's page loads in the main window; an http, https or mailto URL goes to the browser; anything else,
/// the bundled page included, is refused.
pub fn new_window(url: &Url, port: u16) -> NewWindow {
    if is_face(url, port) {
        NewWindow::InMain(url.clone())
    } else if is_outside(url) {
        NewWindow::Browser(url.clone())
    } else {
        NewWindow::Refuse
    }
}

/// A download the face's page started: the face's own address, or a `blob:` whose origin is the face's. A
/// `blob:` of another origin or port, `blob:null/…`, `data:`, an outside address and the bundled page's are not.
pub fn is_faces_download(url: &Url, port: u16) -> bool {
    is_face(url, port)
        || (url.scheme() == "blob"
            && Url::parse(url.path()).is_ok_and(|inner| is_face(&inner, port)))
}

/// Where a download goes: `dir` joined with the last component of `suggested` ("download" when that is empty,
/// "." or ".."), and when `exists` says it is taken, `name (2).ext`, `name (3).ext`, … the first that is free.
pub fn download_place(dir: &Path, suggested: &str, exists: &dyn Fn(&Path) -> bool) -> PathBuf {
    // `file_name` is `None` for "", ".", ".." and "/", and the last normal component otherwise.
    let name = Path::new(suggested)
        .file_name()
        .map(Path::new)
        .unwrap_or(Path::new(FALLBACK_NAME));
    let first = dir.join(name);
    if !exists(&first) {
        return first;
    }
    let stem = name
        .file_stem()
        .unwrap_or(name.as_os_str())
        .to_string_lossy();
    let ext = name
        .extension()
        .map(|ext| format!(".{}", ext.to_string_lossy()))
        .unwrap_or_default();
    (2u64..)
        .map(|n| dir.join(format!("{stem} ({n}){ext}")))
        .find(|place| !exists(place))
        .expect("an unbounded count finds a free name")
}
