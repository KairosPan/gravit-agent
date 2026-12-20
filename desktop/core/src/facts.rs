//! The service's facts: where the face listens and logs, read from the LaunchAgent plist the face's
//! own service script writes, or, in drill mode, from three environment variables.

use std::io::Cursor;
use std::path::{Path, PathBuf};

pub const FACE_LABEL: &str = "com.gravit.face";
pub const DEFAULT_FACE_PORT: u16 = 3090;
pub const ACCOUNT_PORT: u16 = 4820;
pub const MARKET_PORT: u16 = 4821;
pub const FACE_PROBE_PATH: &str = "/data/desk/status";
pub const ACCOUNT_PROBE_PATH: &str = "/api/overview";
pub const MARKET_PROBE_PATH: &str = "/api/health";

const DRILL_PORT: &str = "GRAVIT_DESKTOP_DRILL_PORT";
const DRILL_LOG: &str = "GRAVIT_DESKTOP_DRILL_LOG";
const DRILL_DOWNLOADS: &str = "GRAVIT_DESKTOP_DRILL_DOWNLOADS";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mode {
    Service,
    Drill { downloads: PathBuf },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Facts {
    pub mode: Mode,
    pub installed: bool,
    pub port: u16,
    pub plist: PathBuf,
    pub log: PathBuf,
    pub err_log: PathBuf,
}

/// `<home_dir>/Library/LaunchAgents/com.gravit.face.plist`
pub fn plist_path(home_dir: &Path) -> PathBuf {
    home_dir
        .join("Library/LaunchAgents")
        .join(format!("{FACE_LABEL}.plist"))
}

/// The installed service's facts. `plist_bytes` is the plist's contents, XML or binary, `None` when there is no
/// file; contents that are not a plist of the expected shape, or empty ones, are installed with the defaults.
pub fn service_facts(plist_bytes: Option<&[u8]>, home_dir: &Path) -> Facts {
    let root = plist_bytes.and_then(|bytes| plist::Value::from_reader(Cursor::new(bytes)).ok());
    let dict = root.as_ref().and_then(plist::Value::as_dictionary);
    let env = dict
        .and_then(|d| d.get("EnvironmentVariables"))
        .and_then(plist::Value::as_dictionary);
    let env_string = |key: &str| {
        env.and_then(|e| e.get(key))
            .and_then(plist::Value::as_string)
    };
    let path_at = |key: &str| {
        dict.and_then(|d| d.get(key))
            .and_then(plist::Value::as_string)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
    };

    let port = env_string("FACE_PORT")
        .and_then(|p| p.parse::<u16>().ok())
        .filter(|&p| p > 0)
        .unwrap_or(DEFAULT_FACE_PORT);
    let dsh_home = env_string("DSH_HOME")
        .map(PathBuf::from)
        .filter(|h| h.is_absolute())
        .unwrap_or_else(|| home_dir.join(".dsh"));
    let service_dir = dsh_home.join("face/service");

    Facts {
        mode: Mode::Service,
        installed: plist_bytes.is_some(),
        port,
        plist: plist_path(home_dir),
        log: path_at("StandardOutPath").unwrap_or_else(|| service_dir.join("face.log")),
        err_log: path_at("StandardErrorPath").unwrap_or_else(|| service_dir.join("face.err.log")),
    }
}

/// The identifier's ending that marks the drill build (`com.gravit.desktop.drill`).
pub const DRILL_SUFFIX: &str = ".drill";

/// The facts a build with this identifier starts on, decided before anything is read: `Ok(Some(facts))`, drill
/// mode; `Ok(None)`, the installed service, whose plist is read next; `Err(words)`, the build must not start.
/// The drill build runs only in drill mode: without all three drill variables it is refused, so it never reads
/// the plist. Any other build never runs in drill mode: with GRAVIT_DESKTOP_DRILL_PORT set it is refused. The
/// words name variables, never a path.
pub fn launch_facts(
    identifier: &str,
    env: &dyn Fn(&str) -> Option<String>,
) -> Result<Option<Facts>, String> {
    if identifier.ends_with(DRILL_SUFFIX) {
        match drill_facts(env)? {
            Some(facts) => Ok(Some(facts)),
            None => Err(format!(
                "the drill build runs only with {DRILL_PORT}, {DRILL_LOG} and {DRILL_DOWNLOADS} set"
            )),
        }
    } else if env(DRILL_PORT).is_some() {
        Err(format!(
            "this build never runs in drill mode: unset {DRILL_PORT}"
        ))
    } else {
        Ok(None)
    }
}

/// Drill mode: `Ok(None)` when GRAVIT_DESKTOP_DRILL_PORT is unset; `Err(words)` when it is set and it, or
/// GRAVIT_DESKTOP_DRILL_LOG, or GRAVIT_DESKTOP_DRILL_DOWNLOADS is missing, empty, not a port, or not absolute.
pub fn drill_facts(env: &dyn Fn(&str) -> Option<String>) -> Result<Option<Facts>, String> {
    let Some(port_text) = env(DRILL_PORT) else {
        return Ok(None);
    };
    let port = port_text
        .parse::<u16>()
        .ok()
        .filter(|&p| p > 0)
        .ok_or_else(|| format!("{DRILL_PORT} is not a port: {port_text:?}"))?;
    let absolute = |name: &str| -> Result<PathBuf, String> {
        let value = env(name)
            .filter(|v| !v.is_empty())
            .ok_or_else(|| format!("{name} is missing or empty"))?;
        let path = PathBuf::from(value);
        if path.is_absolute() {
            Ok(path)
        } else {
            Err(format!("{name} is not an absolute path"))
        }
    };
    let log = absolute(DRILL_LOG)?;
    let downloads = absolute(DRILL_DOWNLOADS)?;
    Ok(Some(Facts {
        mode: Mode::Drill { downloads },
        installed: false,
        port,
        plist: PathBuf::new(),
        err_log: log.clone(),
        log,
    }))
}
