// The composer guard's reading (spec 2026-12-18 guided connect §6.8).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyIn, tokenOf } from '../../client/js/host/secret-guard.js';

test('keyIn finds a Telegram token and each Slack shape', () => {
  assert.equal(keyIn('use 123456789:AAEhBOweik6ad_secret_token_value_xyz now'), 'telegram');
  assert.equal(keyIn('xapp-1-A0123456789-1234567890-abcdef'), 'slack');
  assert.equal(keyIn('xox' + 'b-1234567890-0987654321-AbCdEf'), 'slack');
  assert.equal(keyIn('xox' + 'p-1234567890-0987654321'), 'slack');
});

test('keyIn ignores a time, a URL, a ticker and empty input', () => {
  for (const t of ['meet at 12:30', 'https://example.com:8080/path/to/page', 'NVDA 1234567:short', 'xox' + 'b-', '', null, undefined]) assert.equal(keyIn(t), null, String(t));
});

test('tokenOf names the key card field: xapp first, xoxb second, other Slack tokens none', () => {
  assert.equal(tokenOf('123456789:AAEhBOweik6ad_secret_token_value_xyz').field, 'first');
  assert.equal(tokenOf('xapp-1-A0123456789-abcdef').field, 'first');
  assert.equal(tokenOf('xox' + 'b-1234567890-abcdef').field, 'second');
  assert.equal(tokenOf('xox' + 'p-1234567890-abcdef').field, null);
});
