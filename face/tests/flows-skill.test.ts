// face/tests/flows-skill.test.ts
// The flows guide (flows spec 2026-12-05 §5.5): the mechanics skill a worker loads for a question about where money
// moved in a market, and the one the sector-flows ability names. It is prose; these pins hold what the prose must
// carry, its size, its frontmatter and the README's row that names it, as tests/analog-skill.test.ts holds the analog guide's.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SKILL = fileURLToPath(new URL("../../dsh/skills/mechanics/flows-guide/SKILL.md", import.meta.url));
const README = fileURLToPath(new URL("../../dsh/README.md", import.meta.url));
/** The whole file's budget, in bytes (the flows plan's Task 7). */
const FILE_MAX = 5000;

/** The file split into its frontmatter's fields and its body. */
function readSkill(): { text: string; fields: Record<string, string>; body: string } {
  const text = readFileSync(SKILL, "utf8");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(match, "the skill opens with a frontmatter block");
  const fields: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const at = line.indexOf(": ");
    assert.ok(at > 0, `a frontmatter line is key: value - ${line}`);
    fields[line.slice(0, at)] = line.slice(at + 2);
  }
  return { text, fields, body: match[2] };
}

/** The body with its line breaks folded, so a phrase may wrap. */
const flat = (): string => readSkill().body.replace(/\s+/g, " ");

test("the flows guide's frontmatter names it and says when to load it, in one sentence", () => {
  const { fields } = readSkill();
  assert.deepEqual(Object.keys(fields), ["name", "description"]);
  assert.equal(fields.name, "flows-guide");
  for (const word of ["where money moved", "fund flows", "资金流向", "market_flows"]) assert.ok(fields.description.includes(word), word);
  assert.equal(fields.description.split(/[.。] /).length, 1, "one sentence");
  /* dsh's skill registry (dsh-skill-filesystem) parses the frontmatter as YAML and passes over, with a warning alone, a
   * skill whose frontmatter does not parse: a plain scalar holds neither ": " nor " #". The FACE_SMOKE analog-events
   * smoke sees the guide listed by the real registry. */
  for (const [key, value] of Object.entries(fields)) {
    assert.equal(value.includes(": "), false, `${key} holds no ": "`);
    assert.equal(value.includes(" #"), false, `${key} holds no " #"`);
  }
});

test("the flows guide fits 5,000 bytes and holds no template group", () => {
  const { text, body } = readSkill();
  const bytes = Buffer.byteLength(text, "utf8");
  assert.ok(bytes <= FILE_MAX, `the file is ${bytes} bytes; the budget is ${FILE_MAX}`);
  assert.equal(body.includes("{{"), false);
});

test("the flows guide gives each measure, its region's units and windows as built, and the full table's place", () => {
  const body = flat();
  for (const measure of ["`creations`", "`estimate`", "`institutions`", "`investors`", "`southbound`", "`supply`"]) {
    assert.ok(body.includes(measure), measure);
  }
  for (const phrase of ["1d, 5d, 20d", "1d, 5d, 10d", "1d, 7d, 30d", "`1d` only", "Markets › Flows", "mcp__market__market_flows"]) {
    assert.ok(body.includes(phrase), phrase);
  }
  for (const unit of ["`sector`", "`stock`", "`market`", "`chain`"]) assert.ok(body.includes(unit), unit);
});

test("the flows guide carries the rules: method and as-of date, an estimate called one, one market at a time, what is missing", () => {
  const body = flat();
  for (const phrase of ["`method`", "`asOf`", "call it an estimate", "never compare, sum or rank", "its measure differs",
    "`read.missing`", "`notes`", "never a forecast", "never a reason to trade"]) {
    assert.ok(body.includes(phrase), phrase);
  }
});

test("the flows guide says which figures are counted and which estimated, where a sum is the Market's, how long a session's figure is kept", () => {
  const body = flat();
  // Taiwan: TWSE publishes the shares; the industry totals are the Market's sums of them
  for (const phrase of ["TWSE publishes", "summed here"]) assert.ok(body.includes(phrase), phrase);
  // southbound is Eastmoney's data centre's, but counted, never the estimate
  assert.ok(body.includes("counted by the exchanges, not an estimate"), "southbound is counted");
  // Naver's and southbound's in-session keep, said as a keep and not as a read each minute
  assert.equal(body.split("ept at most a minute in the session").length - 1, 2, "Korea's and southbound's keep");
  assert.equal(/read again/i.test(body), false, "no figure is said to be read again each minute");
  // the two tables that are not rankings
  assert.ok(body.includes("keep their own order"), "Korea's types and the southbound legs keep their own order");
});

test("the flows guide says what each share and the chains' amount are of", () => {
  const body = flat();
  // the share of turnover is one session's whatever the window; the share of assets is the asked window's; a chain's amount is what is
  // in circulation, each token counted at one dollar
  for (const phrase of ["`ofTurnover` is one session's share of turnover, whatever `window`", "`ofAssets` is the asked window's sum",
    "(`amount`, each token counted at one dollar)"]) {
    assert.ok(body.includes(phrase), phrase);
  }
});

test("the flows guide says what a longer piece may add and may not, and how an answer reads", () => {
  const body = flat();
  for (const phrase of ["several windows side by side", "its own index", "a cross-market total", "main force", "three columns"]) {
    assert.ok(body.includes(phrase), phrase);
  }
});

test("dsh/README.md's mechanics row names the flows guide", () => {
  const row = readFileSync(README, "utf8").split("\n").find((line) => line.startsWith("| `skills/mechanics/` |"));
  assert.ok(row, "the README has a mechanics row");
  assert.ok(row.includes("`flows-guide`"));
});

test("no word of the flows guide names a side or advises a trade", () => {
  const { text } = readSkill();
  for (const word of [/\bbullish\b/i, /\bbearish\b/i, /\bgo long\b/i, /\bgo short\b/i, /\bbuy signal\b/i, /\bsell signal\b/i,
    /\boverweight\b/i, /\bunderweight\b/i, /做多/, /做空/, /看多/, /看空/, /抄底/]) {
    assert.equal(word.test(text), false, String(word));
  }
});
