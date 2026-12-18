// The guided connect wired into the page (spec 2026-12-18 guided connect §6.1, §6.3, §6.7, §6.9, §6.10): Connect… asks gravit in the box,
// Without gravit… opens the drawer, a card's Save posts the key and sends the line as the operator, and the page draws its own card
// when gravit's does not come — on a fake window, a fake host and a fake clock.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { boot as bootApp, Timers } from '../../client/js/app.js';
import { fakeWindow } from './helpers/fake-dom.js';
import { valueEditor } from './helpers/value-editor.js';
import { ACT } from '../../client/js/host/act.js';

const booted = new Set();
afterEach(() => { for (const store of booted) store.timers.clear(); booted.clear(); });

const tick = () => new Promise(r => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };

// the 8 s fallback timer is held until the test runs it; every other timer behaves as the app's own
class HeldTimers extends Timers {
  constructor() { super(); this.held = new Map(); this.serial = 0; }
  after(ms, fn) {
    if (ms !== 8_000) return super.after(ms, fn);
    const id = `held-${++this.serial}`;
    this.held.set(id, fn);
    return id;
  }
  cancel(id) { if (!this.held.delete(id)) super.cancel(id); }
  clear() { this.held.clear(); super.clear(); }
  runHeld() { const fns = [...this.held.values()]; this.held.clear(); for (const fn of fns) fn(); }
}

const START = Date.parse('2026-12-18T15:00:00.000Z');
const PENDING = {
  id: '0123456789abcdef0123456789abcdef', network: 'telegram', bot: { id: '777', username: 'my_bot', name: 'gravit' },
  link: 'https://t.me/my_bot?start=x', qr: '', expiresAt: '2026-12-18T15:10:00.000Z', state: 'waiting',
};
// the conversation's thread as the live layer folds it: the operator's ask, a card gravit raised
const ask = text => ({ id: 'a1', seq: 1, at: START, from: 'you', kind: 'text', text, data: {} });
const gravitCard = network => ({ id: 'ucall-1', seq: 2, at: START, from: 'gravit', kind: 'connect', text: '', data: { callId: 'call-1', network } });

function rig({ conversation = 'conv', hash = '#/desk', running = false, read = null, act = null } = {}) {
  const f = fakeWindow({ hash });
  const calls = [];
  const posts = [];
  const rows = [{ sessionId: 'conv', updatedAt: 30, agentAvailable: true, running, blank: false }];
  let opts = null;
  const mux = { stream() { return { cancel() {} }; }, answer: async () => {}, close() {} };
  const fail = { prompts: false };
  const call = async (endpoint, args) => {
    calls.push([endpoint, args]);
    if (endpoint === 'session/prompt' && fail.prompts) throw new Error('the host is down');
    if (endpoint === 'session/list') return { items: rows };
    if (endpoint === 'session/projections') return { asOfSeq: 20, values: {} };
    if (endpoint === 'session/page') return { records: [] };
    return undefined;
  };
  const getJson = async path => {
    if (path === '/data/tasks') return { ok: true, conversation, tasks: [] };
    if (path === '/data/channels.json') return { ok: true, root: '/r', channels: [{ workspaceId: 'w0', name: 'workbench', isRoot: true, sessionIds: [] }], ungrouped: [], archived: [], presets: {} };
    if (path === '/data/sessions-meta.json') return { ok: true, archived: [], deleted: [] };
    if (read && path.startsWith('/data/account/identity') && !path.includes('pending')) return read();
    return { ok: true, bots: [] };
  };
  // the Account's token route answers the pending connection; every other owner post is unanswered, so the page never pairs
  const ownerPost = async (path, body) => {
    posts.push([path, body]);
    if (path === '/data/account/identity/telegram/token') return { status: 200, body: { ok: true, pending: PENDING } };
    if (path === ACT && act) return act(body);
    return { status: 503, body: { ok: false, error: 'not here' } };
  };
  const clock = { t: START };
  const timers = new HeldTimers();
  const store = bootApp(f.win, {
    editor: valueEditor, openMux: o => { opts = o; return mux; }, call, getJson, postJson: async () => ({ ok: true }), ownerPost, markdown: null, timers, now: () => clock.t,
  });
  booted.add(store);
  const prompts = () => calls.filter(c => c[0] === 'session/prompt').map(c => c[1].request);
  const ready = async () => { opts.onReady({}); await settle(); };
  const give = messages => r_.store.dispatch('hostWindow', { convId: 'conv', messages });
  const click = (action, network = 'telegram') => f.click({ tagName: 'BUTTON', dataset: { action, network } });
  const r_ = { store };
  return { f, store, calls, posts, prompts, ready, click, clock, timers, give, fail };
}

test('Connect… opens the box and prompts gravit "Connect Telegram", tagged with the page, and the flow waits at the key step', async () => {
  const r = rig();
  await r.ready();
  r.click('identityConnect');
  await settle();
  assert.equal(r.store.get().boxOpen, true, 'the box opens');
  assert.equal(r.store.get().identity.connect, null, 'not the drawer');
  assert.deepEqual(r.store.get().connect && [r.store.get().connect.network, r.store.get().connect.step], ['telegram', 'key']);
  const sent = r.prompts();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].sessionId, 'conv');
  assert.match(sent[0].content[0].text, /^\[on screen · [^\]]+\]\nConnect Telegram$/);
});

test('Connect… for a network whose flow is live in this window only shows the box: nothing is sent twice', async () => {
  const r = rig();
  await r.ready();
  r.click('identityConnect');
  await settle();
  r.store.dispatch('boxClose');
  r.click('identityConnect');
  await settle();
  assert.equal(r.store.get().boxOpen, true);
  assert.equal(r.prompts().length, 1, 'one Connect Telegram, no stopped line, no second ask');
});

test('a second network stops the first: its stopped line, then Connect Slack', async () => {
  const r = rig();
  await r.ready();
  r.click('identityConnect');
  await settle();
  r.click('identityConnect', 'slack');
  await settle();
  assert.deepEqual(r.prompts().map(p => p.content[0].text.split('\n').pop()), ['Connect Telegram', '[connect · telegram · stopped]', 'Connect Slack']);
  assert.equal(r.store.get().connect.network, 'slack');
});

test('with no conversation, Connect… opens today\'s drawer and sends nothing', async () => {
  const r = rig({ conversation: null });
  await r.ready();
  r.click('identityConnect', 'slack');
  await settle();
  assert.equal(r.store.get().identity.connect?.network, 'slack');
  assert.equal(r.store.get().connect, null);
  assert.deepEqual(r.prompts(), []);
});

test('Without gravit… opens the drawer even where the box stands, and asks nobody', async () => {
  const r = rig();
  await r.ready();
  r.click('identityConnectDrawer', 'imessage');
  await settle();
  assert.equal(r.store.get().identity.connect?.network, 'imessage');
  assert.equal(r.store.get().connect, null);
  assert.equal(r.store.get().boxOpen === true, false);
  assert.deepEqual(r.prompts(), []);
});

test('the fallback card: 8 000 ms after the ask with no card, the page draws the key card at the thread end, and Save posts the key and sends the line as the operator', async () => {
  const r = rig();
  await r.ready();
  r.click('identityConnect');
  await settle();
  r.give([ask('Connect Telegram')]);
  assert.doesNotMatch(r.f.html(), /connect-card/, 'no card before the time');
  r.clock.t += 8_000;
  r.timers.runHeld();
  await settle();
  assert.match(r.f.html(), /<div class="card orange connect-card" data-network="telegram">/);
  assert.match(r.f.html(), /From the page/);
  assert.equal(r.store.get().connectFallbacks.length, 1);
  // typed into the card's field, Save
  const field = r.f.withId('connect-telegram-first', { tagName: 'INPUT', presentIf: /id="connect-telegram-first"/ });
  field.value = '123456789:AAEhBOweik6ad_secret_token_value_xyz';
  const before = r.prompts().length;
  r.click('connectSave');
  await settle();
  assert.deepEqual(r.posts.filter(p => p[0].includes('/token')).map(p => p[0]), ['/data/account/identity/telegram/token']);
  assert.equal(field.value, '', 'the field is cleared');
  const lines = r.prompts().slice(before);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].sessionId, 'conv');
  assert.equal(lines[0].content[0].text, '[connect · telegram · key taken · bot @my_bot]', 'no page tag, no key');
  assert.equal(r.store.get().connect.step, 'hi');
});

test('no fallback card while a card of gravit\'s follows the ask, or in a window that holds no flow', async () => {
  const r = rig();
  await r.ready();
  r.click('identityConnect');
  await settle();
  r.give([ask('Connect Telegram'), gravitCard('telegram')]);
  r.clock.t += 8_000;
  r.timers.runHeld();
  await settle();
  assert.deepEqual(r.store.get().connectFallbacks, []);
  assert.doesNotMatch(r.f.html(), /From the page/);
});

test('a flow ended lets the fallback card go', async () => {
  const r = rig();
  await r.ready();
  r.click('identityConnect');
  await settle();
  r.give([ask('Connect Telegram')]);
  r.clock.t += 8_000;
  r.timers.runHeld();
  await settle();
  assert.match(r.f.html(), /From the page/);
  r.click('connectCancel');
  await settle();
  assert.equal(r.store.get().connect, null);
  assert.equal(r.store.get().connectFallbackCard, null);
  assert.doesNotMatch(r.f.html(), /From the page/);
  assert.equal(r.timers.held.size, 0, 'no timer left');
  assert.equal(r.prompts().at(-1).content[0].text, '[connect · telegram · stopped]');
});

test('an ask that queued behind a running turn draws the page\'s card at once, with no wait', async () => {
  const r = rig({ running: true });
  await r.ready();
  r.click('identityConnect');
  await settle();
  r.give([ask('Connect Telegram')]);
  await settle();
  assert.match(r.f.html(), /From the page/);
  assert.equal(r.clock.t, START, 'no time passed');
});

test('Start again on Messages restarts the guided flow: the ask goes to the conversation, no drawer, no box', async () => {
  const r = rig({ hash: '#/messages' });
  await r.ready();
  r.click('connectStartAgain');
  await settle();
  assert.equal(r.store.get().identity.connect, null, 'not the drawer');
  assert.deepEqual([r.store.get().connect?.network, r.store.get().connect?.step], ['telegram', 'key']);
  assert.equal(r.store.get().boxOpen === true, false);
  const sent = r.prompts();
  assert.deepEqual(sent.map(p => [p.sessionId, p.content[0].text]), [['conv', 'Connect Telegram']], 'no page tag on Messages');
});

test('Start again after a reload: the open flow is told stopped, the ask goes again, and gravit\'s new key card is live', async () => {
  const r = rig({ hash: '#/messages' });
  await r.ready();
  const msg = (id, seq, from, text, extra = {}) => ({ id, seq, at: START, from, kind: 'text', text, data: {}, ...extra });
  const thread = [
    msg('a1', 1, 'you', 'Connect Telegram'), { ...gravitCard('telegram'), id: 'uk1', seq: 2 },
    msg('l1', 3, 'you', '[connect · telegram · key taken · bot @my_bot]'), { ...gravitCard('telegram'), id: 'uh1', seq: 4 },
  ];
  r.give(thread);
  await settle();
  // this window holds no flow (a reload): the say-hi card says both things, with Start again
  assert.match(r.f.html(), /Under way in another window, or left here\./);
  r.click('connectStartAgain');
  await settle();
  assert.deepEqual(r.prompts().map(p => p.content[0].text), ['[connect · telegram · stopped]', 'Connect Telegram']);
  r.give([...thread, msg('l2', 5, 'you', '[connect · telegram · stopped]'), msg('a2', 6, 'you', 'Connect Telegram'), { ...gravitCard('telegram'), id: 'uk3', seq: 7 }]);
  await settle();
  const html = r.f.html();
  assert.match(html, /data-action="connectSave"/, 'the new key card is live');
  assert.match(html, /id="connect-telegram-first"/);
  assert.equal((html.match(/id="connect-telegram-first"/g) ?? []).length, 1, 'one live key card');
  assert.doesNotMatch(html, /The card is above/);
  assert.doesNotMatch(html, /left here/);
});

// the flow at the is-this-you step in this window: a heard sender, a fingerprint, and gravit's card for the step
const HEARD = { ...PENDING, state: 'heard', sender: { id: '555000123', name: 'Pan', handle: '@pan', masked: '…123', text: 'hi' } };
const FP = { salt: 'ab'.repeat(16), keyHash: 'cd'.repeat(32) };
async function atWho(r) {
  await r.ready();
  const msg = (id, seq, text) => ({ id, seq, at: START, from: 'you', kind: 'text', text, data: {} });
  r.store.dispatch('connectSet', { network: 'telegram', step: 'who', pending: HEARD, fp: FP });
  r.give([msg('a1', 1, 'Connect Telegram'), msg('l1', 2, '[connect · telegram · key taken · bot @my_bot]'), msg('l2', 3, '[connect · telegram · heard someone · id …123]'), { ...gravitCard('telegram'), id: 'uw1', seq: 4 }]);
  await settle();
  assert.match(r.f.html(), /data-action="connectThisIsMe"/);
}

test('This is me through the page: a failed Identity read posts nothing and says so on the card', async () => {
  const r = rig({ hash: '#/messages', read: () => { throw { status: 503, body: { ok: false, error: 'down' } }; }, act: () => ({ status: 200, body: { ok: true } }) });
  await atWho(r);
  const before = r.prompts().length;
  r.click('connectThisIsMe');
  await settle();
  assert.equal(r.posts.filter(p => p[0] === ACT).length, 0, 'no connectNetwork posted');
  assert.equal(r.prompts().length, before, 'no line');
  assert.match(r.f.html(), /Identity could not be read, so nothing was sent: try again\./);
  assert.match(r.f.html(), /data-action="connectThisIsMe"/, 'the card stays live');
});

test('This is me through the page: the fresh read signs the routing, the connect is posted, and connected is sent', async () => {
  const fresh = { ok: true, networks: [{ network: 'imessage', state: 'connected' }], routing: { chat: ['imessage'], alerts: ['imessage'], brief: [], cards: [], fills: [] }, quiet: null, strangers: [] };
  const r = rig({ hash: '#/messages', read: () => fresh, act: () => ({ status: 200, body: { ok: true } }) });
  await atWho(r);
  r.click('connectThisIsMe');
  await settle();
  const acts = r.posts.filter(p => p[0] === ACT);
  assert.equal(acts.length, 1);
  const routing = JSON.stringify(acts[0][1]);
  assert.match(routing, /imessage/, 'the networks already ticked stay ticked');
  assert.equal(r.prompts().at(-1).content[0].text, '[connect · telegram · connected · @my_bot]');
  assert.equal(r.store.get().connect, null);
});

test('a line gravit could not be told of: the card says so, and the page draws the flow\'s step at once', async () => {
  const r = rig();
  await r.ready();
  r.click('identityConnect');
  await settle();
  r.give([ask('Connect Telegram'), gravitCard('telegram')]);
  await settle();
  const field = r.f.withId('connect-telegram-first', { tagName: 'INPUT', presentIf: /id="connect-telegram-first"/ });
  field.value = '123456789:AAEhBOweik6ad_secret_token_value_xyz';
  r.fail.prompts = true;
  const before = r.calls.filter(c => c[0] === 'session/prompt').length;
  r.click('connectSave');
  await settle();
  assert.equal(r.calls.filter(c => c[0] === 'session/prompt').length - before, 2, 'tried twice');
  assert.equal(r.store.get().connectUnsent, 'telegram');
  const html = r.f.html();
  assert.match(html, /From the page/);
  assert.match(html, /Could not tell gravit; the card still works/);
  assert.match(html, /data-action="connectCancel"/, 'the say-hi card, live');
  assert.equal(r.clock.t, START, 'no wait');
});

// ── the composer guard (spec §6.8) ──
const TG = '123456789:AAEhBOweik6ad_secret_token_value_xyz';
const XAPP = 'xapp-1-A0123456789-1234567890-abcdef0123456789';
const XOXB = 'xox' + 'b-1234567890-0987654321-AbCdEfGhIjKlMnOpQrStUvWx';
const typeInto = (r, say, text) => { say.value = text; r.f.fire('root', 'input', { target: say }); };
const submit = r => r.f.fire('root', 'submit', { target: { closest: () => ({ dataset: { action: 'send' } }) } });
const guardClick = (r, action) => r.f.click({ tagName: 'BUTTON', dataset: { action } });
const liveKeyCard = async (r, network = 'telegram') => {
  r.click('identityConnect', network);
  await settle();
  r.give([ask(`Connect ${network}`), gravitCard(network)]);
};

test('Messages: a Telegram token in the draft sends nothing and shows the notice with no token in the store', async () => {
  const r = rig({ hash: '#/messages' });
  const say = r.f.withId('say', { tagName: 'INPUT' });
  await r.ready();
  typeInto(r, say, `my key is ${TG}`);
  submit(r);
  await settle();
  assert.deepEqual(r.prompts(), []);
  assert.match(r.f.html(), /composer-guard/);
  assert.match(r.f.html(), /Telegram bot token/);
  assert.match(r.f.html(), /data-action="guardClear"/);
  assert.doesNotMatch(r.f.html(), /guardMove/, 'no live key card: no Move');
  assert.equal(JSON.stringify(r.store.get()).includes(TG), false, 'the store never holds the token');
});

test('the box: a Slack token sends nothing and shows the notice', async () => {
  const r = rig();
  const say = r.f.withId('say', { tagName: 'INPUT' });
  await r.ready();
  r.store.dispatch('boxOpen');
  typeInto(r, say, XAPP);
  submit(r);
  await settle();
  assert.deepEqual(r.prompts(), []);
  assert.match(r.f.html(), /Slack token/);
});

test('Move puts the token into the live key card and empties the draft, sending nothing', async () => {
  const r = rig();
  const say = r.f.withId('say', { tagName: 'INPUT' });
  await r.ready();
  await liveKeyCard(r);
  const before = r.prompts().length;
  const first = r.f.withId('connect-telegram-first', { tagName: 'INPUT', presentIf: /id="connect-telegram-first"/ });
  typeInto(r, say, TG);
  submit(r);
  await settle();
  assert.match(r.f.html(), /data-action="guardMove"/);
  guardClick(r, 'guardMove');
  await settle();
  assert.equal(first.value, TG);
  assert.equal(say.value, '');
  assert.doesNotMatch(r.f.html(), /composer-guard/);
  assert.equal(r.prompts().length, before, 'nothing sent');
});

test('Move sends a Slack xoxb- token to the second field and an xapp- token to the first', async () => {
  const r = rig();
  const say = r.f.withId('say', { tagName: 'INPUT' });
  await r.ready();
  await liveKeyCard(r, 'slack');
  const first = r.f.withId('connect-slack-first', { tagName: 'INPUT', presentIf: /id="connect-slack-first"/ });
  const second = r.f.withId('connect-slack-second', { tagName: 'INPUT', presentIf: /id="connect-slack-second"/ });
  typeInto(r, say, XOXB); submit(r); await settle();
  guardClick(r, 'guardMove'); await settle();
  assert.equal(second.value, XOXB);
  typeInto(r, say, XAPP); submit(r); await settle();
  guardClick(r, 'guardMove'); await settle();
  assert.equal(first.value, XAPP);
});

test('Clear empties the draft and the notice', async () => {
  const r = rig({ hash: '#/messages' });
  const say = r.f.withId('say', { tagName: 'INPUT' });
  await r.ready();
  typeInto(r, say, TG);
  submit(r);
  await settle();
  guardClick(r, 'guardClear');
  await settle();
  assert.equal(say.value, '');
  assert.doesNotMatch(r.f.html(), /composer-guard/);
  assert.deepEqual(r.prompts(), []);
});

test('a plain message still sends', async () => {
  const r = rig({ hash: '#/messages' });
  const say = r.f.withId('say', { tagName: 'INPUT' });
  await r.ready();
  typeInto(r, say, 'meet at 12:30');
  submit(r);
  await settle();
  assert.equal(r.prompts().length, 1);
});

test('a Slack token no key card field takes (xoxp-) shows Clear only, even with a live Slack key card; nothing is sent', async () => {
  const r = rig();
  const say = r.f.withId('say', { tagName: 'INPUT' });
  await r.ready();
  await liveKeyCard(r, 'slack');
  const before = r.prompts().length;
  typeInto(r, say, 'xox' + 'p-1234567890-0987654321-AbCdEfGhIj');
  submit(r);
  await settle();
  assert.match(r.f.html(), /composer-guard/);
  assert.match(r.f.html(), /data-action="guardClear"/);
  assert.doesNotMatch(r.f.html(), /guardMove/);
  assert.equal(r.prompts().length, before);
});
