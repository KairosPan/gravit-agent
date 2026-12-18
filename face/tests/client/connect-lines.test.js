// The connect lines and the card stages read from the thread (spec 2026-12-18 guided connect §6.3, §6.5, §6.7).
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONNECT_OUTCOMES, ENDS_FLOW, connectLine, parseConnectLine, stageAfter, cardStages, fallbackNeeded } from '../../client/js/host/connect-lines.js';

const you = (id, text) => ({ id, from: 'you', kind: 'text', text });
const line = (id, outcome, detail, network = 'telegram') => you(id, connectLine(network, outcome, detail));
const card = (id, network = 'telegram') => ({ id: 'u' + id, from: 'gravit', kind: 'connect', data: { callId: id, network } });
const say = (id, text) => ({ id, from: 'gravit', kind: 'text', text });

test('every outcome round-trips through its line', () => {
  assert.equal(CONNECT_OUTCOMES.length, 9);
  for (const o of CONNECT_OUTCOMES) {
    assert.deepEqual(parseConnectLine(connectLine('slack', o)), { network: 'slack', outcome: o, detail: null });
    assert.deepEqual(parseConnectLine(connectLine('imessage', o, 'x · y')), { network: 'imessage', outcome: o, detail: 'x · y' });
  }
  assert.equal(connectLine('telegram', 'key taken', 'bot @a_bot'), '[connect · telegram · key taken · bot @a_bot]');
  assert.deepEqual([...ENDS_FLOW].sort(), ['connected', 'expired', 'lost', 'stopped']);
});

test('parse takes only a whole first line with the exact prefix', () => {
  assert.equal(parseConnectLine('hello [connect · telegram · stopped]'), null);
  assert.equal(parseConnectLine('[connect ·x telegram · stopped]'), null);
  assert.equal(parseConnectLine('[connect · matrix · stopped]'), null);
  assert.equal(parseConnectLine('[connect · telegram · nope]'), null);
  assert.equal(parseConnectLine(undefined), null);
  assert.equal(parseConnectLine('[connect · telegram · stopped]\nmore').outcome, 'stopped');
  assert.equal(parseConnectLine('first\n[connect · telegram · stopped]'), null);
});

test('key refused detail is cut at 160 characters, others are not', () => {
  const long = 'x'.repeat(300);
  assert.equal(parseConnectLine(connectLine('telegram', 'key refused', long)).detail.length, 160);
  assert.equal(parseConnectLine(connectLine('telegram', 'key taken', long)).detail.length, 300);
});

test('stage after each outcome', () => {
  assert.equal(stageAfter(null), 'key');
  assert.equal(stageAfter('key refused'), 'key');
  for (const o of ['key taken', 'not me', 'conflict']) assert.equal(stageAfter(o), 'hi');
  assert.equal(stageAfter('heard someone'), 'who');
  for (const o of ENDS_FLOW) assert.equal(stageAfter(o), null);
});

test('cardStages: key, hi, who with their outcomes', () => {
  const msgs = [
    you('a', 'Connect Telegram'), card('c1'),
    line('l1', 'key taken', 'bot @x_bot'), card('c2'),
    line('l2', 'heard someone', 'id …789'), card('c3'),
    line('l3', 'connected', '@x_bot'),
  ];
  const s = cardStages(msgs, 'telegram');
  assert.deepEqual([...s], [
    ['uc1', { stage: 'key', outcome: 'key taken' }],
    ['uc2', { stage: 'hi', outcome: 'heard someone' }],
    ['uc3', { stage: 'who', outcome: 'connected' }],
  ]);
});

test('cardStages: a card before any line or after an ending is a key card; other networks ignored', () => {
  const msgs = [
    card('c0'), line('l1', 'key taken'), line('l2', 'connected'), card('c1'),
    you('a', 'Connect Slack'), card('s1', 'slack'),
  ];
  const t = cardStages(msgs, 'telegram');
  assert.equal(t.get('uc0').stage, 'key');
  assert.equal(t.get('uc1').stage, 'key');
  assert.equal(t.get('uc1').outcome, null);
  assert.equal(t.get('uc1').folded, undefined);
  assert.equal(t.get('uc0').folded, undefined);
  assert.equal(t.has('us1'), false);
  assert.equal(cardStages(msgs, 'slack').get('us1').stage, 'key');
});

test('cardStages: a card after a fallback for its line, or a duplicate call, is folded and keeps its stage', () => {
  const msgs = [line('l1', 'key taken'), card('c1'), card('c2')];
  const withFb = cardStages(msgs, 'telegram', { fallbacks: new Set(['l1']) });
  assert.deepEqual(withFb.get('uc1'), { stage: 'hi', outcome: null, folded: true });
  const dup = cardStages(msgs, 'telegram');
  assert.deepEqual(dup.get('uc1'), { stage: 'hi', outcome: null });
  assert.deepEqual(dup.get('uc2'), { stage: 'hi', outcome: null, folded: true });
});

test('fallbackNeeded: null before 8000 ms, a stage at 8000, at once when queued', () => {
  const msgs = [you('a', 'Connect Telegram'), card('c1'), line('l1', 'key taken'), say('g', 'Open the link')];
  assert.equal(fallbackNeeded(msgs, 'telegram', { sentAt: 1000 }, 8999), null);
  assert.deepEqual(fallbackNeeded(msgs, 'telegram', { sentAt: 1000 }, 9000), { stage: 'hi', afterLineId: 'l1' });
  assert.deepEqual(fallbackNeeded(msgs, 'telegram', { sentAt: 1000, queued: true }, 1001), { stage: 'hi', afterLineId: 'l1' });
  assert.equal(fallbackNeeded(msgs, 'telegram', { sentAt: 1000, fallbacks: new Set(['l1']) }, 20000), null);
  assert.equal(fallbackNeeded([...msgs, card('c2')], 'telegram', { queued: true }, 20000), null);
});

test('fallbackNeeded: null after a flow-ending line; none for another network', () => {
  const msgs = [you('a', 'Connect Telegram'), line('l1', 'key taken'), line('l2', 'stopped')];
  assert.equal(fallbackNeeded(msgs, 'telegram', { queued: true }, 1), null);
  assert.equal(fallbackNeeded([line('l1', 'key taken')], 'slack', { queued: true }, 1), null);
});

test('fallbackNeeded: after Connect <Network>, with or without the page tag, a key card', () => {
  assert.deepEqual(fallbackNeeded([you('a', 'Connect Telegram')], 'telegram', { sentAt: 0 }, 8000), { stage: 'key', afterLineId: 'a' });
  const tagged = [line('l0', 'stopped'), you('b', '[on screen · Account]\nConnect iMessage')];
  assert.deepEqual(fallbackNeeded(tagged, 'imessage', { queued: true }, 0), { stage: 'key', afterLineId: 'b' });
  assert.equal(fallbackNeeded([you('a', 'Connect Telegram'), card('c1')], 'telegram', { queued: true }, 0), null);
  assert.equal(fallbackNeeded([you('a', 'tell me about Connect Telegram')], 'telegram', { queued: true }, 0), null);
});
