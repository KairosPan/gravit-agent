// face/src/connect-guide.ts
/**
 * The facts `connect_card` hands gravit for each phone network and each stage of the guided connect (spec
 * 2026-12-18-guided-connect-design.md §6.2, §6.6): `token` (making the key), `hi` (saying hello to the new
 * connection), `who` (confirming the sender is the operator) and `done` (what changes once it is connected). A few
 * short sentences each, gravit's to put in its own words. No sentence here is, or carries, a key.
 * @module
 */

/** The phone networks the Account connects. */
export type ConnectNetwork = "telegram" | "slack" | "imessage";

/** The networks, in the order the page lists them. */
export const CONNECT_NETWORKS: readonly ConnectNetwork[] = ["telegram", "slack", "imessage"];

/** What every network's `done` says: where the phone's messages now go, and where to untick them. */
const DONE_ROUTING = [
  "Alerts, the pre-close brief, cards and fills now also go to that network.",
  "Untick any row in What reaches you where, on Account \u203a Identity, to stop one kind.",
];

export const CONNECT_GUIDE: Record<ConnectNetwork, { token: string[]; hi: string[]; who: string[]; done: string[] }> = {
  telegram: {
    token: [
      "Open Telegram and talk to @BotFather, then send /newbot.",
      "Give the bot a name, then a username that ends in \"bot\".",
      "BotFather answers with a token: paste it on the card, never in the chat.",
    ],
    hi: [
      "Open the t.me link on the card, or scan its code with the phone.",
      "In the chat with the new bot, tap Start.",
    ],
    who: [
      "The bot heard from someone. Confirm the sender is you: click This is me on the card.",
      "If it is not you, click Not me and the bot keeps waiting.",
    ],
    done: DONE_ROUTING,
  },
  slack: {
    token: [
      "Go to api.slack.com/apps and click Create New App, then From an app manifest.",
      "Paste the manifest shown on the card, pick the workspace, and install the app to it.",
      "Under Basic Information, make an app-level token with the connections:write scope.",
      "Under OAuth & Permissions, copy the Bot User OAuth Token. Both tokens go on the card, never in the chat.",
    ],
    hi: [
      "In Slack, open a direct message with the app and say hi.",
    ],
    who: [
      "The app heard from someone. Confirm the sender is you: click This is me on the card.",
      "If it is not you, click Not me and the app keeps waiting.",
    ],
    done: DONE_ROUTING,
  },
  imessage: {
    token: [
      "Sign up at app.photon.codes and create a project.",
      "The card takes the project ID and the project secret, and your own phone number.",
      "The secret goes on the card, never in the chat.",
    ],
    hi: [
      "From that iPhone, text hi to the line shown on the card, as an iMessage.",
    ],
    who: [
      "The line heard from a number. Confirm it is yours: click This is me on the card.",
      "If it is not you, click Not me and the line keeps waiting.",
    ],
    done: DONE_ROUTING,
  },
};
