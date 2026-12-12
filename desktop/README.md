# desktop/ — gravit for Mac

gravit-desktop: gravit's Mac app, a Tauri 2 shell whose window is the face's own page at
`http://127.0.0.1:<port>/`, signed in without a pasted token URL. It serves nothing, holds no
secret and ends nothing: the face, the Account, the Market and the desk run as the LaunchAgents
run them, whether the app is open or not. Version `0.1.0`, identifier `com.gravit.desktop`, macOS
13.3 or later; only macOS 27 has been drilled.

This is step 1 of three, the window. Step 2 is a menu bar item and the desk's alerts as Mac
notifications; step 3 is the app handed to others — the services inside the package, a first-run
setup, signing and notarization, updates, Windows. Neither is built.

| Where | What |
|---|---|
| `core/` | crate `gravit-desktop-core`: every decision as plain Rust, no Tauri — the service's facts, the sign-in link, the entry, the fence, the start plan, the probe, what the status page is told. Its tests run anywhere. |
| `src-tauri/` | crate `gravit-desktop`: the windows, the menu, the commands; `tauri.conf.json`, `tauri.drill.conf.json`, the one capability, the icons. |
| `ui/` | the status page: plain HTML, one stylesheet, one script, its English and Chinese words. |
| `drill/` | the stand-in face and the scripted drill (Node, no dependency); its output in `drill/out/`, ignored. |

```bash
# desktop/
npm ci                      # once: the Tauri CLI, pinned
npm test                    # the core crate's tests
npm run check               # cargo fmt --check; clippy on core and on the app, warnings as errors; cargo check
npm run drill               # on a Mac: builds the drill app and runs the scripted drill
npm run build               # the operator's app (below)
```

CI runs core's format, clippy and tests on Ubuntu, among them `core/tests/boundary.rs`, which reads
the app crate's capability, configuration, `tauri` dependency, declared commands and sources as
files; the app itself is built and drilled on a Mac only.

## What it does when opened

The app has two windows. `main` holds the face's page and nothing else. `status` holds the app's
own small page and exists only while there is something to say.

An entry is tried at launch, by the status page every 2 seconds for as long as its window exists,
shown or hidden, by its Try again and by View › Reload (⌘R):

1. It asks the face `GET /data/desk/status` (1.5 s); any HTTP answer means the face answers.
2. No answer: the status window.
3. An answer: it reads the face's stdout log from the end for the last sign-in link. Only a link to
   `http://127.0.0.1:<the face's port>/` with a non-empty `token` counts; any other last link is
   no link, so a line in a log cannot send the window anywhere else.
4. With a link, `main` is made on the link itself, or, when it exists, sent to the link with its
   current `#/…` screen kept. The landing is decided when the page commits — its address final,
   after the face's `303` — not when it finishes, so a stylesheet the page asks of another host
   never holds it up.
5. The page commits on the face without the token: signed in. `main` shows and the status window
   goes.
6. The page commits with the token still in the address: the face refused the link. `main` goes;
   the status window says so and offers Try again. The 2-second poll does not try that link again
   until the log's last link is another one; Try again does.
7. No commit within 10 seconds — the face did not answer the page — counts as no answer. A face
   that answers with no link in its log (the log rotated, or the face was not started by the
   service) is said so, naming `npm run service -- restart` in `face/`, which prints a new one.

At launch nothing is shown before the first probe: `main` when the face answers with a link, the
status window otherwise. While `main` shows, the app does nothing: a face that restarts is the
page's to reconnect to, as in a browser, and its 30-day cookie outlives the restart. ⌘R with the
face down brings the status window forward and leaves `main` as it is; when the face answers, the
poll reloads `main` on the same screen.

What the poll leads to never takes you away from another app: an entry the poll started shows its
window without bringing it to the front or activating gravit. Your own acts — launching, Try
again, View › Reload, a click on the Dock icon — do bring it to the front.

**The status window** (640 × 440, fixed). Three rows — the face, the Account (`127.0.0.1:4820`) and
the Market (`127.0.0.1:4821`) — each `answering` or `not answering`, by a word and a shape as well
as a colour. Under them, while the face does not answer, what launchd says of it: not installed
(with `npm run service -- install` in `face/`); installed and stopped; loaded and not running;
running and not answering yet.

- **Start gravit** is offered when the face's plist exists, launchd is not running its job and
  nothing answers on its port, all checked again at the press. It does what
  `npm run service -- start` does: `launchctl kickstart` for a loaded job, `launchctl enable` then
  `launchctl bootstrap` for one launchd lacks. It never restarts, stops or uninstalls anything, and
  never touches the Account's or the Market's job. launchd may take up to 30 seconds; the poll
  enters the page once the face answers.
- **Show the log** appears once the job has been running without an answer for 30 seconds. It
  reveals `face.err.log` in the Finder; the app itself shows no log text, because the stdout log
  holds the sign-in link.

The status page follows the system's light or dark appearance in the face's colours, uses the
system's serif, asks the network for nothing, and speaks Chinese on a Chinese system, English
otherwise.

**The windows.** Both have a real title strip, its title hidden, in the page's ground colour —
`#f3f6f7` in light, `#0b151b` in dark — that follows the system's appearance as it changes. `main`
opens at 1280 × 800 and is never smaller than 760 × 520; its size, place, maximized and full screen
states are remembered across launches, whether it was showing is not, and the status window is not
remembered at all. The red light and ⌘W hide a window and the page stays loaded; a click on the
Dock icon shows `main`, or the status window when there is no `main` yet; while an entry's load is
under way it does nothing, since the entry's own outcome shows a window within seconds. ⌘Q quits
the app. Neither ends the face or anything else. The menu is the system's standard one — About,
Hide, Quit, Edit, Window — with View › Reload added. A file dropped on the page reaches the page.

## What it reads, runs and writes

- Reads: the face's LaunchAgent plist (`~/Library/LaunchAgents/com.gravit.face.plist`: the port,
  `FACE_PORT` or 3090; the logs, `StandardOutPath` and `StandardErrorPath`, else
  `$DSH_HOME/face/service/face.log` and `face.err.log`), at launch and at every entry; the face's
  stdout log, for its last sign-in link alone; `launchctl print`'s answer for the face's label.
- Runs: `/bin/launchctl` with `print`, `enable`, `bootstrap` or `kickstart`, on the face's label
  only; `/usr/bin/open`, given one argument, for an outside link and to reveal a file in the Finder.
- Asks over HTTP: three loopback probes — the face's `/data/desk/status`, the Account's
  `/api/overview`, the Market's `/api/health` — each 1.5 s.
- Writes: `main`'s window state, the downloads the face's page starts, and the web engine's own
  store and keychain item under the app's identifier.

It reads no key file, no `.env` and no cookie, and shows, logs and stores no secret: the token is
read from the log and handed to one navigation. The page gets nothing from the app: the app's four
commands are granted to the `status` window alone, so every call from the face's origin is
refused, the app's and Tauri's own; the app adds no script to the page and evaluates nothing in
it. The release build has no web inspector. The App Sandbox is off (the app reads the plist and
the log and runs `launchctl`); the signature is ad hoc and nothing is notarized.

## What differs from a browser

No address bar, tabs, find in page, zoom keys or printing. A link out of the face — a cited page,
a source, a `mailto` — and a venue's sign-in open in the default browser; the app never makes a
second window. A venue's sign-in returns to the face's callback, which needs no cookie, so it
completes there and the page in the app learns it by its own poll. A download the face's own page
started is saved in the folder the engine suggests (normally `~/Downloads`) under the name the page
gave, without a prompt, never over an existing file (`statement (2).csv`), and revealed in the
Finder when it finishes; nothing else is downloaded. macOS may ask once whether gravit may use the
Downloads folder. The web inspector is absent. The engine is the Mac's WebKit:
where the page looks or behaves differently from Chrome, it differs here as in Safari.

## Building

Once: Xcode's command line tools; Rust by rustup (`rust-toolchain.toml` pins 1.98.1, which rustup
installs on first use); `npm ci` here. Then:

```bash
npm run build
```

The app is `target/release/bundle/macos/gravit.app` (release, ad-hoc signed). No script copies it
anywhere; to put it in Applications:

```bash
cp -R target/release/bundle/macos/gravit.app /Applications/
```

It opens on the installed service (`npm run service -- install` in `face/`). A face run by hand,
a face on a scratch home and the compose boxes are not what it serves. A change to the page needs
no rebuild: the page is the face's, loaded fresh.

## The key and a rebuild

The app's web engine is one more browser profile in the charter's sense (D18). On its first
Account screen the page makes its own key there and knocks at the Account, the screens say the
browser does not sign, and Get a code pairs it with the Account's own words and limits; Settings ›
Devices lists it as any device, and any signer removes it. The app takes no part.

The key is expected to live in the engine's store under `~/Library/WebKit/com.gravit.desktop`,
wrapped with a master key WebKit keeps in the login keychain for this app, under the account
`com.apple.WebKit.WebCrypto.master+com.gravit.desktop`. Both follow the pattern measured on
2026-12-12 for a probe's own identifier; neither has been seen for this app. Two consequences:

- Deleting that folder or that keychain item loses the key. The device stays listed until a signer
  removes it.
- **A rebuilt app is a new binary.** Expected, and not measured: the first time a rebuilt app
  reads the stored key, macOS asks for the login keychain's password. Always Allow keeps the
  pairing. Deny leaves the page without its key, and it makes a new one, unpaired. The app is
  rebuilt rarely, and a stable signing identity, which ends the question, comes with step 3.

## The drill build and `npm run drill`

`npm run build:drill` builds the same code as another app — `gravit-drill`, identifier
`com.gravit.desktop.drill`, the debug profile, at `target/debug/bundle/macos/gravit-drill.app` —
with its own store and its own keychain item. `npm run drill` builds it and runs
`drill/drill.mjs`, which starts it against a stand-in face on port 39418 (`drill/standin.mjs`,
which answers a sign-in as the harness does; its page tries every way out of the window and
reports each). It judges the app's trace, the stand-in's records and the drill's downloads folder,
and prints one line per check:

1. Nothing listens: the status window, not answering.
2. A stand-in that never answers the page: the entry, then the 10-second timeout and the status
   window again.
3. A wrong link: refused, the status window says so, and the poll leaves it alone for 6 seconds.
4. The log's link changes: the entry by itself, signed in in one hop with the cookie on the
   request after the `303`, `main` shown, the status window gone.
5. From the face's origin: the four commands and a plugin's refused in the access control's own
   words (any other rejection fails the check), `about:blank` and an outside address as new
   windows answered `null`.
6. Every way out traced where the fence sends it — outside links and a `mailto` to the browser —
   and none opened.
7. Two downloads in the drill's folder, the second beside the first.
8. No token in anything the app wrote.

The window is drilled by a script rather than unit-tested because macOS has no WebDriver for it. It
shows the drill app's windows on the screen for about a minute and needs no one at the keyboard;
run it once, not in a loop. Interrupted (^C), it ends the drill app and closes the stand-in before
it exits. Its files are left in `drill/out/` (the app's stderr and stdout, the stand-in's records,
the log and the downloads).

The build decides its mode from its own identifier. The drill build (`….drill`) runs only in drill
mode: it refuses to start, and reads no plist, unless all three of `GRAVIT_DESKTOP_DRILL_PORT`,
`GRAVIT_DESKTOP_DRILL_LOG` (the log to read, absolute) and `GRAVIT_DESKTOP_DRILL_DOWNLOADS` (where
downloads go, absolute) are set and valid, so a double-click on it or a mistyped variable never
opens the installed service. The operator's build never runs in drill mode: it refuses to start
while `GRAVIT_DESKTOP_DRILL_PORT` is set. In drill mode the plist is not read, `launchctl` is never
run, Start is not offered, the Account and the Market are not probed (their rows say not answering)
and no launchd line is shown, an outside address or a reveal is traced rather than opened, the
status page is marked "drill build", and every decision is one `trace` line on stderr that never
holds a token.

An agent runs the drill build, against its stand-in, and nothing else: never `npm run build`'s
app, `tauri dev` or a drill pointed at the installed service. The real page makes a key and knocks
at the Account by itself, so everything on the real page and the real service is the operator's
drill.

## The operator's drill

With the built app in `/Applications` and the installed service running. Each step names what is
expected.

1. Look at the face's window and the Dock icon in light and in dark (System Settings ›
   Appearance): the title strip is the page's ground colour with the three lights on it; the Dock
   icon is the cyan open G on the dark ground. (The status window's look is step 15's.)
2. Open the app: the face's page, signed in, with no token URL pasted.
3. On the Account screen, press Get a code, then `npm run account:service -- code` in `account/`
   shows the code the Account made for this waiting browser; type it on the page: the app pairs.
4. One signed act of your choosing on a paper venue: it goes through.
5. Settings › Devices: the app is listed as a device.
6. Quit (⌘Q) and open the app again: still paired.
7. The red light: the window hides and the app stays in the Dock; a click on the Dock icon: the
   window is back; ⌘Q: the app quits and the face still answers (open it in a browser).
8. ⌘R on a screen other than the first: the page reloads on the same screen.
9. Resize and move the window, quit, open again: the same size and place.
10. Full screen (the green light, or ⌃⌘F), quit, open again: the window opens in full screen. In
    full screen, the red light and ⌘W hide the window and a click on the Dock icon brings it back.
11. Click an outside link (a cited page or a source): it opens in the default browser, and the
    window stays where it was.
12. Drop a file on the composer and paste an image into it: both reach the composer.
13. The page's four keys — ⌥⌘N, ⌥⌘K, ⌥⌘, and ⌘/ — do what they do in a browser.
14. Account › the statement, exported: `statement.csv` lands in `~/Downloads` and is shown in the
    Finder.
15. `npm run service -- stop` in `face/`, then ⌘R in the app: the status window comes forward, the
    face not answering, installed and stopped, with Start gravit. Look at it in light and in dark:
    the title strip and the page in the face's colours; no empty band under the title strip, and
    the page fits its window. Press Start gravit: within about 30 seconds the face answers and the
    window enters the page by itself, on the screen it was on.
16. If the status window shows a Start error, it fits the window too, and goes once the face
    answers.
17. If you connect a venue from the app: its sign-in opens in the default browser, and the sheet
    in the app completes.
18. After a rebuild (`npm run build` and the `cp -R` line), open the app: macOS is expected to ask
    for the login keychain's password once; answer Always Allow. If it does not ask, note that —
    it is not a failure. What to see is that the app is still paired.
19. A week later: still paired.

## Limits

- The Account's and the Market's rows assume the default ports, 4820 and 4821. An operator who
  moved them (`FACE_ACCOUNT_URL`, `FACE_MARKET_URL` in the harness home's `.env`) sees those two
  rows wrong: the app does not read that file.
- A theme forced in the page's Settings against the system's leaves `main`'s title strip in the
  other shade: the app follows the system's appearance and cannot see the page's without touching
  the page.
- No find in page, zoom keys, tabs or printing.
- A frame from another origin inside the face's page would be cancelled and opened in the browser:
  the fence covers subframes. The page has none today.
- When the face answers but its page does not come within 10 seconds, the status window says "not
  running" beside a face row that says answering, and tries again by itself.
- View › Reload with a good cookie but no sign-in link in the log shows the status window (no
  link) instead of reloading the page.
