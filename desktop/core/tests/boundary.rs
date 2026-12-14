//! The boundary's configuration, held in CI: the app crate's capability, its Tauri configuration, its `tauri`
//! dependency, its declared commands and its sources, read as files (this crate does not build the app).

use std::fs;
use std::path::{Path, PathBuf};

fn app(rel: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../src-tauri")
        .join(rel)
}

fn read(rel: &str) -> String {
    fs::read_to_string(app(rel)).unwrap_or_else(|e| panic!("{rel}: {e}"))
}

fn json(rel: &str) -> serde_json::Value {
    serde_json::from_str(&read(rel)).unwrap_or_else(|e| panic!("{rel}: {e}"))
}

/// The four commands `build.rs` declares, as written there.
fn declared_commands() -> Vec<String> {
    let build = read("build.rs");
    let at = build
        .find(".commands(&[")
        .expect("build.rs declares commands")
        + ".commands(&[".len();
    let end = at + build[at..].find(']').expect("the list ends");
    build[at..end]
        .split(',')
        .map(|c| c.trim().trim_matches('"').to_string())
        .filter(|c| !c.is_empty())
        .collect()
}

#[test]
fn one_capability_for_the_status_window_alone() {
    let mut files: Vec<String> = fs::read_dir(app("capabilities"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    files.sort();
    assert_eq!(files, ["status.json"]);
    let cap = json("capabilities/status.json");
    assert_eq!(cap["windows"], serde_json::json!(["status"]));
    assert!(cap.get("remote").is_none(), "{cap}");
    assert!(cap.get("webviews").is_none(), "{cap}");
    let permissions: Vec<&str> = cap["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p.as_str().expect("a permission is a plain name"))
        .collect();
    assert_eq!(
        permissions,
        [
            "allow-status",
            "allow-start",
            "allow-reveal-log",
            "allow-try-again"
        ]
    );
    // the capability's four are the four build.rs declares
    let mut granted: Vec<String> = permissions
        .iter()
        .map(|p| p.trim_start_matches("allow-").replace('-', "_"))
        .collect();
    let mut declared = declared_commands();
    granted.sort();
    declared.sort();
    assert_eq!(granted, declared);
    assert_eq!(declared.len(), 4);
}

#[test]
fn no_global_tauri_and_no_window_from_the_configuration() {
    let conf = json("tauri.conf.json");
    assert_eq!(conf["app"]["withGlobalTauri"], serde_json::json!(false));
    assert_eq!(conf["app"]["windows"], serde_json::json!([]));
}

#[test]
fn no_inspector_and_nothing_run_in_the_page() {
    let manifest = read("Cargo.toml");
    let tauri = manifest
        .lines()
        .find(|line| line.trim_start().starts_with("tauri ="))
        .expect("the tauri dependency");
    assert!(!tauri.contains("devtools"), "{tauri}");
    assert!(!manifest.contains("devtools"), "Cargo.toml names devtools");
    let mut sources = 0;
    for entry in fs::read_dir(app("src")).unwrap() {
        let path = entry.unwrap().path();
        let text = fs::read_to_string(&path).unwrap();
        for word in ["initialization_script", ".eval(", "devtools"] {
            assert!(!text.contains(word), "{} holds {word}", path.display());
        }
        sources += 1;
    }
    assert!(sources > 0);
}
