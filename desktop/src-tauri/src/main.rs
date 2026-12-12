//! gravit's Mac app: a window onto the face that runs on this Mac. Every decision is `gravit-desktop-core`'s;
//! this crate shows windows and touches the system.

mod commands;
mod shell;
mod system;
mod windows;

use gravit_desktop_core::entry::Why;
use shell::{show_status, Shell};
use tauri::menu::Menu;
use tauri::{Manager, RunEvent, WindowEvent};

fn main() {
    let facts = match system::facts_now() {
        Ok(facts) => facts,
        Err(words) => {
            eprintln!("gravit: {words}");
            std::process::exit(2);
        }
    };
    let shell = Shell::new(facts, system::uid(), system::home_dir());

    let app = tauri::Builder::default()
        .manage(shell)
        .menu(Menu::default)
        .invoke_handler(tauri::generate_handler![
            commands::status,
            commands::start,
            commands::reveal_log,
            commands::try_again
        ])
        .setup(|app| {
            show_status(app.handle(), Why::NotAnswering);
            Ok(())
        })
        .build(tauri::generate_context!())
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
                    if let Some(window) = handle.get_webview_window(&label) {
                        let _ = window.set_background_color(Some(windows::ground(theme)));
                    }
                }
                _ => {}
            }
        }
        RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => show_status(handle, handle.state::<Shell>().why()),
        _ => {}
    });
}
