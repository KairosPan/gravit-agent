// The status page: asks the shell for its report at load and every 2 s, draws it, and wires the buttons.
'use strict';

(() => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const words = WORDS[navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en'];
  document.documentElement.lang = words === WORDS.zh ? 'zh' : 'en';

  const POLL_MS = 2000;
  const SLOW_MS = 30000;
  const TITLES = { 'not-answering': 'title.notAnswering', 'no-link': 'title.noLink', refused: 'title.refused' };
  const JOBS = {
    'not-installed': 'job.notInstalled',
    'not-loaded': 'job.notLoaded',
    loaded: 'job.loaded',
    running: 'job.running',
  };

  const $ = (id) => document.getElementById(id);
  const start = $('start');
  const log = $('log');
  const again = $('again');
  const error = $('error');

  // When the job was first seen running while the face did not answer; null otherwise.
  let runningSince = null;
  let starting = false;

  start.textContent = words.start;
  log.textContent = words.log;
  again.textContent = words.again;
  $('foot').textContent = words.foot;
  $('drill').textContent = words.drill;

  function drawRow(id, row) {
    const el = $(id);
    el.classList.toggle('answering', row.answers);
    el.querySelector('.name').textContent = row.name;
    el.querySelector('.address').textContent = row.address;
    el.querySelector('.state').textContent = words[row.answers ? 'row.answering' : 'row.notAnswering'];
  }

  function draw(report) {
    const stalled = report.job === 'running' && !report.face.answers;
    if (!stalled) runningSince = null;
    else if (runningSince === null) runningSince = Date.now();
    const slow = stalled && Date.now() - runningSince >= SLOW_MS;

    $('title').textContent = words[TITLES[report.why]];
    $('drill').hidden = !report.drill;
    drawRow('face', report.face);
    drawRow('account', report.account);
    drawRow('market', report.market);

    let note = null;
    if (report.why === 'refused') note = 'why.refused';
    else if (report.why === 'no-link') note = 'why.noLink';
    else if (!report.face.answers && !report.drill) note = slow ? 'job.slow' : JOBS[report.job];
    $('note').hidden = note === null;
    $('note').textContent = note === null ? '' : words[note];

    start.hidden = !report.canStart && !starting;
    // A Start error says nothing once Start is no longer offered or the face answers.
    if (!report.canStart || report.face.answers) {
      error.hidden = true;
      error.textContent = '';
    }
    log.hidden = !slow;
    again.hidden = report.why !== 'refused';
  }

  // One question at a time: a poll that comes while one is out is skipped.
  let asking = false;

  async function refresh() {
    if (asking) return;
    asking = true;
    try {
      draw(await invoke('status'));
    } catch (e) {
      // The next poll tries again.
    } finally {
      asking = false;
    }
  }

  start.addEventListener('click', async () => {
    if (starting) return;
    starting = true;
    start.disabled = true;
    start.textContent = words.starting;
    error.hidden = true;
    try {
      await invoke('start');
    } catch (e) {
      error.textContent = String(e);
      error.hidden = false;
    } finally {
      starting = false;
      start.disabled = false;
      start.textContent = words.start;
      refresh();
    }
  });

  log.addEventListener('click', () => {
    invoke('reveal_log').catch(() => {});
  });

  again.addEventListener('click', () => {
    invoke('try_again').catch(() => {});
  });

  refresh();
  setInterval(refresh, POLL_MS);
})();
