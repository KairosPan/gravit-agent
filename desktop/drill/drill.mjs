// The scripted drill: runs the drill build of the app against the stand-in and checks, from the app's trace, the
// stand-in's records and the downloads folder, that the entry, the sign-in and every way out of the page behave.
// Run by `npm run drill` after `npm run build:drill`. It shows real windows for about a minute.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './standin.mjs';

// The drill's own port: never the face's 3090, the Account's 4820 or the Market's 4821.
const PORT = 39418;
const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'out');
const downloads = join(out, 'downloads');
const log = join(out, 'face.log');
const macos = join(here, '..', 'target', 'debug', 'bundle', 'macos', 'gravit-drill.app', 'Contents', 'MacOS');
const linkLine = (token) => `gravit-face: http://127.0.0.1:${PORT}/?token=${token} (profile: face)\n`;
const SECRET_LINE =
  'gravit-face: the ?token= is a per-process secret: it mints a 30-day cookie for this host:port; ' +
  'later visits to the plain URL work\n';
const CSV = 'a,b\n1,2\n';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The app's stderr lines and when each came; its stdout, whole.
const lines = [];
const times = [];
let stdout = '';
let stderr = '';

/** The index of the first line at or after `from` that `test` accepts, waiting up to `ms`; -1 when none came. */
async function waitLine(test, from, ms) {
  const end = Date.now() + ms;
  for (;;) {
    for (let i = Math.max(from, 0); i < lines.length; i++) if (test(lines[i])) return i;
    if (Date.now() >= end) return -1;
    await sleep(100);
  }
}

/** The index of the first record at or after `from` that `test` accepts, waiting up to `ms`; -1 when none came. */
async function waitRecord(records, test, from, ms) {
  const end = Date.now() + ms;
  for (;;) {
    for (let i = from; i < records.length; i++) if (test(records[i])) return i;
    if (Date.now() >= end) return -1;
    await sleep(100);
  }
}

const is = (text) => (line) => line === text;
const starts = (text) => (line) => line.startsWith(text);

const results = [];
function report(n, ok, words) {
  results.push(ok);
  console.log(`drill: check ${n} ${ok ? 'ok' : 'FAILED'}: ${words}`);
}

async function checks(standinBox) {
  // 1. Nothing listens yet: the status window, not answering.
  const s1 = await waitLine(is('trace status why=not-answering'), 0, 10_000);
  report(1, s1 >= 0, 'nothing listens: trace status why=not-answering within 10 s');
  if (s1 < 0) return 1;

  // 2. A stand-in that takes the sign-in and never answers it: the entry, then a timeout.
  appendFileSync(log, linkLine('T-ONE'));
  const standin = await start({ port: PORT });
  standinBox.standin = standin;
  standin.setHang(true);
  standin.setToken('T-ONE');
  let mark = lines.length;
  const e2 = await waitLine(starts('trace enter create '), mark, 6_000);
  const deadline2 = Date.now() + 14_000;
  const t2 = e2 < 0 ? -1 : await waitLine(is('trace landed timeout -'), e2 + 1, 14_000);
  const n2 = t2 < 0 ? -1 : await waitLine(is('trace status why=not-answering'), t2 + 1, deadline2 - Date.now());
  report(2, e2 >= 0 && t2 >= 0 && n2 >= 0, `hang: enter create ${e2 >= 0}, then landed timeout ${t2 >= 0}, status why=not-answering ${n2 >= 0}`);
  if (n2 < 0) return 2;

  // 3. The stand-in answers again with another token: the log's link is refused, and the poll leaves it alone.
  standin.setHang(false);
  standin.setToken('T-TWO');
  mark = lines.length;
  const deadline3 = Date.now() + 25_000;
  const r3 = await waitLine(starts('trace landed refused '), mark, 25_000);
  const w3 = r3 < 0 ? -1 : await waitLine(is('trace status why=refused'), r3 + 1, deadline3 - Date.now());
  let quiet = false;
  if (w3 >= 0) {
    await sleep(Math.max(0, times[w3] + 6_000 - Date.now()));
    quiet = lines.slice(w3 + 1).every((line) => !line.startsWith('trace enter'));
  }
  report(3, r3 >= 0 && w3 >= 0 && quiet, `refused: landed refused ${r3 >= 0}, status why=refused ${w3 >= 0}, no entry for 6 s ${quiet}`);
  if (!quiet) return 3;

  // 4. The log's link changes: the entry by itself, signed in in one hop, the cookie on the request after the 303.
  const recordMark = standin.records.length;
  appendFileSync(log, linkLine('T-TWO') + SECRET_LINE);
  mark = lines.length;
  const e4 = await waitLine(starts('trace enter create '), mark, 6_000);
  const l4 = e4 < 0 ? -1 : await waitLine(starts('trace landed signed-in '), e4 + 1, 12_000);
  const m4 = l4 < 0 ? -1 : await waitLine(is('trace window main shown'), l4 + 1, 5_000);
  const d4 = m4 < 0 ? -1 : await waitLine(is('trace window status destroyed'), m4 + 1, 5_000);
  const recs = standin.records.slice(recordMark);
  const hop = recs.some((r, i) => r === 'GET /?token cookie=no token=good' && recs[i + 1] === 'GET / cookie=yes');
  report(4, e4 >= 0 && l4 >= 0 && m4 >= 0 && d4 >= 0 && hop,
    `signed in: enter create ${e4 >= 0}, landed signed-in ${l4 >= 0}, main shown ${m4 >= 0}, status destroyed ${d4 >= 0}, one hop with the cookie ${hop}`);
  if (!(e4 >= 0 && l4 >= 0 && m4 >= 0 && d4 >= 0 && hop)) return 4;

  // 5. The page tried every way out and reported each.
  const done = await waitRecord(standin.records, is('REPORT done=all'), recordMark, 12_000);
  const before = done < 0 ? [] : standin.records.slice(recordMark, done);
  const refused = before.filter((r) => /^REPORT invoke \S+=refused$/.test(r)).length;
  const others = before.filter((r) => r.startsWith('REPORT invoke ') && !/=refused$/.test(r));
  const allowed = before.some((r) => r.includes('ALLOWED'));
  const blank = before.includes('REPORT open about:blank=null');
  const https = before.includes('REPORT open https=null');
  report(5, done >= 0 && refused === 5 && others.length === 0 && !allowed && blank && https,
    `the page: done ${done >= 0}, invokes refused ${refused}/5, none allowed ${!allowed}, open about:blank=null ${blank}, open https=null ${https}` +
      (others.length ? `; not refused by the access control: ${others.map((r) => r.slice('REPORT invoke '.length)).join(' | ')}` : ''));
  if (done < 0) return 5;

  // 6. Every way out went where the fence says, and nothing was opened but traced.
  const wanted = [
    'trace new-window refuse about:blank',
    'trace new-window browser https://example.com/opened-by-script',
    'trace navigation main browser https://example.com/blank-link',
    'trace navigation main browser https://example.com/same-window-link',
    'trace navigation main browser mailto:someone@example.com',
    'trace open https://example.com/opened-by-script',
    'trace open https://example.com/blank-link',
    'trace open https://example.com/same-window-link',
    'trace open mailto:someone@example.com',
  ];
  const missing = wanted.filter((w) => !lines.includes(w));
  report(6, missing.length === 0, missing.length === 0 ? 'ways out traced' : `missing: ${missing.join(' | ')}`);

  // 7. Both downloads landed in the drill's folder, the second beside the first.
  const names = ['statement.csv', 'statement (2).csv'];
  const end7 = Date.now() + 5_000;
  let landed = false;
  for (;;) {
    landed = names.every((name) => {
      const path = join(downloads, name);
      return existsSync(path) && readFileSync(path, 'utf8') === CSV;
    });
    if (landed || Date.now() >= end7) break;
    await sleep(200);
  }
  report(7, landed, `downloads: ${readdirSync(downloads).join(', ') || 'none'}`);
  return 0;
}

async function main() {
  const found = existsSync(macos) ? readdirSync(macos) : [];
  if (found.length !== 1) throw new Error(`expected one executable in ${macos}, found ${found.length}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(downloads, { recursive: true });
  writeFileSync(log, '');

  const app = spawn(join(macos, found[0]), [], {
    env: {
      ...process.env,
      GRAVIT_DESKTOP_DRILL_PORT: String(PORT),
      GRAVIT_DESKTOP_DRILL_LOG: log,
      GRAVIT_DESKTOP_DRILL_DOWNLOADS: downloads,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let exited = false;
  const gone = new Promise((resolve) => app.once('exit', () => { exited = true; resolve(); }));
  const box = { standin: null };

  // Interrupted (^C, or a SIGTERM): the app this drill started is ended and the stand-in closed before exiting.
  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`drill: ${signal}: ending the drill app and the stand-in`);
    if (!exited) {
      try { process.kill(app.pid, 'SIGTERM'); } catch {}
      await Promise.race([gone, sleep(5_000)]);
      if (!exited) {
        try { process.kill(app.pid, 'SIGKILL'); } catch {}
        await Promise.race([gone, sleep(2_000)]);
      }
    }
    if (box.standin) await box.standin.close().catch(() => {});
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', () => stop('SIGINT'));
  process.once('SIGTERM', () => stop('SIGTERM'));
  let partial = '';
  app.stderr.setEncoding('utf8');
  app.stderr.on('data', (chunk) => {
    stderr += chunk;
    partial += chunk;
    const parts = partial.split('\n');
    partial = parts.pop();
    for (const line of parts) { lines.push(line); times.push(Date.now()); }
  });
  app.stdout.setEncoding('utf8');
  app.stdout.on('data', (chunk) => { stdout += chunk; });

  let stoppedAt = 0;
  try {
    stoppedAt = await checks(box);
  } catch (e) {
    console.log(`drill: the script threw: ${e && e.stack || e}`);
    stoppedAt = results.length + 1;
  } finally {
    if (!exited) {
      process.kill(app.pid, 'SIGTERM');
      await Promise.race([gone, sleep(5_000)]);
      if (!exited) {
        process.kill(app.pid, 'SIGKILL');
        await gone;
      }
    }
    if (box.standin) {
      writeFileSync(join(out, 'records.txt'), box.standin.records.join('\n') + '\n');
      await box.standin.close();
    }
    writeFileSync(join(out, 'stderr.txt'), stderr);
    writeFileSync(join(out, 'stdout.txt'), stdout);
  }

  // The checks a failure left unrun count as failed.
  for (let n = results.length + 1; n <= 7; n++) report(n, false, `not run: check ${stoppedAt} failed`);
  // 8. No token anywhere in what the app wrote.
  const leaked = ['T-ONE', 'T-TWO'].filter((t) => stderr.includes(t) || stdout.includes(t));
  report(8, leaked.length === 0, leaked.length === 0 ? 'no token in the app\'s output' : `leaked: ${leaked.join(', ')}`);

  const failed = results.filter((ok) => !ok).length;
  console.log(`drill: ${results.length} checks, ${failed} failed`);
  process.exitCode = failed > 0 ? 1 : 0;
}

await main();
