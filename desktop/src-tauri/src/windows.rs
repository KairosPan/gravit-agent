//! The app's windows. This task makes the status window; the main window is the next task's.

use crate::shell::Shell;
use crate::system;
use gravit_desktop_core::fence::{navigation, Navigation, Window};
use gravit_desktop_core::look::{GROUND_DARK, GROUND_LIGHT};
use tauri::window::Color;
use tauri::{
    AppHandle, Manager, Theme, TitleBarStyle, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

/// The status window's label.
pub const STATUS: &str = "status";

/// The window's ground for a theme: the page's own, so no flash shows before it paints.
pub fn ground(theme: Theme) -> Color {
    let (r, g, b) = match theme {
        Theme::Dark => GROUND_DARK,
        _ => GROUND_LIGHT,
    };
    Color(r, g, b, 0xff)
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
        .on_navigation(move |url| {
            let shell = handle.state::<Shell>();
            match navigation(Window::Status, url, shell.facts().port) {
                Navigation::Stay => true,
                Navigation::Browser(url) => {
                    system::open_url(&shell, &url);
                    false
                }
                Navigation::Drop => false,
            }
        })
        .build()?;
    window.set_background_color(Some(ground(window.theme().unwrap_or(Theme::Light))))?;
    Ok(window)
}
