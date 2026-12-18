// face/client/js/host/identity.js — Account › Identity's Connect Telegram (plan B1b Task 2, spec §5.2–§5.3) and Install app… for
// Slack (plan B2 Task 7) and Connect iMessage through Photon (the iMessage plan): three sheets as the Identity drawer, over the
// account's pending connection (plan B1a's routes, through the face's proxy); and, since sign-only-money (§4.1-§4.3, §5.3), every
// Identity act unsigned through the account's door (host/act.js): This is me connects, Disconnect… and Block after their one-step
// confirm (app.js), the grid's and quiet hours' Save at once — from any page, signing or not.
//
//   Sheet 1, Bot token (Telegram), App tokens (Slack) or Photon project (iMessage): Next reads the token, Slack's app-level and bot
//     tokens, or iMessage's project ID, project secret and number, from their fields, clears the secret ones, makes the fingerprint in
//     the browser (keyHash = hex sha256(salt ‖ token), Slack's over app ‖ 0x00 ‖ bot, iMessage's over project ID ‖ 0x00 ‖ secret, 16
//     random bytes of salt) and posts them ONCE, beside it, to the network's token route. A token or secret lives in this module's one
//     call and nowhere else: never the store, a reducer, storage, a log or an error's words.
//   Sheet 2, Say hi: the pending connection read every PENDING_POLL_MS until the bot hears a private message, never past the
//     connection's time (its expiresAt; one that cannot be read, PENDING_WAIT_MS from when sheet 2 began); a read with no answer says
//     the account is not answering and reads again.
//   Sheet 3, Is this you?: Not me counts that sender a stranger and waits again; This is me posts connectNetwork (the pending
//     connection, the fingerprint and the routing a fresh connection sends) and, taken, closes the drawer and reads Identity again;
//     refused, sheet 3 stays with the account's words and Start again.
//
// Closing the drawer, Back from sheet 2 and Start again drop the pending connection at once; a page that reloads holds none (the
// store keeps no connection) and the account's ten minutes cover a tab that died.
import { routingOf, formatRouting, identityOf } from './identity-view.js';
import { identityActionOf } from './sheet-identity.js';
import { postAct } from './act.js';
import { connectMechanics, CONNECT_WORDS, TOKEN_PATHS, E164, fingerprintOf, connectRoutingOf } from './identity-flow.js';
import { DEFAULT_REGION } from './regions.js';

// the connect mechanics live in host/identity-flow.js (shared with the conversation's connect cards); re-exported here
export { CONNECT_WORDS, TOKEN_PATHS, E164, fingerprintOf, connectRoutingOf };

const str = v => (typeof v === 'string' ? v : '');
const randomOf = n => globalThis.crypto.getRandomValues(new Uint8Array(n));

/** Sheet 2 reads the pending connection this often (the plan's ruling 5). */
export const PENDING_POLL_MS = 1_500;
/** The account's own wait for a pending connection (ten minutes): the end of sheet 2 when its expiresAt cannot be read. */
export const PENDING_WAIT_MS = 10 * 60_000;
/** The manifest's Copy: the text to the clipboard; a clipboard missing or refused, `select()` (the <pre> selected, for the operator
 *  to copy by hand). True when the clipboard took it. */
export async function copyManifest(text, clipboard, select) {
  if (typeof text !== 'string' || text === '') return false;
  try {
    if (!clipboard || typeof clipboard.writeText !== 'function') throw new TypeError(); // no clipboard here
    await clipboard.writeText(text);
    return true;
  } catch {
    try { select?.(); } catch { /* nothing to select */ }
    return false;
  }
}

export function startIdentity({ store, getJson, post, subtle, schedule, cancelTimer, now = Date.now, loadIdentity = null, random = randomOf }) {
  let gen = 0;           // the drawer's generation: an answer for a drawer since closed, or moved on, lands nowhere
  let pollTimer = null;
  let sending = false;   // a token on its way: a second Next does nothing
  let waitFrom = 0;      // when sheet 2 began waiting for this connection (the account's ten minutes run from about then)
  const acting = new Set(); // the tab's acts in the air, by where they were pressed: a second press there does nothing

  const connect = () => store.get().identity?.connect ?? null;
  const set = patch => store.dispatch('identityConnectSet', patch);
  const stopPoll = () => { if (pollTimer !== null) { cancelTimer(pollTimer); pollTimer = null; } };
  const armPoll = () => { stopPoll(); pollTimer = schedule(poll, PENDING_POLL_MS); };
  const mech = connectMechanics({ getJson, post, subtle, random });
  const drop = id => mech.drop(id);
  // the connection's time is up: the account says so, its expiresAt has passed, or — one that cannot be read — ten minutes went by
  const expired = p => {
    if (p?.state === 'expired') return true;
    const ms = Date.parse(str(p?.expiresAt));
    return Number.isFinite(ms) ? ms <= now() : now() - waitFrom >= PENDING_WAIT_MS;
  };

  /** The Identity read (host/account.js loadIdentity when given); `fresh` past the face's cache. */
  function load(fresh = false) {
    if (loadIdentity) return loadIdentity({ fresh });
    store.dispatch('identityLoading');
    return getJson(`/data/account/identity${fresh ? '?fresh=1' : ''}`)
      .then(body => { if (body && body.ok !== false) store.dispatch('identityLoaded', body); else store.dispatch('identityFailed', str(body?.error)); })
      .catch(err => store.dispatch('identityFailed', str(err?.body?.error)));
  }

  // sheet 2: the pending connection, until the bot hears someone
  async function poll() {
    pollTimer = null;
    const c = connect();
    if (!c || c.step !== 2 || !c.pending) return;
    const mine = gen;
    const id = c.pending.id;
    const r = await mech.readPending(id);
    const d = connect();
    if (mine !== gen || !d || d.step !== 2 || d.pending?.id !== id) return;
    if (r.gone) { set({ error: r.gone }); return; }
    const p = r.pending;
    if (!p) {
      // the account did not answer: said, and read again, unless the connection's time is up
      if (expired(d.pending)) { set({ error: CONNECT_WORDS.expired(), silent: false }); return; }
      set({ silent: true });
      armPoll();
      return;
    }
    if (p.state === 'heard' && p.sender) { set({ step: 3, pending: p, error: null, silent: false }); return; }
    if (expired(p)) { set({ pending: p, error: CONNECT_WORDS.expired(), silent: false }); return; }
    set({ pending: p, error: null, silent: false });
    armPoll();
  }

  /** Connect… (Telegram, iMessage) or Install app… (Slack): the drawer at sheet 1 for that network (one open before is closed, its pending
   *  connection dropped). */
  function openConnect(network = 'telegram') {
    if (connect()) close();
    gen += 1;
    store.dispatch('identityConnectOpen', network);
  }

  /** Sheet 1's Next: the token (Telegram: `first`), the two tokens (Slack: `first` the app-level token, `second` the bot token) or the
   *  Photon project (iMessage: `first` the project ID, `second` the project secret, `third` the operator's number) read from their
   *  fields, the token and secret fields cleared at once, fingerprinted here, posted once. A Slack field left empty posts nothing and
   *  says which; an iMessage field left empty, or a number that is not +, a country code and the number, posts nothing either. */
  async function next(first, second, third, region) {
    const c = connect();
    if (!c || c.step !== 1 || c.busy || sending) return;
    const mine = gen;
    sending = true;
    let r;
    try {
      // sendKey's synchronous start reads and clears the fields; busy is set after, as the drawer's render would reset them first
      const sent = mech.sendKey(c.network, { first, second, third }, region ?? c.region ?? DEFAULT_REGION);
      set({ busy: true, error: null });
      r = await sent;
    } finally {
      sending = false;
    }
    const p = r.pending ?? null;
    if (mine !== gen || !connect()) { if (p) void drop(p.id); return; }
    if (!p) { set({ busy: false, error: r.refused }); return; }
    waitFrom = now();
    set({ step: 2, pending: p, fp: r.fp, busy: false, error: null, silent: false });
    armPoll();
  }

  /** Sheet 3's Not me: that sender is a stranger, and sheet 2 waits again. */
  async function notMe() {
    const c = connect();
    if (!c || c.step !== 3 || !c.pending || c.busy) return;
    const mine = gen;
    set({ busy: true });
    const r = await mech.notMe(c.pending.id);
    if (mine !== gen || !connect()) return;
    const p = r.pending;
    if (!p) { set({ busy: false, error: r.refused }); return; }
    set({ step: 2, pending: p, busy: false, error: null, silent: false });
    armPoll();
  }

  /** Sheet 3's This is me: connectNetwork posted unsigned, from the pending connection, the fingerprint and the routing a fresh
   *  connection sends. Taken: the drawer closed (nothing to drop: the account keeps it) and Identity read again past the cache.
   *  Refused: sheet 3 stays with the account's words and Start again. */
  async function thisIsMe() {
    const c = connect();
    if (!c || c.step !== 3 || !c.pending?.sender || !c.fp || c.busy) return;
    const p = c.pending;
    const mine = gen;
    stopPoll();
    set({ busy: true, error: null });
    const r = await mech.connect(p, c.fp, c.network, store.get().identity?.data);
    // the drawer gone meanwhile: a connect the account took still bound the phone, so Identity is read again to show it
    if (mine !== gen || !connect()) return r.ok ? load(true) : undefined;
    if (!r.ok) { set({ busy: false, error: r.refused }); return; }
    gen += 1;
    store.dispatch('identityConnectClose');
    return load(true);
  }

  /** Back: from sheet 2 the pending connection is dropped and sheet 1 shows again; from sheet 3, sheet 2 waits again. */
  function back() {
    const c = connect();
    if (!c || c.busy) return;
    if (c.step === 2) {
      gen += 1;
      stopPoll();
      void drop(c.pending?.id);
      set({ step: 1, pending: null, fp: null, error: null });
    } else if (c.step === 3) {
      set({ step: 2, error: null, silent: false });
      armPoll();
    }
  }

  /** Cancel or ×: the drawer closed and its pending connection dropped at once — never while This is me is in the air (sheet 3
   *  busy), which the account may take after the drawer would have gone. */
  function close() {
    const c = connect();
    if (!c || (c.step === 3 && c.busy)) return;
    gen += 1;
    stopPoll();
    void drop(c.pending?.id);
    store.dispatch('identityConnectClose');
  }

  /** Start again (an expired, gone or refused connection, on sheets 2 and 3): the drawer at sheet 1 for the same network, anything
   *  pending dropped. `network` names it when no drawer is open. */
  function startAgain(network) {
    const net = connect()?.network ?? network ?? 'telegram';
    if (connect()) close();
    openConnect(net);
  }

  /** Slack's sheet 1 Copy: the account's manifest to the clipboard, or the <pre> selected (`select`) when the browser says no. */
  async function copy(clipboard, select) {
    const c = connect();
    if (!c || c.network !== 'slack' || c.step !== 1) return;
    const text = store.get().identity?.data?.slackManifest;
    const ok = await copyManifest(typeof text === 'string' ? text : '', clipboard, select);
    const d = connect();
    if (ok && d && d.network === 'slack' && d.step === 1) set({ copied: true });
  }

  // ── the tab's acts (sign-only-money §4.3): each posted unsigned; taken, Identity read again past the cache; refused or unsendable,
  // the words said where it was pressed (`at`: networks, grid, quiet or strangers) ──

  const say = (at, words) => store.dispatch('identitySaid', words ? { at, words } : null);
  async function act(at, action, done = null) {
    if (acting.has(at)) return false;
    if (typeof action === 'string') { say(at, action); return false; }
    acting.add(at);
    say(at, null);
    try {
      const r = await postAct(post, action);
      if (!r.ok) { say(at, r.said); return false; }
      done?.();
      await load(true);
      return true;
    } finally {
      acting.delete(at);
    }
  }

  /** Disconnect… (after its confirm): disconnectNetwork for `network`. */
  const disconnect = network => act('networks', identityActionOf('disconnectNetwork', { network }));

  /** Block (after its confirm): blockSender for the stranger by its reference and masked id. */
  const block = (network, sender, masked) => act('strangers', identityActionOf('block', { network, sender, masked }));

  /** The grid's Save (`at` grid) or quiet hours' (`at` quiet): setRouting with `routing` (a grid or the account's string) and quiet
   *  hours from `quietFrom` to `quietTo`, both '' for Off; checked against the account's read first — times that are no clocks, the
   *  same at both ends, or nothing changed are said, never sent. Taken from quiet hours, their editor closes. */
  function saveRouting(routing, quietFrom, quietTo, at = 'grid') {
    const data = store.get().identity?.data;
    const from = typeof quietFrom === 'string' ? quietFrom.trim() : '';
    const to = typeof quietTo === 'string' ? quietTo.trim() : '';
    const seed = { routing, quiet: identityOf(data).quiet ?? null, saved: formatRouting(routingOf(data)) };
    const action = identityActionOf('routing', seed, { quietFrom: from, quietTo: to, quietOff: from === '' && to === '' });
    return act(at, action, at === 'quiet' ? () => store.dispatch('identityQuietEdit', false) : null);
  }

  return { load, openConnect, next, notMe, thisIsMe, back, close, startAgain, copy, disconnect, block, saveRouting };
}
