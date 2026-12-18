// face/client/js/render/connect-card.js — the connect card and the connect lines in the thread (spec 2026-12-18 guided connect
// §6.3–§6.5, §6.7, §6.9). A card's stage and outcome are read from the thread (host/connect-lines.js cardStages); whether it is
// live is the window's own flow, `state.connect` (host/connect.js). One card is live per step; every other is one settled line.
// Every fact on a card is the Account's answer (the pending connection, the identity read), drawn escaped; a key is typed only in
// the key card's fields, never kept here: the fields carry `data-field` (first, second, third, region) for the actions to read.
import { esc, attrs } from '../html.js';
import { t, th, sayOf } from '../i18n/words.js';
import { etClock } from '../time.js';
import { HOST_NAME } from '../wire/speaker.js';
import { regionOptions, isRegion, DEFAULT_REGION } from '../host/regions.js';
import { identityOf, NETWORKS as NETWORK_NAMES } from '../host/identity-view.js';
import { cardStages, parseConnectLine, CONNECT_OUTCOMES } from '../host/connect-lines.js';
import { linkOf, QR_PREFIX } from './identity.js';

const NAME = () => Object.fromEntries(NETWORK_NAMES);
const str = v => (typeof v === 'string' ? v : '');
const button = (word, data, klass = 'btn-sm') => `<button${attrs({ type: 'button', class: klass, ...data })}>${esc(word)}</button>`;
const note = text => `<p class="acct-note">${esc(text)}</p>`;
const lineBox = rows => `<div class="sheet-quote">${rows.map(r => `<div class="dsec-line">${esc(r)}</div>`).join('')}</div>`;

// ── the connect line: one centred status line, from the parsed outcome and detail alone ──

const [KEY_TAKEN, KEY_REFUSED, HEARD, CONFLICT, CONNECTED, NOT_ME, STOPPED, EXPIRED, LOST] = CONNECT_OUTCOMES;
const LINE_WORD = {
  [KEY_TAKEN]: () => t('thread.connect.lineKeyTaken'), [KEY_REFUSED]: () => t('thread.connect.lineKeyRefused'),
  [HEARD]: () => t('thread.connect.lineHeard'), [CONFLICT]: () => t('thread.connect.lineConflict'),
  [CONNECTED]: () => t('thread.connect.lineConnected'), [NOT_ME]: () => t('thread.connect.lineNotMe'),
  [STOPPED]: () => t('thread.connect.lineStopped'), [EXPIRED]: () => t('thread.connect.lineExpired'), [LOST]: () => t('thread.connect.lineLost'),
};
// the detail each outcome may show, cut to what its fixed shape allows: a bot's @name, an app and workspace, a line's number, a
// masked id, the handle gravit speaks as, and the Account's own words of a refusal; nothing else is ever drawn
const SHAPES = {
  [KEY_TAKEN]: /^(?:bot |app |line )?([\p{L}\p{N}@_.+\-· ]{1,120})$/u,
  [HEARD]: /^id ([\p{L}\p{N}…•*.\-]{1,24})$/u,
  [CONNECTED]: /^([\p{L}\p{N}@_.+\-· ]{1,120})$/u,
  [KEY_REFUSED]: /^(.{1,160})$/u,
};
function lineDetail(outcome, detail) {
  const re = SHAPES[outcome];
  const m = re && typeof detail === 'string' ? re.exec(detail) : null;
  return m ? m[1] : '';
}

/** A connect line the operator's message carries as a status line, or null when the text is not one. */
export function connectStatusLine(text) {
  const p = parseConnectLine(text);
  if (!p) return null;
  const word = LINE_WORD[p.outcome]();
  const detail = lineDetail(p.outcome, p.detail);
  return `<div class="sysline connect-line">${esc(detail ? t('thread.connect.lineDetail', { word, detail }) : word)}</div>`;
}

// ── a card's stage, outcome and place in the thread ──

/** The stage, the outcome (the next connect line for the network after the card) and `newest` (the newest card of its network
 *  not folded away) of a lifted connect card in `messages`; `state.connectFallbacks` names the lines the page drew its own card for. */
export function connectStageInfo(m, messages, state) {
  const network = m.data?.network;
  const fb = state?.connectFallbacks;
  const fallbacks = fb instanceof Set ? fb : Array.isArray(fb) ? new Set(fb) : undefined;
  const stages = cardStages(messages, network, { fallbacks });
  const info = stages.get(m.id) ?? { stage: 'key', outcome: null };
  let newest = null;
  for (const x of messages) if (x.kind === 'connect' && x.data?.network === network && stages.get(x.id) && !stages.get(x.id).folded) newest = x.id;
  return { ...info, newest: newest === m.id };
}

/** Whether a live key card of `network` stands in the one conversation's thread (or as the page's own card): the card renderer's own
 *  rule, so the guard offers a move only where the fields are drawn. */
export function hasLiveKeyCard(state, network) {
  if (!Object.hasOwn(NAME(), network)) return false;
  const messages = state?.conversations?.find(c => c.id === state.tasks?.conversation)?.messages ?? [];
  for (const m of messages) {
    if (m.kind !== 'connect' || m.data?.network !== network) continue;
    const info = connectStageInfo(m, messages, state);
    if (info.stage === 'key' && modeOf(network, info, state).mode === 'live') return true;
  }
  return renderPendingFallback(state) !== '' && state.connectFallbackCard?.network === network && state.connectFallbackCard.stage === 'key'
    && modeOf(network, { stage: 'key', outcome: null, newest: true }, state).mode === 'live';
}

const TITLES = {
  telegram: { key: () => t('identity.sheet.one'), hi: () => t('identity.sheet.two'), who: () => t('identity.sheet.three') },
  slack: { key: () => t('identity.sheet.slackOne'), hi: () => t('identity.sheet.slackTwo'), who: () => t('identity.sheet.slackThree') },
  imessage: { key: () => t('identity.sheet.imessageOne'), hi: () => t('identity.sheet.imessageTwo'), who: () => t('identity.sheet.imessageThree') },
};
const titleOf = (network, stage) => (TITLES[network]?.[stage] ?? TITLES.telegram.key)();

// how a card stands in this window: live (its fields and keys), settled by an outcome line, folded away, left or under way in another
// window, under way in another window, replaced by a newer card, or inert (drawn outside the one conversation). The ruling (spec
// §6.5): a key card is live in any window while it is the newest and no line follows but `key refused` (§6.9: it stays live for
// another try); a say-hi or is-this-you card only in the window whose flow is at its step. A window with no flow cannot tell another
// window's flow from its own reload, so its newest say-hi or is-this-you card says both, with Start again
function modeOf(network, info, state, { inert = false } = {}) {
  if (info.folded) return { mode: 'folded' };
  const refused = info.stage === 'key' && info.outcome === KEY_REFUSED;
  if (info.outcome && !(refused && info.newest && !inert)) return { mode: 'settled', outcome: info.outcome };
  if (!info.newest) return { mode: 'replaced' };
  if (inert) return { mode: 'inert' };
  const c = state?.connect ?? null;
  if (info.stage === 'key') {
    // the key is saved and its line is on its way: the card already reads held
    if (c && c.network === network && c.step !== 'key') return { mode: 'settled', outcome: KEY_TAKEN };
    return { mode: 'live' };
  }
  if (!c) return { mode: 'left' };
  return c.network === network && c.step === info.stage ? { mode: 'live' } : { mode: 'other' };
}

// ── the live forms ──

const mark = id => ({ 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-form-type': 'other' });
function field(network, name, label, busy, type = 'password') {
  const id = `connect-${network}-${name}`;
  return `<div class="field"><label class="field-label" for="${esc(id)}">${esc(label)}</label>` +
    `<input${attrs({ id, class: 'input', type, autocomplete: 'off', spellcheck: 'false', 'aria-label': label, 'data-field': name, 'data-network': network, ...mark(id), disabled: busy })}></div>`;
}
function phone(network, c) {
  const region = isRegion(c?.region) ? c.region : DEFAULT_REGION;
  const label = t('identity.token.phoneLabel');
  const busy = c?.busy === true;
  const options = regionOptions(t('identity.token.regionLang'))
    .map(o => `<option${attrs({ value: o.iso, selected: o.iso === region })}>${esc(`${o.name} +${o.dial}`)}</option>`).join('');
  return `<div class="field"><label class="field-label" for="connect-${esc(network)}-third">${esc(label)}</label>` +
    `<span class="phone-row"><select${attrs({ id: `connect-${network}-region`, class: 'input', 'data-field': 'region', 'data-network': network, 'aria-label': t('identity.token.regionLabel'), disabled: busy })}>${options}</select>` +
    `<input${attrs({ id: `connect-${network}-third`, class: 'input', type: 'tel', inputmode: 'tel', autocomplete: 'off', spellcheck: 'false', 'aria-label': label, 'data-field': 'third', 'data-network': network, ...mark(), disabled: busy })}></span></div>`;
}

function keyBody(network, state, info) {
  const c = state?.connect?.network === network ? state.connect : null;
  const busy = c?.busy === true;
  const named = { 'data-network': network };
  let fields;
  if (network === 'slack') {
    const manifest = identityOf(state?.identity?.data).slackManifest;
    const shown = manifest
      ? `<div class="field"><span class="field-label">${th('identity.manifest.label')}</span><pre class="identity-manifest" tabindex="0">${esc(manifest)}</pre>` +
        `<span class="btn-row">${button(t('identity.manifest.copy'), { 'data-action': 'connectCopy', 'data-what': 'manifest', ...named })}</span></div>`
      : note(t('identity.manifest.none'));
    fields = shown + field(network, 'first', t('identity.token.appLabel'), busy) + field(network, 'second', t('identity.token.botLabel'), busy);
  } else if (network === 'imessage') {
    fields = field(network, 'first', t('identity.token.projectLabel'), busy, 'text') + field(network, 'second', t('identity.token.secretLabel'), busy) + phone(network, c);
  } else {
    fields = field(network, 'first', t('identity.token.label'), busy);
  }
  // the Account's words of a refusal: this window's own, else the `key refused` line's (another window's try, or a reload)
  const words = (c && sayOf(c.error)) || (info?.outcome === KEY_REFUSED ? lineDetail(KEY_REFUSED, info.refused) : '');
  const error = words ? `<div class="rt-said">${esc(words)}</div>` : '';
  const keep = lineBox([t('identity.token.keptIn'), t('identity.token.neverIn', { name: HOST_NAME })]);
  const keys = `<div class="keys right cc-keys">${button(t('identity.token.paste'), { 'data-action': 'connectPaste', disabled: busy, ...named })}` +
    `${button(t('common.cancel'), { 'data-action': 'connectCancel', disabled: busy, ...named })}` +
    `${button(busy ? t('identity.token.checking') : t('thread.connect.save'), { 'data-action': 'connectSave', disabled: busy, ...named }, 'btn-primary small')}</div>`;
  return `${fields}${keep}${error}${keys}`;
}

function hiBody(network, state) {
  const c = state?.connect;
  const p = c?.pending ?? {};
  const named = { 'data-network': network };
  const l = linkOf(p, network);
  const link = l ? `<p><a${attrs({ href: l.href, target: '_blank', rel: 'noopener noreferrer' })}>${esc(l.anchor)}</a></p>` : '';
  const qr = l && network !== 'slack' && str(p.qr).startsWith(QR_PREFIX) ? `<img${attrs({ class: 'identity-qr', src: p.qr, alt: l.alt, width: '180', height: '180' })}>` : '';
  const slack = network === 'slack' ? `<p class="sheet-hint">${esc(t('thread.connect.slackHi'))}</p>` : '';
  const ws = network === 'slack' ? str(p.workspace) || str(p.bot?.workspace) : '';
  const until = etClock(p.expiresAt);
  const conflict = p.state === 'conflict' ? note(network === 'slack' ? t('identity.sheet.slackConflict') : t('identity.sheet.conflict')) : '';
  const other = network === 'imessage' && str(p.strangerHeard?.masked) ? note(t('identity.sheet.otherSender', { masked: p.strangerHeard.masked })) : '';
  const hints = `${ws ? `<p class="sheet-hint">${esc(t('identity.sheet.workspace', { workspace: ws }))}</p>` : ''}${until ? `<p class="sheet-hint">${esc(t('identity.sheet.until', { until }))}</p>` : ''}`;
  if (p.state === 'expired') return `<div class="rt-done"><span class="dim">${th('thread.connect.lineExpired')}</span>${button(t('identity.sheet.again'), { 'data-action': 'connectStartAgain', ...named })}</div>`;
  const keys = `<div class="keys right cc-keys">${l ? button(t('thread.connect.copy'), { 'data-action': 'connectCopy', 'data-what': 'link', ...named }) : ''}` +
    `${button(t('common.cancel'), { 'data-action': 'connectCancel', ...named })}</div>`;
  return `${slack}${link}${qr}${hints}${conflict}${other}${keys}`;
}

function whoBody(network, state) {
  const c = state?.connect;
  const s = c?.pending?.sender ?? {};
  const busy = c?.busy === true;
  const named = { 'data-network': network };
  const id = network === 'slack' ? t('identity.sender.slackId', { id: str(s.userId) || '—' }) : t('identity.sender.id', { id: str(s.masked) || '…' });
  const rows = network === 'imessage'
    ? [t('identity.sender.number', { number: str(s.handle) || '—' }), t('identity.sender.message', { text: str(s.text) || '—' })]
    : [t('identity.sender.name', { name: str(s.name) || '—' }), t('identity.sender.handle', { handle: str(s.handle) || t('identity.sender.none') }), id, t('identity.sender.message', { text: str(s.text) || '—' })];
  const error = sayOf(c?.error) ? `<div class="rt-said">${esc(sayOf(c.error))}</div>` : '';
  return `${lineBox(rows)}${error}<div class="keys right cc-keys">${button(t('identity.sheet.notMe'), { 'data-action': 'connectNotMe', disabled: busy, ...named })}` +
    `${button(t('identity.sheet.isMe'), { 'data-action': 'connectThisIsMe', disabled: busy, ...named }, 'btn-primary small')}</div>`;
}

// ── a card settled: one line of its outcome ──

function settledLine(network, outcome, state) {
  if (outcome === KEY_TAKEN) return `<div class="dim cc-done">${th('thread.connect.held')}</div>`;
  if (outcome === HEARD) return `<div class="dim cc-done">${th('thread.connect.heardCard')}</div>`;
  if (outcome === CONNECTED) {
    const row = identityOf(state?.identity?.data).networks?.[network];
    const facts = row?.state === 'connected'
      ? [t('identity.telegram.speaksAs', { who: row.speaksAs || '—' }), t('identity.telegram.talksWith', { who: row.talksOnlyWith || '—' })]
      : [];
    const lines = [th('thread.connect.connectedCard'), ...facts.map(esc)].join('<br>');
    return `<div class="rt-done"><span class="dim">${lines}</span><a href="#/account/identity">${th('identity.grid.title')}</a></div>`;
  }
  const word = (LINE_WORD[outcome] ?? LINE_WORD[STOPPED])();
  return `<div class="dim cc-done">${esc(word)}</div>`;
}

function shell(network, head, inner, fromPage) {
  const chip = fromPage ? `<span class="chip grey">${th('thread.connect.fromPage')}</span>` : '';
  return `<div class="card orange connect-card" data-network="${esc(network)}"><div class="card-head"><div class="card-title">${esc(head)}</div>${chip}</div>${inner}</div>`;
}

function draw(network, info, state, fromPage, { inert = false } = {}) {
  const m = modeOf(network, info, state, { inert });
  const head = titleOf(network, info.stage);
  const named = { 'data-network': network };
  // a line that did not reach gravit: the newest card says so (the card still works; the page's own card keys on the flow's step)
  const unsent = !inert && info.newest && m.mode !== 'folded' && state?.connectUnsent === network ? `<div class="dim cc-unsent">${th('thread.connect.unsent')}</div>` : '';
  switch (m.mode) {
    case 'folded': return `<div class="sysline connect-line">${th('thread.connect.above')}</div>`;
    case 'settled': return shell(network, head, settledLine(network, m.outcome, state) + unsent, fromPage);
    case 'replaced': return shell(network, head, `<div class="dim cc-done">${th('thread.connect.replaced')}</div>`, fromPage);
    case 'inert': return shell(network, head, `<div class="dim cc-done">${th('thread.connect.inert')}</div>`, fromPage);
    case 'other': return shell(network, head, `<div class="dim cc-done">${th('thread.connect.another')}</div>` + unsent, fromPage);
    case 'left': return shell(network, head, `<div class="rt-done"><span class="dim">${th('thread.connect.left')}</span>${button(t('identity.sheet.again'), { 'data-action': 'connectStartAgain', ...named })}</div>` + unsent, fromPage);
    default: return shell(network, head, (info.stage === 'key' ? keyBody(network, state, info) : info.stage === 'hi' ? hiBody(network, state) : whoBody(network, state)) + unsent, fromPage);
  }
}

/** A lifted connect card at its stage in the thread: live, or its settled line. `stageInfo` is connectStageInfo's answer; `inert`
 *  (a conversation other than the one conversation, as History draws it) draws no fields and no keys, only its line. */
export function renderConnectCard(m, state, stageInfo, { inert = false } = {}) {
  const network = m.data?.network;
  if (!Object.hasOwn(NAME(), network)) return '';
  return draw(network, stageInfo ?? { stage: 'key', outcome: null, newest: true }, state, false, { inert });
}

/** The card the page draws itself (spec §6.7) for `network` at `stage`: the same card under a From the page mark, live by the same
 *  rule (the flow this window holds is at that stage). */
export function renderConnectFallback(network, stage, state) {
  if (!Object.hasOwn(NAME(), network)) return '';
  return draw(network, { stage, outcome: null, newest: true }, state, true);
}

/** The page's own card at the end of the thread (spec §6.7), or '': only in the window holding the flow, and only while the line it
 *  followed is the flow's newest (a later line, or the flow's end, lets it go). */
export function renderPendingFallback(state) {
  const f = state?.connectFallbackCard;
  const c = state?.connect;
  if (!f || !c || c.holder !== true || c.network !== f.network || c.sentAt !== f.sentAt) return '';
  return renderConnectFallback(f.network, f.stage, state);
}
