// The counts, the thresholds and the report text of the product knowledge measurement: pure, reads no file, spawns nothing, imports nothing.
// The runner (product-measure.mjs) reads git and core's own parsers and hands this module plain records; every figure of the report is computed here.
// The report is for a public repository: it holds counts only. Tickets are numbered 1 to n, and renderReport refuses a text that holds the repository's folder name or a path segment of its remote.

/** The most tickets a verdict is drawn from, and the fewest rules and glossary terms a repository needs to be measured at all. */
export const MEASURED_TICKETS = 5;
export const MIN_RULES = 15;
export const MIN_TERMS = 10;
/** A PASS needs at least this many of the measured tickets with a finding or intent question the owner confirmed valid. */
export const PASS_MIN_TICKETS = 2;
/** The largest growth of the paired replay's tokens a PASS allows (a fraction of the tokens without the product block). */
export const GROWTH_LIMIT = 0.2;

export const NOT_MEASURABLE = 'not measurable';

const PLAIN = /^(\d+)\.(\d+)\.(\d+)$/;

/** True only when `pin` and `from` are plain x.y.z and `pin` is the lower. */
export function pinBelow(pin, from) {
  const a = PLAIN.exec(String(pin));
  const b = PLAIN.exec(String(from));
  if (a === null || b === null) return false;
  for (let i = 1; i <= 3; i++) if (Number(a[i]) !== Number(b[i])) return Number(a[i]) < Number(b[i]);
  return false;
}

const grounds = (f) => [f.restsOn, ...(f.restsOnAlso ?? [])].filter((g) => g !== undefined && g !== null);
const restsOnRule = (f) => grounds(f).some((g) => g.kind === 'rule');
const restsOnRuleOrRejected = (f) => grounds(f).some((g) => g.kind === 'rule' || g.kind === 'Rejected');
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length === 0 ? 0 : Math.round(sum(xs) / xs.length));

/**
 * The counts of one ticket from the facts the runner read: `findings` (the findings of its review and plan records), `intentFindings` (those of its approach record), `ticketRuleIds` (rule ids its own
 * sections name), `executorRuleIds` (rule ids its executor-side records name), the dispatches (`taskBriefs`, `reviewPackages`), the product bytes of each role's package with and without the glossary and
 * rules blocks, and `confirmed`, the owner's count of cites valid. A confirmed count above the cites it can be about is refused: the count module never judges validity, it only keeps the owner's number honest.
 */
export function countTicket(facts) {
  const findings = (facts.findings ?? []).filter((f) => (f.severity === 'Must' || f.severity === 'Should') && restsOnRule(f)).length;
  const intent = (facts.intentFindings ?? []).filter(restsOnRuleOrRejected).length + new Set(facts.ticketRuleIds ?? []).size;
  const executor = new Set(facts.executorRuleIds ?? []).size;
  const confirmed = facts.confirmed ?? 0;
  if (!Number.isInteger(confirmed) || confirmed < 0 || confirmed > findings + intent) {
    throw new RangeError(`the confirmed count of ticket ${facts.n} is ${confirmed}, and only ${findings + intent} findings or intent cites were counted for it`);
  }
  const zero = { with: 0, without: 0 };
  return {
    taskBriefs: facts.taskBriefs ?? 0,
    reviewPackages: facts.reviewPackages ?? 0,
    bytes: { executor: facts.bytes?.executor ?? zero, reviewer: facts.bytes?.reviewer ?? zero },
    findings,
    intent,
    executor,
    confirmed,
  };
}

/** The measured tickets: the first `n` of `candidates` whose claim pin is not below `from`, in claim order. A candidate with no plain pin is in neither set. */
export function measuredOf(candidates, { from, n = MEASURED_TICKETS }) {
  return candidates
    .filter((c) => PLAIN.test(String(c.pin)) && !pinBelow(c.pin, from))
    .sort((a, b) => a.claim - b.claim || (a.id < b.id ? -1 : 1))
    .slice(0, n);
}

/** The baseline: the last `n` of `candidates` claimed under a pin below `from` and before `before` (every one when `before` is undefined), in claim order. */
export function baselineOf(candidates, { from, before, n = MEASURED_TICKETS }) {
  return candidates
    .filter((c) => PLAIN.test(String(c.pin)) && pinBelow(c.pin, from) && (before === undefined || c.claim < before))
    .sort((a, b) => b.claim - a.claim || (a.id < b.id ? 1 : -1))
    .slice(0, n)
    .reverse();
}

/**
 * The totals of a set of counted tickets, with the counts of metric (d) for its window (`window`: merge commits whose product-file result differs from both parents, the number of rule edits, the tickets in
 * flight at each edit, the after-merge mismatches). Bytes are per dispatch and averaged over the tickets; the totals multiply them by the dispatches.
 */
export function summaryOf(counted, window = {}) {
  const role = (name, key) => mean(counted.map((t) => t.bytes[name][key]));
  const totals = (key) => sum(counted.map((t) => t.taskBriefs * t.bytes.executor[key] + t.reviewPackages * t.bytes.reviewer[key]));
  const inFlight = window.inFlight ?? [];
  return {
    tickets: counted.length,
    taskBriefs: sum(counted.map((t) => t.taskBriefs)),
    reviewPackages: sum(counted.map((t) => t.reviewPackages)),
    bytesPerDispatch: {
      executor: { with: role('executor', 'with'), without: role('executor', 'without') },
      reviewer: { with: role('reviewer', 'with'), without: role('reviewer', 'without') },
    },
    bytesTotal: { with: totals('with'), without: totals('without') },
    findings: sum(counted.map((t) => t.findings)),
    intent: sum(counted.map((t) => t.intent)),
    executor: sum(counted.map((t) => t.executor)),
    confirmedTickets: counted.filter((t) => t.confirmed > 0).length,
    mergeConflicts: window.mergeConflicts ?? 0,
    ruleEdits: inFlight.length,
    inFlight: { total: sum(inFlight), max: inFlight.length === 0 ? 0 : Math.max(...inFlight) },
    mismatches: window.mismatches ?? 0,
  };
}

/** Metric (c): the growth of the paired replay's tokens. `pairs` hold `{ with, without }` token counts; undefined with no pair or no tokens without the product block. */
export function growthOf(pairs) {
  if (!Array.isArray(pairs) || pairs.length === 0) return undefined;
  const withTokens = sum(pairs.map((p) => p.with));
  const withoutTokens = sum(pairs.map((p) => p.without));
  if (!(withoutTokens > 0) || !Number.isFinite(withTokens)) return undefined;
  return { pairs: pairs.length, with: Math.round(withTokens), without: Math.round(withoutTokens), fraction: (withTokens - withoutTokens) / withoutTokens };
}

/**
 * The verdict. `input`: `rules` and `terms` (counts at the measured commit), `wanted` (the tickets asked for), `tickets` (the counted measured tickets) and `growth` (growthOf's result or undefined).
 * Not measurable below MIN_RULES rules or MIN_TERMS terms. With fewer tickets than wanted the answer is INCONCLUSIVE. Then STOP (no cite of any kind in the tickets), SWITCH (growth over the limit and no cite
 * on the executor side), PASS (enough tickets with a confirmed cite and growth within the limit), else INCONCLUSIVE. Nothing but these counts is read: review rounds and total tokens never are.
 */
export function verdictOf({ rules, terms, wanted = MEASURED_TICKETS, tickets, growth }) {
  if (rules < MIN_RULES || terms < MIN_TERMS) return NOT_MEASURABLE;
  if (tickets.length < wanted) return 'INCONCLUSIVE';
  const cites = sum(tickets.map((t) => t.findings + t.intent + t.executor));
  if (cites === 0) return 'STOP';
  const executorCites = sum(tickets.map((t) => t.executor));
  if (growth !== undefined && growth.fraction > GROWTH_LIMIT && executorCites === 0) return 'SWITCH';
  const confirmed = tickets.filter((t) => t.confirmed > 0).length;
  if (growth !== undefined && growth.fraction <= GROWTH_LIMIT && confirmed >= PASS_MIN_TICKETS) return 'PASS';
  return 'INCONCLUSIVE';
}

// ---- the leak check ---------------------------------------------------------------------------------------------------------------------------------

/** The shortest folder name or remote segment that is checked: a shorter one is a word of the report itself. */
const MIN_WORD = 3;

/** The path segments of a remote URL, without its scheme, its user and its `.git` end: `git@host:owner/repo.git` gives host, owner and repo. */
export function remoteSegments(url) {
  const bare = String(url)
    .trim()
    .replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//, '')
    .replace(/^[^/@:]*@/, '');
  return bare
    .split(/[/:\\?#]+/)
    .map((s) => s.replace(/\.git$/i, ''))
    .filter((s) => s !== '');
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The first word of `text` that would name the repository: its folder name (`folder`) or a path segment of one of its remotes (`remote`, a list of URLs), matched as a whole word without regard to case.
 * Undefined when there is none. A name shorter than three characters is not checked: it would match the report's own words.
 */
export function leakCheck(text, { folder, remote = [] }) {
  const words = [...[].concat(folder ?? []), ...remote.flatMap(remoteSegments)].filter((w) => typeof w === 'string' && w.length >= MIN_WORD);
  for (const word of [...new Set(words)]) {
    if (new RegExp(`(?<![A-Za-z0-9])${escapeRe(word)}(?![A-Za-z0-9])`, 'i').test(text)) return word;
  }
  return undefined;
}

// ---- the report ---------------------------------------------------------------------------------------------------------------------------------------

const pct = (fraction) => `${(fraction * 100).toFixed(1)}%`;
const row = (cells) => `| ${cells.join(' | ')} |`;

const VERDICT_TEXT = {
  PASS: 'Enough tickets drew on a rule, and the product block cost little. Rules reach the agents as built.',
  STOP: 'No ticket drew on a rule. The system map is not held back by this result, but path scoping and a confirm command for rules are not built.',
  SWITCH: 'The product block cost more than the limit and the executor drew on no rule. The executor moves to the rules its plan cites.',
  INCONCLUSIVE: 'The counts do not decide: fewer tickets than asked for, no replay or no owner confirmations, or counts between the thresholds.',
  [NOT_MEASURABLE]: 'The repository holds fewer rules or glossary terms than a measurement needs.',
};

/** One summary as the rows of the metric tables. */
function summaryRows(name, s) {
  return {
    bytes: [
      row([name, 'task brief', s.taskBriefs, s.bytesPerDispatch.executor.with, s.bytesPerDispatch.executor.without]),
      row([name, 'review package', s.reviewPackages, s.bytesPerDispatch.reviewer.with, s.bytesPerDispatch.reviewer.without]),
    ],
    cites: row([name, s.tickets, s.findings, s.intent, s.executor, s.confirmedTickets]),
    window: row([name, s.mergeConflicts, s.ruleEdits, s.inFlight.total, s.inFlight.max, s.mismatches]),
  };
}

function lines(report) {
  const m = summaryRows('measured', report.measured);
  const b = summaryRows('baseline', report.baseline);
  const g = report.growth;
  return [
    `# Product knowledge measurement: ${report.label}`,
    '',
    `Date ${report.date}. Counts only: no code, no rule or glossary text, no ticket title or id and no repository name; tickets are numbered 1 to n in claim order.`,
    '',
    `**Verdict: ${report.verdict}.** ${VERDICT_TEXT[report.verdict]}`,
    '',
    `The repository holds ${report.rules} rules and ${report.terms} glossary terms (a measurement needs at least ${MIN_RULES} and ${MIN_TERMS}). ${report.measured.tickets} of ${report.wanted} tickets were measured; ${report.baseline.tickets} tickets make the baseline${report.unpinned > 0 ? `; ${report.unpinned} done tickets have no claim pin and are in neither` : ''}.`,
    '',
    '## (a) Product text per dispatch, in bytes',
    '',
    row(['set', 'dispatch', 'dispatches', 'with glossary and rules', 'without']),
    row(['---', '---', '---:', '---:', '---:']),
    ...m.bytes,
    ...b.bytes,
    '',
    `Total over the dispatches, measured: ${report.measured.bytesTotal.with} bytes with, ${report.measured.bytesTotal.without} without. Baseline: ${report.baseline.bytesTotal.with} with, ${report.baseline.bytesTotal.without} without.`,
    '',
    '## (b) Cites of a rule or a Rejected line',
    '',
    row(['set', 'tickets', 'findings on a rule', 'intent cites', 'executor-side cites', 'tickets with a confirmed cite']),
    row(['---', '---:', '---:', '---:', '---:', '---:']),
    m.cites,
    b.cites,
    '',
    ...(report.tickets.length === 0
      ? []
      : [
          row(['ticket', 'task briefs', 'review packages', 'findings on a rule', 'intent cites', 'executor-side cites', 'confirmed']),
          row(['---:', '---:', '---:', '---:', '---:', '---:', '---:']),
          ...report.tickets.map((t) => row([t.n, t.taskBriefs, t.reviewPackages, t.findings, t.intent, t.executor, t.confirmed])),
          '',
        ]),
    '## (c) Paired replay',
    '',
    g === undefined ? 'Not run: no replay result was given.' : `${g.pairs} pairs: ${g.with} tokens with the product block, ${g.without} without; growth ${pct(g.fraction)} against a limit of ${pct(GROWTH_LIMIT)}.`,
    '',
    '## (d) Merges, rule edits and mismatches',
    '',
    row(['set', 'product-file merge conflicts', 'rule edits', 'in-flight tickets, total', 'in-flight tickets, most at one edit', 'after-merge hash mismatches']),
    row(['---', '---:', '---:', '---:', '---:', '---:']),
    m.window,
    b.window,
    '',
    '## Thresholds',
    '',
    `PASS: at least ${PASS_MIN_TICKETS} of ${MEASURED_TICKETS} tickets with a cite the owner confirmed valid, and growth at most ${pct(GROWTH_LIMIT)}. STOP: no cite of any kind in the tickets. SWITCH: growth above ${pct(GROWTH_LIMIT)} and no executor-side cite. Review rounds and total tokens decide nothing.`,
    '',
  ];
}

/**
 * The markdown report of `report` (label, date, rules, terms, wanted, unpinned, measured, baseline, tickets, growth, verdict). Throws, writing nothing, when the text holds a word that names the repository.
 * `guard` is `{ folder, remote }` as leakCheck reads it.
 */
export function renderReport(report, guard) {
  const text = lines(report).join('\n');
  if (leakCheck(text, guard) !== undefined) throw new Error('the report holds a word of the repository folder name or of its remote path; nothing was written');
  return text;
}

/** The same report as JSON, under the same leak check. */
export function renderJson(report, guard) {
  const text = JSON.stringify(report, null, 2) + '\n';
  if (leakCheck(text, guard) !== undefined) throw new Error('the report holds a word of the repository folder name or of its remote path; nothing was written');
  return text;
}
