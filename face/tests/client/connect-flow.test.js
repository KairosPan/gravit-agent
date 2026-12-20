// The guided connect flow (host/connect.js) over a fake mechanics, a recorded `send` and a fake clock: each outcome sent as a connect
// line, the poll, the once-per-period lines, one flow at a time, and only the holding window polling or sending.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../client/js/store.js';
import { reducers } from '../../client/js/reducers/index.js';
import { emptyState } from '../../client/js/data/empty.js';
import { startConnectFlow, PENDING_POLL_MS } from '../../client/js/host/connect.js';
import { said } from '../../client/js/i18n/words.js';

const START = Date.parse('2026-12-18T15:00:00.000Z');
const FP = { salt: 'ab'.repeat(16), keyHash: 'cd'.repeat(32) };
const PENDING = {
  id: '0123456789abcdef0123456789abcdef', network: 'telegram', bot: { id: '777', username: 'gravit_desk_bot', name: 'gravit' },
  link: 'https://t.me/gravit_desk_bot', qr: '', expiresAt: '2026-12-18T15:10:00.000Z', state: 'waiting',
};
const HEARD = { ...PENDING, state: 'heard', sender: { id: '555000123', name: 'Pan Secret', handle: '@pan_secret', masked: '…123', text: 'hello secret' } };
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); };

function rig({ keyAnswers = [{ pending: PENDING, fp: FP }], reads = [], running = false, withIdentity = true, sendAnswers = [], identityFails = false, threadOpen = () => false } = {}) {
  const clock = { t: START };
  const timers = new Map();
  let nextTimer = 1;
  const schedule = (fn, ms) => { const h = nextTimer++; timers.set(h, { fn, at: clock.t + ms }); return h; };
  const cancelTimer = h => { timers.delete(h); };
  const advance = async ms => {
    const end = clock.t + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      clock.t = due[1].at;
      due[1].fn();
      await settle();
    }
    clock.t = end;
  };
  const store = createStore({ initial: emptyState(START), reducers });
  const calls = { sendKey: [], readPending: [], notMe: [], connect: [], drop: [] };
  const mechanics = {
    sendKey: async (network, inputs, region) => { calls.sendKey.push({ network, inputs, region }); return keyAnswers.shift() ?? { refused: 'no more answers' }; },
    readPending: async id => { calls.readPending.push(id); const r = reads.shift(); return r instanceof Error ? Promise.reject(r) : r ?? { pending: PENDING }; },
    notMe: async id => { calls.notMe.push(id); return { pending: PENDING }; },
    connect: async (...args) => { calls.connect.push(args); return { ok: true }; },
    drop: async id => { calls.drop.push(id); },
  };
  const lines = [];
  const sendArgs = [];
  const loads = [];
  const loadIdentity = withIdentity ? async o => { loads.push(o); if (identityFails) store.dispatch('identityFailed', 'down'); else store.dispatch('identityLoaded', { ok: true, networks: [{ network: 'imessage' }], routing: { chat: ['imessage'] } }); } : null;
  const flow = startConnectFlow({
    store, mechanics, send: (...a) => { sendArgs.push(a); lines.push(a[0]); if (!sendAnswers.length) return { sent: 'prompt' }; const answer = sendAnswers.shift(); if (answer === 'throw') throw new Error('down'); return answer; }, schedule, cancelTimer, now: () => clock.t, loadIdentity, isRunning: () => running, threadOpen,
  });
  return { clock, timers, advance, store, calls, lines, sendArgs, loads, flow, state: () => store.get().connect };
}

test('saveKey taken sends key taken with the bot name and starts polling', async () => {
  const r = rig();
  r.flow.begin('telegram');
  await r.flow.saveKey('telegram', { first: { value: 'SECRET' } });
  assert.deepEqual(r.lines, ['[connect · telegram · key taken · bot @gravit_desk_bot]']);
  assert.equal(r.state().step, 'hi');
  assert.equal(r.state().pending.id, PENDING.id);
  assert.equal(r.state().sentAt, START);
  assert.equal(r.timers.size, 1);
  await r.advance(PENDING_POLL_MS);
  assert.equal(r.calls.readPending.length, 1);
  assert.doesNotMatch(JSON.stringify(r.store.get().connect), /SECRET/);
});

test('key taken details for Slack and iMessage', async () => {
  const slack = rig({ keyAnswers: [{ pending: { ...PENDING, network: 'slack', bot: { id: 'B1', username: '', name: 'gravit app' }, workspace: 'Acme' }, fp: FP }] });
  await slack.flow.saveKey('slack', { first: {}, second: {} });
  assert.equal(slack.lines[0], '[connect · slack · key taken · app gravit app · Acme]');
  const im = rig({ keyAnswers: [{ pending: { ...PENDING, network: 'imessage', bot: { id: '1', username: '+15550001111', name: '' } }, fp: FP }] });
  await im.flow.saveKey('imessage', { first: {}, second: {}, third: {} }, 'US');
  assert.equal(im.lines[0], '[connect · imessage · key taken · line +15550001111]');
});

test('a refused key sends key refused once and keeps the key step', async () => {
  const r = rig({ keyAnswers: [{ refused: said('identity.connect.refused') }, { pending: PENDING, fp: FP }] });
  await r.flow.saveKey('telegram', { first: { value: 'bad' } });
  assert.equal(r.lines.length, 1);
  assert.match(r.lines[0], /^\[connect · telegram · key refused · .+\]$/);
  assert.equal(r.state().step, 'key');
  assert.equal(r.state().busy, false);
  assert.ok(r.state().error);
  assert.equal(r.timers.size, 0);
  await r.flow.saveKey('telegram', { first: { value: 'good' } });
  assert.equal(r.state().step, 'hi');
  assert.equal(r.lines.length, 2);
});

test('heard sends heard someone with the masked id and no name', async () => {
  const r = rig({ reads: [{ pending: HEARD }] });
  await r.flow.saveKey('telegram', { first: {} });
  await r.advance(PENDING_POLL_MS);
  assert.equal(r.lines[1], '[connect · telegram · heard someone · id …123]');
  assert.equal(r.state().step, 'who');
  assert.equal(r.timers.size, 0);
  for (const l of r.lines) assert.doesNotMatch(l, /Pan|pan_secret|hello/);
});

test('a second heard in the same waiting period sends nothing', async () => {
  const r = rig({ reads: [{ pending: HEARD }, { pending: HEARD }] });
  await r.flow.saveKey('telegram', { first: {} });
  await r.advance(PENDING_POLL_MS);
  const before = r.lines.length;
  // polling stops once someone is heard, so the second read is never made and no second line is sent
  await r.advance(PENDING_POLL_MS * 3);
  assert.equal(r.calls.readPending.length, 1);
  assert.equal(r.lines.length, before);
});

test('conflict is sent once per waiting period', async () => {
  const c = { ...PENDING, state: 'conflict' };
  const r = rig({ reads: [{ pending: c }, { pending: c }, { pending: c }] });
  await r.flow.saveKey('telegram', { first: {} });
  await r.advance(PENDING_POLL_MS * 3);
  assert.equal(r.lines.filter(l => l.includes('conflict')).length, 1);
  assert.equal(r.calls.readPending.length, 3);
});

test('poll 404 sends lost and ends', async () => {
  const r = rig({ reads: [{ gone: 'This connection is gone' }] });
  await r.flow.saveKey('telegram', { first: {} });
  await r.advance(PENDING_POLL_MS);
  assert.equal(r.lines.at(-1), '[connect · telegram · lost]');
  assert.equal(r.state(), null);
  assert.equal(r.timers.size, 0);
});

test('expired sends expired and ends', async () => {
  const r = rig({ reads: [{ pending: { ...PENDING, state: 'expired' } }] });
  await r.flow.saveKey('telegram', { first: {} });
  await r.advance(PENDING_POLL_MS);
  assert.equal(r.lines.at(-1), '[connect · telegram · expired]');
  assert.equal(r.state(), null);
  const t = rig({ reads: [{ silent: true }, { silent: true }] });
  await t.flow.saveKey('telegram', { first: {} });
  await t.advance(11 * 60_000);
  assert.equal(t.lines.at(-1), '[connect · telegram · expired]');
});

test('notMe sends not me and waits again, with a new waiting period', async () => {
  const r = rig({ reads: [{ pending: HEARD }, { pending: HEARD }] });
  await r.flow.saveKey('telegram', { first: {} });
  await r.advance(PENDING_POLL_MS);
  await r.flow.notMe();
  assert.equal(r.lines.at(-1), '[connect · telegram · not me]');
  assert.equal(r.state().step, 'hi');
  assert.equal(r.timers.size, 1);
  await r.advance(PENDING_POLL_MS);
  assert.equal(r.lines.filter(l => l.includes('heard someone')).length, 2, 'a new period may hear again');
});

test('thisIsMe loads Identity fresh before connecting and keeps other networks\' routing', async () => {
  const r = rig({ reads: [{ pending: HEARD }] });
  await r.flow.saveKey('telegram', { first: {} });
  await r.advance(PENDING_POLL_MS);
  await r.flow.thisIsMe();
  assert.deepEqual(r.loads[0], { fresh: true });
  assert.equal(r.calls.connect.length, 1);
  const [pending, fp, network, read] = r.calls.connect[0];
  assert.equal(pending.id, PENDING.id);
  assert.deepEqual(fp, FP);
  assert.equal(network, 'telegram');
  assert.deepEqual(read.routing, { chat: ['imessage'] }, 'the connect read is the fresh one');
  assert.equal(r.lines.at(-1), '[connect · telegram · connected · @gravit_desk_bot]');
  assert.equal(r.state(), null);
  assert.equal(r.loads.length, 2, 'Identity is read again after the connect');
});

test('begin on a second network drops the first and sends stopped', async () => {
  const r = rig();
  await r.flow.saveKey('telegram', { first: {} });
  r.flow.begin('slack');
  assert.equal(r.lines.at(-1), '[connect · telegram · stopped]');
  assert.deepEqual(r.calls.drop, [PENDING.id]);
  assert.equal(r.state().network, 'slack');
  assert.equal(r.state().step, 'key');
  assert.equal(r.timers.size, 0);
});

test('cancel drops and sends stopped', async () => {
  const r = rig();
  await r.flow.saveKey('telegram', { first: {} });
  r.flow.cancel();
  assert.equal(r.lines.at(-1), '[connect · telegram · stopped]');
  assert.deepEqual(r.calls.drop, [PENDING.id]);
  assert.equal(r.state(), null);
  assert.equal(r.timers.size, 0);
});

test('only the holder polls: a window with no state.connect never polls or sends', async () => {
  const r = rig();
  r.flow.cancel();
  await r.flow.notMe();
  await r.flow.thisIsMe();
  assert.deepEqual(r.lines, []);
  assert.equal(r.timers.size, 0);
  assert.equal(r.calls.readPending.length + r.calls.notMe.length + r.calls.connect.length + r.calls.drop.length, 0);
  await r.advance(PENDING_POLL_MS * 4);
  assert.equal(r.calls.readPending.length, 0);
});

test('queued records whether a turn was running when the line was sent', async () => {
  const r = rig({ running: true });
  await r.flow.saveKey('telegram', { first: {} });
  assert.equal(r.state().queued, true);
});

test('send is only ever given the line: no draft, no tag', async () => {
  const r = rig({ reads: [{ pending: HEARD }] });
  await r.flow.saveKey('telegram', { first: {} });
  await r.advance(PENDING_POLL_MS);
  for (const l of r.lines) assert.match(l, /^\[connect · telegram · [^\n]*\]$/);
  assert.ok(r.lines.every(l => !l.includes('on screen')));
  assert.ok(r.sendArgs.every(a => a.length === 1), 'send takes the line alone: no options, no draft');
});

test('paste puts the clipboard text in the first key field; a refusal does nothing', async () => {
  const mk = readClipboard => {
    const r = rig();
    return startConnectFlow({ store: r.store, mechanics: {}, send() {}, schedule() {}, cancelTimer() {}, readClipboard });
  };
  const input = { value: '' };
  await mk(async () => ' 123:abc \n').paste('telegram', { first: input });
  assert.equal(input.value, '123:abc');
  const keep = { value: 'kept' };
  await mk(async () => { throw new Error('denied'); }).paste('telegram', { first: keep });
  assert.equal(keep.value, 'kept');
});

test('Start again while this window holds the flow sends its stopped line first, then waits at the key step', async () => {
  const r = rig();
  await r.flow.saveKey('telegram', { first: {} });
  r.flow.startAgain('telegram');
  await settle();
  assert.equal(r.lines.at(-1), '[connect · telegram · stopped]');
  assert.deepEqual(r.calls.drop, [PENDING.id]);
  assert.deepEqual([r.state().network, r.state().step, r.state().pending], ['telegram', 'key', null]);
  assert.equal(r.timers.size, 0);
});

test('Start again in a window with no flow tells stopped only when the thread shows the flow open; a key card Save never does', async () => {
  const open = rig({ threadOpen: n => n === 'telegram' });
  open.flow.startAgain('telegram');
  await settle();
  assert.deepEqual(open.lines, ['[connect · telegram · stopped]']);
  assert.equal(open.state().step, 'key');
  const closed = rig();
  closed.flow.startAgain('telegram');
  await settle();
  assert.deepEqual(closed.lines, []);
  const saved = rig({ threadOpen: () => true });
  await saved.flow.saveKey('telegram', { first: {} });
  assert.deepEqual(saved.lines, ['[connect · telegram · key taken · bot @gravit_desk_bot]']);
});

test('This is me with a failed Identity read posts nothing and shows the words in place', async () => {
  const r = rig({ reads: [{ pending: HEARD }], identityFails: true });
  await r.flow.saveKey('telegram', { first: {} });
  await r.advance(PENDING_POLL_MS);
  const before = r.lines.length;
  await r.flow.thisIsMe();
  assert.equal(r.calls.connect.length, 0, 'no connect posted over a missing read');
  assert.equal(r.lines.length, before, 'no line');
  assert.equal(r.state().step, 'who');
  assert.equal(r.state().busy, false);
  assert.match(JSON.stringify(r.state().error), /thread\.connect\.identityUnread/);
});

test('a refusal made by the page (empty field) is shown in place and sends no line; the Account\'s sends key refused', async () => {
  const r = rig({ keyAnswers: [{ refused: said('identity.connect.empty'), local: true }, { refused: 'Telegram rejected that token.' }] });
  await r.flow.saveKey('telegram', { first: { value: '' } });
  assert.deepEqual(r.lines, []);
  assert.equal(r.state().step, 'key');
  assert.ok(r.state().error);
  await r.flow.saveKey('telegram', { first: { value: 'x' } });
  assert.deepEqual(r.lines, ['[connect · telegram · key refused · Telegram rejected that token.]']);
});

test('a refused key keeps the time of the line before it: no new card is owed', async () => {
  const r = rig({ keyAnswers: [{ refused: 'no' }] });
  r.flow.begin('telegram');
  r.store.dispatch('connectSet', { sentAt: START - 5 });
  await r.flow.saveKey('telegram', { first: { value: 'x' } });
  assert.equal(r.state().sentAt, START - 5);
});

test('a line that fails to send is tried once more; a second failure marks it unsent, a later line that lands clears it', async () => {
  const once = rig({ sendAnswers: [null] });
  await once.flow.saveKey('telegram', { first: {} });
  assert.deepEqual(once.lines, ['[connect · telegram · key taken · bot @gravit_desk_bot]', '[connect · telegram · key taken · bot @gravit_desk_bot]']);
  assert.equal(once.store.get().connectUnsent, null);
  const twice = rig({ sendAnswers: [null, null], reads: [{ pending: HEARD }] });
  await twice.flow.saveKey('telegram', { first: {} });
  assert.equal(twice.lines.length, 2);
  assert.equal(twice.store.get().connectUnsent, 'telegram');
  assert.equal(twice.state().step, 'hi', 'the flow goes on');
  await twice.advance(PENDING_POLL_MS);
  assert.equal(twice.lines.at(-1), '[connect · telegram · heard someone · id …123]');
  assert.equal(twice.store.get().connectUnsent, null);
  const thrown = rig({ sendAnswers: ['throw', 'throw'] });
  thrown.flow.begin('telegram');
  thrown.flow.cancel();
  await settle();
  assert.equal(thrown.store.get().connectUnsent, 'telegram');
});
