use gravit_desktop_core::signin::*;
use std::io::Cursor;
use url::Url;

const LOG: &str = include_str!("fixtures/face.log");
fn expected() -> String {
    serde_json::from_str::<serde_json::Value>(include_str!("fixtures/expect.json")).unwrap()["link"]
        .as_str()
        .unwrap()
        .to_string()
}

#[test]
fn the_fixture_log_gives_the_last_link() {
    let link = last_link(&mut Cursor::new(LOG.as_bytes()), 3090)
        .unwrap()
        .unwrap();
    assert_eq!(link.as_str(), expected());
}

#[test]
fn a_line_with_the_words_but_no_url_is_not_a_link() {
    assert_eq!(
        link_text("gravit-face: the ?token= is a per-process secret: it mints a 30-day cookie"),
        None
    );
    assert_eq!(
        link_text("gravit-face: http://127.0.0.1:3090/?token=abc (profile: face)"),
        Some("http://127.0.0.1:3090/?token=abc")
    );
    assert_eq!(
        link_text("x https://h/?token=1 y http://127.0.0.1:1/?token=2"),
        Some("https://h/?token=1")
    );
    assert_eq!(link_text("http://127.0.0.1:3090/?token="), None);
}

#[test]
fn only_the_faces_own_link_is_taken() {
    let ok = |t: &str| face_link(t, 3090).is_some();
    assert!(ok("http://127.0.0.1:3090/?token=abc"));
    for no in [
        "https://127.0.0.1:3090/?token=abc",
        "http://localhost:3090/?token=abc",
        "http://127.0.0.1:3091/?token=abc",
        "http://127.0.0.1:3090/x?token=abc",
        "http://evil.example/?token=abc",
        "http://127.0.0.1:3090/?token=",
        "http://127.0.0.1:3090/?token=a&token=b",
        "not a url?token=abc",
    ] {
        assert!(!ok(no), "{no}");
    }
}

#[test]
fn the_last_link_line_decides_even_when_it_is_not_ours() {
    let log = "a http://127.0.0.1:3090/?token=old x\nb http://evil.example/?token=new y\nnoise\n";
    assert_eq!(
        last_link(&mut Cursor::new(log.as_bytes()), 3090).unwrap(),
        None
    );
    assert_eq!(last_link(&mut Cursor::new(&b""[..]), 3090).unwrap(), None);
    assert_eq!(
        last_link(&mut Cursor::new(&b"no link here\n"[..]), 3090).unwrap(),
        None
    );
}

#[test]
fn an_untidy_log_is_still_read() {
    // megabytes after the link, a megabyte line, bytes that are not UTF-8, no final newline
    let mut log = Vec::new();
    log.extend_from_slice(b"gravit-face: http://127.0.0.1:3090/?token=first (profile: face)\n");
    log.extend(std::iter::repeat_n(b'x', 1_500_000));
    log.extend_from_slice(b"\n\xff\xfe broken \xc3\x28\n");
    log.extend_from_slice(b"gravit-face: http://127.0.0.1:3090/?token=second (profile: face)\n");
    for i in 0..60_000 {
        log.extend_from_slice(format!("desk: line {i}\n").as_bytes());
    }
    log.extend_from_slice(b"the last line has no newline");
    let link = last_link(&mut Cursor::new(&log[..]), 3090)
        .unwrap()
        .unwrap();
    assert_eq!(link.as_str(), "http://127.0.0.1:3090/?token=second");
}

#[test]
fn the_fragment_rides_and_the_token_never_shows() {
    let link = Url::parse("http://127.0.0.1:3090/?token=s3cr3t").unwrap();
    assert_eq!(
        with_fragment(&link, Some("/desk")).as_str(),
        "http://127.0.0.1:3090/?token=s3cr3t#/desk"
    );
    assert_eq!(with_fragment(&link, Some("")).as_str(), link.as_str());
    assert_eq!(with_fragment(&link, None).as_str(), link.as_str());
    assert_eq!(
        redact(&with_fragment(&link, Some("/desk"))),
        "http://127.0.0.1:3090/?token=<redacted>#/desk"
    );
    assert!(
        !redact(&Url::parse("http://127.0.0.1:3090/?a=1&token=s3cr3t&b=2").unwrap())
            .contains("s3cr3t")
    );
    assert_eq!(
        redact(&Url::parse("https://example.com/x?y=1").unwrap()),
        "https://example.com/x?y=1"
    );
    assert_ne!(
        fingerprint(&link),
        fingerprint(&Url::parse("http://127.0.0.1:3090/?token=other").unwrap())
    );
    assert_eq!(fingerprint(&link), fingerprint(&link.clone()));
}

#[test]
fn a_link_across_the_chunk_boundary_is_read_whole() {
    let line = b"gravit-face: http://127.0.0.1:3090/?token=across (profile: face)\n";
    let mut log = Vec::new();
    log.extend_from_slice(b"gravit-face: http://127.0.0.1:3090/?token=older (profile: face)\n");
    log.extend_from_slice(line);
    // After the link, enough lines that the first chunk read from the end begins halfway through it.
    let after = CHUNK as usize - line.len() / 2;
    let mut filler = Vec::new();
    while filler.len() < after {
        filler.extend_from_slice(b"desk: a line with no link\n");
    }
    filler.truncate(after - 1);
    filler.push(b'\n');
    log.extend_from_slice(&filler);
    let boundary = log.len() - CHUNK as usize;
    let start = log.len() - filler.len() - line.len();
    assert!(start < boundary && boundary < start + line.len());
    let link = last_link(&mut Cursor::new(&log[..]), 3090)
        .unwrap()
        .unwrap();
    assert_eq!(link.as_str(), "http://127.0.0.1:3090/?token=across");
}
