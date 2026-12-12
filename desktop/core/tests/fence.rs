use gravit_desktop_core::fence::*;
use std::path::{Path, PathBuf};
use url::Url;
fn u(s: &str) -> Url {
    Url::parse(s).unwrap()
}

#[test]
fn each_window_keeps_only_its_own() {
    use Navigation::*;
    assert_eq!(
        navigation(Window::Main, &u("http://127.0.0.1:3090/#/desk"), 3090),
        Stay
    );
    assert_eq!(
        navigation(Window::Main, &u("http://127.0.0.1:3090/?token=t"), 3090),
        Stay
    );
    assert_eq!(
        navigation(Window::Status, &u("tauri://localhost/index.html"), 3090),
        Stay
    );
    assert_eq!(
        navigation(Window::Main, &u("tauri://localhost/index.html"), 3090),
        Drop
    );
    assert_eq!(
        navigation(Window::Status, &u("http://127.0.0.1:3090/"), 3090),
        Drop
    );
    for out in [
        "http://127.0.0.1:3091/",
        "http://localhost:3090/",
        "https://127.0.0.1:3090/",
        "https://example.com/a?b=1",
        "mailto:someone@example.com",
    ] {
        assert_eq!(
            navigation(Window::Main, &u(out), 3090),
            Browser(u(out)),
            "{out}"
        );
        assert_eq!(
            navigation(Window::Status, &u(out), 3090),
            Browser(u(out)),
            "{out}"
        );
    }
    for dropped in [
        "javascript:alert(1)",
        "file:///etc/passwd",
        "blob:http://127.0.0.1:3090/1-2",
        "about:blank",
        "data:text/html,x",
        "ftp://example.com/",
        "x-custom://y",
    ] {
        assert_eq!(
            navigation(Window::Main, &u(dropped), 3090),
            Drop,
            "{dropped}"
        );
    }
}

#[test]
fn a_new_window_is_never_made() {
    assert_eq!(new_window(&u("about:blank"), 3090), NewWindow::Refuse);
    assert_eq!(
        new_window(&u("https://example.com/x"), 3090),
        NewWindow::Browser(u("https://example.com/x"))
    );
    assert_eq!(
        new_window(&u("mailto:a@example.com"), 3090),
        NewWindow::Browser(u("mailto:a@example.com"))
    );
    assert_eq!(
        new_window(&u("http://127.0.0.1:3090/#/markets"), 3090),
        NewWindow::InMain(u("http://127.0.0.1:3090/#/markets"))
    );
    for refused in [
        "javascript:alert(1)",
        "file:///etc/passwd",
        "blob:http://127.0.0.1:3090/1-2",
        "tauri://localhost/",
    ] {
        assert_eq!(
            new_window(&u(refused), 3090),
            NewWindow::Refuse,
            "{refused}"
        );
    }
}

#[test]
fn a_download_never_lands_on_a_file_or_outside_its_folder() {
    let d = Path::new("/d");
    let none = |_: &Path| false;
    assert_eq!(
        download_place(d, "statement.csv", &none),
        PathBuf::from("/d/statement.csv")
    );
    let taken =
        |p: &Path| p == Path::new("/d/statement.csv") || p == Path::new("/d/statement (2).csv");
    assert_eq!(
        download_place(d, "statement.csv", &taken),
        PathBuf::from("/d/statement (3).csv")
    );
    assert_eq!(
        download_place(d, "/Users/x/Downloads/statement.csv", &none),
        PathBuf::from("/d/statement.csv")
    );
    assert_eq!(
        download_place(d, "../../etc/passwd", &none),
        PathBuf::from("/d/passwd")
    );
    for empty in ["", ".", "..", "/"] {
        assert_eq!(
            download_place(d, empty, &none),
            PathBuf::from("/d/download"),
            "{empty:?}"
        );
    }
    let noext = |p: &Path| p == Path::new("/d/README");
    assert_eq!(
        download_place(d, "README", &noext),
        PathBuf::from("/d/README (2)")
    );
}
