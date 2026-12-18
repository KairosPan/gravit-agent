// face/client/js/reducers/connect.js — the guided connect flow's state (host/connect.js): `state.connect`, null while no flow runs in this
// window, else `{ network, step, pending, fp, busy, error, holder, sentAt, queued }`. It exists only in the window that began the flow
// (begin or saveKey) and never holds a token: only the pending connection the Account answered and the fingerprint (salt and keyHash)
// made in the browser. A patch's keys are each of their shapes; whatever else rides on a patch never reaches the store, and no patch
// changes the network of a flow already running.
import { isLine } from '../i18n/words.js';

const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const STEPS = new Set(['key', 'hi', 'who', 'done']);
const NETWORKS = new Set(['telegram', 'slack', 'imessage']);
const HEX64 = /^[0-9a-f]{64}$/;
const HEX32 = /^[0-9a-f]{32}$/;
const OPEN = { step: 'key', pending: null, fp: null, busy: false, error: null, holder: true, sentAt: null, queued: false };

function connectPatch(p) {
  const out = {};
  if (!isRecord(p)) return out;
  if (STEPS.has(p.step)) out.step = p.step;
  if (p.pending === null || isRecord(p.pending)) out.pending = p.pending;
  if (p.fp === null) out.fp = null;
  else if (isRecord(p.fp) && HEX32.test(p.fp.salt) && HEX64.test(p.fp.keyHash)) out.fp = { salt: p.fp.salt, keyHash: p.fp.keyHash };
  if (typeof p.busy === 'boolean') out.busy = p.busy;
  if (typeof p.holder === 'boolean') out.holder = p.holder;
  if (typeof p.queued === 'boolean') out.queued = p.queued;
  if (p.sentAt === null || Number.isFinite(p.sentAt)) out.sentAt = p.sentAt;
  if (p.error === null || isLine(p.error, { empty: true })) out.error = p.error;
  return out;
}

export const reducers = {
  // a patch of the flow; on no flow, one that names a network begins it at the key step
  connectSet: (s, patch) => {
    if (s.connect) return { ...s, connect: { ...s.connect, ...connectPatch(patch) } };
    if (!isRecord(patch) || !NETWORKS.has(patch.network)) return s;
    return { ...s, connect: { network: patch.network, ...OPEN, ...connectPatch(patch) } };
  },
  connectClear: s => (s.connect ? { ...s, connect: null } : s),
  // the page drew its own card for a line (spec §6.7): the line's id joins `connectFallbacks` (a late card of gravit's for that line
  // folds, host/connect-lines.js cardStages) and `connectFallbackCard` is the card the thread draws at its end, for the line sent at `sentAt`
  connectFallback: (s, p) => {
    if (!isRecord(p) || typeof p.lineId !== 'string' || !NETWORKS.has(p.network) || !['key', 'hi', 'who'].includes(p.stage) || !Number.isFinite(p.sentAt)) return s;
    const had = Array.isArray(s.connectFallbacks) ? s.connectFallbacks : [];
    return { ...s, connectFallbacks: had.includes(p.lineId) ? had : [...had, p.lineId], connectFallbackCard: { network: p.network, stage: p.stage, sentAt: p.sentAt } };
  },
  // the flow ended: the card the page drew is let go (the folded lines stay)
  connectFallbackClear: s => (s.connectFallbackCard ? { ...s, connectFallbackCard: null } : s),
  // a connect line that did not reach gravit after a second try (host/connect.js deliver): the network whose newest card says so, or
  // null once a line lands or a flow begins
  connectUnsent: (s, p) => {
    const network = isRecord(p) && NETWORKS.has(p.network) ? p.network : null;
    return (s.connectUnsent ?? null) === network ? s : { ...s, connectUnsent: network };
  },
};
