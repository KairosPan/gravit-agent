// host/identity-flow.js: the connect mechanics over a fake door, with no store and no drawer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { connectMechanics, TOKEN_PATHS, pendingOf, connectRoutingOf, fingerprintOf } from '../../client/js/host/identity-flow.js';
import { ACT } from '../../client/js/host/act.js';

const TOKEN = '7000000001:AAFakeTokenForTestsOnly_abcdefghijklmn';
const PENDING = {
  id: '0123456789abcdef0123456789abcdef', network: 'telegram', bot: { id: '777', username: 'gravit_desk_bot', name: 'gravit' },
  link: 'https://t.me/gravit_desk_bot', qr: '', expiresAt: '2026-11-04T15:10:00.000Z', state: 'heard',
  sender: { id: '555000123', name: 'Pan', handle: '@pan', masked: '…123', text: '/start' },
};
const EMPTY_READ = { ok: true, networks: [], routing: { chat: [], alerts: [], brief: [], cards: [], fills: [] }, quiet: null, strangers: [] };

function rig({ answer = { status: 200, body: { ok: true, pending: PENDING } }, getAnswer = null } = {}) {
  const posts = [];
  const post = async (path, body) => { posts.push({ path, body }); return typeof answer === 'function' ? answer(path, body) : answer; };
  const getJson = async path => { if (getAnswer) return getAnswer(path); throw { status: 404, body: {} }; };
  return { posts, m: connectMechanics({ getJson, post, subtle: webcrypto.subtle }) };
}

test('sendKey clears secret fields and posts once with keyHash and salt', async () => {
  const { posts, m } = rig();
  const first = { value: `  ${TOKEN} ` };
  const r = await m.sendKey('telegram', { first }, 'US');
  assert.equal(first.value, '');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, TOKEN_PATHS.telegram);
  assert.equal(posts[0].body.token, TOKEN);
  assert.match(posts[0].body.keyHash, /^[0-9a-f]{64}$/);
  assert.match(posts[0].body.salt, /^[0-9a-f]{32}$/);
  assert.equal(r.pending.id, PENDING.id);
  assert.deepEqual(Object.keys(r.fp).sort(), ['keyHash', 'salt']);
  assert.ok(!JSON.stringify(r).includes(TOKEN));
});

test('sendKey replaces words that carry the token', async () => {
  const { m } = rig({ answer: { status: 409, body: { ok: false, error: `bad token ${TOKEN} here` } } });
  const r = await m.sendKey('telegram', { first: { value: TOKEN } });
  assert.ok(r.refused);
  assert.ok(!JSON.stringify(r.refused).includes(TOKEN));
  assert.equal(r.pending, undefined);
});

test('sendKey with an empty field posts nothing', async () => {
  const { posts, m } = rig();
  const r = await m.sendKey('telegram', { first: { value: '  ' } });
  assert.ok(r.refused);
  assert.equal(posts.length, 0);
});

test('sendKey marks its own refusals local (empty, number shape, no subtle) and the Account\'s not', async () => {
  const { posts, m } = rig();
  assert.equal((await m.sendKey('telegram', { first: { value: '' } })).local, true);
  assert.equal((await m.sendKey('slack', { first: { value: 'xapp-1' }, second: { value: '' } })).local, true);
  assert.equal((await m.sendKey('imessage', { first: { value: 'proj' }, second: { value: 'secret' }, third: { value: '12' } }, 'US')).local, true);
  const none = connectMechanics({ getJson: async () => ({}), post: async () => ({ status: 200, body: {} }), subtle: null });
  assert.equal((await none.sendKey('telegram', { first: { value: TOKEN } })).local, true);
  assert.equal(posts.length, 0);
  const refusedHere = rig({ answer: { status: 409, body: { ok: false, error: 'Telegram rejected that token.' } } });
  const r = await refusedHere.m.sendKey('telegram', { first: { value: TOKEN } });
  assert.equal(r.refused, 'Telegram rejected that token.');
  assert.equal(r.local, undefined);
});

test('Slack sendKey replaces the Account\'s words when they carry either token', async () => {
  const APP = 'xapp-1-A0123456789-1234567890-abcdef0123456789';
  const BOT = 'xox' + 'b-1234567890-0987654321-AbCdEfGhIjKlMnOpQrStUvWx';
  for (const leaked of [APP, BOT]) {
    const { posts, m } = rig({ answer: { status: 409, body: { ok: false, error: `token ${leaked} is no good` } } });
    const r = await m.sendKey('slack', { first: { value: APP }, second: { value: BOT } });
    assert.equal(posts.length, 1);
    assert.equal(posts[0].path, TOKEN_PATHS.slack);
    assert.ok(r.refused);
    assert.equal(r.local, undefined);
    const words = JSON.stringify(r.refused);
    assert.ok(!words.includes(APP) && !words.includes(BOT), 'no token in the words');
    assert.match(words, /identity\.connect\.slackRefused/, 'the drawer\'s own Slack words stand in');
  }
});

test('readPending maps 404 to gone, a body to pending, anything else to silent', async () => {
  let a = rig({ getAnswer: () => { throw { status: 404, body: { error: 'It is gone.' } }; } });
  assert.deepEqual(await a.m.readPending('x'), { gone: 'It is gone.' });
  a = rig({ getAnswer: () => ({ ok: true, pending: PENDING }) });
  assert.equal((await a.m.readPending('x')).pending.id, PENDING.id);
  a = rig({ getAnswer: () => { throw { status: 500 }; } });
  assert.deepEqual(await a.m.readPending('x'), { silent: true });
});

test('notMe returns the pending again, or the account words', async () => {
  let a = rig();
  assert.equal((await a.m.notMe('x')).pending.id, PENDING.id);
  assert.equal(a.posts[0].body.id, 'x');
  a = rig({ answer: { status: 409, body: { ok: false, error: 'No.' } } });
  assert.equal((await a.m.notMe('x')).refused, 'No.');
});

test('connect uses the given identity read for the routing', async () => {
  const read = { ...EMPTY_READ, routing: { chat: ['slack'], alerts: [], brief: [], cards: [], fills: [] } };
  const { posts, m } = rig({ answer: { status: 200, body: { ok: true } } });
  const r = await m.connect(pendingOf({ pending: PENDING }), { keyHash: 'a'.repeat(64), salt: 'b'.repeat(32) }, 'telegram', read);
  assert.deepEqual(r, { ok: true });
  assert.equal(posts[0].path, ACT);
  const seed = posts[0].body.action;
  assert.equal(seed.speaksAs ?? seed.params?.speaksAs ?? JSON.stringify(seed).match(/@gravit_desk_bot/)?.[0], '@gravit_desk_bot');
  assert.ok(JSON.stringify(seed).includes(connectRoutingOf(read, 'telegram')));
  assert.ok(JSON.stringify(seed).includes('slack'));
});

test('connect refuses a pending with no sender, and carries the account words', async () => {
  const { posts, m } = rig({ answer: { status: 409, body: { ok: false, error: 'Nope.' } } });
  assert.ok((await m.connect({ ...pendingOf({ pending: PENDING }), sender: undefined }, { keyHash: 'a', salt: 'b' }, 'telegram', EMPTY_READ)).refused);
  assert.equal(posts.length, 0);
  const r = await m.connect(pendingOf({ pending: PENDING }), await fingerprintOf(webcrypto.subtle, TOKEN), 'telegram', EMPTY_READ);
  assert.equal(r.refused, 'Nope.');
});

test('drop posts the id and swallows errors', async () => {
  const { posts, m } = rig();
  await m.drop('abc');
  assert.deepEqual(posts[0].body, { id: 'abc' });
  assert.match(posts[0].path, /pending\/drop$/);
  const bad = connectMechanics({ getJson: async () => null, post: async () => { throw new Error('x'); }, subtle: webcrypto.subtle });
  await bad.drop('abc');
  await bad.drop('');
});
