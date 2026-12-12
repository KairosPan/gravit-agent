use gravit_desktop_core::facts::*;
use std::path::{Path, PathBuf};

const PLIST: &str = include_str!("fixtures/face.plist");
const PLIST_PORT: &str = include_str!("fixtures/face-port.plist");
fn expect() -> serde_json::Value {
    serde_json::from_str(include_str!("fixtures/expect.json")).unwrap()
}

#[test]
fn the_plist_service_plan_writes() {
    let e = expect();
    let f = service_facts(Some(PLIST), Path::new("/h"));
    assert_eq!(f.mode, Mode::Service);
    assert!(f.installed);
    assert_eq!(f.port as u64, e["plist"]["port"].as_u64().unwrap());
    assert_eq!(f.log, PathBuf::from(e["plist"]["log"].as_str().unwrap()));
    assert_eq!(
        f.err_log,
        PathBuf::from(e["plist"]["errLog"].as_str().unwrap())
    );
    assert_eq!(
        f.plist,
        PathBuf::from("/h/Library/LaunchAgents/com.gravit.face.plist")
    );
    assert_eq!(
        service_facts(Some(PLIST_PORT), Path::new("/h")).port as u64,
        e["plistWithPort"]["port"].as_u64().unwrap()
    );
}

#[test]
fn no_plist_is_not_installed_with_the_defaults() {
    let f = service_facts(None, Path::new("/h"));
    assert!(!f.installed);
    assert_eq!(f.port, 3090);
    assert_eq!(f.log, PathBuf::from("/h/.dsh/face/service/face.log"));
    assert_eq!(
        f.err_log,
        PathBuf::from("/h/.dsh/face/service/face.err.log")
    );
}

#[test]
fn a_plist_that_is_not_ours_is_installed_with_the_defaults() {
    for text in [
        "",
        "not a plist",
        "bplist00\u{0}\u{1}",
        "<plist><dict><key>EnvironmentVariables</key><string>x</string></dict></plist>",
    ] {
        let f = service_facts(Some(text), Path::new("/h"));
        assert!(f.installed, "{text:?}");
        assert_eq!(f.port, 3090, "{text:?}");
        assert_eq!(
            f.log,
            PathBuf::from("/h/.dsh/face/service/face.log"),
            "{text:?}"
        );
    }
}

#[test]
fn a_bad_port_or_a_relative_home_falls_back() {
    let with = |port: &str, home: &str| {
        PLIST_PORT
            .replace("<string>3555</string>", &format!("<string>{port}</string>"))
            .replace(
                "<key>DSH_HOME</key><string>/h/.dsh</string>",
                &format!("<key>DSH_HOME</key><string>{home}</string>"),
            )
            .replace(
                "<key>StandardOutPath</key><string>/h/.dsh/face/service/face.log</string>",
                "",
            )
    };
    for port in ["0", "abc", "70000", ""] {
        assert_eq!(
            service_facts(Some(&with(port, "/h/.dsh")), Path::new("/h")).port,
            3090,
            "{port:?}"
        );
    }
    // no StandardOutPath and a relative DSH_HOME: the log is under ~/.dsh
    assert_eq!(
        service_facts(Some(&with("3555", "relative/home")), Path::new("/h")).log,
        PathBuf::from("/h/.dsh/face/service/face.log")
    );
    // no StandardOutPath and an absolute DSH_HOME: the log is under it
    assert_eq!(
        service_facts(Some(&with("3555", "/elsewhere")), Path::new("/h")).log,
        PathBuf::from("/elsewhere/face/service/face.log")
    );
}

#[test]
fn drill_mode_needs_all_three() {
    let env = |pairs: &'static [(&'static str, &'static str)]| {
        move |k: &str| {
            pairs
                .iter()
                .find(|(n, _)| *n == k)
                .map(|(_, v)| v.to_string())
        }
    };
    assert_eq!(drill_facts(&env(&[])), Ok(None));
    let all = env(&[
        ("GRAVIT_DESKTOP_DRILL_PORT", "39418"),
        ("GRAVIT_DESKTOP_DRILL_LOG", "/d/face.log"),
        ("GRAVIT_DESKTOP_DRILL_DOWNLOADS", "/d/downloads"),
    ]);
    let f = drill_facts(&all).unwrap().unwrap();
    assert_eq!(
        f.mode,
        Mode::Drill {
            downloads: PathBuf::from("/d/downloads")
        }
    );
    assert!(!f.installed);
    assert_eq!(
        (f.port, f.log.clone()),
        (39418, PathBuf::from("/d/face.log"))
    );
    assert!(drill_facts(&env(&[("GRAVIT_DESKTOP_DRILL_PORT", "39418")])).is_err());
    assert!(drill_facts(&env(&[
        ("GRAVIT_DESKTOP_DRILL_PORT", "x"),
        ("GRAVIT_DESKTOP_DRILL_LOG", "/d/face.log"),
        ("GRAVIT_DESKTOP_DRILL_DOWNLOADS", "/d/downloads")
    ]))
    .is_err());
    assert!(drill_facts(&env(&[
        ("GRAVIT_DESKTOP_DRILL_PORT", "39418"),
        ("GRAVIT_DESKTOP_DRILL_LOG", "relative.log"),
        ("GRAVIT_DESKTOP_DRILL_DOWNLOADS", "/d/downloads")
    ]))
    .is_err());
}

const DRILL_ID: &str = "com.gravit.desktop.drill";
const PRODUCT_ID: &str = "com.gravit.desktop";

fn vars(pairs: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
    move |k: &str| {
        pairs
            .iter()
            .find(|(n, _)| *n == k)
            .map(|(_, v)| v.to_string())
    }
}

const ALL_THREE: &[(&str, &str)] = &[
    ("GRAVIT_DESKTOP_DRILL_PORT", "39418"),
    ("GRAVIT_DESKTOP_DRILL_LOG", "/d/face.log"),
    ("GRAVIT_DESKTOP_DRILL_DOWNLOADS", "/d/downloads"),
];

#[test]
fn the_drill_build_runs_only_in_drill_mode_and_the_product_never() {
    // the drill build with its three variables: drill mode
    let f = launch_facts(DRILL_ID, &vars(ALL_THREE)).unwrap().unwrap();
    assert_eq!(f.port, 39418);
    assert!(matches!(f.mode, Mode::Drill { .. }));
    // the drill build without them: refused, never the plist
    let words = launch_facts(DRILL_ID, &vars(&[])).unwrap_err();
    assert!(!words.contains('/'), "{words}");
    // the product without them: the installed service
    assert_eq!(launch_facts(PRODUCT_ID, &vars(&[])), Ok(None));
    // the product with them: refused, never drill mode
    let words = launch_facts(PRODUCT_ID, &vars(ALL_THREE)).unwrap_err();
    assert!(!words.contains('/'), "{words}");
    assert!(launch_facts(PRODUCT_ID, &vars(&[("GRAVIT_DESKTOP_DRILL_PORT", "39418")])).is_err());
    // the drill build with a mistyped variable: refused
    assert!(launch_facts(
        DRILL_ID,
        &vars(&[
            ("GRAVIT_DESKTOP_DRIL_PORT", "39418"),
            ("GRAVIT_DESKTOP_DRILL_LOG", "/d/face.log"),
            ("GRAVIT_DESKTOP_DRILL_DOWNLOADS", "/d/downloads"),
        ])
    )
    .is_err());
    // the drill build with one of the three missing: refused
    assert!(launch_facts(
        DRILL_ID,
        &vars(&[
            ("GRAVIT_DESKTOP_DRILL_PORT", "39418"),
            ("GRAVIT_DESKTOP_DRILL_LOG", "/d/face.log"),
        ])
    )
    .is_err());
}
