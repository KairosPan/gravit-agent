// face/client/js/host/connect.js — the guided connect flow (spec 2026-12-18 guided connect §6.3–§6.5, §6.9): the connect mechanics the
// Identity drawer shares (host/identity-flow.js) driven from `state.connect`, each outcome sent to gravit as a connect line
// (host/connect-lines.js) through `send(text)`, the operator's own message in the one conversation. The flow never touches the
// composer. `state.connect` exists only in the window that began the flow (begin or saveKey): a window without it never polls or sends.
// A key lives in `sendKey`'s one call (identity-flow.js) and nowhere else; no line carries a key, a sender's name, handle or message.
import { connectLine } from './connect-lines.js';
import { sayOf } from '../i18n/words.js';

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

  // a line that leaves the flow running: its time and whether a turn was running are kept for the card's fallback (§6.7)
  function say(network, outcome, detail) {
    set({ sentAt: now(), queued: isRunning() === true });
    send(connectLine(network, outcome, detail));
  }
  // a line that ends the flow: nothing of the flow is left in this window
  function end(network, outcome, detail) {
    gen += 1;
    stopPoll();
    store.dispatch('connectClear');
    send(connectLine(network, outcome, detail));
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
    if (r.gone) { end(d.network, 'lost'); return; }
    const p = r.pending;
    if (!p) {
      // no answer: read again, unless the connection's time is up
      if (expired(d.pending)) { void mechanics.drop(id); end(d.network, 'expired'); return; }
      armPoll();
      return;
    }
    if (p.state === 'heard' && p.sender) {
      set({ step: 'who', pending: p });
      if (!heardSent) { heardSent = true; say(d.network, 'heard someone', `id ${p.sender.masked}`); } // en-kept: protocol tokens of the connect line, never on screen
      return;
    }
    if (expired(p)) { void mechanics.drop(id); end(d.network, 'expired'); return; }
    set({ pending: p });
    if (p.state === 'conflict' && !conflictSent) { conflictSent = true; say(d.network, 'conflict'); }
    armPoll();
  }

  /** Stop the running flow (a second network, or Cancel): its pending connection dropped and `stopped` sent. */
  function stop() {
    const c = flow();
    if (!c) return;
    const id = c.pending?.id;
    void mechanics.drop(id);
    end(c.network, 'stopped');
  }

  /** Connect… for `network` in this window: a flow running for another network is stopped first (its `stopped` line sent); one for
   *  the same network is dropped silently. The flow then waits at the key step. */
  function begin(network) {
    const c = flow();
    if (c) {
      if (c.step === 'who' && c.busy) return; // This is me is in the air
      if (c.network !== network) stop();
      else { gen += 1; stopPoll(); void mechanics.drop(c.pending?.id); store.dispatch('connectClear'); }
    }
    gen += 1;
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
      say(network, 'key refused', sayOf(r.refused)); // en-kept: protocol tokens of the connect line, never on screen
      return;
    }
    newPeriod();
    set({ step: 'hi', pending: p, fp: r.fp, busy: false, error: null });
    say(network, 'key taken', tookDetail(network, p)); // en-kept: protocol tokens of the connect line, never on screen
    armPoll();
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
    say(c.network, 'not me'); // en-kept: protocol tokens of the connect line, never on screen
    armPoll();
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
    const r = await mechanics.connect(p, c.fp, c.network, store.get().identity?.data);
    if (mine !== gen || !flow()) { if (r.ok && loadIdentity) await loadIdentity({ fresh: true }); return; }
    if (!r.ok) { set({ busy: false, error: r.refused }); return; }
    end(c.network, 'connected', speaksAs(c.network, p));
    if (loadIdentity) await loadIdentity({ fresh: true });
  }

  /** Cancel on a live card: the pending connection dropped, `stopped` sent. Never while This is me is in the air. */
  function cancel() {
    const c = flow();
    if (!c || !c.holder || (c.step === 'who' && c.busy)) return;
    stop();
  }

  /** Start again: the flow at the key step for `network`. */
  function startAgain(network) { begin(network); }

  /** Paste: the clipboard's text into the first key field; no clipboard, a refusal or an empty one does nothing. */
  async function paste(network, inputs) { // eslint-disable-line no-unused-vars
    try {
      const text = readClipboard ? await readClipboard() : '';
      if (typeof text === 'string' && text.trim() !== '' && inputs?.first) inputs.first.value = text.trim();
    } catch { /* the clipboard said no: nothing is pasted */ }
  }

  return { begin, saveKey, notMe, thisIsMe, cancel, startAgain, paste };
}
