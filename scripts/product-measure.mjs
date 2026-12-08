#!/usr/bin/env node
// Product knowledge measurement on one repository: do the business rules and the glossary that reach the agents earn their bytes? The script counts, from the repository's own records, the four metrics of the design
// record (bytes of product text per dispatch, findings and intent cites resting on a rule, the paired replay's token growth, product-file merges and rule edits) for the first tickets claimed under the release that
// delivers the rules and for the same number of tickets before them, applies the owner's thresholds and writes a report that holds counts only.
// Repo-internal: not shipped and not an accord command. It spawns only git, by name with an argument array and never through a shell, and it calls no model: the owner's confirmation of a cite and the paired
// replay's token counts are files the owner gives it. The repository is read at HEAD and in its history; nothing in it is changed.
// Usage: node scripts/product-measure.mjs <repository path> --label <name> [--tickets <n>] [--confirmed <file.json>] [--replay <file.json>] [--out <dir>] [--stdout [--json]]
//   --confirmed: { "<ticket number>": <cites the owner confirmed valid>, ... }, the numbers of the report.
//   --replay:    { "pairs": [ { "with": <tokens>, "without": <tokens> }, ... ] }, a token count or a usage object { input, cacheRead, cacheWrite, output } (weighted as the replay harness weights it).
// The number-to-ticket map is printed to stderr and never written; the report and the JSON hold counts only.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MEASURED_TICKETS, NOT_MEASURABLE, baselineOf, countTicket, growthOf, measuredOf, renderJson, renderReport, summaryOf, verdictOf } from './product-measure-count.mjs';
import { weighted } from './round.mjs';

const USAGE = 'usage: node scripts/product-measure.mjs <repository path> --label <name> [--tickets <n>] [--confirmed <file.json>] [--replay <file.json>] [--out <dir>] [--stdout [--json]]';
// The label is a word of the report, so it can hold no path separator and cannot start with a dot.
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_BUFFER = 256 * 1024 * 1024;
const MAX_TICKETS = 50;
const MAX_PAIRS = 1000;
// The record and unit separators of git log's output, and the escapes that ask git to print them.
const RS = '\x1e';
const US = '\x1f';
const F_RS = '%x1e';
const F_US = '%x1f';
const CONFIG = 'accord/config.yml';
const TICKET_DIR = /^accord\/tickets\/([^/\0\r\n]+?)(?:\.md|\/)/;
const TICKET_TEXT = /^accord\/tickets\/.*\.md$/;
const CLAIM = /^claim: ([A-Za-z0-9][A-Za-z0-9._-]*)$/;

function parseArgs(argv) {
  const opts = { path: undefined, label: undefined, tickets: MEASURED_TICKETS, confirmed: undefined, replay: undefined, out: undefined, stdout: false, json: false };
  const VALUE = { '--label': 'label', '--tickets': 'tickets', '--confirmed': 'confirmed', '--replay': 'replay', '--out': 'out' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--stdout') opts.stdout = true;
    else if (a === '--json') opts.json = true;
    else if (a in VALUE) {
      const v = argv[++i];
      if (v === undefined || v === '') return { error: `${a} needs a value` };
      opts[VALUE[a]] = v;
    } else if (a.startsWith('-')) return { error: `unknown argument: ${a}` };
    else if (opts.path === undefined) opts.path = a;
    else return { error: `a second repository path: ${a}` };
  }
  if (opts.path === undefined) return { error: 'the repository path is missing' };
  if (opts.label === undefined) return { error: '--label is missing' };
  if (!LABEL.test(opts.label)) return { error: `--label must match ${LABEL.source}, got "${opts.label}"` };
  const n = Number(opts.tickets);
  if (!Number.isInteger(n) || n < 1 || n > MAX_TICKETS) return { error: `--tickets must be a whole number from 1 to ${MAX_TICKETS}, got "${opts.tickets}"` };
  opts.tickets = n;
  if (opts.stdout && opts.out !== undefined) return { error: '--stdout and --out exclude each other' };
  return { opts };
}

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The blobs `specs` (`<rev>:<path>`) name, read with one cat-file --batch: spec -> text, undefined for an object that is missing. */
function catBatch(git, specs) {
  const out = new Map();
  if (specs.length === 0) return out;
  const raw = git(['cat-file', '--batch'], specs.join('\n') + '\n', 'buffer');
  let pos = 0;
  for (const spec of specs) {
    const nl = raw.indexOf(0x0a, pos);
    const header = raw.subarray(pos, nl).toString('utf8');
    const m = /^[0-9a-f]+ (\w+) (\d+)$/.exec(header);
    if (!m) {
      out.set(spec, undefined);
      pos = nl + 1;
      continue;
    }
    const size = Number(m[2]);
    out.set(spec, m[1] === 'blob' ? raw.subarray(nl + 1, nl + 1 + size).toString('utf8') : undefined);
    pos = nl + 1 + size + 1;
  }
  return out;
}

const tokensOf = (text) => text.split(/[^A-Za-z0-9._-]+/).map((t) => t.replace(/[.-]+$/, '')).filter((t) => t !== '');

/** `git log` records split at the record separator: each is the format line (fields split at the unit separator) and the lines after it. */
function logRecords(text) {
  return text
    .split(RS)
    .filter((r) => r.trim() !== '')
    .map((r) => {
      const nl = r.indexOf('\n');
      const head = (nl < 0 ? r : r.slice(0, nl)).split(US);
      return { fields: head, rest: nl < 0 ? '' : r.slice(nl + 1) };
    });
}

function readJson(file, what) {
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${what} ${file.split(path.sep).join('/')} is not readable JSON: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
  return value;
}

/** The owner's confirmed counts by ticket number, validated: whole numbers from 0, keyed by numbers from 1 to n. */
function readConfirmed(file, n) {
  const v = readJson(file, '--confirmed file');
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('--confirmed must hold an object of ticket numbers to counts');
  const out = new Map();
  for (const [k, count] of Object.entries(v)) {
    const num = Number(k);
    if (!/^[1-9][0-9]*$/.test(k) || num > n) throw new Error(`--confirmed names ticket "${k}", and the tickets are numbered 1 to ${n}`);
    if (!Number.isInteger(count) || count < 0) throw new Error(`--confirmed gives ticket ${k} the count ${JSON.stringify(count)}: it must be a whole number from 0`);
    out.set(num, count);
  }
  return out;
}

const tokenCount = (v) => {
  if (typeof v === 'number') return v;
  if (v !== null && typeof v === 'object') return weighted({ input: v.input ?? 0, cacheRead: v.cacheRead ?? 0, cacheWrite: v.cacheWrite ?? 0, output: v.output ?? 0 });
  return Number.NaN;
};

/** The paired replay's token counts from the file the owner gives: a list of `{ with, without }`. */
function readReplay(file) {
  const v = readJson(file, '--replay file');
  if (v === null || typeof v !== 'object' || !Array.isArray(v.pairs) || v.pairs.length > MAX_PAIRS) throw new Error(`--replay must hold { "pairs": [ { "with": ..., "without": ... } ] } of at most ${MAX_PAIRS} pairs`);
  return v.pairs.map((p, i) => {
    const pair = { with: tokenCount(p?.with), without: tokenCount(p?.without) };
    if (!(pair.with >= 0) || !(pair.without >= 0) || !Number.isFinite(pair.with) || !Number.isFinite(pair.without)) throw new Error(`--replay pair ${i + 1} holds no token counts`);
    return pair;
  });
}

export async function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    stderr.write(`product-measure: ${parsed.error}\n${USAGE}\n`);
    return 2;
  }
  const { opts } = parsed;
  const repo = path.resolve(opts.path);
  const git = (args, input, as) =>
    execFileSync('git', ['-C', repo, '-c', 'log.showSignature=false', '-c', 'core.quotepath=false', ...args], {
      maxBuffer: MAX_BUFFER,
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(input === undefined ? {} : { input }),
      ...(as === 'buffer' ? {} : { encoding: 'utf8' }),
    });
  const coreFile = fileURLToPath(new URL('../packages/core/dist/index.js', import.meta.url));
  if (!fs.existsSync(coreFile)) {
    stderr.write(`product-measure: ${coreFile.split(path.sep).join('/')} is missing; run npm run build first\n`);
    return 2;
  }
  let root;
  let head;
  try {
    root = git(['rev-parse', '--show-toplevel']).trim();
    head = git(['rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}']).trim();
  } catch {
    stderr.write('product-measure: the path is not a git repository with a commit\n');
    return 2;
  }
  let confirmed = new Map();
  let pairs;
  try {
    if (opts.confirmed !== undefined) confirmed = readConfirmed(path.resolve(opts.confirmed), opts.tickets);
    if (opts.replay !== undefined) pairs = readReplay(path.resolve(opts.replay));
  } catch (e) {
    stderr.write(`product-measure: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }
  const core = await import(pathToFileURL(coreFile).href);
  const date = git(['log', '-1', '--no-show-signature', '--format=%cs', head]).trim();

  // The repository's names, for the leak check: its folder (and the folder the path named) and every path segment of its remotes.
  const remotes = [];
  try {
    for (const line of git(['config', '--get-regexp', '^remote\\..*\\.(push)?url$']).split('\n')) {
      const space = line.indexOf(' ');
      if (space > 0) remotes.push(line.slice(space + 1).trim());
    }
  } catch {
    // no remote is configured
  }
  const guard = { folder: [...new Set([path.basename(root), path.basename(repo)])], remote: remotes };

  // The records at HEAD: the config, every Markdown file under the tickets and the three product files.
  const tree = git(['ls-tree', '-r', '-z', '--name-only', head, '--', ':(literal)accord/']).split('\0').filter(Boolean);
  const wanted = tree.filter((p) => p === CONFIG || TICKET_TEXT.test(p) || p === core.CONVENTIONS_FILE || p === core.GLOSSARY_FILE || p === core.BUSINESS_RULES_FILE).sort(byText);
  const blobs = catBatch(git, wanted.map((p) => `${head}:${p}`));
  const files = {};
  for (const p of wanted) {
    const text = blobs.get(`${head}:${p}`);
    if (text !== undefined) files[p] = text;
  }
  const snapshot = core.loadSnapshot({ files, tree });
  const rulesHead = files[core.BUSINESS_RULES_FILE];
  const rules = rulesHead === undefined ? 0 : core.ruleIndex(rulesHead).length;
  const terms = files[core.GLOSSARY_FILE] === undefined ? 0 : core.glossaryEntries(files[core.GLOSSARY_FILE]).filter((e) => e.section === 'live').length;
  const known = new Set(rulesHead === undefined ? [] : core.ruleLines(rulesHead).flatMap((l) => (l.id === undefined ? [] : [l.id])));

  // When each ticket began and ended on this history: its first and last commit under accord/tickets, and the oldest `claim: <id>` commit.
  const span = new Map();
  for (const rec of logRecords(git(['log', '--no-color', '--no-renames', `--format=${F_RS}%H${F_US}%ct`, '--name-only', head, '--', ':(literal)accord/tickets/']))) {
    const [sha, ct] = rec.fields;
    const time = Number(ct);
    for (const p of rec.rest.split('\n')) {
      const id = TICKET_DIR.exec(p)?.[1];
      if (id === undefined) continue;
      const s = span.get(id) ?? { first: time, firstSha: sha, last: time };
      if (time < s.first) {
        s.first = time;
        s.firstSha = sha;
      }
      if (time > s.last) s.last = time;
      span.set(id, s);
    }
  }
  const claims = new Map();
  for (const rec of logRecords(git(['log', '--no-color', `--format=${F_RS}%H${F_US}%ct${F_US}%s`, '--grep=^claim: ', head]))) {
    const [sha, ct, subject] = rec.fields;
    const id = CLAIM.exec(subject ?? '')?.[1];
    if (id === undefined) continue;
    const time = Number(ct);
    const held = claims.get(id);
    if (held === undefined || time < held.time) claims.set(id, { sha, time });
  }

  // The done tickets, each with its claim commit, claim time and the pin it was claimed under.
  const doneIds = Object.keys(snapshot.tickets)
    .sort(byText)
    .filter((id) => {
      const status = snapshot.tickets[id].frontmatter?.status;
      return status !== 'archived' && status !== 'dropped' && core.isDone(snapshot, id);
    });
  const atOf = (id) => claims.get(id)?.sha ?? span.get(id)?.firstSha;
  const configs = catBatch(git, doneIds.flatMap((id) => (atOf(id) === undefined ? [] : [`${atOf(id)}:${CONFIG}`])));
  const candidates = [];
  let unpinned = 0;
  for (const id of doneIds) {
    const at = atOf(id);
    const claim = claims.get(id)?.time ?? span.get(id)?.first;
    const fromConfig = at === undefined || configs.get(`${at}:${CONFIG}`) === undefined ? undefined : core.pinOf(configs.get(`${at}:${CONFIG}`));
    const pin = fromConfig ?? snapshot.tickets[id].frontmatter?.ruleset;
    if (at === undefined || claim === undefined || typeof pin !== 'string') {
      unpinned++;
      continue;
    }
    candidates.push({ id, at, claim, pin });
  }
  const measured = measuredOf(candidates, { from: core.PRODUCT_RULES_FROM, n: opts.tickets });
  const baseline = baselineOf(candidates, { from: core.PRODUCT_RULES_FROM, before: measured[0]?.claim, n: opts.tickets });

  // Facts of each chosen ticket: its records through core's parsers, the rule ids its own text and its executor-side records name, and the product text at its claim commit.
  const chosen = [...measured, ...baseline];
  const product = catBatch(git, chosen.flatMap((c) => [core.CONVENTIONS_FILE, core.GLOSSARY_FILE, core.BUSINESS_RULES_FILE].map((p) => `${c.at}:${p}`)));
  const ruleMessages = new Map();
  const idSet = new Set(chosen.map((c) => c.id));
  for (const rec of logRecords(git(['log', '--no-color', '-E', '--grep=\\.r[1-9]', `--format=${F_RS}%H${F_US}%B`, head]))) {
    const message = rec.fields.slice(1).join(US) + '\n' + rec.rest;
    const found = tokensOf(message);
    const named = found.filter((t) => idSet.has(t));
    if (named.length === 0) continue;
    for (const id of new Set(named)) ruleMessages.set(id, [...(ruleMessages.get(id) ?? []), ...found.filter((t) => core.RULE_ID.test(t))]);
  }
  const readOf = (text, file) => (text === undefined ? { kind: 'absent', copy: 'default', file } : { kind: 'text', copy: 'default', text, file });
  const factsOf = (c, n) => {
    const work = core.workOf(snapshot, c.id);
    const ofRecord = (rec) => rec?.cycles.flatMap((cy) => cy.rounds.flatMap((r) => r.findings)) ?? [];
    const delivered = [work?.rounds, work?.planRounds, work?.approachRounds].flatMap((rec) => rec?.cycles.flatMap((cy) => cy.rounds.flatMap((r) => (r.delivered ?? []).map((d) => d.id))) ?? []);
    const idsKnown = new Set([...known, ...delivered]);
    const named = (text) => tokensOf(text).filter((t) => core.RULE_ID.test(t) && idsKnown.has(t));
    const ticket = snapshot.tickets[c.id];
    const own = ticket.sections.flatMap((s) => [s.heading, ...s.lines.map((l) => l.text)]).join('\n');
    const inputs = {
      conventions: readOf(product.get(`${c.at}:${core.CONVENTIONS_FILE}`), core.CONVENTIONS_FILE),
      glossary: readOf(product.get(`${c.at}:${core.GLOSSARY_FILE}`), core.GLOSSARY_FILE),
      rules: readOf(product.get(`${c.at}:${core.BUSINESS_RULES_FILE}`), core.BUSINESS_RULES_FILE),
    };
    const bytesOf = (role, layout) => Buffer.byteLength(core.productBlocks(role, inputs, { layout }).join('\n\n'));
    return {
      n,
      taskBriefs: work?.plan?.tasks.length ?? 0,
      reviewPackages: work?.rounds?.cycles.reduce((k, cy) => k + cy.rounds.length, 0) ?? 0,
      findings: [...ofRecord(work?.rounds), ...ofRecord(work?.planRounds)],
      intentFindings: ofRecord(work?.approachRounds),
      ticketRuleIds: named(own),
      executorRuleIds: [...named(files[`accord/tickets/${c.id}/ledger.md`] ?? ''), ...(ruleMessages.get(c.id) ?? []).filter((t) => idsKnown.has(t))],
      bytes: { executor: { with: bytesOf('executor', 'rules'), without: bytesOf('executor', 'shared') }, reviewer: { with: bytesOf('reviewer', 'rules'), without: bytesOf('reviewer', 'shared') } },
      confirmed: confirmed.get(n) ?? 0,
    };
  };
  let measuredCounted;
  let baselineCounted;
  try {
    measuredCounted = measured.map((c, i) => countTicket(factsOf(c, i + 1)));
    baselineCounted = baseline.map((c) => countTicket(factsOf(c, 0)));
  } catch (e) {
    stderr.write(`product-measure: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }

  // Metric (d): in each set's window, the merge commits whose product-file result differs from both parents, the rule edits on the default line and the tickets in flight at each, and the after-merge mismatches.
  const productPaths = [core.CONVENTIONS_FILE, core.GLOSSARY_FILE, core.BUSINESS_RULES_FILE].map((p) => `:(literal)${p}`);
  const times = (args) => git(args).split('\n').filter((l) => /^\d+$/.test(l)).map(Number);
  // A merge counts for a product file when that file's result differs from every parent. One log per file, so a clean merge of edits to two different files is not counted as a conflict.
  const merged = new Map();
  for (const p of productPaths) {
    for (const l of git(['log', '--no-color', '--merges', '--format=%H %ct', head, '--', p]).split('\n')) {
      const [sha, ct] = l.split(' ');
      if (/^[0-9a-f]{40,64}$/.test(sha ?? '') && /^\d+$/.test(ct ?? '')) merged.set(sha, Number(ct));
    }
  }
  const mergeTimes = [...merged.values()];
  const editTimes = times(['log', '--no-color', '--first-parent', '--format=%ct', head, '--', `:(literal)${core.BUSINESS_RULES_FILE}`]);
  const flight = (t) => [...span.entries()].filter(([id, s]) => (claims.get(id)?.time ?? s.first) <= t && t < s.last).length;
  const mismatches = core.afterMergeMismatches(snapshot, rulesHead);
  const windowOf = (set, from, to) => {
    const inside = (t) => set.length > 0 && t >= from && t < to;
    const ids = new Set(set.map((c) => c.id));
    return { mergeConflicts: mergeTimes.filter(inside).length, inFlight: editTimes.filter(inside).map(flight), mismatches: mismatches.filter((m) => ids.has(m.id)).length };
  };
  const measuredStart = measured.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...measured.map((c) => c.claim));
  const baselineStart = baseline.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...baseline.map((c) => c.claim));

  const growth = growthOf(pairs);
  const report = {
    label: opts.label,
    date,
    rules,
    terms,
    wanted: opts.tickets,
    unpinned,
    measured: summaryOf(measuredCounted, windowOf(measured, measuredStart, Number.POSITIVE_INFINITY)),
    baseline: summaryOf(baselineCounted, windowOf(baseline, baselineStart, measuredStart)),
    tickets: measuredCounted.map((t, i) => ({ n: i + 1, taskBriefs: t.taskBriefs, reviewPackages: t.reviewPackages, findings: t.findings, intent: t.intent, executor: t.executor, confirmed: t.confirmed })),
    growth,
    verdict: undefined,
  };
  report.verdict = verdictOf({ rules, terms, wanted: opts.tickets, tickets: measuredCounted, growth });

  let md;
  let json;
  try {
    md = renderReport(report, guard);
    json = renderJson(report, guard);
  } catch (e) {
    stderr.write(`product-measure: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }
  if (measured.length > 0) stderr.write(`private map of ticket numbers (never commit it):\n${measured.map((c, i) => `  ${i + 1} = ${c.id}`).join('\n')}\n`);
  if (report.verdict === NOT_MEASURABLE) stderr.write('product-measure: the repository holds too few rules or glossary terms: not measurable\n');

  if (opts.stdout) {
    stdout.write(opts.json ? json : md);
    return 0;
  }
  const out = opts.out === undefined ? fileURLToPath(new URL('../docs/benchmark/', import.meta.url)) : path.resolve(opts.out);
  fs.mkdirSync(out, { recursive: true });
  const written = [];
  for (const [ext, text] of [['md', md], ...(opts.json ? [['json', json]] : [])]) {
    const file = path.join(out, `${date}-product.${ext}`);
    fs.writeFileSync(file, text);
    written.push(file.split(path.sep).join('/'));
  }
  stdout.write(written.map((f) => `wrote ${f}\n`).join(''));
  return 0;
}

// Last: the entry runs only once every top-level declaration above has been evaluated.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exitCode = await main(process.argv.slice(2));
