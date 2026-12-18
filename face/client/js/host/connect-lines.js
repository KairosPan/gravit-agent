// face/client/js/host/connect-lines.js — the connect lines the page sends and the card stages read back from the thread
// (spec 2026-12-18 guided connect §6.3, §6.5, §6.7). Pure: no DOM, no store, no timers; `now` is passed in.

export const NETWORKS = Object.freeze(['telegram', 'slack', 'imessage']);
export const CONNECT_OUTCOMES = Object.freeze(['key taken', 'key refused', 'heard someone', 'conflict', 'connected', 'not me', 'stopped', 'expired', 'lost']); // en-kept: protocol tokens of the connect line, never on screen
export const ENDS_FLOW = new Set(['connected', 'stopped', 'expired', 'lost']);
export const REFUSED_DETAIL_MAX = 160;
export const FALLBACK_MS = 8000;
const KEY_REFUSED = CONNECT_OUTCOMES[1];

const PREFIX = '[connect · ';
const SEP = ' · ';
const TAG_PREFIX = '[on screen · '; // en-kept: the page tag's protocol prefix
const NETWORK_NAMES = Object.freeze({ Telegram: 'telegram', Slack: 'slack', iMessage: 'imessage' });

const oneLine = s => String(s).replace(/\s+/g, ' ').trim();

// `[connect · telegram · key taken · bot @name]`; a key refused's detail (the Account's words) is cut at 160 characters
export function connectLine(network, outcome, detail) {
  const d = detail === undefined || detail === null || detail === '' ? '' : oneLine(detail);
  const kept = outcome === 'key refused' ? d.slice(0, REFUSED_DETAIL_MAX) : d; // en-kept: protocol token
  return `${PREFIX}${network}${SEP}${outcome}${kept ? SEP + kept : ''}]`;
}

// only the whole first line counts, and only with the exact prefix: a line typed mid-message is not a connect line
export function parseConnectLine(text) {
  if (typeof text !== 'string') return null;
  const first = text.split('\n')[0];
  if (!first.startsWith(PREFIX) || !first.endsWith(']')) return null;
  const [network, outcome, ...rest] = first.slice(PREFIX.length, -1).split(SEP);
  if (!NETWORKS.includes(network) || !CONNECT_OUTCOMES.includes(outcome)) return null;
  return { network, outcome, detail: rest.length ? rest.join(SEP) : null };
}

// the card a line implies (§6.5): null for a line that ends the flow (words, no card)
export function stageAfter(outcome) {
  if (outcome === null || outcome === undefined || outcome === 'key refused') return 'key'; // en-kept: protocol tokens
  if (outcome === 'key taken' || outcome === 'not me' || outcome === 'conflict') return 'hi'; // en-kept: protocol tokens
  if (outcome === 'heard someone') return 'who'; // en-kept: protocol tokens
  return null;
}

const isOperator = m => m && m.from === 'you';
// the operator's "Connect <Network>" message, possibly under the page's tag line; its network, else null
function connectAsk(m) {
  if (!isOperator(m) || typeof m.text !== 'string') return null;
  const lines = m.text.split('\n');
  if (lines[0].startsWith(TAG_PREFIX)) lines.shift();
  const body = lines.join('\n').trim();
  const m2 = /^Connect (Telegram|Slack|iMessage)$/.exec(body);
  return m2 ? NETWORK_NAMES[m2[1]] : null;
}
const lineOf = (m, network) => {
  if (!isOperator(m)) return null;
  const p = parseConnectLine(m.text);
  return p && p.network === network ? p : null;
};
const isCard = (m, network) => m && m.kind === 'connect' && m.data && m.data.network === network;

// the thread's latest anchor for a network: the newest connect line or "Connect …" message
function anchorOf(m, network) {
  const line = lineOf(m, network);
  if (line) return { id: m.id, outcome: line.outcome, line: true };
  if (connectAsk(m) === network) return { id: m.id, outcome: null, line: false };
  return null;
}

// each lifted connect card's stage and outcome (the next line for the network after it); `fallbacks` is the set of
// line ids the page has drawn a fallback card for: a card for such a line's stage, or a duplicate call for one
// line and stage, is folded. A "Connect …" ask always starts a new flow (Connect… or Start again, in any window), so a card
// after it is a key card of that flow. A key card answered `key refused` keeps the Account's words (`refused`) and waits on:
// it stays live for another try (§6.9) until a later card or line settles it
export function cardStages(messages, network, { fallbacks } = {}) {
  const out = new Map();
  const seen = new Set();
  let anchor = null; // the newest line or ask since the flow last ended
  let ended = true;
  let flow = 0; // counts the flows: a card of a new flow never folds into an earlier flow's
  let open = []; // cards waiting for their outcome
  for (const m of messages) {
    const line = lineOf(m, network);
    if (line) {
      for (const id of open) {
        const o = out.get(id);
        o.outcome = line.outcome;
        if (line.outcome === KEY_REFUSED && o.stage === 'key') o.refused = line.detail ?? '';
        else delete o.refused;
      }
      // a refused key card waits on for the next try's line
      open = open.filter(id => out.get(id).outcome === KEY_REFUSED && out.get(id).stage === 'key');
      anchor = { id: m.id, outcome: line.outcome };
      ended = ENDS_FLOW.has(line.outcome);
      if (ended) flow += 1;
      continue;
    }
    if (connectAsk(m) === network) { if (!ended) flow += 1; anchor = { id: m.id, outcome: null }; ended = false; continue; }
    if (!isCard(m, network)) continue;
    // a newer card settles a refused key card where it stands
    open = open.filter(id => !out.get(id).outcome);
    const stage = anchor && !ended ? (stageAfter(anchor.outcome) ?? 'key') : 'key';
    const key = `${flow}|${anchor && !ended ? anchor.id : ''}|${stage}`;
    const folded = (anchor && !ended && fallbacks && fallbacks.has(anchor.id)) || seen.has(key);
    seen.add(key);
    out.set(m.id, folded ? { stage, outcome: null, folded: true } : { stage, outcome: null });
    open.push(m.id);
  }
  return out;
}

/** Whether the thread's flow for `network` is open: its newest connect line or "Connect …" ask does not end the flow. */
export function threadFlowOpen(messages, network) {
  let anchor = null;
  for (const m of messages ?? []) { const a = anchorOf(m, network); if (a) anchor = a; }
  return anchor !== null && !(anchor.line && ENDS_FLOW.has(anchor.outcome));
}

// the stage the page must draw itself (§6.7): after the newest line that does not end the flow, or after "Connect …",
// when no connect card has followed it (a `key refused` is followed by the key card it answered, still live) and eight seconds passed since it was sent, or at once when it was queued
export function fallbackNeeded(messages, network, { sentAt, queued, fallbacks } = {}, now) {
  let anchor = null;
  let cardAfter = false;
  for (const m of messages) {
    const a = anchorOf(m, network);
    if (a) {
      // a refused key leaves the card it answered live for another try (§6.9): that card, gravit's or the page's, still serves
      const served = cardAfter || (anchor !== null && fallbacks?.has(anchor.id) === true);
      cardAfter = a.line && a.outcome === KEY_REFUSED && served;
      anchor = a;
    } else if (isCard(m, network)) cardAfter = true;
  }
  if (!anchor || cardAfter) return null;
  if (anchor.line && ENDS_FLOW.has(anchor.outcome)) return null;
  if (fallbacks && fallbacks.has(anchor.id)) return null;
  const due = queued === true || (typeof sentAt === 'number' && now - sentAt >= FALLBACK_MS);
  return due ? { stage: stageAfter(anchor.outcome), afterLineId: anchor.id } : null;
}
