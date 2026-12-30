// Phase 8.1 G3a (D-08, D-09, D-10, D-11): `accord audit` reports what a machine can see about a repository's conventions. It reads files and asks the npm registry at most once a day for the
// latest accord release, spends no model call, and exits 0 whenever it ran, whatever it found: it is a report, and no gate runs it (D-10, D-12). The notice the dashboard and `accord new ticket` print names it once when the conventions file is empty.
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { auditLines, CONVENTIONS_THIN, conventionLines, conventionsEmpty, commitRuleOf, enforcedByLines, enforcedByTarget, findTemplate, looksLikePath, subjectRuleProblems, targetPresent } from '@accord-dev/accord-core';
import type { AuditFact, AuditGap } from '@accord-dev/accord-core';
import { gitDefaultRef, gitTracked } from '../load/fs.js';
import { machineFacts } from '../load/audit-facts.js';
import { auditCode } from '../load/audit-code.js';
import { auditHealth, NOT_CHECKED } from '../load/audit-health.js';
import type { HealthDeps } from '../load/audit-health.js';
import { auditHygiene } from '../load/audit-hygiene.js';
import { auditProduct } from '../load/audit-product.js';
import type { HygieneDeps } from '../load/audit-hygiene.js';
import type { Found } from '../load/audit-facts.js';
import { printable, siblingUiSuggestion } from '../load/detect.js';
import { scriptRefusal, shown } from '../load/script-trust.js';
import { runTeamCommand } from '../load/team-run.js';
import type { CommandContext } from '../run.js';
import { renderedFilesOf } from './branch-fact.js';
import { slopScanBudgetMs } from './fetch-limit.js';
import { norm } from './leftover.js';
import { latestRelease, newer } from './notice.js';
import { readRegular, renderHealth } from './skills.js';
import { staleReport } from './task-done.js';
import { declared } from './trust.js';
import { worktreeClean } from './worktree.js';

const CONVENTIONS = 'accord/product/conventions.md';
/** The team audit script may run this long and print this much (Ruling "audit.command"): audit tools such as `npm audit` are slower than a pull request script. */
const AUDIT_TIMEOUT_MS = 300_000;
const AUDIT_MAX_BUFFER = 1024 * 1024;
const TEAM_LINE_MAX = 200;

/** The line D-11 puts on the dashboard and on `accord new ticket` while the conventions file exists and holds no convention line. */
export const CONVENTIONS_NOTICE = `conventions: ${CONVENTIONS} has no convention line; /accord-audit drafts them from the code (optional)`;

/** The text of the conventions file when it is a regular file, else undefined (absent, a link, unreadable). */
function conventionsText(root: string): string | undefined {
  const path = join(root, 'accord', 'product', 'conventions.md');
  try {
    if (!existsSync(path) || !lstatSync(path).isFile()) return undefined;
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** The notice line, or undefined: printed only when the file exists and is empty (an absent file prints nothing); never a refusal. */
export function conventionsNotice(root: string): string | undefined {
  const text = conventionsText(root);
  return text !== undefined && conventionsEmpty(text) ? CONVENTIONS_NOTICE : undefined;
}

const tools = (found: readonly Found[]): string => found.map((f) => `${f.tool} (${printable(f.file)})`).join(', ');
/** At most this many `enforced-by-missing` gaps are listed; the fact counts the rest. */
const ENFORCED_BY_LISTED = 5;
const FIX_QUEUE = (what: string): string => `queue a draft ticket with /accord queue <idea> to ${what}; the audit never changes code or configuration`;

/** Phase 08.8 D-17 (IN-04): the command-level helpers the two audit loaders use, handed to them here so no loader imports a command. */
const HEALTH: HealthDeps = { latestRelease, newer, readRegular, renderHealth, declared };
const HYGIENE: HygieneDeps = { norm, staleReport, worktreeClean };

export async function audit(ctx: CommandContext): Promise<number> {
  const config = ctx.snapshot.config;
  const tracked = gitTracked(ctx.root);
  const m = machineFacts(ctx.root, tracked);
  const facts: AuditFact[] = [];
  const gaps: AuditGap[] = [];
  const fact = (name: string, value: string): void => {
    facts.push({ name, value: shown(value) });
  };
  const gap = (id: string, text: string, fix: string): void => {
    gaps.push({ id, text: shown(text), fix: shown(fix) });
  };

  fact('languages', m.languages);
  fact('layout', m.layout);

  fact('linter', m.linters.length === 0 ? 'none' : tools(m.linters));
  if (m.linters.length > 0) fact('linter-rules', m.rules.length === 0 ? 'none found in the config text' : m.rules.map(printable).join(', '));
  fact('formatter', m.formatters.length === 0 ? 'none' : tools(m.formatters));
  fact('typecheck', m.typechecks.length === 0 ? 'none found' : m.typechecks.map((t) => `${printable(t.file)} ${t.what}`).join(', '));
  fact('tests', m.tests.length === 0 ? 'none found' : m.tests.join(', '));
  // when the read cap left config files unread, the linter, type-check and test facts above are partial; say so.
  if (m.reads.total > m.reads.read) fact('config-files-read', `${m.reads.read} of ${m.reads.total}`);

  // a set pr.command replaces the template entirely, so it leaves no PR-template gap; an unreadable config cannot say.
  const found = findTemplate(tracked, config?.pr?.template);
  const where = found === undefined ? 'none' : printable(found.path) + (found.count !== undefined && found.count > 1 ? ` (first of ${found.count}; set pr.template to choose)` : '');
  if (config === undefined) fact('pr-template', `${where}; pr.command not checked (${NOT_CHECKED})`);
  else if (found === undefined && config.pr?.command !== undefined) fact('pr-template', 'none; pr.command builds the title and body');
  else fact('pr-template', where);

  const rule = commitRuleOf(config);
  if (config === undefined) fact('commit-rule', `not checked (${NOT_CHECKED})`);
  else if (rule === undefined) fact('commit-rule', 'not set');
  else if ('problem' in rule) fact('commit-rule', `commits.message is set but not in force: ${rule.problem}`);
  else fact('commit-rule', rule.text);

  const text = conventionsText(ctx.root);
  const lines = text === undefined ? 0 : conventionLines(text).length;
  fact('conventions', text === undefined ? 'no file' : `${lines} convention ${lines === 1 ? 'line' : 'lines'}`);

  // gaps, in the order the Ruling lists their ids
  if (text === undefined) gap('conventions-empty', CONVENTIONS + ' does not exist', '/accord-audit drafts conventions from the code, and you accept the lines you want');
  else if (lines === 0) gap('conventions-empty', CONVENTIONS + ' has no convention line', '/accord-audit drafts conventions from the code, and you accept the lines you want');
  else if (lines < CONVENTIONS_THIN) gap('conventions-thin', `${CONVENTIONS} has ${lines} convention ${lines === 1 ? 'line' : 'lines'}, fewer than ${CONVENTIONS_THIN}`, '/accord-audit drafts more from the code, and you accept the lines you want');
  if (m.linters.length === 0) gap('no-linter', 'no linter configuration is tracked', FIX_QUEUE('add a linter'));
  if (m.formatters.length === 0) gap('no-formatter', 'no formatter configuration is tracked', FIX_QUEUE('add a formatter'));
  for (const t of m.typechecks.filter((x) => !x.strict)) gap('typecheck-loose', `${printable(t.file)} does not turn strict type checking on (${t.what})`, FIX_QUEUE('turn strict type checking on'));
  if (config !== undefined && found === undefined && config.pr?.command === undefined) gap('no-pr-template', 'no pull request template is tracked and pr.command is not set', 'add .github/pull_request_template.md, or set pr.command (accord config set pr.command <script>)');
  if (config !== undefined && rule === undefined) gap('commit-rule-unset', 'commits.message is not set, so no commit rule is checked', 'accord config set commits.message.preset conventional (or set commits.message once, as an object holding pattern and example)');
  if (rule !== undefined && !('problem' in rule)) {
    for (const p of subjectRuleProblems(ctx.snapshot, rule)) gap('subject-breaks-rule', `commits.subjects.${p.name} renders "${p.subject}", which breaks the commit rule: ${p.problem}`, p.fix);
  }

  // group 2: accord's own setup, after group 1
  const health = await auditHealth(ctx, HEALTH);
  for (const f of health.facts) fact(f.name, f.value);
  for (const g of health.gaps) gap(g.id, g.text, g.fix);
  // GitHub #549: a declared web sibling with no screenshot command is a setup gap, from the same detector init and config areas use
  const sibling = siblingUiSuggestion(ctx.root, config);
  if (sibling !== undefined) {
    gap('ui-screenshots-sibling', `${sibling.text} (evidence: ${sibling.evidence})`, "set one with accord config set ui.screenshots <command>, a command that finds the clone and starts the stack; until one is set verify uses a person's screenshots or the owner's check; the audit changes nothing");
  }

  // group 3: work hygiene; reads git and files, writes nothing, fetches nothing
  const hygiene = await auditHygiene(ctx, HYGIENE);
  for (const f of hygiene.facts) fact(f.name, f.value);
  for (const g of hygiene.gaps) gap(g.id, g.text, g.fix);

  // group 4: the code already in the repository, read from the tracked list above inside a time box
  const code = auditCode(ctx, tracked, { budgetMs: slopScanBudgetMs, rendered: renderedFilesOf(config) });
  for (const f of code.facts) fact(f.name, f.value);
  for (const g of code.gaps) gap(g.id, g.text, g.fix);

  // the checks the conventions lines name, each target read once through enforcedByTarget, as lint reads it. A `path:` or `test:` value is a path whatever its shape, a bare one only when it
  // is path-shaped, a `lint:` value never. A path that is no tracked path is a gap. A rule id (a `lint:` value, or a bare one that is neither a path nor tracked) is only compared with the
  // rules the audit could read, and a preset, a rule past the read caps or an unquoted rule name is not read, so a rule id the scan did not find is a fact and never a gap.
  // The printed texts keep the token as the line has it.
  const named = (text === undefined ? [] : enforcedByLines(text)).map((n) => ({ ...n, ...enforcedByTarget(n.target) }));
  const paths = new Set(tracked);
  const rules = new Set(m.rules);
  const isPath = (n: (typeof named)[number]): boolean => n.kind === 'path' || n.kind === 'test' || (n.kind === 'bare' && looksLikePath(n.value, paths));
  const missing = named.filter((n) => isPath(n) && !targetPresent(paths, n.value));
  const unseen = named.filter((n) => !isPath(n) && (n.kind === 'lint' || !targetPresent(paths, n.value)) && !rules.has(n.value));
  fact(
    'enforced-by',
    named.length === 0
      ? 'no line names a check'
      : `${named.length} lines of ${CONVENTIONS} name a check; ${missing.length} name no tracked file` + (missing.length > ENFORCED_BY_LISTED ? `, ${missing.length - ENFORCED_BY_LISTED} more not listed` : ''),
  );
  if (unseen.length > 0) {
    const shown = unseen.slice(0, ENFORCED_BY_LISTED).map((n) => `line ${n.line} "${n.target}"`).join(', ');
    fact(
      'enforced-by-rules',
      `${unseen.length} lines of ${CONVENTIONS} name a rule id not found in the rules accord could read (${shown}${unseen.length > ENFORCED_BY_LISTED ? `, ${unseen.length - ENFORCED_BY_LISTED} more not listed` : ''}); ` +
        'a preset, a rule past the read caps and an unquoted rule name are not read, so this does not say the rule is off',
    );
  }
  for (const n of missing.slice(0, ENFORCED_BY_LISTED)) {
    gap('enforced-by-missing', `${CONVENTIONS} line ${n.line} names "${n.target}" after enforced by:, which is no tracked file`, FIX_QUEUE('add the check it names or correct the line'));
  }

  // group 6: the team's own audit script, run only when accord trust allowed exactly this command text; an untrusted one is left to group 2's script-untrusted gap
  const command = config?.audit?.command;
  if (config === undefined) fact('team-audit', `not checked (${NOT_CHECKED})`);
  else if (command !== undefined && scriptRefusal(ctx.root, 'audit.command', command) === undefined) {
    const r = runTeamCommand(command, {
      cwd: ctx.root,
      env: { ...process.env, ...ctx.env, ACCORD_ROOT: ctx.root, ACCORD_BASE_REF: gitDefaultRef(ctx.root) ?? '' },
      timeoutMs: AUDIT_TIMEOUT_MS,
      maxBuffer: AUDIT_MAX_BUFFER,
    });
    const first = (text: string): string | undefined => text.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '');
    const fix = 'read the output of audit.command';
    if (r.timedOut) gap('team-audit', `audit.command did not finish in ${AUDIT_TIMEOUT_MS / 1000} s and was stopped`, fix);
    else if (r.oversize) gap('team-audit', `audit.command printed more than ${AUDIT_MAX_BUFFER / 1024 / 1024} MiB and was stopped`, fix);
    else if (r.code === 0) fact('team-audit', 'passed');
    else {
      const said = first(r.stdout) ?? first(r.stderr);
      // cut the raw line first, then escape it, so an escape such as `<U+001B>` is never cut in half
      const text = said === undefined ? (r.code === null ? `audit.command was killed${r.signal === null ? '' : ' by ' + r.signal}` : `audit.command exited ${r.code} and printed nothing`) : shown([...said].slice(0, TEAM_LINE_MAX).join(''));
      gap('team-audit', text, fix);
    }
  }

  // group 7: the product files; reads the default branch's snapshot in one batch, writes nothing, fetches nothing
  const product = auditProduct(ctx);
  for (const f of product.facts) fact(f.name, f.value);
  for (const g of product.gaps) gap(g.id, g.text, g.fix);

  ctx.stdout.write(auditLines(facts, gaps));
  return 0;
}
