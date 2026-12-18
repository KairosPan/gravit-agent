// face/client/js/host/secret-guard.js — the composer guard's reading (spec 2026-12-18 guided connect §6.8): does a draft hold a
// Telegram bot token or a Slack token. A convenience, not containment: a reworded key passes. Nothing here keeps a match; the page
// reads the token from the draft again when it moves it.
const TELEGRAM = /\d{6,12}:[A-Za-z0-9_-]{25,}/;
const SLACK = /x(?:ox[abposre]|app)-[A-Za-z0-9-]{10,}/;

/** The first token in `text`: { kind: 'telegram'|'slack', token, field } or null. `field` is the key card's secret field that takes
 *  it (Telegram: first; Slack: an xapp- token first, an xoxb- token second, any other Slack token none). */
export function tokenOf(text) {
  const s = typeof text === 'string' ? text : '';
  const tg = TELEGRAM.exec(s);
  if (tg) return { kind: 'telegram', token: tg[0], field: 'first' };
  const sl = SLACK.exec(s);
  if (sl) return { kind: 'slack', token: sl[0], field: sl[0].startsWith('xapp-') ? 'first' : sl[0].startsWith('xoxb-') ? 'second' : null };
  return null;
}

/** 'telegram', 'slack' or null: what kind of token `text` holds. */
export const keyIn = text => tokenOf(text)?.kind ?? null;
