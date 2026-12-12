//! The app's windows: `status`, the bundled page, and `main`, the face's page, made on the sign-in link itself.
//! Every way out of a window goes through the fence.

use crate::shell::{landed, Shell};
use crate::system;
use gravit_desktop_core::facts::Mode;
use gravit_desktop_core::fence::{
    download_place, is_face, navigation, new_window, Navigation, NewWindow, Window,
};
use gravit_desktop_core::look::{GROUND_DARK, GROUND_LIGHT};
use gravit_desktop_core::signin::redact;
use std::path::{Path, PathBuf};
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
use tauri::window::Color;
use tauri::{
    AppHandle, Manager, Theme, TitleBarStyle, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

/// The status window's label.
pub const STATUS: &str = "status";
/// The face's window's label.
pub const MAIN: &str = "main";

/// The window's ground for a theme: the page's own, so no flash shows before it paints.
pub fn ground(theme: Theme) -> Color {
    let (r, g, b) = match theme {
        Theme::Dark => GROUND_DARK,
        _ => GROUND_LIGHT,
    };
    Color(r, g, b, 0xff)
}

/// What the fence made of a navigation, as the trace names it.
fn navigation_word(navigation: &Navigation) -> &'static str {
    match navigation {
        Navigation::Stay => "stay",
        Navigation::Browser(_) => "browser",
        Navigation::Drop => "drop",
    }
}

/// A navigation in `window`, through the fence: traced; true when it loads there; an outside address opened in
/// the browser instead.
fn fenced(app: &AppHandle, window: Window, url: &Url) -> bool {
    let shell = app.state::<Shell>();
    let label = match window {
        Window::Main => MAIN,
        Window::Status => STATUS,
    };
    let decision = navigation(window, url, shell.facts().port);
    shell.trace(&format!(
        "navigation {label} {} {}",
        navigation_word(&decision),
        redact(url)
    ));
    match decision {
        Navigation::Stay => true,
        Navigation::Browser(url) => {
            system::open_url(&shell, &url);
            false
        }
        Navigation::Drop => false,
    }
}

/// The status window, hidden: the bundled page, 640 × 440, not resizable, its title hidden in a transparent
/// strip, its ground the theme's. A navigation away from the bundled page goes through the fence.
pub fn build_status(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let handle = app.clone();
    let window = WebviewWindowBuilder::new(app, STATUS, WebviewUrl::App("index.html".into()))
        .title("gravit")
        .inner_size(640.0, 440.0)
        .resizable(false)
        .visible(false)
        .hidden_title(true)
        .title_bar_style(TitleBarStyle::Transparent)
        .background_color(ground(Theme::Light))
        .on_navigation(move |url| fenced(&handle, Window::Status, url))
        .build()?;
    let _ = window.set_background_color(Some(ground(window.theme().unwrap_or(Theme::Light))));
    Ok(window)
}

/// The face's window, hidden, made on the sign-in link itself: 1280 × 800, no smaller than 760 × 520, the title
/// strip and ground as `status`'s, Tauri's file-drop handler off so a dropped file reaches the page. Its
/// navigations and new windows go through the fence, its loads' commits end the entry in `landed`, and its downloads
/// are placed beside, never over, what is there.
pub fn build_main(app: &AppHandle, link: Url) -> tauri::Result<WebviewWindow> {
    let on_navigation = app.clone();
    let on_new_window = app.clone();
    let on_page_load = app.clone();
    let on_download = app.clone();
    let window = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(link))
        .title("gravit")
        .inner_size(1280.0, 800.0)
        .min_inner_size(760.0, 520.0)
        .visible(false)
        .hidden_title(true)
        .title_bar_style(TitleBarStyle::Transparent)
        .background_color(ground(Theme::Light))
        .disable_drag_drop_handler()
        .on_navigation(move |url| fenced(&on_navigation, Window::Main, url))
        .on_new_window(move |url, _features| {
            asked_for_window(&on_new_window, url);
            NewWindowResponse::Deny
        })
        .on_page_load(move |_window, payload| {
            // `Started` is WebKit's didCommitNavigation: the address is final (after a `303`, the face's `/`; a
            // `401` commits with the token still in it), and nothing waits for the page's subresources, which
            // `Finished` does.
            if matches!(payload.event(), PageLoadEvent::Started) {
                landed(&on_page_load, payload.url());
            }
        })
        .on_download(move |_webview, event| download(&on_download, event))
        .build()?;
    let _ = window.set_background_color(Some(ground(window.theme().unwrap_or(Theme::Light))));
    Ok(window)
}

/// A request from the face's page for a new window: never made; traced; an outside address opened in the
/// browser, the face's own loaded in `main`.
fn asked_for_window(app: &AppHandle, url: Url) {
    let shell = app.state::<Shell>();
    let decision = new_window(&url, shell.facts().port);
    let word = match decision {
        NewWindow::Refuse => "refuse",
        NewWindow::Browser(_) => "browser",
        NewWindow::InMain(_) => "in-main",
    };
    shell.trace(&format!("new-window {word} {}", redact(&url)));
    match decision {
        NewWindow::Refuse => {}
        NewWindow::Browser(url) => system::open_url(&shell, &url),
        NewWindow::InMain(url) => {
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                if let Some(main) = handle.get_webview_window(MAIN) {
                    let _ = main.navigate(url);
                }
            });
        }
    }
}

/// A download the face's page started: the face's own address or a `blob:` of the face's origin.
fn faces_download(url: &Url, port: u16) -> bool {
    is_face(url, port)
        || (url.scheme() == "blob"
            && Url::parse(url.path()).is_ok_and(|inner| is_face(&inner, port)))
}

/// A download in `main`: only the face's are taken. On a request, its place is the suggestion's folder (the
/// drill's own in drill mode) under the suggestion's name, never over what is there; when it finishes, it is
/// revealed in the Finder.
fn download(app: &AppHandle, event: DownloadEvent<'_>) -> bool {
    let shell = app.state::<Shell>();
    match event {
        DownloadEvent::Requested { url, destination } => {
            let facts = shell.facts();
            if !faces_download(&url, facts.port) {
                return false;
            }
            let dir = match &facts.mode {
                Mode::Drill { downloads } => downloads.clone(),
                Mode::Service => destination
                    .parent()
                    .filter(|dir| !dir.as_os_str().is_empty())
                    .map(Path::to_path_buf)
                    .unwrap_or_else(|| shell.home.join("Downloads")),
            };
            let name = destination
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default();
            let place: PathBuf =
                download_place(&dir, &name, &|p: &Path| p.symlink_metadata().is_ok());
            shell.trace(&format!("download {}", place.display()));
            *destination = place.clone();
            shell.download_started(&url, place);
            true
        }
        DownloadEvent::Finished { url, success, .. } => {
            if let Some(place) = shell.download_ended(&url) {
                shell.trace(&format!("downloaded {} ok={success}", place.display()));
                if success {
                    system::reveal(&shell, &place);
                }
            }
            true
        }
        _ => true,
    }
}
