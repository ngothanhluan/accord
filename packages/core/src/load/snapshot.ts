// D-28 input contract, D-29 key normalisation, D-30 tree, D-31 config, D-34 id verbatim, D-37 classification, D-65 raw files.
import type { LoadFinding } from '../model/finding.js';
import type {
  RepoSnapshot,
  ScenarioRef,
  SnapshotInput,
  Ticket,
  TicketFrontmatter,
  TicketWork,
  Verification,
} from '../model/snapshot.js';
import { ARCHIVE_DIR } from '../archive/lookup.js';
import { loadConfig } from './config.js';
import { loadFrontmatter, normaliseText } from './frontmatter.js';
import { extractScenarios } from './gherkin.js';
import { scanJUnit } from './junit.js';
import { d07Key, duplicateHeadings, headingKey, laneKey, requirementLines, scan } from './sections.js';
import { isResearchPath } from './research.js';
import { parseRounds } from '../round/record.js';
import { SECURITY_FILE } from '../security/spec.js';
import { SLOP_FILE } from '../slop/spec.js';
import { CONVENTIONS_FILE } from '../product/lines.js';
import { GLOSSARY_FILE } from '../product/glossary.js';
import { BUSINESS_RULES_FILE } from '../product/rules.js';
import { isLensFile } from '../lens/spec.js';
import { isCycleFile } from '../cycle/spec.js';
import { parseVerification } from './verification.js';
import { linkPlaces, mergeSliceRecords, noSliceRecords, SLICE_RECORD_FILE, sliceRecords, startConflicts } from '../plan/slice-record.js';
import { parseBaseline, parseDebug, parseDiscuss, parseLedger, parsePlan, parseReview } from './work.js';

const CONFIG = 'accord/config.yml';
// A3: a configured report with none of these is garbage, reported once rather than once per scenario.
const REPORT_TAG = /<testsuites?\b|<testcase\b/;
const TICKET = /^accord\/tickets\/([^/]+)\.md$/;
const VERIFICATION = /^accord\/tickets\/([^/]+)\/verification\.md$/;
const WORK = /^accord\/tickets\/([^/]+)\/(plan-review|approach-review|discuss|plan|ledger|review|debug)\.md$/;
const BASELINE = 'accord/tests-baseline.txt';
export const PROTOTYPE = /^accord\/assets\/([^/]+)\/prototype\.html$/;

/** D-29: backslashes become slashes and a leading ./ is dropped; the separator is never an error. */
export const normaliseKey = (k: string): string => k.replace(/\\/g, '/').replace(/^\.\//, '');

function parseTicket(id: string, file: string, text: string, frontmatterOnly: readonly string[] = []): { ticket: Ticket; findings: LoadFinding[] } {
  const fm = loadFrontmatter<TicketFrontmatter>(file, text, 'ticket');
  const findings = [...fm.findings];
  // D-21: ui defaults to false in the loader; D-34: id is kept verbatim.
  const frontmatter = fm.value === undefined ? undefined : { ...fm.value, ui: fm.value.ui ?? false };

  // Phase 08.9.2 D-08: a ticket whose frontmatter status the caller listed keeps its frontmatter, its file and its id and nothing of its body (no scan, no gherkin), so no finding of the body either.
  if (frontmatter?.status !== undefined && frontmatterOnly.includes(frontmatter.status)) {
    return { ticket: { id, file, frontmatter, sections: [], requirements: [], scenarios: [] }, findings };
  }

  const { sections, fences } = scan(fm.body, fm.bodyOffset);
  findings.push(...duplicateHeadings(file, sections, fm.value?.lane === undefined ? d07Key : laneKey));

  const requirementsSection = sections.find((s) => headingKey(s.heading) === 'requirements');
  const requirements = requirementsSection ? requirementLines(requirementsSection, fences) : [];

  // D-36: only gherkin fences between the first `## Acceptance criteria` heading and the next heading.
  const scenarios: ScenarioRef[] = [];
  const acIndex = sections.findIndex((s) => headingKey(s.heading) === 'acceptance criteria');
  if (acIndex >= 0) {
    const from = sections[acIndex].line;
    const to = sections[acIndex + 1]?.line ?? Number.POSITIVE_INFINITY;
    for (const fence of fences) {
      if (fence.open < from || fence.open > to) continue;
      if (fence.info.split(/\s+/)[0] !== 'gherkin') continue;
      const r = extractScenarios(file, id, fence);
      scenarios.push(...r.scenarios);
      findings.push(...r.findings);
    }
  }

  const ticket: Ticket = {
    id,
    file,
    ...(frontmatter === undefined ? {} : { frontmatter }),
    sections,
    requirements,
    scenarios,
  };
  return { ticket, findings };
}

/**
 * Phase 08.9.2 D-08: one command's parse results, keyed by kind, path and text. A command builds up to three snapshots (view, checkout, default ref) that mostly hold the same
 * files, and each result depends on nothing but that path and text, so the second and third snapshot reuse the first one's. The caller makes the Map, per command, and drops it with
 * the command: nothing here is module-level and nothing is written to disk. A parsed value is shared between the snapshots that hit it, so no reader may mutate one.
 */
export type ParseMemo = Map<string, unknown>;

/** The memoised result of `parse`, which must depend only on `kind`, `file` and `text`; without a memo, `parse` runs every time as before. */
function memoised<T>(memo: ParseMemo | undefined, kind: string, file: string, text: string, parse: () => T): T {
  if (memo === undefined) return parse();
  const key = kind + '\u0000' + file + '\u0000' + text;
  const hit = memo.get(key) as T | undefined;
  if (hit !== undefined) return hit;
  const value = parse();
  memo.set(key, value);
  return value;
}

/**
 * Phase 08.9.2 D-08: `frontmatterOnly` lists ticket statuses (`dropped` today) whose files are read for their frontmatter only. Only the status and dashboard load path passes it: nothing a gate, lint or show prints
 * may depend on a body that was not read, and `status --all` prints a row that does.
 */
export interface LoadOptions {
  memo?: ParseMemo;
  frontmatterOnly?: readonly string[];
}

export function loadSnapshot(input: SnapshotInput, options: LoadOptions = {}): RepoSnapshot {
  const memo = options.memo;
  const frontmatterOnly = options.frontmatterOnly ?? [];
  // The mode is part of the memo key, so a full parse and a frontmatter-only parse of one text never share an entry.
  const ticketKind = frontmatterOnly.length === 0 ? 'ticket' : 'ticket:' + frontmatterOnly.join(',');
  // D-26: a file name or a config value is a key of these maps; a null prototype keeps `__proto__` and `constructor` own keys like any other.
  const files: Record<string, string> = Object.create(null);
  for (const key of Object.keys(input.files).sort()) files[normaliseKey(key)] = input.files[key];
  const tree = [...new Set(input.tree.map(normaliseKey))].sort();
  const errors: LoadFinding[] = [];

  let config: RepoSnapshot['config'];
  if (Object.hasOwn(files, CONFIG)) {
    const r = loadConfig(CONFIG, files[CONFIG]);
    config = r.config;
    errors.push(...r.findings);
  } else {
    errors.push({ file: CONFIG, rule: 'load.config-missing', reason: 'accord/config.yml not found in snapshot' });
  }

  // D-65: keep only the files rules read raw, normalised (D-38) so every encoding variant yields one golden.
  const snapshotFiles: Record<string, string> = Object.create(null);
  for (const file of Object.keys(files).sort()) if (PROTOTYPE.test(file)) snapshotFiles[file] = normaliseText(files[file]);
  const tokens = config === undefined ? '' : normaliseKey(config.design.tokens);
  if (tokens !== '' && Object.hasOwn(files, tokens)) snapshotFiles[tokens] = normaliseText(files[tokens]);

  // D-72: tests is absent without a report, {} for a garbage one, so lint can tell the two apart.
  let tests: RepoSnapshot['tests'];
  const report = config?.tests === undefined ? '' : normaliseKey(config.tests.report);
  if (report !== '' && Object.hasOwn(files, report)) {
    snapshotFiles[report] = normaliseText(files[report]);
    tests = scanJUnit(snapshotFiles[report]);
    if (!REPORT_TAG.test(snapshotFiles[report])) {
      errors.push({
        file: report,
        line: 1,
        rule: 'load.report-invalid',
        reason: 'report has no <testsuite> or <testcase> element',
      });
    }
  }

  const tickets: Record<string, Ticket> = Object.create(null);
  const verifications: Record<string, Verification> = Object.create(null);
  const workFiles: { id: string; kind: string; file: string }[] = [];
  const recordFiles: { id: string; file: string }[] = [];
  let testsBaseline: string[] | undefined;
  for (const file of Object.keys(files).sort()) {
    const t = TICKET.exec(file);
    if (t) {
      const r = memoised(memo, ticketKind, file, files[file], () => parseTicket(t[1], file, files[file], frontmatterOnly));
      tickets[t[1]] = r.ticket;
      errors.push(...r.findings);
      continue;
    }
    const v = VERIFICATION.exec(file);
    if (v) {
      const r = memoised(memo, 'verification', file, files[file], () => parseVerification(v[1], file, files[file]));
      verifications[v[1]] = r.verification;
      errors.push(...r.findings);
      continue;
    }
    const w = WORK.exec(file);
    if (w) {
      workFiles.push({ id: w[1], kind: w[2], file });
      continue;
    }
    const sr = SLICE_RECORD_FILE.exec(file);
    if (sr) {
      recordFiles.push({ id: sr[1], file });
      continue;
    }
    if (file === BASELINE) {
      testsBaseline = parseBaseline(files[file]);
      continue;
    }
    // D-37: anything else is ignored; so is every other path under a ticket folder (a slice record file is read above, by its two names only).
  }

  // ST-LN-13: keep only the records some ticket lists, after the entries above so the D-54 goldens keep their order.
  const listed = new Set<string>();
  for (const t of Object.values(tickets)) for (const p of t.frontmatter?.research ?? []) listed.add(p);
  for (const p of [...listed].sort()) {
    if (isResearchPath(p) && Object.hasOwn(files, p)) snapshotFiles[p] = normaliseText(files[p]);
  }
  // ST-LN-36 D-05: the repository's security trigger list, read by securitySpec and lint.security-file; last, so a repository without one keeps its goldens.
  if (Object.hasOwn(files, SECURITY_FILE)) snapshotFiles[SECURITY_FILE] = normaliseText(files[SECURITY_FILE]);
  // Phase 8.1 D-15: the team's slop patterns, read by slopSpec and lint.slop-file; after the security file, so a repository without one keeps its goldens.
  if (Object.hasOwn(files, SLOP_FILE)) snapshotFiles[SLOP_FILE] = normaliseText(files[SLOP_FILE]);
  // Phase 8.5 D-09, D-11: the team's conventions, read by lint.conventions-file; after the slop file, so a repository without one keeps its goldens.
  if (Object.hasOwn(files, CONVENTIONS_FILE)) snapshotFiles[CONVENTIONS_FILE] = normaliseText(files[CONVENTIONS_FILE]);
  // The team's business rules, read by the three product rule lint checks; after the conventions file, so a repository without one keeps its goldens.
  if (Object.hasOwn(files, BUSINESS_RULES_FILE)) snapshotFiles[BUSINESS_RULES_FILE] = normaliseText(files[BUSINESS_RULES_FILE]);
  // The team's glossary, read by the product size cap; after the business rules, so a repository without one keeps its goldens.
  if (Object.hasOwn(files, GLOSSARY_FILE)) snapshotFiles[GLOSSARY_FILE] = normaliseText(files[GLOSSARY_FILE]);
  // Phase 11 D-05, 11-ac-5: the team's lens files (`<name>.md` directly under accord/lenses/), read by lint.lens-file; after the conventions file, so a repository without one keeps its goldens.
  for (const file of Object.keys(files).sort()) if (isLensFile(file)) snapshotFiles[file] = normaliseText(files[file]);
  // The team's cycle files (`<name>.md` directly under accord/cycles/), read by lint.cycle-file and the cycle readers; after the lens files, so a repository without one keeps its goldens.
  for (const file of Object.keys(files).sort()) if (isCycleFile(file)) snapshotFiles[file] = normaliseText(files[file]);

  for (const id of Object.keys(verifications)) {
    if (Object.hasOwn(tickets, id)) continue;
    errors.push({
      file: verifications[id].file,
      rule: 'load.verification-orphan',
      reason: `verification record without a ticket: accord/tickets/${id}.md is missing`,
    });
  }

  // Spec §7-§10, ruling F1: records count only under a lane ticket. A 0.1.0 ticket's records are ignored
  // without a finding, so its lint, gate, and status results stay byte-identical (D-37).
  const work: Record<string, TicketWork> = Object.create(null);
  for (const { id, kind, file } of workFiles) {
    if (!Object.hasOwn(tickets, id)) {
      errors.push({
        file,
        rule: 'load.work-orphan',
        reason: `work record without a ticket: accord/tickets/${id}.md is missing`,
      });
      continue;
    }
    if (tickets[id].frontmatter?.lane === undefined) continue;
    const entry = Object.hasOwn(work, id) ? work[id] : (work[id] = {});
    if (kind === 'plan') {
      const r = memoised(memo, 'plan', file, files[file], () => parsePlan(file, files[file]));
      entry.plan = r.plan;
      errors.push(...r.findings);
    } else if (kind === 'ledger') {
      entry.ledger = memoised(memo, 'ledger', file, files[file], () => parseLedger(file, files[file]));
    } else if (kind === 'debug') {
      entry.debug = parseDebug(file, files[file]);
    } else if (kind === 'discuss') {
      entry.discuss = parseDiscuss(file, files[file]);
    } else if (kind === 'approach-review') {
      entry.approachRounds = parseRounds(file, files[file], 'approach');
    } else if (kind === 'plan-review') {
      entry.planRounds = parseRounds(file, files[file], 'plan');
    } else {
      entry.review = memoised(memo, 'review', file, files[file], () => parseReview(file, files[file]));
      entry.rounds = memoised(memo, 'rounds-review', file, files[file], () => parseRounds(file, files[file], 'review'));
    }
  }

  // The slice record files of a lane ticket (one per writing branch) are merged, in path order, with the ledger's own `## Slices` lines into `ledger.slices`. A ticket with record files and no
  // ledger.md gets an empty ledger to carry them. The ledger object is memoised, so it is copied, never changed.
  for (const { id, file } of recordFiles) {
    if (!Object.hasOwn(tickets, id)) {
      errors.push({ file, rule: 'load.work-orphan', reason: `work record without a ticket: accord/tickets/${id}.md is missing` });
    }
  }
  const recordIds = [...new Set(recordFiles.map((r) => r.id))].filter((id) => Object.hasOwn(tickets, id) && tickets[id].frontmatter?.lane !== undefined);
  for (const id of recordIds) {
    const entry = Object.hasOwn(work, id) ? work[id] : {};
    const own = entry.ledger?.slices;
    const merged = mergeSliceRecords([
      ...(own === undefined ? [] : [own]),
      ...recordFiles.filter((r) => r.id === id).map((r) => sliceRecords(files[r.file])),
    ]);
    if (noSliceRecords(merged)) continue;
    work[id] = { ...entry, ledger: { ...(entry.ledger ?? parseLedger(`accord/tickets/${id}/ledger.md`, '')), slices: merged } };
  }

  // The parsed records keep no line numbers, so the texts are read again for the two facts that name a line, and only for a ticket that has one: a slice with two different starts reads as one with none, and lint
  // names the lines (in the order of the merge above); a pull request link is reported by the gate at its own line, a record file named before ledger.md, which is only the older place.
  for (const id of Object.keys(work)) {
    const { ledger } = work[id];
    const slices = ledger?.slices;
    if (ledger === undefined || slices === undefined) continue;
    const conflicted = Object.values(slices.starts).some((shas) => shas.some((sha) => sha !== shas[0]));
    const linked = Object.keys(slices.prs).length > 0 || Object.keys(slices.closedPrs ?? {}).length > 0;
    if (!conflicted && !linked) continue;
    const records = recordFiles.filter((r) => r.id === id).map((r) => r.file);
    const read = (paths: string[]): { file: string; text: string }[] => paths.filter((file) => Object.hasOwn(files, file)).map((file) => ({ file, text: files[file] }));
    const facts = {
      ...(conflicted ? { startConflicts: startConflicts(read([ledger.file, ...records])) } : {}),
      ...(linked ? { linkAt: linkPlaces(read([...records, ledger.file])) } : {}),
    };
    work[id] = { ...work[id], ledger: { ...ledger, slices: { ...slices, ...facts } } };
  }

  return {
    ...(config === undefined ? {} : { config }),
    tickets,
    verifications,
    tree,
    errors,
    files: snapshotFiles,
    ...(tests === undefined ? {} : { tests }),
    // D-78: host facts pass straight through, spread so an absent `git` stays absent in the D-54 golden.
    ...(input.git === undefined ? {} : { git: input.git }),
    // Spec §7-§10: spread so a repository with no workflow record keeps its D-54 golden byte-identical.
    ...(Object.keys(work).length === 0 ? {} : { work }),
    ...(testsBaseline === undefined ? {} : { testsBaseline }),
    ...(input.claims === undefined ? {} : { claims: input.claims }),
    ...(input.lastActivity === undefined ? {} : { lastActivity: input.lastActivity }),
    ...(input.claimOnOrigin === undefined ? {} : { claimOnOrigin: input.claimOnOrigin }),
    ...(input.ancestors === undefined ? {} : { ancestors: input.ancestors }),
    ...(input.baselineFiles === undefined ? {} : { baselineFiles: input.baselineFiles }),
    ...(input.recordsSince === undefined ? {} : { recordsSince: input.recordsSince }),
    ...(input.oddModesSince === undefined ? {} : { oddModesSince: input.oddModesSince }),
    ...(input.contentSince === undefined ? {} : { contentSince: input.contentSince }),
    ...(input.productSince === undefined ? {} : { productSince: input.productSince }),
    ...(input.branchTemplates === undefined ? {} : { branchTemplates: input.branchTemplates }),
    ...(input.claimBranches === undefined ? {} : { claimBranches: input.claimBranches }),
    ...(input.claimTemplate === undefined ? {} : { claimTemplate: input.claimTemplate }),
    ...(input.planFacts === undefined ? {} : { planFacts: input.planFacts }),
    ...(input.trackFacts === undefined ? {} : { trackFacts: input.trackFacts }),
    ...(input.afterVerify === undefined ? {} : { afterVerify: input.afterVerify }),
    ...(input.reviewFacts === undefined ? {} : { reviewFacts: input.reviewFacts }),
    ...(input.branchFacts === undefined ? {} : { branchFacts: input.branchFacts }),
    ...(input.returnFacts === undefined ? {} : { returnFacts: input.returnFacts }),
    ...(input.roundFacts === undefined ? {} : { roundFacts: input.roundFacts }),
    ...(input.researchFacts === undefined ? {} : { researchFacts: input.researchFacts }),
    ...(input.mergedClaims === undefined ? {} : { mergedClaims: input.mergedClaims }),
    ...(input.ticketIds === undefined ? {} : { ticketIds: input.ticketIds }),
    ...(input.namedElsewhere === undefined ? {} : { namedElsewhere: input.namedElsewhere }),
    // Last, so a repository that asks for no archived file keeps its goldens.
    ...(input.archive === undefined ? {} : { archive: loadArchive(input.archive, files[CONFIG]) }),
  };
}

const LIVE_DIR = 'accord/tickets/';
const toArchive = (path: string): string => (path.startsWith(LIVE_DIR) ? ARCHIVE_DIR + path.slice(LIVE_DIR.length) : path);
const withFile = <T extends { file: string }>(value: T | undefined): T | undefined => (value === undefined ? undefined : { ...value, file: toArchive(value.file) });

/**
 * The files of an archive input parsed like a repository's own: each `accord/archive/<path>` is read as `accord/tickets/<path>` by the one loader above, so the archived ticket,
 * verification and work-record parsers are the live ones, and every `file` is then put back under accord/archive/. Nothing is merged into the live snapshot, which is why
 * only the readers that name an archived ticket ever see one. A file outside accord/archive/ is ignored. The config is passed only so the loader does not report it missing; its own findings are the live snapshot's to report, so any finding about it is dropped.
 */
function loadArchive(archive: Record<string, string>, configText?: string): RepoSnapshot {
  const files: Record<string, string> = {};
  for (const key of Object.keys(archive).sort()) {
    const path = normaliseKey(key);
    if (path.startsWith(ARCHIVE_DIR)) files[LIVE_DIR + path.slice(ARCHIVE_DIR.length)] = archive[key];
  }
  if (configText !== undefined) files[CONFIG] = configText;
  const loaded = loadSnapshot({ files, tree: Object.keys(files) });
  const tickets: Record<string, Ticket> = Object.create(null);
  for (const id of Object.keys(loaded.tickets)) tickets[id] = withFile(loaded.tickets[id]) as Ticket;
  const verifications: Record<string, Verification> = Object.create(null);
  for (const id of Object.keys(loaded.verifications)) verifications[id] = withFile(loaded.verifications[id]) as Verification;
  let work: Record<string, TicketWork> | undefined;
  if (loaded.work !== undefined) {
    work = Object.create(null) as Record<string, TicketWork>;
    for (const id of Object.keys(loaded.work)) {
      const w = loaded.work[id];
      work[id] = {
        ...(w.discuss === undefined ? {} : { discuss: withFile(w.discuss) }),
        ...(w.plan === undefined ? {} : { plan: withFile(w.plan) }),
        ...(w.debug === undefined ? {} : { debug: withFile(w.debug) }),
        ...(w.ledger === undefined ? {} : { ledger: withFile(w.ledger) }),
        ...(w.review === undefined ? {} : { review: withFile(w.review) }),
        ...(w.rounds === undefined ? {} : { rounds: withFile(w.rounds) }),
        ...(w.planRounds === undefined ? {} : { planRounds: withFile(w.planRounds) }),
        ...(w.approachRounds === undefined ? {} : { approachRounds: withFile(w.approachRounds) }),
      };
    }
  }
  const errors = loaded.errors
    .filter((e) => e.file !== CONFIG)
    .map((e) => ({ ...e, file: toArchive(e.file), reason: e.reason.replaceAll(LIVE_DIR, ARCHIVE_DIR) }));
  return { ...loaded, tickets, verifications, tree: loaded.tree.filter((path) => path !== CONFIG).map(toArchive).sort(), errors, ...(work === undefined ? {} : { work }) };
}

/** `snapshot` with the archived files of `archive` (accord/archive/ path -> text) mounted as snapshot.archive; a snapshot that already has one is replaced. */
export function withArchive(snapshot: RepoSnapshot, archive: Record<string, string>): RepoSnapshot {
  return { ...snapshot, archive: loadArchive(archive) };
}
