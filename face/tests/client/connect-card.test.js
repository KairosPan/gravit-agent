// The connect card and the connect lines in the thread (spec 2026-12-18 guided connect §6.3–§6.5, §6.7, §6.12).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONNECT_TOOL, connectLift } from '../../client/js/host/kinds.js';
import { connectLine } from '../../client/js/host/connect-lines.js';
import { renderMessage } from '../../client/js/render/thread.js';
import { renderConnectFallback } from '../../client/js/render/connect-card.js';
import { emptyState } from '../../client/js/data/empty.js';
import { reducers as R } from '../../client/js/reducers/index.js';
import { EN } from '../../client/js/i18n/en.js';
import { ZH } from '../../client/js/i18n/zh.js';

const text = html => html.replace(/<[^>]*>/g, ' ').replace(/&middot;/g, '·').replace(/\s+/g, ' ').trim();
const you = (id, t) => ({ id, from: 'you', kind: 'text', text: t });
const line = (id, outcome, detail, network = 'telegram') => you(id, connectLine(network, outcome, detail));
const card = (id, network = 'telegram') => ({ id: 'k' + id, from: 'gravit', kind: 'connect', text: '', data: { callId: id, network } });
const conv = messages => ({ id: 'c1', kind: 'conversation', messages });
const PENDING = {
  id: 'p1', bot: { username: 'me_bot' }, link: 'https://t.me/me_bot', qr: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
  expiresAt: '2026-12-18T20:30:00.000Z', state: 'waiting',
  sender: { name: 'Eve Stranger', handle: '@eve', masked: '…789', text: 'hello there' },
};
// the thread drawn is the one conversation ('c1'): a card anywhere else is inert
const inConv = s => ({ ...s, tasks: { ...s.tasks, conversation: 'c1' } });
const stateWith = (flow, extra = {}) => ({ ...inConv(flow ? R.connectSet(emptyState(), flow) : emptyState()), ...extra });
const draw = (messages, id, state) => renderMessage(messages.find(m => m.id === id), conv(messages), state);
const live = (network, step, over = {}) => ({ network, step, pending: step === 'key' ? null : PENDING, ...over });

test('connectLift lifts ok results, and skips errors, unknown networks, refusals and connected', () => {
  assert.equal(CONNECT_TOOL, 'connect_card');
  const ok = JSON.stringify({ ok: true, network: 'slack' });
  assert.deepEqual(connectLift('connect_card', {}, ok, false, 'c9'), { kind: 'connect', text: '', data: { callId: 'c9', network: 'slack' } });
  assert.equal(connectLift('connect_card', {}, ok, true, 'c9'), null);
  assert.equal(connectLift('connect_card', {}, JSON.stringify({ ok: false, network: 'slack' }), false, 'c9'), null);
  assert.equal(connectLift('connect_card', {}, JSON.stringify({ ok: true, network: 'matrix' }), false, 'c9'), null);
  assert.equal(connectLift('connect_card', {}, JSON.stringify({ ok: true, network: 'slack', connected: true }), false, 'c9'), null);
  assert.equal(connectLift('other_tool', {}, ok, false, 'c9'), null);
});

test('a key card is live with the right fields per network, password fields marked for managers', () => {
  const tg = [card('a')];
  const h1 = draw(tg, 'ka', stateWith(live('telegram', 'key')));
  assert.equal((h1.match(/<input/g) ?? []).length, 1);
  assert.match(h1, /type="password"/);
  assert.match(h1, /data-lpignore="true"/);
  assert.match(h1, /data-1p-ignore="true"/);
  for (const a of ['connectSave', 'connectPaste', 'connectCancel']) assert.match(h1, new RegExp(`data-action="${a}"`), a);
  assert.match(h1, /data-network="telegram"/);
  const sl = draw([card('b', 'slack')], 'kb', { ...stateWith(live('slack', 'key')), identity: { data: { ok: true, networks: [], routing: {}, quiet: null, strangers: [], slackManifest: '{"display":"gravit"}' } } });
  assert.equal((sl.match(/<input/g) ?? []).length, 2);
  assert.match(sl, /display&quot;:&quot;gravit|display":"gravit/);
  assert.match(sl, /data-action="connectCopy"/);
  const im = draw([card('c', 'imessage')], 'kc', stateWith(live('imessage', 'key')));
  assert.equal((im.match(/<input/g) ?? []).length, 3); // project, secret, number: the region is a select
  assert.match(im, /<select/);
  assert.match(im, /data-field="third"/);
});

test('a key card is live in a window that holds no flow, while it is the newest', () => {
  const ms = [card('a')];
  assert.match(draw(ms, 'ka', stateWith(null)), /data-action="connectSave"/);
  const older = [card('a'), line('l1', 'key refused', 'bad'), card('b')];
  assert.doesNotMatch(draw(older, 'ka', stateWith(null)), /connectSave/);
  assert.match(draw(older, 'kb', stateWith(null)), /connectSave/);
});

test('a key card shows the Account words in place, and busy disables Save', () => {
  const html = draw([card('a')], 'ka', stateWith(live('telegram', 'key', { error: 'Telegram rejected the token' })));
  assert.match(text(html), /Telegram rejected the token/);
  assert.match(draw([card('a')], 'ka', stateWith(live('telegram', 'key', { busy: true }))), /data-action="connectSave"[^>]*disabled|disabled[^>]*data-action="connectSave"/);
});

test('say-hi and is-this-you cards are live in the holding window with their keys', () => {
  const ms = [card('a'), line('l1', 'key taken', 'bot @me_bot'), card('b')];
  const hi = draw(ms, 'kb', stateWith(live('telegram', 'hi')));
  assert.match(hi, /href="https:\/\/t\.me\/me_bot"/);
  assert.match(hi, /<img[^>]*class="identity-qr"[^>]*src="data:image\/svg\+xml;base64,/);
  for (const a of ['connectCopy', 'connectCancel']) assert.match(hi, new RegExp(`data-action="${a}"`));
  const ms2 = [...ms, line('l2', 'heard someone', 'id …789'), card('c')];
  const who = draw(ms2, 'kc', stateWith(live('telegram', 'who')));
  const wt = text(who);
  for (const s of ['Eve Stranger', '@eve', '…789', 'hello there']) assert.ok(wt.includes(s), s);
  for (const a of ['connectNotMe', 'connectThisIsMe']) assert.match(who, new RegExp(`data-action="${a}"`));
});

test('settled cards read one outcome line each', () => {
  const held = [card('a'), line('l1', 'key taken', 'bot @me_bot')];
  assert.match(text(draw(held, 'ka', stateWith(null))), /Held by your Account · into the vault once you confirm it's you/);
  const full = [card('a'), line('l1', 'key taken', 'bot @me_bot'), card('b'), line('l2', 'heard someone', 'id …789'), card('c'), line('l3', 'connected', '@me_bot')];
  const s = stateWith(null);
  assert.match(text(draw(full, 'kb', s)), /Heard/);
  assert.match(text(draw(full, 'kc', s)), /This is me · connected/);
  const words = { 'not me': 'Not me', stopped: 'Stopped', expired: 'Expired', lost: 'Lost' };
  for (const [o, w] of Object.entries(words)) {
    const ms = [card('a'), line('l1', 'key taken', 'bot @x'), card('b'), line('l2', 'heard someone', 'id …1'), card('c'), line('l3', o)];
    assert.ok(text(draw(ms, 'kc', s)).includes(w), o);
  }
  for (const m of full.filter(x => x.kind === 'connect')) assert.doesNotMatch(draw(full, m.id, s), /<input|data-action="connect(Save|ThisIsMe)"/);
});

test('a settled connected card says who gravit speaks as, who it talks with and links What reaches you where', () => {
  const ms = [card('a'), line('l1', 'key taken', 'bot @me_bot'), card('b'), line('l2', 'heard someone', 'id …1'), card('c'), line('l3', 'connected', '@me_bot')];
  const state = { ...stateWith(null), identity: { data: { ok: true, networks: [{ network: 'telegram', state: 'connected', speaksAs: '@me_bot', talksOnlyWith: 'Pan' }], routing: {}, quiet: null, strangers: [] } } };
  const html = draw(ms, 'kc', state);
  assert.match(html, /href="#\/account\/identity"/);
  assert.match(text(html), /What reaches you where/);
});

test('another window: say-hi and is-this-you without an outcome, a flow held for another network or step', () => {
  const ms = [card('a'), line('l1', 'key taken', 'bot @x'), card('b')];
  assert.match(text(draw(ms, 'kb', stateWith(live('slack', 'key')))), /Under way in another window/);
  const who = [...ms, line('l2', 'heard someone', 'id …1'), card('c')];
  assert.match(text(draw(who, 'kc', stateWith(live('telegram', 'hi')))), /Under way in another window/);
  assert.doesNotMatch(draw(who, 'kc', stateWith(live('telegram', 'hi'))), /connectThisIsMe/);
});

test('a window with no flow: the newest say-hi or is-this-you reads under way elsewhere or left here, with Start again; a key card never does', () => {
  const ms = [card('a'), line('l1', 'key taken', 'bot @x'), card('b')];
  const h = draw(ms, 'kb', stateWith(null));
  assert.match(text(h), /Under way in another window, or left here\. Start again$/);
  assert.match(h, /data-action="connectStartAgain"[^>]*data-network="telegram"|data-network="telegram"[^>]*data-action="connectStartAgain"/);
  const who = [...ms, line('l2', 'heard someone', 'id …1'), card('c')];
  assert.match(text(draw(who, 'kc', stateWith(null))), /Under way in another window, or left here\. Start again$/);
  assert.doesNotMatch(text(draw([card('a')], 'ka', stateWith(null))), /left|another window/);
  // a window holding a flow for another network or step says only the one thing, with no key
  const other = draw(ms, 'kb', stateWith(live('slack', 'key')));
  assert.match(text(other), /Under way in another window$/);
  assert.doesNotMatch(other, /connectStartAgain|left here/);
});

test('a card in a conversation other than the one conversation (History) is inert: no fields, no keys', () => {
  const ms = [card('a'), line('l1', 'key taken', 'bot @x'), card('b')];
  const other = { id: 'old', kind: 'conversation', messages: ms };
  const flowHere = stateWith(live('telegram', 'hi'));
  const hi = renderMessage(ms.find(m => m.id === 'kb'), other, flowHere);
  assert.match(text(hi), /Not finished here$/);
  assert.doesNotMatch(hi, /data-action=|<input/);
  const key = renderMessage(card('z'), { id: 'old', kind: 'conversation', messages: [card('z')] }, stateWith(live('telegram', 'key')));
  assert.match(text(key), /Not finished here$/);
  assert.doesNotMatch(key, /data-action=|<input/);
  // a card with an outcome reads it, as anywhere
  assert.match(text(renderMessage(ms[0], other, flowHere)), /Held by your Account/);
  const refused = [card('r'), line('lr', 'key refused', 'Telegram rejected that token.')];
  const r = renderMessage(refused[0], { id: 'old', kind: 'conversation', messages: refused }, stateWith(null));
  assert.match(text(r), /Key refused$/);
  assert.doesNotMatch(r, /data-action=|<input/);
});

test('a refused key card stays live for another try, with the Account\'s words, until a newer card or line', () => {
  const ms = [card('a'), line('l1', 'key refused', 'Telegram rejected that token.')];
  const here = draw(ms, 'ka', stateWith(live('telegram', 'key', { error: 'Telegram rejected that token.' })));
  assert.match(here, /data-action="connectSave"/);
  assert.match(text(here), /Telegram rejected that token\./);
  // in a window with no flow, the words come from the line
  const elsewhere = draw(ms, 'ka', stateWith(null));
  assert.match(elsewhere, /data-action="connectSave"/);
  assert.match(text(elsewhere), /Telegram rejected that token\./);
  // a newer card takes over; the refused one settles where it stands
  assert.match(text(draw([...ms, card('b')], 'ka', stateWith(null))), /Key refused$/);
  // the next try's line settles it as that line says
  assert.match(text(draw([...ms, line('l2', 'key taken', 'bot @x')], 'ka', stateWith(null))), /Held by your Account/);
});

test('a line that did not reach gravit: the newest card says so and still works', () => {
  const ms = [card('a'), line('l1', 'key taken', 'bot @x'), card('b')];
  const html = draw(ms, 'kb', stateWith(live('telegram', 'hi'), { connectUnsent: 'telegram' }));
  assert.match(text(html), /Could not tell gravit; the card still works/);
  assert.match(html, /data-action="connectCancel"/);
  assert.doesNotMatch(text(draw(ms, 'ka', stateWith(live('telegram', 'hi'), { connectUnsent: 'telegram' }))), /Could not tell/);
  assert.doesNotMatch(text(draw(ms, 'kb', stateWith(live('telegram', 'hi'), { connectUnsent: 'slack' }))), /Could not tell/);
});

test('a folded card reads The card is above', () => {
  const ms = [card('a'), card('b')];
  const html = draw(ms, 'kb', stateWith(null));
  assert.match(text(html), /The card is above$/);
  assert.doesNotMatch(html, /connectSave|<input/);
});

test('a connect line is a centred status line, not a bubble, built from the parsed fields only', () => {
  const html = renderMessage(line('l1', 'key taken', 'bot @me_bot'), conv([]), stateWith(null));
  assert.match(html, /class="sysline[^"]*"/);
  assert.doesNotMatch(html, /bubble/);
  assert.equal(text(html), 'Key taken · @me_bot');
  assert.equal(text(renderMessage(line('l2', 'heard someone', 'id …789'), conv([]), stateWith(null))), 'Heard someone · …789');
  assert.equal(text(renderMessage(line('l3', 'stopped'), conv([]), stateWith(null))), 'Stopped');
  assert.equal(text(renderMessage(line('l4', 'connected', '@me_bot'), conv([]), stateWith(null))), 'Connected · @me_bot');
  // only the first line parses; nothing after it, and no detail of an outcome that has none, is drawn
  assert.equal(text(renderMessage(you('l5', connectLine('telegram', 'stopped') + '\nsk-SECRET'), conv([]), stateWith(null))), 'Stopped');
  assert.equal(text(renderMessage(you('l6', '[connect · telegram · stopped · Eve says hello]'), conv([]), stateWith(null))), 'Stopped');
  // a line that is not a connect line stays the operator's bubble
  assert.match(renderMessage(you('l7', 'hello'), conv([]), stateWith(null)), /bubble you/);
  assert.match(renderMessage(you('l8', 'x [connect · telegram · stopped]'), conv([]), stateWith(null)), /bubble you/);
});

test('a fallback card is the same card marked From the page', () => {
  const state = stateWith(live('telegram', 'hi'));
  const html = renderConnectFallback('telegram', 'hi', state);
  assert.match(text(html), /From the page/);
  assert.match(html, /data-action="connectCancel"/);
  const key = renderConnectFallback('telegram', 'key', stateWith(live('telegram', 'key')));
  assert.match(key, /connectSave/);
  assert.match(text(key), /From the page/);
});

test('every new word is in both tables', () => {
  const keys = Object.keys(EN).filter(k => k.startsWith('thread.connect.'));
  assert.ok(keys.length >= 15);
  for (const k of keys) assert.ok(Object.hasOwn(ZH, k), `${k} missing from zh`);
});
