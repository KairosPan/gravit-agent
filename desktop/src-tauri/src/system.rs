//! The only file that touches the system: the environment, the plist on disk, launchctl, `open` and the probes.
//! It decides nothing; `core` does.

use crate::shell::Shell;
use gravit_desktop_core::entry::PROBE_TIMEOUT;
use gravit_desktop_core::facts::{
    drill_facts, launch_facts, plist_path, service_facts, Facts, Mode, ACCOUNT_PORT,
    ACCOUNT_PROBE_PATH, FACE_PROBE_PATH, MARKET_PORT, MARKET_PROBE_PATH,
};
use gravit_desktop_core::probe::answers;
use gravit_desktop_core::signin::redact;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use tauri::Url;

/// `$HOME`.
pub fn home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_default()
}

/// The user's id.
pub fn uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail.
    unsafe { libc::getuid() }
}

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok()
}

/// The facts for the build with this identifier (`core`'s `launch_facts`): the drill's from its variables, or
/// the installed service's from its plist; `Err` when this build must not start. The plist is never read in
/// drill mode.
pub fn facts_now(identifier: &str) -> Result<Facts, String> {
    if let Some(facts) = launch_facts(identifier, &env)? {
        return Ok(facts);
    }
    let home = home_dir();
    // Bytes, XML or binary. Not found: not installed. Any other error (no permission, a directory): installed,
    // with the defaults; it never ends the app.
    match std::fs::read(plist_path(&home)) {
        Ok(bytes) => Ok(service_facts(Some(&bytes), &home)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(service_facts(None, &home)),
        Err(_) => Ok(service_facts(Some(&[]), &home)),
    }
}

/// `/bin/launchctl <args>`: whether it succeeded, and its stdout and stderr together. Refused, without running
/// anything, whenever the drill's variables are set.
pub fn launchctl(args: &[String]) -> (bool, String) {
    if drill_facts(&env) != Ok(None) {
        return (false, "launchctl is not run in drill mode".to_string());
    }
    match Command::new("/bin/launchctl").args(args).output() {
        Ok(out) => {
            let mut words = String::from_utf8_lossy(&out.stdout).into_owned();
            words.push_str(&String::from_utf8_lossy(&out.stderr));
            (out.status.success(), words)
        }
        Err(e) => (false, format!("/bin/launchctl: {e}")),
    }
}

/// `/usr/bin/open <url>`: the default browser or mail app. In drill mode, a trace line instead.
pub fn open_url(shell: &Shell, url: &Url) {
    if shell.drill() {
        shell.trace(&format!("open {}", redact(url)));
        return;
    }
    run_open(&[url.as_str()]);
}

/// `/usr/bin/open -R <path>`: the file shown in the Finder. In drill mode, a trace line instead.
pub fn reveal(shell: &Shell, path: &Path) {
    if shell.drill() {
        shell.trace(&format!("reveal {}", path.display()));
        return;
    }
    let path = path.to_string_lossy();
    run_open(&["-R", &path]);
}

/// `/usr/bin/open` with these arguments, each one argument, never through a shell; not waited for.
fn run_open(args: &[&str]) {
    if let Err(e) = Command::new("/usr/bin/open").args(args).spawn() {
        eprintln!("gravit: /usr/bin/open failed: {e}");
    }
}

/// Whether the face, the Account and the Market answer, probed at once on three threads. In drill mode only the
/// drill's port is probed: the Account and the Market are the operator's, never asked, and reported as not
/// answering.
pub fn probe_all(facts: &Facts) -> (bool, bool, bool) {
    if matches!(facts.mode, Mode::Drill { .. }) {
        return (
            answers(facts.port, FACE_PROBE_PATH, PROBE_TIMEOUT),
            false,
            false,
        );
    }
    thread::scope(|scope| {
        let face = scope.spawn(|| answers(facts.port, FACE_PROBE_PATH, PROBE_TIMEOUT));
        let account = scope.spawn(|| answers(ACCOUNT_PORT, ACCOUNT_PROBE_PATH, PROBE_TIMEOUT));
        let market = scope.spawn(|| answers(MARKET_PORT, MARKET_PROBE_PATH, PROBE_TIMEOUT));
        (
            face.join().unwrap_or(false),
            account.join().unwrap_or(false),
            market.join().unwrap_or(false),
        )
    })
}
