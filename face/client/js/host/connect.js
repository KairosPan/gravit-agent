// face/client/js/host/connect.js — the guided connect flow (spec 2026-12-18 guided connect §6.3–§6.5, §6.9): the connect mechanics the
// Identity drawer shares (host/identity-flow.js) driven from `state.connect`, each outcome sent to gravit as a connect line
// (host/connect-lines.js) through `send(text)`, the operator's own message in the one conversation. The flow never touches the
// composer. `state.connect` exists only in the window that began the flow (begin or saveKey): a window without it never polls or sends.
// A key lives in `sendKey`'s one call (identity-flow.js) and nowhere else; no line carries a key, a sender's name, handle or message.
import { connectLine } from './connect-lines.js';
import { sayOf, said } from '../i18n/words.js';

const str = v => (typeof v === 'string' ? v : '');

/** The pending connection is read this often (the drawer's PENDING_POLL_MS). */
export const PENDING_POLL_MS = 1_500;
/** The Account's own wait for a pending connection (ten minutes), the end of the wait when its expiresAt cannot be read. */
export const PENDING_WAIT_MS = 10 * 60_000;

// the bot's detail of `key taken` (§6.3): Telegram `bot @name`, Slack `app <name> · <workspace>`, iMessage `line <number>`
function tookDetail(network, p) {
  if (network === 'imessage') return `line ${p.bot.username}`; // en-kept: protocol tokens of the connect line, never on screen
  if (network === 'slack') return `app ${p.bot.name}${p.workspace ? ` · ${p.workspace}` : ''}`; // en-kept: protocol tokens of the connect line, never on screen
  return `bot @${p.bot.username}`; // en-kept: protocol tokens of the connect line, never on screen
}
// the handle gravit speaks as, the `connected` detail
const speaksAs = (network, p) => (network === 'imessage' ? p.bot.username : p.bot.username ? `@${p.bot.username}` : p.bot.name);

export function startConnectFlow({
  store, mechanics, send, schedule, cancelTimer, now = Date.now, loadIdentity = null, isRunning = () => false, readClipboard = null,
  threadOpen = () => false,
}) {
  let gen = 0;            // the flow's generation: an answer for a flow since ended, or moved on, lands nowhere
  let pollTimer = null;
  let sending = false;    // a key on its way: a second Save does nothing
  let waitFrom = 0;       // when the waiting period began (the Account's ten minutes run from about then)
  let heardSent = false;  // `heard someone` goes once per waiting period; a period starts with a saved key or Not me
  let conflictSent = false;

  const flow = () => store.get().connect ?? null;
  const set = patch => store.dispatch('connectSet', patch);
  const stopPoll = () => { if (pollTimer !== null) { cancelTimer(pollTimer); pollTimer = null; } };
  const armPoll = () => { stopPoll(); pollTimer = schedule(poll, PENDING_POLL_MS); };
  const newPeriod = () => { waitFrom = now(); heardSent = false; conflictSent = false; };
  const expired = p => {
    if (p?.state === 'expired') return true;
    const ms = Date.parse(str(p?.expiresAt));
    return Number.isFinite(ms) ? ms <= now() : now() - waitFrom >= PENDING_WAIT_MS;
  };

  // a line goes to gravit; a send that fails is tried once more, and a second failure is marked (`connectUnsent`) so the card says
  // gravit was not told and the page's own card keys on the flow's step (§6.7); a send that lands clears the mark
  async function deliver(network, text) {
    const tried = async () => { try { return Boolean(await send(text)); } catch { return false; } };
    const ok = (await tried()) || (await tried());
    const marked = store.get().connectUnsent ?? null;
    if (!ok) store.dispatch('connectUnsent', { network });
    else if (marked === network) store.dispatch('connectUnsent', null);
    return ok;
  }
  // a line that leaves the flow running: its time and whether a turn was running are kept for the card's fallback (§6.7); a
  // `key refused` keeps the time of the line before it, as the key card it answered stays live and no new card is owed
  function say(network, outcome, detail, { keepTime = false } = {}) {
    if (!keepTime) set({ sentAt: now(), queued: isRunning() === true });
    return deliver(network, connectLine(network, outcome, detail));
  }
  // a line that ends the flow: nothing of the flow is left in this window
  function end(network, outcome, detail) {
    gen += 1;
    stopPoll();
    store.dispatch('connectClear');
    return deliver(network, connectLine(network, outcome, detail));
  }

  async function poll() {
    pollTimer = null;
    const c = flow();
    if (!c || !c.holder || c.step !== 'hi' || !c.pending) return;
    const mine = gen;
    const id = c.pending.id;
    const r = await mechanics.readPending(id);
    const d = flow();
    if (mine !== gen || !d || d.step !== 'hi' || d.pending?.id !== id) return;
    if (r.gone) { void end(d.network, 'lost'); return; }
    const p = r.pending;
    if (!p) {
      // no answer: read again, unless the connection's time is up
      if (expired(d.pending)) { void mechanics.drop(id); void end(d.network, 'expired'); return; }
      armPoll();
      return;
    }
    if (p.state === 'heard' && p.sender) {
      set({ step: 'who', pending: p });
      if (!heardSent) { heardSent = true; void say(d.network, 'heard someone', `id ${p.sender.masked}`); } // en-kept: protocol tokens of the connect line, never on screen
      return;
    }
    if (expired(p)) { void mechanics.drop(id); void end(d.network, 'expired'); return; }
    set({ pending: p });
    if (p.state === 'conflict' && !conflictSent) { conflictSent = true; void say(d.network, 'conflict'); }
    armPoll();
  }

  /** Stop the running flow (a second network, or Cancel): its pending connection dropped and `stopped` sent. */
  function stop() {
    const c = flow();
    if (!c) return;
    const id = c.pending?.id;
    void mechanics.drop(id);
    void end(c.network, 'stopped');
  }

  /** Connect… for `network` in this window: a flow running here is stopped first, its pending connection dropped and its `stopped`
   *  line sent, whichever network it was for. With `restart` (Connect… and Start again, which send a new ask), a flow the thread
   *  still shows open for `network` that this window does not hold (a reload, another window) is told `stopped` too. The flow then
   *  waits at the key step. */
  function begin(network, { restart = false } = {}) {
    const c = flow();
    if (c) {
      if (c.step === 'who' && c.busy) return; // This is me is in the air
      stop();
    }
    if (restart && !(c && c.network === network) && threadOpen(network) === true) void deliver(network, connectLine(network, 'stopped'));
    gen += 1;
    if ((store.get().connectUnsent ?? null) !== null) store.dispatch('connectUnsent', null);
    store.dispatch('connectSet', { network, step: 'key', pending: null, fp: null, busy: false, error: null, holder: true, sentAt: null, queued: false });
  }

  /** The key card's Save: the key fields (`inputs` `{ first, second, third }`) read and cleared at once, fingerprinted and posted once
   *  by the mechanics. Saving makes this window the flow's holder. Taken: `key taken` and the say-hi wait; refused: `key refused` and
   *  the key step again. */
  async function saveKey(network, inputs, region) {
    if (sending) return;
    if (!flow() || flow().network !== network) begin(network);
    const c = flow();
    if (!c || c.step !== 'key' || c.busy) return;
    const mine = gen;
    sending = true;
    let r;
    try {
      // sendKey's synchronous start reads and clears the fields; busy is set after, as a render would reset them first
      const sent = mechanics.sendKey(network, inputs, region);
      set({ busy: true, error: null });
      r = await sent;
    } finally {
      sending = false;
    }
    const p = r.pending ?? null;
    if (mine !== gen || !flow()) { if (p) void mechanics.drop(p.id); return; }
    if (!p) {
      set({ busy: false, error: r.refused });
      // the page's own refusals (an empty field, a number of the wrong shape, no fingerprint here) stay on the card: only the
      // Account's are gravit's to explain
      if (r.local !== true) await say(network, 'key refused', sayOf(r.refused), { keepTime: true }); // en-kept: protocol tokens of the connect line, never on screen
      return;
    }
    newPeriod();
    set({ step: 'hi', pending: p, fp: r.fp, busy: false, error: null });
    armPoll();
    await say(network, 'key taken', tookDetail(network, p)); // en-kept: protocol tokens of the connect line, never on screen
  }

  /** Not me: that sender is a stranger and the say-hi card waits again; `not me` is sent. The Account's refusal is shown in place and
   *  sends nothing. */
  async function notMe() {
    const c = flow();
    if (!c || !c.holder || c.step !== 'who' || !c.pending || c.busy) return;
    const mine = gen;
    set({ busy: true });
    const r = await mechanics.notMe(c.pending.id);
    if (mine !== gen || !flow()) return;
    const p = r.pending;
    if (!p) { set({ busy: false, error: r.refused }); return; }
    newPeriod();
    set({ step: 'hi', pending: p, busy: false, error: null });
    armPoll();
    await say(c.network, 'not me'); // en-kept: protocol tokens of the connect line, never on screen
  }

  /** This is me: Identity is read fresh first, so the routing keeps every network already ticked, then connectNetwork is posted.
   *  Taken: `connected` sent and the flow over, Identity read again; refused: the Account's words in place, no line. */
  async function thisIsMe() {
    const c = flow();
    if (!c || !c.holder || c.step !== 'who' || !c.pending?.sender || !c.fp || c.busy) return;
    const p = c.pending;
    const mine = gen;
    stopPoll();
    set({ busy: true, error: null });
    if (loadIdentity) await loadIdentity({ fresh: true });
    if (mine !== gen || !flow()) return;
    // the routing is signed over the fresh read: with no read, the other networks' ticks would be dropped, so nothing is posted
    const read = store.get().identity;
    if (read?.status !== 'ready' || !read.data) {
      set({ busy: false, error: said('thread.connect.identityUnread') });
      return;
    }
    const r = await mechanics.connect(p, c.fp, c.network, read.data);
    if (mine !== gen || !flow()) { if (r.ok && loadIdentity) await loadIdentity({ fresh: true }); return; }
    if (!r.ok) { set({ busy: false, error: r.refused }); return; }
    void end(c.network, 'connected', speaksAs(c.network, p));
    if (loadIdentity) await loadIdentity({ fresh: true });
  }

  /** Cancel on a live card: the pending connection dropped, `stopped` sent. Never while This is me is in the air. */
  function cancel() {
    const c = flow();
    if (!c || !c.holder || (c.step === 'who' && c.busy)) return;
    stop();
  }

  /** Start again: the flow at the key step for `network`, any flow open before it told `stopped`. */
  function startAgain(network) { begin(network, { restart: true }); }

  /** Paste: the clipboard's text into the first key field; no clipboard, a refusal or an empty one does nothing. */
  async function paste(network, inputs) { // eslint-disable-line no-unused-vars
    try {
      const text = readClipboard ? await readClipboard() : '';
      if (typeof text === 'string' && text.trim() !== '' && inputs?.first) inputs.first.value = text.trim();
    } catch { /* the clipboard said no: nothing is pasted */ }
  }

  return { begin, saveKey, notMe, thisIsMe, cancel, startAgain, paste };
}
