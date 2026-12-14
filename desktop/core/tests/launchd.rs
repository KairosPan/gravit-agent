use gravit_desktop_core::launchd::*;
use std::path::Path;
const RUNNING: &str = "gui/501/com.gravit.face = {\n\tactive count = 1\n\tpath = /h/Library/LaunchAgents/com.gravit.face.plist\n\tstate = running\n\n\tpid = 16396\n}\n";
const STOPPED: &str =
    "gui/501/com.gravit.face = {\n\tstate = not running\n\tlast exit code = 0\n}\n";

#[test]
fn what_launchd_says() {
    assert_eq!(job(false, false, ""), Job::NotInstalled);
    assert_eq!(job(false, true, RUNNING), Job::NotInstalled);
    assert_eq!(
        job(
            true,
            false,
            "Could not find service \"com.gravit.face\" in domain for user gui: 501"
        ),
        Job::NotLoaded
    );
    assert_eq!(job(true, true, RUNNING), Job::Running);
    assert_eq!(job(true, true, STOPPED), Job::Loaded);
    assert_eq!(job(true, true, ""), Job::Loaded);
    assert_eq!(
        job(true, true, "\tstate = spawn scheduled\n\tstate = running\n"),
        Job::Loaded
    ); // the first state line decides
    assert_eq!(print_args(501), vec!["print", "gui/501/com.gravit.face"]);
}

#[test]
fn the_start_plan_is_start_jobs() {
    let plist = Path::new("/h/Library/LaunchAgents/com.gravit.face.plist");
    let none: Vec<Vec<String>> = vec![];
    assert_eq!(start_plan(Job::NotInstalled, false, 501, plist), none);
    assert_eq!(start_plan(Job::Running, false, 501, plist), none);
    assert_eq!(
        start_plan(Job::Loaded, false, 501, plist),
        vec![vec!["kickstart", "gui/501/com.gravit.face"]]
    );
    assert_eq!(
        start_plan(Job::NotLoaded, false, 501, plist),
        vec![
            vec!["enable", "gui/501/com.gravit.face"],
            vec![
                "bootstrap",
                "gui/501",
                "/h/Library/LaunchAgents/com.gravit.face.plist"
            ]
        ]
    );
    // something answers on the port: never a start, whatever launchd says
    for j in [Job::NotInstalled, Job::NotLoaded, Job::Loaded, Job::Running] {
        assert_eq!(start_plan(j, true, 501, plist), none, "{j:?}");
    }
    for plan in [
        start_plan(Job::Loaded, false, 501, plist),
        start_plan(Job::NotLoaded, false, 501, plist),
    ] {
        for call in plan {
            assert!(
                !call.iter().any(|a| a == "-k" || a == "bootout"),
                "{call:?}"
            );
        }
    }
    assert_eq!(
        serde_json::to_string(&Job::NotLoaded).unwrap(),
        "\"not-loaded\""
    );
}
