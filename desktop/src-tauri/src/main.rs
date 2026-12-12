//! gravit's Mac app: a window onto the face that runs on this Mac. Every decision is `gravit-desktop-core`'s;
//! this crate shows windows and touches the system.

mod commands;
mod shell;
mod system;
mod windows;

use gravit_desktop_core::entry::Trigger;
use shell::{enter, show_main, show_status, Shell, Show};
use tauri::menu::{Menu, MenuItem, MenuItemKind, Submenu};
use tauri::{AppHandle, Manager, RunEvent, WindowEvent, Wry};
use tauri_plugin_window_state::StateFlags;
use windows::{MAIN, STATUS};

/// View › Reload's id.
const RELOAD: &str = "reload";

/// The system's standard menu, with Reload (⌘R) first in its View submenu.
fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::default(app)?;
    let reload = MenuItem::with_id(app, RELOAD, "Reload", true, Some("CmdOrCtrl+R"))?;
    let view = menu.items()?.into_iter().find_map(|item| match item {
        MenuItemKind::Submenu(submenu) if submenu.text().is_ok_and(|text| text == "View") => {
            Some(submenu)
        }
        _ => None,
    });
    match view {
        Some(view) => view.prepend(&reload)?,
        None => menu.append(&Submenu::with_items(app, "View", true, &[&reload])?)?,
    }
    Ok(menu)
}

/// An entry, on a blocking thread: the probe waits.
fn enter_soon(app: &AppHandle, trigger: Trigger) {
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || enter(&handle, trigger));
}

fn main() {
    let context = tauri::generate_context!();
    // The built configuration's own identifier: the drill build's ends in `.drill`, and `core` decides from it
    // whether this build may start, and in which mode.
    let identifier = context.config().identifier.clone();
    let facts = match system::facts_now(&identifier) {
        Ok(facts) => facts,
        Err(words) => {
            eprintln!("gravit: {words}");
            std::process::exit(2);
        }
    };
    let shell = Shell::new(facts, system::uid(), system::home_dir(), identifier);

    let app = tauri::Builder::default()
        .manage(shell)
        .plugin(
            // `main`'s size, place and full screen are remembered; `status` is not, and neither is whether a
            // window was showing, which is the entry's to say.
            tauri_plugin_window_state::Builder::new()
                .with_denylist(&[STATUS])
                .with_state_flags(
                    StateFlags::SIZE
                        | StateFlags::POSITION
                        | StateFlags::MAXIMIZED
                        | StateFlags::FULLSCREEN,
                )
                .build(),
        )
        .menu(menu)
        .on_menu_event(|app, event| {
            if event.id() == RELOAD {
                enter_soon(app, Trigger::Reload);
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::status,
            commands::start,
            commands::reveal_log,
            commands::try_again
        ])
        .setup(|app| {
            // Before any window is shown: `main` when the face answers with a link, `status` otherwise.
            enter(app.handle(), Trigger::Launch);
            Ok(())
        })
        .build(context)
        .expect("the app builds");

    app.run(|handle, event| match event {
        RunEvent::WindowEvent { label, event, .. } => {
            let shell = handle.state::<Shell>();
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    if let Some(window) = handle.get_webview_window(&label) {
                        let _ = window.hide();
                        shell.trace(&format!("window {label} hidden"));
                    }
                }
                WindowEvent::Destroyed => shell.trace(&format!("window {label} destroyed")),
                WindowEvent::ThemeChanged(theme) => {
                    for label in [MAIN, STATUS] {
                        if let Some(window) = handle.get_webview_window(label) {
                            let _ = window.set_background_color(Some(windows::ground(theme)));
                        }
                    }
                }
                _ => {}
            }
        }
        RunEvent::Reopen { .. } => {
            let shell = handle.state::<Shell>();
            // While an entry's load is under way, nothing: its own outcome shows a window within seconds, and
            // `status` now would say a reason that may be stale.
            if shell.is_loading() {
                return;
            }
            if handle.get_webview_window(MAIN).is_some() {
                show_main(handle, true);
            } else {
                show_status(handle, shell.why(), Show::Front);
            }
        }
        _ => {}
    });
}
