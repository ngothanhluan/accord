// ST-LN-25 `accord upgrade`, run as the newer accord, in two steps. The first makes one commit on top of origin's
// default branch that pins this version in config.yml, the workflow and the hooks, with the skill files `skills sync`
// writes, holds it under refs/accord-upgrade/<version> and shows what it changes; nothing is pushed. `--push --commit
// <sha>` sends that very commit to upgrade/<version> and opens the pull request with this package's notes, and
// refuses when the clone holds another by then, so what was shown is what arrives. Drop's pattern (ST-LN-34): a temporary
// index, no checkout, so the checkout it runs in is never touched.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  agentTargets,
  assignRuleIds,
  BUSINESS_RULES_FILE,
  changelogEntries,
  conventionsProblems,
  CONVENTIONS_FILE,
  GLOSSARY_FILE,
  glossaryNonEntryLines,
  idlessRuleLines,
  isIntactRender,
  lintSnapshot,
  loadConfig,
  loadSnapshot,
  nextRuleNumber,
  pluginTargets,
  refreshLintStep,
  repinConfig,
  repinWorkflow,
  RETIRED_FILES,
  skillTargets,
  ticketlessNumber,
  upgradeBody,
  upgradeNotes,
} from '@accord-dev/accord-core';
import type { ProductRead } from '@accord-dev/accord-core';
import pkg from '../../package.json' with { type: 'json' };
import { ownChangelog } from '../changelog.js';
import { gitDefaultRef, gitFilesAt, loadRefInput, UsageError } from '../load/fs.js';
import { ghFirstLine, ghRepoOf, ghRun } from '../load/gh.js';
import { readProductText } from '../load/product.js';
import { originOf } from '../load/repos.js';
import { shown } from '../load/script-trust.js';
import { newer } from './notice.js';
import { initialsOfWriter } from './product-write.js';
import { git, gitNoPrompt, gitOk } from './worktree.js';
import { hooksPlanFor, SETTINGS } from './skills.js';
import type { InitContext } from './init.js';

const NOTHING = ' - nothing was created';
const NOT_PUSHED = ' - nothing was pushed';
const CONFIG = 'accord/config.yml';
const WORKFLOW = '.github/workflows/accord.yml';

function gitIn(root: string, args: string[], extra: { env?: NodeJS.ProcessEnv; input?: Buffer } = {}): string {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...extra });
  } catch (err) {
    throw new UsageError('git ' + args.join(' ') + ' failed\n' + String((err as { stderr?: string }).stderr ?? '').trim() + NOTHING);
  }
}

// ST-LN-96 rel-ac-1, CR-03, WR-08 (round 2): the upgrade writes no `ruleset` into any ticket. A ticket of the default branch that is approved and not done is in flight on its claim branch, and that branch
// keeps appending to the same end of the frontmatter (`ac_hash`, `plan_hash`), so a line written here conflicted at the branch's next merge, and the ticket, not done, put a failing `gate done` into the
// upgrade pull request. While the claim commit is reachable the claim fact already gives the rules the ticket was claimed under, and the first `accord worktree sync` or Continue after the upgrade writes
// the field into the branch's own copy (backfillRuleset in worktree.ts), before a rebase or a team script can rewrite the claim commit.

/**
 * One `unsafe line:` per refused line of `file` as the default branch holds it (conventions.md, glossary.md or business-rules.md) in line order, or the one `unsafe file:` line when the
 * entry is a link or not a regular file (no line was read, so none is named). Core's fixed reasons and fixes name the file, the line and a code point, never the line, so nothing of the file is echoed.
 */
function unsafeLines(read: ProductRead, file: string): string[] {
  if (read.copy !== 'default') return []; // a git failure fell back to the working copy, which is not the default branch's file
  if (read.kind === 'not-regular') return [shown(`unsafe file: ${file}: is a link or not a regular file - fix: replace it with a regular file`)];
  if (read.kind !== 'text') return [];
  return conventionsProblems(read.text).map((p) => shown(`unsafe line: ${file}:${p.line}: ${p.reason} - fix: ${p.fix}`));
}

/** The text of `file` on the default branch when it is a regular file there; undefined when it is absent, not a regular file, or git fell back to the working copy. */
const defaultText = (read: ProductRead): string | undefined => (read.copy === 'default' && read.kind === 'text' ? read.text : undefined);

/** The web address of the repository from the package's `git+https://...git` form, the base of the links in the pull request body. */
const repositoryUrl = (url: string): string => url.replace(/^git\+/, '').replace(/\.git$/, '');

/** The local ref the first step leaves its commit under: no branch, so a branch of the person's own is never written, and a ref, so git keeps the commit. */
const heldRef = (v: string): string => 'refs/accord-upgrade/' + v;
/** The command of the first step, which a later step's command extends. */
const command = (v: string): string => `npx --yes ${pkg.name}@${v} upgrade`;
/** The command of the second step, which names the commit the first one showed. */
const pushCommand = (v: string, sha: string): string => `${command(v)} --push --expect ${v} --commit ${sha}`;
/** The first line of what a failed git call said, as one printable line. */
const firstLine = (err: unknown): string => shown(String((err as { stderr?: string }).stderr ?? err).trim().split(/\r?\n/)[0]!);

/** A runner can start another accord than the one asked for. Called before the first git call, so a wrong version changes nothing. */
export function checkAsked(asked: string | undefined): void {
  if (asked !== undefined && asked !== pkg.version) throw new UsageError(shown(`asked for accord ${asked}, this is accord ${pkg.version}; nothing was changed`));
}

/** Origin, freshly fetched, and its default branch; `nothing` ends every refusal. */
function fetched(root: string, ssh: Map<string, string>, nothing: string): { ref: string; short: string } {
  if (!gitOk(root, ['remote', 'get-url', 'origin'])) throw new UsageError('no origin remote - accord upgrade pushes its branch there' + nothing);
  try {
    gitNoPrompt(root, ['fetch', '--no-prune', 'origin'], undefined, ssh);
  } catch (err) {
    throw new UsageError('fetch from origin failed: ' + firstLine(err) + nothing);
  }
  const ref = gitDefaultRef(root);
  if (ref === undefined) throw new UsageError('no origin/main in this clone - run git fetch origin, then try again' + nothing);
  return { ref, short: ref.replace('refs/remotes/origin/', '') };
}

/** The config the default branch holds, when its pin is older than the running version; else a refusal. */
function olderPin(text: string | undefined, short: string, nothing: string) {
  if (text === undefined) throw new UsageError(`no ${CONFIG} on ${short}` + nothing);
  const old = loadConfig(CONFIG, text);
  if (old.config === undefined) throw new UsageError(`${CONFIG} on ${short} is invalid: ${old.findings[0]?.reason ?? 'unreadable'}` + nothing);
  const pinned = old.config.accord;
  if (!newer(pkg.version, pinned)) {
    throw new UsageError(`${short} pins accord ${pinned}, which is not older than ${pkg.version}; accord upgrade never moves a pin back` + nothing);
  }
  return { text, pinned };
}

/** The releases of this package's own changelog after `pinned` up to the running one; undefined when the package holds no changelog. */
function notesSince(pinned: string) {
  const changelog = ownChangelog();
  return changelog === undefined ? undefined : changelogEntries(changelog).filter((e) => newer(e.version, pinned) && !newer(e.version, pkg.version));
}

/** The sha upgrade/<version> stands at on origin; undefined when origin has no such branch. */
function onOrigin(root: string, ssh: Map<string, string>, branch: string, nothing: string): string | undefined {
  let out: string;
  try {
    out = gitNoPrompt(root, ['ls-remote', 'origin', branch], undefined, ssh);
  } catch (err) {
    throw new UsageError('ls-remote of origin failed: ' + firstLine(err) + nothing);
  }
  return out
    .split('\n')
    .map((l) => l.trim().split('\t'))
    .find((l) => l[1] === branch)?.[0];
}

/** The most commits a refusal lists before it only counts the rest. */
const LISTED = 20;

/** The UTC day of a time in milliseconds, as a rule id carries it. */
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * Whether the upgrade built again on the parent of `sha`, with the day `sha` was authored on, holds the same tree. A change a person made in it gives another tree, however it was committed.
 * A build that fails throws, so nothing is replaced on a guess.
 */
function isAccordTree(root: string, sha: string, short: string, day: string): boolean {
  const parent = git(root, ['rev-parse', '--verify', '--quiet', sha + '^']).trim();
  return buildUpgrade(root, parent, short, day).tree === git(root, ['rev-parse', sha + '^{tree}']).trim();
}

/** Why a build failed, as printable lines: all of them, since a first line such as `the upgrade would fail lint` names no cause. */
const whyNot = (err: unknown): string[] =>
  String((err as { message?: string }).message ?? err)
    .replace(NOTHING, '')
    .split(/\r?\n/)
    .filter((l) => l !== '')
    .slice(0, LISTED)
    .map((l) => shown('  ' + l.slice(0, 300)));

/**
 * Refuses unless upgrade/<version> on origin, at `there`, is the one commit accord made for this person, which is all a push may replace: exactly one commit
 * the default branch does not have, whose whole message is the upgrade's subject, authored and committed under one name, email and date (an amend or a rebase
 * moves the committer), under the email git commits under here, and with the very tree the upgrade gives on its parent. The refusal lists what stands there;
 * when the upgrade cannot be built again to compare, it says that and why.
 */
function onlyOwnUpgrade(root: string, ssh: Map<string, string>, ref: string, short: string, branch: string, there: string, again: string): void {
  const v = pkg.version;
  try {
    gitNoPrompt(root, ['fetch', '--no-prune', 'origin', branch], undefined, ssh);
  } catch (err) {
    throw new UsageError(`fetch of upgrade/${v} from origin failed: ${firstLine(err)}${NOT_PUSHED}`);
  }
  if (!gitOk(root, ['cat-file', '-e', there + '^{commit}'])) throw new UsageError(`upgrade/${v} on origin moved while it was read - run ${again} again${NOT_PUSHED}`);
  const fields = git(root, ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '-z', '--format=%h%x00%an%x00%ae%x00%aI%x00%cn%x00%ce%x00%cI%x00%s%x00%B', `${ref}..${there}`]).split('\0');
  const commits: string[][] = [];
  for (let i = 0; i + 9 <= fields.length; i += 9) commits.push(fields.slice(i, i + 9));
  if (commits.length === 0) {
    throw new UsageError(`upgrade/${v} on origin is at ${there}, with no commit of its own${NOT_PUSHED}: delete that branch on the host if nobody needs it, then run ${again} again`);
  }
  const [, an, ae, ad, cn, ce, cd, , message] = commits[0]!;
  const me = committer(root).email.toLowerCase();
  const own = commits.length === 1 && message!.replace(/\n$/, '') === `upgrade: accord ${v}` && an === cn && ae === ce && ad === cd && me !== '' && ae!.toLowerCase() === me;
  let failed: string[] | undefined;
  if (own) {
    try {
      if (isAccordTree(root, there, short, dayOf(Date.parse(ad!)))) return;
    } catch (err) {
      failed = whyNot(err);
    }
  }
  const listed = commits.slice(0, LISTED).map(([h, who, , , , , , s]) => shown(`  ${h} ${who!.slice(0, 100)}: ${s!.slice(0, 200)}`));
  if (commits.length > LISTED) listed.push(`  and ${commits.length - LISTED} more`);
  if (failed !== undefined) {
    throw new UsageError(
      [
        `accord could not build the upgrade again to compare it with upgrade/${v} on origin; nothing was pushed:`,
        ...failed,
        'the commit that stands there:',
        ...listed,
        `fix that, or delete that branch on the host if nobody needs it, then run ${again} again`,
      ].join('\n'),
    );
  }
  throw new UsageError(
    [
      `upgrade/${v} on origin holds commits accord did not make for you; nothing was pushed:`,
      ...listed,
      `look at that branch and its pull request, or delete it on the host if nobody needs it, then run ${again} again`,
    ].join('\n'),
  );
}

/**
 * The identity git commits under here and the time it would stamp now: `committer.*` and the `GIT_COMMITTER_*` variables count, which `user.email` alone does not say.
 * The upgrade commit takes both its author and its committer from this one read, so the replace rule knows accord's own commit again.
 */
function committer(root: string): { name: string; email: string; at: number; zone: string } {
  const ident = gitIn(root, ['var', 'GIT_COMMITTER_IDENT']).trim();
  const said = /^(.*) <(.*)> (\d+) ([+-]\d{4})$/.exec(ident);
  if (said === null) throw new UsageError('git var GIT_COMMITTER_IDENT gave no identity' + NOTHING);
  return { name: said[1]!.trim(), email: said[2]!, at: Number(said[3]), zone: said[4]! };
}

/** The upgrade commit's tree and what making it found out; `listed` and `warning` are printed by the first step alone. */
interface Built {
  tree: string;
  pinned: string;
  listed: string[];
  warning?: string;
  notes: string[];
}

/**
 * The upgrade on top of the commit `base` of the default branch `short`, with `day` (`YYYY-MM-DD`) in the rule ids it gives. Both steps build with it: the first to commit the tree, the second to
 * tell a commit accord made from one a person changed. It writes git objects and a temporary index, nothing else: no ref, no output and no file of the checkout.
 */
function buildUpgrade(root: string, base: string, short: string, day: string): Built {
  const v = pkg.version;
  const files = gitFilesAt(root, base, [CONFIG, WORKFLOW, SETTINGS, ...RETIRED_FILES]);
  const { text, pinned } = olderPin(files[CONFIG], short, NOTHING);
  const next = repinConfig(text, v);
  const config = next === undefined ? undefined : loadConfig(CONFIG, next).config;
  if (next === undefined || config?.accord !== v) {
    throw new UsageError(`the accord: line of ${CONFIG} on ${short} could not be rewritten - set it to "${v}" by hand` + NOTHING);
  }

  const writes: { path: string; text: string }[] = [{ path: CONFIG, text: next }];
  const workflow = files[WORKFLOW];
  const refresh = workflow === undefined ? undefined : refreshLintStep(workflow, pkg.name, v);
  if (workflow !== undefined) {
    writes.push({ path: WORKFLOW, text: repinWorkflow(refresh !== undefined && 'text' in refresh ? refresh.text : workflow, pkg.name, pinned, v) });
  }
  let warning: string | undefined;
  if (refresh !== undefined && 'refused' in refresh) {
    const fix = refresh.refused === 'count' ? 'leave exactly one step named lint and gate' : 'the step named lint and gate must be a block list item without an anchor, as accord init writes it';
    warning = `warning: the lint-and-gate script in ${WORKFLOW} was not refreshed: ${fix} - fix it on ${short} and run accord upgrade again before you push, which replaces the commit this run made; otherwise the refresh waits for the next release`;
  }
  const hooks = hooksPlanFor(files[SETTINGS], config);
  if (hooks?.text !== undefined) writes.push({ path: SETTINGS, text: hooks.text });
  const input = loadRefInput(root, base);
  input.files[CONFIG] = next;
  const bad = lintSnapshot(loadSnapshot(input)).findings.filter((f) => f.level === 'error');
  if (bad.length > 0) {
    throw new UsageError(
      `the upgrade would fail lint on ${short}:\n${bad.map((f) => `${f.file}: ${f.rule}: ${f.reason}`).join('\n')}\nfix these on ${short} first` + NOTHING,
    );
  }
  // The lint guard above is not widened: loadRefInput still reads config and tickets only, so a conventions line never refuses the upgrade (P5); it is listed before the release notes instead.
  const conventionsRead = readProductText(root, { from: 'default', ref: base });
  const glossaryRead = readProductText(root, { from: 'default', ref: base }, GLOSSARY_FILE);
  const rulesRead = readProductText(root, { from: 'default', ref: base }, BUSINESS_RULES_FILE);
  const unsafe = [...unsafeLines(conventionsRead, CONVENTIONS_FILE), ...unsafeLines(glossaryRead, GLOSSARY_FILE), ...unsafeLines(rulesRead, BUSINESS_RULES_FILE)];
  // A rule line with no id binds no agent and no gate, so the upgrade gives each one the id it can (the ticketless form, the runner's initials) and says which. A line with no lower-case domain
  // gets the domain `general` after its id, and the note says so; the text after it stays as written. A line that even then would not be a rule line the delivery check accepts (another bullet, a
  // hidden character, a length over the cap with the id and domain added) is named and left as written: guessing more words for it would change more than the id and the domain.
  const rulesText = defaultText(rulesRead);
  const idless = rulesText === undefined ? undefined : idlessRuleLines(rulesText);
  const ruleLines: string[] = [];
  const leftAsWritten: number[] = [...(idless?.unassignable ?? [])];
  if (rulesText !== undefined && idless !== undefined && idless.assignable.length + idless.general.length > 0) {
    const { email, initials } = initialsOfWriter(root, config.people);
    if (initials === undefined) {
      throw new UsageError(
        email === ''
          ? `git user.email is not set, so ${BUSINESS_RULES_FILE} has no initials to give its id-less rule lines ids with - fix: set it with git config user.email <you@example.com>, register it under people in ${CONFIG} on ${short}, then run accord upgrade again${NOTHING}`
          : `${shown(email)} has no people entry, so the id-less rule lines of ${BUSINESS_RULES_FILE} cannot be given ids - fix: add "${shown(email)}": <INITIALS> (2 to 4 capital letters) under people in ${CONFIG} on ${short}, then run accord upgrade again${NOTHING}`,
      );
    }
    const prefix = `${day.replaceAll('-', '')}-${initials}.r`;
    // the upgrade takes the odd numbers of the day's ids and `accord rules write` the even ones, so the two never give the same id from the same default branch
    const given = assignRuleIds(rulesText, prefix, ticketlessNumber(nextRuleNumber(prefix, [rulesText]), 'upgrade'), 2);
    if (given.assigned.length > 0) writes.push({ path: BUSINESS_RULES_FILE, text: given.text });
    ruleLines.push(...given.assigned.map((a) => `rule id: ${BUSINESS_RULES_FILE}:${a.line}: ${a.id}${a.domain === undefined ? '' : ` - domain ${a.domain}`}`));
    leftAsWritten.push(...given.left);
  }
  for (const n of leftAsWritten.sort((a, b) => a - b)) {
    ruleLines.push(`rule line: ${BUSINESS_RULES_FILE}:${n}: no id was given - fix: write it as - <id> <domain>: <rule text> on one line of at most 300 characters, with an id such as <YYYYMMDD>-<INITIALS>.r<n> and a lower-case domain, on the upgrade branch before merging`);
  }
  // A glossary line that is no heading, comment, entry or sample is listed the same way and rewritten by no one: a tool cannot turn prose into a term and a meaning.
  const glossaryText = defaultText(glossaryRead);
  const glossaryLines = (glossaryText === undefined ? [] : glossaryNonEntryLines(glossaryText)).map(
    (n) => `glossary line: ${GLOSSARY_FILE}:${n}: not a glossary entry - fix: rewrite it as - **<term>** — <meaning>, or move it into the comment`,
  );
  const listed = [...unsafe, ...[...ruleLines, ...glossaryLines].map((l) => shown(l))];
  writes.push(...skillTargets(config), ...agentTargets(config), ...pluginTargets(config, pkg));

  const folder = mkdtempSync(join(tmpdir(), 'accord-upgrade-'));
  let tree: string;
  try {
    const env = { ...process.env, GIT_INDEX_FILE: join(folder, 'index') };
    gitIn(root, ['read-tree', base], { env });
    // BUG-LN-15: one hash-object for every file, read from the temporary folder; --no-filters keeps the bytes as
    // written, as --stdin did, and its output lines follow the order of the paths.
    const paths = writes.map((w, i) => {
      const file = join(folder, `blob-${i}`);
      writeFileSync(file, w.text, 'utf8');
      return file;
    });
    const shas = gitIn(root, ['hash-object', '-w', '--no-filters', '--stdin-paths'], { input: Buffer.from(paths.join('\n') + '\n', 'utf8') }).trim().split('\n');
    const info = writes.map((w, i) => `100644 ${shas[i]}\t${w.path}\n`).join('');
    gitIn(root, ['update-index', '--index-info'], { env, input: Buffer.from(info, 'utf8') });
    // ST-LN-80: a retired file whose marker shows no edit leaves the tree. The text is read from the git tree, which
    // follows no link; a link's blob holds its target, whose marker is never intact.
    const retired = RETIRED_FILES.filter((p) => isIntactRender(files[p] ?? ''));
    if (retired.length > 0) gitIn(root, ['update-index', '--force-remove', '--', ...retired], { env });
    tree = gitIn(root, ['write-tree'], { env }).trim();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  // D-16: an accord hook the owner edited is kept in the upgrade commit; the first step names each one.
  return { tree, pinned, listed, warning, notes: hooks?.notes ?? [] };
}

/** The first step: make the upgrade commit, hold it, and show what it changes. Nothing is pushed. */
export function upgrade(ctx: InitContext): number {
  const root = ctx.root;
  const v = pkg.version;
  const ssh = new Map<string, string>(); // core.sshCommand, read once for this command's network calls
  const { ref, short } = fetched(root, ssh, NOTHING);
  const base = git(root, ['rev-parse', ref]).trim();
  // a branch from an earlier push changes what the last line may say
  const pushedBefore = onOrigin(root, ssh, 'refs/heads/upgrade/' + v, NOTHING) !== undefined;

  // one time for the commit and for the rule ids in it, so the second step reads the ids' day off the commit, also for a run just before midnight
  const who = committer(root);
  const { tree, pinned, listed, warning, notes: hookNotes } = buildUpgrade(root, base, short, dayOf(who.at * 1000));
  const when = `@${who.at} ${who.zone}`;
  const as = { ...process.env, GIT_AUTHOR_NAME: who.name, GIT_AUTHOR_EMAIL: who.email, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when };
  const sha = gitIn(root, ['commit-tree', tree, '-p', base], { env: as, input: Buffer.from(`upgrade: accord ${v}\n`, 'utf8') }).trim();
  gitIn(root, ['update-ref', heldRef(v), sha]);
  const entries = notesSince(pinned);
  const notes = entries === undefined ? ['changes: this accord package holds no CHANGELOG.md'] : upgradeNotes(entries, pinned, v);
  if (warning !== undefined) ctx.stderr.write(warning + '\n');
  // one line for each hook that was kept, on stderr beside the warning
  ctx.stderr.write(hookNotes.map((n) => n + '\n').join(''));
  // No line here starts `branch:`, `base:`, `title:` or `body-file:`: a skill text installed before the two steps opens a pull request from those, and this run pushed no branch. The last line tells it, and a person, what to do instead.
  const stands = pushedBefore ? `upgrade/${v} already stands on origin from before and this run did not change it` : 'no branch and no pull request exist yet';
  ctx.stdout.write(
    [
      `commit: ${sha} moves the pin from ${pinned} to ${v}, made from ${short} at ${base}`,
      ...listed,
      ...notes,
      `not pushed: ${stands}, so run no gh pr create; show the changes, ask the owner once, and on yes run this, or let the owner type it in a terminal here: ${pushCommand(v, sha)}`,
    ].join('\n') + '\n',
  );
  return 0;
}

/** What `gh` said, as one printable line: it is text from outside. */
const printable = (text: string): string => text.replace(/[^\x20-\x7e]/g, '').trim().slice(0, 200);

/**
 * The pull request of the pushed branch: the open one when there is one, else a new one with the body file. Returns the line that says which, or the next step
 * when `gh` did not do it. A look-up that gives no answer creates nothing, since a pull request may be there. It never merges, approves, labels or edits one.
 */
function pullRequest(ctx: InitContext, base: string, bodyFile: string | undefined): string {
  const v = pkg.version;
  const head = 'upgrade/' + v;
  const next = (reason: string): string =>
    `next: open the pull request from ${head} into ${base} with the title ${bodyFile === undefined ? 'above' : 'and the body file above'} (${reason})`;
  // the repository origin names; on another host, the one `gh` reads from this checkout
  const origin = originOf(ctx.root);
  const repo = origin === undefined ? undefined : ghRepoOf(origin);
  const gh = (args: string[]): string => ghRun(ctx.root, args, ctx.env, repo);
  try {
    const said = gh(['pr', 'list', '--head', head, '--state', 'open', '--json', 'number,url,isCrossRepository']);
    let list: unknown;
    try {
      list = JSON.parse(said);
    } catch {
      list = undefined;
    }
    if (!Array.isArray(list)) return next('gh gave no list of pull requests');
    // a fork can give its branch the same name, and its pull request is not the upgrade that was pushed
    const open = (list as ({ url?: unknown; isCrossRepository?: unknown } | null)[]).find((p) => p !== null && p.isCrossRepository !== true);
    if (open) return `pull request: ${printable(String(open.url ?? ''))} (already open)`;
    if (bodyFile === undefined) return next('the notes could not be written to a body file');
    const created = gh(['pr', 'create', '--head', head, '--base', base, '--title', `upgrade: accord ${v}`, '--body-file', bodyFile]);
    return `pull request: ${printable(created.trim().split('\n').at(-1) ?? '')}`;
  } catch (err) {
    return next(ghFirstLine(err));
  }
}

/** The second step: push the commit the first step showed, `asked`, and no other, to upgrade/<version>, and open its pull request. */
export function pushUpgrade(ctx: InitContext, asked: string | undefined): number {
  const root = ctx.root;
  const v = pkg.version;
  const first = `${command(v)} --expect ${v}`;
  if (asked === undefined) {
    throw new UsageError(`accord upgrade --push needs --commit <sha>, the commit the first run showed - run ${first} again and look at it; nothing was pushed`);
  }
  const ssh = new Map<string, string>();
  const { ref, short } = fetched(root, ssh, NOT_PUSHED);
  const { pinned } = olderPin(gitFilesAt(root, ref, [CONFIG])[CONFIG], short, NOT_PUSHED);
  let sha: string;
  try {
    sha = git(root, ['rev-parse', '--verify', '--quiet', heldRef(v) + '^{commit}']).trim();
  } catch {
    throw new UsageError(`no upgrade commit for accord ${v} in this clone - run ${first} first; nothing was pushed`);
  }
  // one held ref per clone and version: a later first run, in any worktree, puts another commit there
  if (asked !== sha) throw new UsageError(shown(`the upgrade commit held for ${v} is now ${sha}, not ${asked} - run ${first} again and look at it; nothing was pushed`));
  const again = pushCommand(v, sha);
  // a force push may have taken commits off the default branch since the first step: a push of the held commit would bring them back
  if (!gitOk(root, ['merge-base', '--is-ancestor', sha + '^', ref])) {
    throw new UsageError(`${short} was rewritten after the upgrade commit was made - run ${command(v)} --expect ${v} again; nothing was pushed`);
  }
  const branch = 'refs/heads/upgrade/' + v;
  const there = onOrigin(root, ssh, branch, NOT_PUSHED);
  if (there !== sha) {
    if (there !== undefined) onlyOwnUpgrade(root, ssh, ref, short, branch, there, again);
    try {
      // the lease names the sha that was judged, or none when there was no branch, so origin refuses the push when anything moved since
      // the person's config may not add a tag to what goes out, nor turn the push into one of submodules alone
      const only = ['--no-follow-tags', '--recurse-submodules=no'];
      gitNoPrompt(root, ['push', ...only, `--force-with-lease=${branch}:${there ?? ''}`, 'origin', sha + ':' + branch], undefined, ssh);
    } catch (err) {
      let now = there;
      try {
        now = onOrigin(root, ssh, branch, NOT_PUSHED);
      } catch {
        // origin cannot be read either: what the push said is the thing to report
      }
      // origin can have taken the push and lost only the reply: then the commit is there and the pull request is what is left
      if (now !== sha) {
        throw new UsageError(
          now === there
            ? `the push of the upgrade commit ${sha} failed: ${firstLine(err)} - the commit is kept; run ${again} again`
            : `upgrade/${v} on origin moved after it was read, so nothing was pushed - the commit is kept; run ${again} again to look at what is there now`,
        );
      }
    }
  }
  // The body comes from this package's own changelog and never fails the upgrade: the branch is pushed, so a body that cannot be written only leaves the pull request to a person.
  // The notes start at the pin the pushed commit was made from, which is the one the first step showed, even when the default branch has moved since.
  const from = loadConfig(CONFIG, gitFilesAt(root, sha + '^', [CONFIG])[CONFIG] ?? '').config?.accord ?? pinned;
  const entries = notesSince(from);
  const body =
    entries === undefined || entries.length === 0
      ? `Moves the version pin to accord ${v} and writes the generated files again.\n`
      : upgradeBody(entries, repositoryUrl(pkg.repository.url));
  let bodyFile: string | undefined;
  try {
    const where = resolve(root, git(root, ['rev-parse', '--git-path', `accord-upgrade-${v}.md`]).trim());
    writeFileSync(where, body, 'utf8');
    bodyFile = where.replaceAll('\\', '/');
  } catch (err) {
    ctx.stderr.write(shown(`warning: the upgrade notes were not written to a pull request body file: ${String((err as { message?: string }).message ?? err).split('\n')[0]}`) + '\n');
  }
  ctx.stdout.write(`branch: upgrade/${v}\nbase: ${short}\ntitle: upgrade: accord ${v}\n${bodyFile === undefined ? '' : `body-file: ${bodyFile}\n`}`);
  ctx.stdout.write(pullRequest(ctx, short, bodyFile) + '\n');
  return 0;
}
