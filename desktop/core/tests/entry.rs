use gravit_desktop_core::{entry::*, signin::fingerprint};
use url::Url;
fn u(s: &str) -> Url {
    Url::parse(s).unwrap()
}

#[test]
fn every_state_of_an_entry() {
    let link = u("http://127.0.0.1:3090/?token=a");
    let other = u("http://127.0.0.1:3090/?token=b");
    for t in [
        Trigger::Launch,
        Trigger::Poll,
        Trigger::TryAgain,
        Trigger::Reload,
    ] {
        assert_eq!(
            decide(t, false, Some(&link), None),
            Step::Status(Why::NotAnswering),
            "{t:?}"
        );
        assert_eq!(
            decide(t, true, None, None),
            Step::Status(Why::NoLink),
            "{t:?}"
        );
        assert_eq!(
            decide(t, true, Some(&link), None),
            Step::Enter(link.clone()),
            "{t:?}"
        );
        assert_eq!(
            decide(t, true, Some(&other), Some(fingerprint(&link))),
            Step::Enter(other.clone()),
            "{t:?}"
        );
    }
    let refused = Some(fingerprint(&link));
    assert_eq!(
        decide(Trigger::Poll, true, Some(&link), refused),
        Step::Status(Why::Refused)
    );
    for t in [Trigger::Launch, Trigger::TryAgain, Trigger::Reload] {
        assert_eq!(
            decide(t, true, Some(&link), refused),
            Step::Enter(link.clone()),
            "{t:?}"
        );
    }
}

#[test]
fn how_a_load_ended() {
    assert_eq!(
        landing(&u("http://127.0.0.1:3090/"), 3090),
        Landing::SignedIn
    );
    assert_eq!(
        landing(&u("http://127.0.0.1:3090/#/desk"), 3090),
        Landing::SignedIn
    );
    assert_eq!(
        landing(&u("http://127.0.0.1:3090/?token=t#/desk"), 3090),
        Landing::Refused
    );
    assert_eq!(
        landing(&u("http://127.0.0.1:3091/"), 3090),
        Landing::Elsewhere
    );
    assert_eq!(
        landing(&u("https://example.com/"), 3090),
        Landing::Elsewhere
    );
    assert_eq!(
        (
            PROBE_TIMEOUT.as_millis(),
            POLL.as_secs(),
            LOAD_TIMEOUT.as_secs()
        ),
        (1500, 2, 10)
    );
}
