//! The sign-in link: the face prints `http://127.0.0.1:<port>/?token=…` in its log; the app finds the last one,
//! takes it only when it is the face's own, and never traces or reports the token.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::{self, Read, Seek, SeekFrom};
use std::net::Ipv4Addr;
use url::{form_urlencoded, Host, Position, Url};

/// How much of the log is read at a time, from the end towards the start.
pub const CHUNK: u64 = 64 * 1024;

const TOKEN: &str = "token";
const TOKEN_MARK: &str = "?token=";

/// The first `http://…?token=…` or `https://…?token=…` in the line, as the face's own script finds it
/// (`/https?:\/\/\S+\?token=\S+/`): a run of non-space characters. `None` when the line holds none.
pub fn link_text(line: &str) -> Option<&str> {
    line.match_indices("http").find_map(|(start, _)| {
        let rest = &line[start..];
        let scheme = if rest.starts_with("https://") {
            "https://"
        } else if rest.starts_with("http://") {
            "http://"
        } else {
            return None;
        };
        let run_end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let run = &rest[..run_end];
        // `\S+` before the mark: at least one character after the scheme.
        let first = run[scheme.len()..].chars().next()?;
        let from = scheme.len() + first.len_utf8();
        let mark = from + run[from..].find(TOKEN_MARK)?;
        // `\S+` after the mark: at least one character of token.
        (mark + TOKEN_MARK.len() < run.len()).then_some(run)
    })
}

/// The link when it is the face's on `port`: scheme http, host 127.0.0.1, that port, path "/", one non-empty `token`.
pub fn face_link(text: &str, port: u16) -> Option<Url> {
    let url = Url::parse(text).ok()?;
    let ours = url.scheme() == "http"
        && url.username().is_empty()
        && url.password().is_none()
        && url.host() == Some(Host::Ipv4(Ipv4Addr::LOCALHOST))
        && url.port_or_known_default() == Some(port)
        && url.path() == "/";
    if !ours {
        return None;
    }
    let mut pairs = url.query_pairs();
    match (pairs.next(), pairs.next()) {
        (Some((key, value)), None) if key == TOKEN && !value.is_empty() => Some(url),
        _ => None,
    }
}

/// Reads the log backwards in chunks. The last line that holds a link decides: `Some` when it is the face's, `None`
/// when it is not, or when no line holds one.
pub fn last_link<R: Read + Seek>(log: &mut R, port: u16) -> io::Result<Option<Url>> {
    // The length now: a log still being appended is read up to here, and what follows is the next read's.
    let mut pos = log.seek(SeekFrom::End(0))?;
    // The line that starts before `pos` and runs to the end of what was read already, in pieces, the last
    // one read first: kept apart rather than prepended, so a long line costs its length once, not per chunk.
    let mut tail: Vec<Vec<u8>> = Vec::new();
    while pos > 0 {
        let len = pos.min(CHUNK);
        pos -= len;
        log.seek(SeekFrom::Start(pos))?;
        let mut buf = vec![0u8; len as usize];
        log.read_exact(&mut buf)?;
        // Each newline closes the line after it, from the chunk's last to its first.
        let mut end = buf.len();
        while let Some(newline) = buf[..end].iter().rposition(|&b| b == b'\n') {
            let line = whole(&buf[newline + 1..end], &mut tail);
            if let Some(found) = decide(&line, port) {
                return Ok(found);
            }
            end = newline;
        }
        buf.truncate(end);
        tail.push(buf);
    }
    Ok(decide(&whole(&[], &mut tail), port).flatten())
}

/// The line that `head` begins and the pieces of `tail` (the last one read first) finish; `tail` is emptied.
fn whole(head: &[u8], tail: &mut Vec<Vec<u8>>) -> Vec<u8> {
    let mut line = head.to_vec();
    for piece in tail.drain(..).rev() {
        line.extend_from_slice(&piece);
    }
    line
}

/// `Some(decision)` when the line holds a link, `None` when it holds none.
fn decide(line: &[u8], port: u16) -> Option<Option<Url>> {
    let line = String::from_utf8_lossy(line);
    link_text(&line).map(|text| face_link(text, port))
}

/// `link` carrying `fragment` (no leading '#') when it is `Some` and not empty.
pub fn with_fragment(link: &Url, fragment: Option<&str>) -> Url {
    let mut link = link.clone();
    if let Some(fragment) = fragment.filter(|f| !f.is_empty()) {
        link.set_fragment(Some(fragment));
    }
    link
}

/// A number that changes when the link does, to remember a refused link without keeping it.
pub fn fingerprint(link: &Url) -> u64 {
    let mut hasher = DefaultHasher::new();
    link.as_str().hash(&mut hasher);
    hasher.finish()
}

/// A URL as it may be traced or reported: the value of every `token` parameter replaced by `<redacted>`.
pub fn redact(url: &Url) -> String {
    let Some(query) = url.query() else {
        return url.to_string();
    };
    let query = query
        .split('&')
        .map(|part| {
            let raw_key = part.split('=').next().unwrap_or("");
            let is_token = form_urlencoded::parse(part.as_bytes())
                .next()
                .is_some_and(|(key, _)| key == TOKEN);
            if is_token {
                format!("{raw_key}=<redacted>")
            } else {
                part.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("&");
    format!(
        "{}?{}{}",
        &url[..Position::AfterPath],
        query,
        &url[Position::AfterQuery..]
    )
}
