use gravit_desktop_core::entry::Why;
use gravit_desktop_core::facts::*;
use gravit_desktop_core::launchd::Job;
use gravit_desktop_core::report::*;
use std::path::Path;

const PLIST: &str = include_str!("fixtures/face.plist");
const PLIST_PORT: &str = include_str!("fixtures/face-port.plist");
const JOBS: [Job; 4] = [Job::NotInstalled, Job::NotLoaded, Job::Loaded, Job::Running];

fn service() -> Facts {
    service_facts(Some(PLIST.as_bytes()), Path::new("/h"))
}

/// The service on a port of its own (3555).
fn moved() -> Facts {
    service_facts(Some(PLIST_PORT.as_bytes()), Path::new("/h"))
}

fn drill() -> Facts {
    let env = |name: &str| match name {
        "GRAVIT_DESKTOP_DRILL_PORT" => Some("39418".to_string()),
        "GRAVIT_DESKTOP_DRILL_LOG" => Some("/h/.dsh/drill/face.log".to_string()),
        "GRAVIT_DESKTOP_DRILL_DOWNLOADS" => Some("/h/.dsh/drill/downloads".to_string()),
        _ => None,
    };
    drill_facts(&env).unwrap().unwrap()
}

#[test]
fn three_rows_named_with_their_addresses() {
    for (facts, face) in [
        (service(), "127.0.0.1:3090"),
        (moved(), "127.0.0.1:3555"),
        (drill(), "127.0.0.1:39418"),
    ] {
        let r = report(&facts, true, false, true, Job::Running, Why::NoLink);
        assert_eq!(r.face.name, "face");
        assert_eq!(r.face.address, face);
        assert!(r.face.answers);
        assert_eq!(r.account.name, "Account");
        assert_eq!(r.account.address, "127.0.0.1:4820");
        assert!(!r.account.answers);
        assert_eq!(r.market.name, "Market");
        assert_eq!(r.market.address, "127.0.0.1:4821");
        assert!(r.market.answers);
        assert_eq!(r.job, Job::Running);
        assert_eq!(r.why, Why::NoLink);
    }
    assert!(
        !report(
            &service(),
            false,
            false,
            false,
            Job::Loaded,
            Why::NotAnswering
        )
        .drill
    );
    assert!(
        report(
            &drill(),
            false,
            false,
            false,
            Job::Loaded,
            Why::NotAnswering
        )
        .drill
    );
}

#[test]
fn a_face_that_does_not_answer_is_said_not_answering_whatever_was_said_before() {
    for facts in [service(), moved(), drill()] {
        for why in [Why::NotAnswering, Why::NoLink, Why::Refused] {
            for job in JOBS {
                assert_eq!(
                    report(&facts, false, true, true, job, why).why,
                    Why::NotAnswering,
                    "{why:?} {job:?}"
                );
                assert_eq!(
                    report(&facts, true, true, true, job, why).why,
                    why,
                    "{why:?} {job:?}"
                );
            }
        }
    }
}

#[test]
fn when_start_is_offered() {
    let s = service();
    let down = |job| report(&s, false, true, true, job, Why::NotAnswering).can_start;
    assert!(down(Job::NotLoaded));
    assert!(down(Job::Loaded));
    assert!(!down(Job::Running));
    assert!(!down(Job::NotInstalled));
    for job in JOBS {
        assert!(
            !report(&s, true, true, true, job, Why::NoLink).can_start,
            "{job:?}"
        );
    }
    let not_installed = service_facts(None, Path::new("/h"));
    for job in JOBS {
        assert!(
            !report(&not_installed, false, true, true, job, Why::NotAnswering).can_start,
            "{job:?}"
        );
    }
    let d = drill();
    for face in [false, true] {
        for job in JOBS {
            assert!(
                !report(&d, face, true, true, job, Why::NotAnswering).can_start,
                "{face} {job:?}"
            );
        }
    }
}

#[test]
fn the_error_log_by_name_alone() {
    let r = report(
        &service(),
        false,
        false,
        false,
        Job::Loaded,
        Why::NotAnswering,
    );
    assert_eq!(r.err_log_name, "face.err.log");
}

#[test]
fn the_json_carries_no_token_and_no_path() {
    let mut reports = Vec::new();
    for facts in [service(), moved(), drill()] {
        for job in JOBS {
            for why in [Why::NotAnswering, Why::NoLink, Why::Refused] {
                for face in [false, true] {
                    reports.push(report(&facts, face, true, false, job, why));
                }
            }
        }
    }
    for r in &reports {
        let json = serde_json::to_string(r).unwrap();
        assert!(!json.contains("token="), "{json}");
        assert!(!json.contains("/h/.dsh"), "{json}");
    }
    let r = report(
        &service(),
        false,
        false,
        false,
        Job::Loaded,
        Why::NotAnswering,
    );
    let value = serde_json::to_value(&r).unwrap();
    assert_eq!(value["canStart"], serde_json::json!(true));
    assert_eq!(value["errLogName"], serde_json::json!("face.err.log"));
    assert_eq!(value["why"], serde_json::json!("not-answering"));
    for (why, word) in [(Why::NoLink, "no-link"), (Why::Refused, "refused")] {
        let value =
            serde_json::to_value(report(&moved(), true, false, false, Job::Running, why)).unwrap();
        assert_eq!(value["why"], serde_json::json!(word));
        assert_eq!(
            value["face"]["address"],
            serde_json::json!("127.0.0.1:3555")
        );
    }
}
