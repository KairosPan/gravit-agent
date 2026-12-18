// face/client/js/host/identity-flow.js — the connect mechanics shared by the Identity drawer (host/identity.js) and the conversation's
// connect cards: what each step posts or reads, and nothing else. No store, no drawer state, no timers: everything comes in as an
// argument. A token or secret is read from its field, the field cleared, fingerprinted here and posted ONCE inside `sendKey`'s one
// call; it lives nowhere else — never returned, stored, logged or put into an error's words.
import { routeRows, routingOf, formatRouting } from './identity-view.js';
import { identityActionOf } from './sheet-identity.js';
import { postAct } from './act.js';
import { refusedAt, whyOf } from './owner-view.js';
import { said } from '../i18n/words.js';
import { phoneFrom, DEFAULT_REGION } from './regions.js';

/** Each network's token route (the face's proxy to the account's). */
export const TOKEN_PATHS = {
  telegram: '/data/account/identity/telegram/token', slack: '/data/account/identity/slack/token', imessage: '/data/account/identity/imessage/token',
};
/** A number as the account takes it on iMessage's sheet 1: E.164, a + then the country code and the number (photon-link.ts E164). */
export const E164 = /^\+[1-9]\d{6,14}$/;
const PENDING_PATH = '/data/account/identity/pending';
const NOT_ME_PATH = '/data/account/identity/pending/not-me';
const DROP_PATH = '/data/account/identity/pending/drop';

// the drawer's own words, each a said read when drawn
export const CONNECT_WORDS = {
  empty: () => said('identity.connect.empty'),
  noSubtle: () => said('identity.connect.noSubtle'),
  refused: () => said('identity.connect.refused'),
  slackRefused: () => said('identity.connect.slackRefused'),
  slackNoApp: () => said('identity.connect.slackNoApp'),
  slackNoBot: () => said('identity.connect.slackNoBot'),
  slackNone: () => said('identity.connect.slackNone'),
  imessageRefused: () => said('identity.connect.imessageRefused'),
  imessageShape: () => said('identity.connect.imessageShape'),
  expired: () => said('identity.connect.expired'),
  noSender: () => said('identity.connect.noSender'),
};

const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const hex = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
const randomOf = n => globalThis.crypto.getRandomValues(new Uint8Array(n));

/** The token's fingerprint, as the account checks it (brain-keys.ts keyHashOf): `salt` 16 random bytes as 32 lower-case hex,
 *  `keyHash` the hex SHA-256 of the salt's bytes then the token's UTF-8 bytes. */
export async function fingerprintOf(subtle, token, random = randomOf) {
  const salt = random(16);
  const bytes = new TextEncoder().encode(token);
  const both = new Uint8Array(salt.length + bytes.length);
  both.set(salt);
  both.set(bytes, salt.length);
  try {
    const digest = await subtle.digest('SHA-256', both);
    return { salt: hex(salt), keyHash: hex(new Uint8Array(digest)) };
  } finally {
    both.fill(0);
    bytes.fill(0);
  }
}

// the pending connection as the account answered it, its fields of their shapes; anything else is no answer
export function pendingOf(body) {
  const p = body?.pending;
  if (!isRecord(p) || typeof p.id !== 'string' || p.id === '' || !isRecord(p.bot)) return null;
  const sender = isRecord(p.sender)
    ? {
      id: str(p.sender.id), name: str(p.sender.name), handle: str(p.sender.handle), masked: str(p.sender.masked), text: str(p.sender.text),
      ...(typeof p.sender.userId === 'string' ? { userId: p.sender.userId } : {}),
    }
    : null;
  const workspace = str(p.workspace) || str(p.bot.workspace);
  const heard = isRecord(p.strangerHeard) && str(p.strangerHeard.masked) ? { masked: str(p.strangerHeard.masked), at: str(p.strangerHeard.at) } : null;
  return {
    id: p.id, network: str(p.network) || 'telegram',
    bot: { id: str(p.bot.id), username: str(p.bot.username), name: str(p.bot.name) },
    ...(workspace ? { workspace } : {}),
    link: str(p.link), qr: str(p.qr), expiresAt: str(p.expiresAt), state: str(p.state),
    ...(sender ? { sender } : {}),
    ...(heard ? { strangerHeard: heard } : {}),
  };
}

/** The routing a fresh connection signs (the plan's ruling 4): the routing now, `network` ticked in every row. */
export function connectRoutingOf(read, network = 'telegram') {
  const now = routingOf(read);
  return formatRouting(Object.fromEntries(routeRows().map(([row]) => [row, [...(now[row] ?? []), network]])));
}

/**
 * The mechanics over the page's own reads and posts. `getJson(path)` rejects with `{ status, body }` on an HTTP error; `post(path,
 * body)` answers `{ status, body }` (host/owner.js postVia's shape).
 */
export function connectMechanics({ getJson, post, subtle, random = randomOf }) {
  // a field's value, trimmed, and the field cleared at once
  const take = input => {
    const v = typeof input?.value === 'string' ? input.value.trim() : '';
    if (input) input.value = '';
    return v;
  };
  const keep = input => (typeof input?.value === 'string' ? input.value.trim() : '');

  /** The key step: `inputs` `{ first, second, third }` are the fields (Telegram: `first` the token; Slack: the app-level and bot
   *  tokens; iMessage: project ID, project secret and the operator's number, `region` naming the number's country). The token and
   *  secret fields are cleared synchronously, before the first await (a caller that re-renders must call it first), the fingerprint made here and everything posted once. `{ pending, fp }` when the account
   *  took it, else `{ refused }`, words that never carry the token or the secret; a refusal made here, before anything was posted
   *  (a field empty, a number of the wrong shape, no fingerprint), is `{ refused, local: true }`. */
  async function sendKey(network, inputs, region) {
    const slack = network === 'slack';
    const imessage = network === 'imessage';
    let token = imessage ? keep(inputs?.first) : take(inputs?.first);
    let bot = slack || imessage ? take(inputs?.second) : '';
    const phone = imessage ? phoneFrom(region ?? DEFAULT_REGION, keep(inputs?.third)) : '';
    const missing = slack ? !token || !bot : imessage ? !token || !bot || !E164.test(phone) : !token;
    if (missing) {
      const empty = imessage ? CONNECT_WORDS.imessageShape : !slack ? CONNECT_WORDS.empty : !token && !bot ? CONNECT_WORDS.slackNone : !token ? CONNECT_WORDS.slackNoApp : CONNECT_WORDS.slackNoBot;
      token = ''; bot = '';
      return { refused: empty(), local: true };
    }
    if (!subtle || typeof subtle.digest !== 'function') { token = ''; bot = ''; return { refused: CONNECT_WORDS.noSubtle(), local: true }; }
    const refused = slack ? CONNECT_WORDS.slackRefused() : imessage ? CONNECT_WORDS.imessageRefused() : CONNECT_WORDS.refused();
    let fp = null;
    let r = null;
    let words = '';
    let local = false; // the fingerprint failed here: no post was made
    try {
      // Slack's fingerprint is over app ‖ 0x00 ‖ bot, iMessage's over project ID ‖ 0x00 ‖ secret (none holds a NUL, so the join is
      // unambiguous): the account's keyMatches
      fp = await fingerprintOf(subtle, slack || imessage ? `${token}\u0000${bot}` : token, random);
      r = slack
        ? await post(TOKEN_PATHS.slack, { appToken: token, botToken: bot, keyHash: fp.keyHash, salt: fp.salt })
        : imessage
          ? await post(TOKEN_PATHS.imessage, { projectId: token, projectSecret: bot, phone, keyHash: fp.keyHash, salt: fp.salt })
          : await post(TOKEN_PATHS.telegram, { token, keyHash: fp.keyHash, salt: fp.salt });
      // the account's words, never a token's or a secret's: a sentence that carried one would be replaced
      words = whyOf(r);
      if (typeof words === 'string' && ((!imessage && words.includes(token)) || (bot && words.includes(bot)))) words = refused;
    } catch {
      words = fp ? refused : CONNECT_WORDS.noSubtle();
      local = !fp;
    } finally {
      token = '';
      bot = '';
    }
    const p = r && !refusedAt(r) ? pendingOf(r.body) : null;
    if (!p) return local ? { refused: words, local: true } : { refused: words || refused };
    return { pending: p, fp };
  }

  /** The pending connection read past the face's cache: `{ pending }`, `{ gone }` (the account's 404 words, or the expired words)
   *  or `{ silent: true }` (no answer, or one that is no pending connection). */
  async function readPending(id) {
    let body = null;
    try {
      body = await getJson(`${PENDING_PATH}?id=${encodeURIComponent(id)}&fresh=1`);
    } catch (err) {
      if (err?.status === 404) return { gone: str(err?.body?.error) || CONNECT_WORDS.expired() };
    }
    const p = pendingOf(body);
    return p ? { pending: p } : { silent: true };
  }

  /** That sender is a stranger: `{ pending }` (waiting again) or `{ refused }` with the account's words. */
  async function notMe(id) {
    const r = await post(NOT_ME_PATH, { id });
    const p = !refusedAt(r) ? pendingOf(r.body) : null;
    return p ? { pending: p } : { refused: whyOf(r) || CONNECT_WORDS.expired() };
  }

  /** connectNetwork posted unsigned, from the pending connection, the fingerprint and the routing a fresh connection sends over
   *  `identityRead` (the Identity read's data). `{ ok: true }` or `{ refused }` with the account's words. */
  async function connect(pending, fp, network, identityRead) {
    const p = pending;
    if (!p?.sender?.id || !p.bot?.id || !p.bot?.username) return { refused: CONNECT_WORDS.noSender() };
    const net = network === 'slack' || network === 'imessage' ? network : 'telegram';
    // iMessage's handles are numbers, with no @: the line gravit speaks from, and the operator's number
    const imessage = net === 'imessage';
    const seed = {
      network: net, pending: p.id, botId: p.bot.id, speaksAs: imessage ? p.bot.username : `@${p.bot.username}`, operatorId: p.sender.id,
      talksOnlyWith: imessage ? p.sender.handle : p.sender.handle || p.sender.masked, routing: connectRoutingOf(identityRead, net),
      keyHash: fp?.keyHash, salt: fp?.salt,
    };
    const action = identityActionOf('connectNetwork', seed);
    if (typeof action === 'string') return { refused: action };
    const r = await postAct(post, action);
    return r.ok ? { ok: true } : { refused: r.said };
  }

  /** Drop the pending connection; an error is swallowed. */
  const drop = id => (typeof id === 'string' && id !== '' ? post(DROP_PATH, { id }).then(() => undefined, () => undefined) : Promise.resolve());

  return { sendKey, readPending, notMe, connect, drop };
}
