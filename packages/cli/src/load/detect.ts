// ST-LN-50 D-11 (TEAM-02): what `accord init` can tell about a repository's conventions from the repository itself.
// Host loader, read-only, bounded, never writes: it returns proposals, and a proposal is only text. The one place
// a value reaches `accord/config.yml` is `accord config set`, which the onboarding skill runs after asking
// the user, so nothing detected here is ever trusted as a value.
//
// Bounded (T-03.1-45, T-03.1-62): at most 200 commits are read per log, in one git process each with a 64 MiB buffer,
// and every git call that logs passes `-c log.showSignature=false --no-show-signature` so its output never depends on
// the user's git config (conventions.md). At most 500 refs are listed. Files are listed with `git ls-files -z` and literal
// pathspecs, at most 200 of them, and each is read up to 1 MiB; a link, a directory or any non-file is skipped. Nothing
// here reaches the network. A git failure of any kind gives no proposal for that key, never a throw: init must still
// finish its own work on a repository whose history cannot be read.
//
// Phase 08.9.3 D-06 (Ruling R20): the suite of another repository (`repos.<name>.tests`) is proposed from the files that repository's clone tracks at its default tip: its root entries from one `git ls-tree`
// (at most `MAX_ROOT_ENTRIES`) and, for a package.json, that blob from one `git cat-file` (at most 1 MiB). The clone is resolved with `store: false`, so nothing is written to the per-clone repos file, and no git
// process writes to it; no test command is ever run, and the proposal reaches config only through the owner's `accord config set`.
// A monorepo's build files sit below the root, so the folders its workspace files name (`workspaces` of package.json, `packages:` of pnpm-workspace.yaml, the project lines of a root .sln) are read too: each a literal
// folder or one trailing `/*` level, one listing each, at most `MAX_WORKSPACE_FOLDERS`; an entry with `..`, an absolute path, a backslash or a deeper glob is skipped, so no read leaves the clone's tree.
//
// Evidence floor (Ruling, plans 03.1-33 and 03.1-34): a shape is proposed only when at least `MIN_COMMITS` commits (or
// `MIN_BRANCHES` branches) were read and one shape holds at least `MIN_SHARE_PERCENT` percent of them. A weak guess is a
// question the user would answer for nothing; the key stays unproposed and the team sets it later through `accord config`.
// A commitlint config file and a tracker link are not shapes held by a share of something: each is the repository saying so.
//
// Every proposal's value is checked as `accord config set` would check that value (schema, floor, subject collisions) against the repository's
// own config.yml before it is returned, and one that fails is dropped. What init prints is that value as JSON (`"squash"`), which is not
// itself the argument `config set` takes: `config set` stores its argument as typed, so the onboarding skill passes the bare value
// (`accord config set git.merge 'squash'`).
//
// Evidence lines carry counts, fixed names and file names (T-03.1-46); no commit subject or body text is ever repeated.
import { execFileSync } from 'node:child_process';
import { closeSync, lstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, resolveKeyPath, setConfigValue, SUBJECT_NAMES, subjectCollisions } from '@accord-dev/accord-core';
import type { AccordConfig, SubjectName } from '@accord-dev/accord-core';
import { editRefusal } from './config-edit.js';
import { defaultRefOf, PROGRESS_PREFIX } from './fs.js';
import { resolveRepo } from './repos.js';

/** One detected value: a dotted config key, its JSON value, and the evidence for it in numbers. */
export interface Proposal {
  key: string;
  value: unknown;
  evidence: string;
}

const MAX_COMMITS = 200;
export const MAX_REFS = 500;
const MAX_FILES = 200;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_PROJECTS = 10;
const MAX_SOLUTIONS = 10;
const MAX_WORKSPACE_FOLDERS = 100;
const MAX_ROOT_ENTRIES = 1000;
const MIN_COMMITS = 10;
const MIN_BRANCHES = 5;
const MIN_SHARE_PERCENT = 60;

const GIT = {
  encoding: 'utf8' as const,
  stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'],
  maxBuffer: 64 * 1024 * 1024,
};

const holds = (n: number, of: number): boolean => n * 100 >= of * MIN_SHARE_PERCENT;

/** What a repository's own text can put on a terminal: printable ASCII only, so a tracked file name never carries a control sequence. */
export const printable = (text: string): string => text.replace(/[^\x20-\x7e]/g, '?');

/** Every proposal this repository supports, in the order the output contract lists the keys: git.merge, commits.subjects, branch, ids, tracker, repos.<name>.tests, then ui.screenshots. */
export function detectProposals(root: string): Proposal[] {
  const ref = defaultRefOf(root) ?? 'HEAD';
  const on = shortName(ref);
  const configText = readBounded(root, 'accord/config.yml');
  const config = configText === undefined ? undefined : loadConfig('accord/config.yml', configText).config;
  const firstParent = readLog(root, ref, ['--first-parent']);
  const own = readLog(root, ref, ['--no-merges']) ?? [];
  const branches = branchNames(root, on);
  const found = [
    firstParent === undefined ? undefined : mergeStyle(firstParent, on),
    subjectsStyle(own, commitlintFile(root)),
    branchShape(branches, on),
    trackerKeys(own, branches),
    trackerLinks(root, own),
    ...repoTestProposals(root, config),
    config?.ui?.screenshots === undefined ? uiScreenshotsProposal(root) : undefined,
  ].filter((p): p is Proposal => p !== undefined);
  return found.filter(accepted(root));
}

/** `refs/heads/main` and `refs/remotes/origin/main` both read as `main` in the evidence. */
const shortName = (ref: string): string => ref.replace(/^refs\/(?:heads|remotes\/origin)\//, '');

function git(root: string, args: string[]): string | undefined {
  try {
    return execFileSync('git', args, { cwd: root, ...GIT });
  } catch {
    return undefined;
  }
}

interface Commit {
  /** how many parents the commit has */
  parents: number;
  subject: string;
  body: string;
}

/** The newest `MAX_COMMITS` commits of `ref` under `extra` (`--first-parent`, `--no-merges`), NUL-separated: parents, subject, body per commit. */
function readLog(root: string, ref: string, extra: string[]): Commit[] | undefined {
  const raw = git(root, ['-c', 'log.showSignature=false', 'log', '--no-show-signature', '-z', ...extra, '-n', String(MAX_COMMITS), '--format=%P%x00%s%x00%b', ref]);
  if (raw === undefined) return undefined;
  const tokens = raw.split('\0');
  const commits: Commit[] = [];
  for (let i = 0; i + 2 < tokens.length; i += 3) {
    commits.push({ parents: tokens[i].split(' ').filter((p) => p !== '').length, subject: tokens[i + 1], body: tokens[i + 2] });
  }
  return commits;
}

/**
 * `git.merge` from the first-parent history of `ref`: a history where most commits are merge commits proposes `merge`, and
 * one where most single-parent commits end in ` (#<n>)` (what a squash merge on a host leaves) proposes `squash`. `rebase` is
 * never proposed: a rebased pull request leaves single-parent commits with no mark, which a team that pushes to main directly
 * leaves too, so no count could tell the two apart.
 */
function mergeStyle(commits: Commit[], on: string): Proposal | undefined {
  const total = commits.length;
  if (total < MIN_COMMITS) return undefined;
  const merges = commits.filter((c) => c.parents > 1).length;
  const suffixed = commits.filter((c) => c.parents <= 1 && / \(#[0-9]+\)$/.test(c.subject)).length;
  if (holds(suffixed, total)) return { key: 'git.merge', value: 'squash', evidence: `${suffixed} of ${total} recent commits on ${on} end in (#n)` };
  if (holds(merges, total)) return { key: 'git.merge', value: 'merge', evidence: `${merges} of ${total} recent commits on ${on} are merge commits` };
  return undefined;
}

/** Tracked files under the literal `paths`, at most `MAX_FILES`, NUL-separated. */
export function trackedFiles(root: string, paths: string[]): string[] {
  const raw = git(root, ['ls-files', '-z', '--', ...paths.map((p) => `:(literal)${p}`)]);
  return raw === undefined ? [] : raw.split('\0').filter((p) => p !== '').slice(0, MAX_FILES);
}

/** The first `MAX_FILE_BYTES` of a regular file, or undefined for anything else (a link, a folder, a missing or unreadable file). */
export function readBounded(root: string, rel: string): string | undefined {
  const abs = join(root, ...rel.split('/'));
  try {
    const stat = lstatSync(abs);
    if (!stat.isFile()) return undefined;
    const fd = openSync(abs, 'r');
    try {
      const buffer = Buffer.alloc(Math.min(stat.size, MAX_FILE_BYTES));
      const read = readSync(fd, buffer, 0, buffer.length, 0);
      return buffer.toString('utf8', 0, read);
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

const COMMITLINT_FILES = [
  ...['js', 'cjs', 'mjs', 'ts', 'cts', 'mts', 'json'].map((x) => `commitlint.config.${x}`),
  '.commitlintrc',
  ...['json', 'yaml', 'yml', 'js', 'cjs', 'mjs', 'ts', 'cts', 'mts'].map((x) => `.commitlintrc.${x}`),
];

interface Commitlint {
  /** what the evidence says is there: `commitlint.config.cjs is present`, `package.json has a commitlint key` */
  presence: string;
  /** the config names a `scope-enum` that never mentions accord */
  scopeWithoutAccord: boolean;
}

/**
 * A commitlint config at the repository root: one of the file names commitlint reads, or a `commitlint` key in package.json. The
 * config is read as text, never run: a `scope-enum` that does not mention accord is noticed, nothing more is concluded.
 */
function commitlintFile(root: string): Commitlint | undefined {
  const tracked = new Set(trackedFiles(root, [...COMMITLINT_FILES, 'package.json']));
  const name = COMMITLINT_FILES.find((f) => tracked.has(f));
  const scopeWithoutAccord = (text: string): boolean => text.includes('scope-enum') && !/accord/i.test(text);
  if (name !== undefined) {
    const text = readBounded(root, name);
    return { presence: `${name} is present`, scopeWithoutAccord: text !== undefined && scopeWithoutAccord(text) };
  }
  if (!tracked.has('package.json')) return undefined;
  const text = readBounded(root, 'package.json');
  if (text === undefined) return undefined;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || !Object.hasOwn(parsed, 'commitlint')) return undefined;
    return { presence: 'package.json has a commitlint key', scopeWithoutAccord: scopeWithoutAccord(JSON.stringify((parsed as Record<string, unknown>).commitlint)) };
  } catch {
    return undefined;
  }
}

const CONVENTIONAL = /^(feat|fix|chore|docs|refactor|test|build|ci|perf|style|revert)(\([^)]+\))?!?: /;

/** Ruling (plan 03.1-34): the subjects accord writes when a repository follows conventional commits, every kind in `SUBJECT_NAMES`, each text distinct. */
const CONVENTIONAL_SUBJECTS: Readonly<Record<SubjectName, string>> = {
  claim: 'chore(accord): claim {id}',
  plan_ready: 'chore(accord): plan {id} ready',
  plan_round: 'chore(accord): plan {id}',
  approach_round: 'chore(accord): approach {id}',
  intent: 'docs(accord): intent {id}',
  ticket_understood: 'docs(accord): understood {id}',
  ticket_question: 'docs(accord): question {id}',
  scout: 'docs(accord): scout {id}',
  drop: 'chore(accord): drop {id}',
  rebind: 'chore(accord): rebind {id}',
  ruleset_backfill: 'chore(accord): ruleset {id}',
  queue: 'chore(accord): queue {id}',
  people: 'chore(accord): people {id}',
  conventions: 'docs(accord): conventions {id}',
  product: 'docs(accord): product {id}',
  archive: 'chore(accord): archive {id}',
  cycle: 'chore(accord): cycle {id}',
  slice_start: 'chore(accord): open {id}',
  slice_pr: 'chore(accord): link {id}',
};

/**
 * `commits.subjects` when most recent subjects (merge commits left out: their subject is the host's) are `type(scope): text`, or a
 * commitlint config is there: commitlint repositories refuse `claim:` as a commit type, so accord's own commits take the same form.
 */
function subjectsStyle(commits: Commit[], lint: Commitlint | undefined): Proposal | undefined {
  const total = commits.length;
  const conventional = commits.filter((c) => CONVENTIONAL.test(c.subject)).length;
  const byHistory = total >= MIN_COMMITS && holds(conventional, total);
  if (!byHistory && lint === undefined) return undefined;
  const parts = [
    ...(byHistory ? [`${conventional} of ${total} recent commits are type(scope): text`] : []),
    ...(lint === undefined ? [] : [lint.presence + (lint.scopeWithoutAccord ? ' and its scope-enum does not list accord' : '')]),
  ];
  const value = Object.fromEntries(SUBJECT_NAMES.map((name) => [name, CONVENTIONAL_SUBJECTS[name]]));
  return { key: 'commits.subjects', value, evidence: parts.join('; ') };
}

/**
 * The branch names of the repository, local and remote-tracking as one set, without the default branch and `HEAD`; at most `MAX_REFS` refs are read. Each configured remote is listed under its own name
 * (`refs/remotes/<remote>`), so the progress copies accord keeps under `refs/remotes/origin-accord/` are never listed and never use the cap; the filter below stays as a backstop for a remote
 * of that name.
 */
export function branchNames(root: string, defaultName: string): string[] {
  const remotes = (git(root, ['remote']) ?? '').split('\n').filter((r) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(r));
  const raw = git(root, ['for-each-ref', `--count=${MAX_REFS}`, '--format=%(refname)%00', 'refs/heads', ...remotes.map((r) => `refs/remotes/${r}`)]);
  if (raw === undefined) return [];
  const names = raw
    .split('\0')
    .map((r) => r.replace(/^\n/, ''))
    .filter((r) => r !== '' && !r.startsWith(PROGRESS_PREFIX)) // a progress copy of refs/accord/<id> is no branch
    .map((r) => r.replace(/^refs\/heads\//, '').replace(/^refs\/remotes\/[^/]+\//, ''));
  return [...new Set(names)].filter((n) => n !== 'HEAD' && n !== defaultName);
}

/** A ticket id as a whole branch segment: `ENG-12`, `ST-LN-50`. A branch named for what it does (`feature/add-export`) carries no id, so its shape says nothing about `{id}`. */
const ID_SEGMENT = /^[A-Z][A-Z0-9_]*(?:-[A-Z0-9_]+)*-[0-9]+$/;

/**
 * `branch` from the most common `<prefix>/<id>` shape among the branch names. The prefix `t` is accord's own (`t/{id}`), so it is
 * never proposed, though a `t/` branch still counts among the branches a shape has to hold a share of.
 */
function branchShape(names: string[], defaultName: string): Proposal | undefined {
  const total = names.length;
  if (total < MIN_BRANCHES) return undefined;
  const counts = new Map<string, number>();
  for (const name of names) {
    const at = name.lastIndexOf('/');
    if (at <= 0 || !ID_SEGMENT.test(name.slice(at + 1))) continue;
    const prefix = name.slice(0, at);
    if (prefix !== 't') counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
  }
  const [top, n] = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] ?? ['', 0];
  if (top === '' || !holds(n, total)) return undefined;
  return {
    key: 'branch',
    value: `${top}/{id}`,
    evidence: `${n} of ${total} branches other than ${defaultName} are named ${printable(top)}/<ticket key>`,
  };
}

/** A tracker key (a Jira project key or Linear team key, a hyphen, the number) as a word of its own, so `SHA-256` counts and `xENG-1` does not. */
const KEY_IN_TEXT = /(?<![A-Za-z0-9_-])([A-Z][A-Z0-9_]{0,19})-[1-9][0-9]{0,8}(?![A-Za-z0-9_])/g;

function projectsIn(text: string): string[] {
  return [...text.matchAll(KEY_IN_TEXT)].map((m) => m[1]);
}

/**
 * `ids` in tracker mode, with the projects the keys name, when most recent commit subjects (at least 10 commits) or most branch names
 * (at least 5) carry a tracker key. A source that does not hold the share is not read for projects. More than `MAX_PROJECTS` projects is a
 * history that mentions key-like words (`SHA-256`), not one tracker's keys: no proposal.
 */
function trackerKeys(commits: Commit[], names: string[]): Proposal | undefined {
  const keyed = commits.filter((c) => projectsIn(c.subject).length > 0);
  const keyedBranches = names.filter((n) => projectsIn(n).length > 0);
  const byCommits = commits.length >= MIN_COMMITS && holds(keyed.length, commits.length);
  const byBranches = names.length >= MIN_BRANCHES && holds(keyedBranches.length, names.length);
  if (!byCommits && !byBranches) return undefined;
  const projects = [
    ...new Set([...(byCommits ? keyed.flatMap((c) => projectsIn(c.subject)) : []), ...(byBranches ? keyedBranches.flatMap(projectsIn) : [])]),
  ].sort();
  if (projects.length === 0 || projects.length > MAX_PROJECTS) return undefined;
  const parts = [
    ...(byCommits ? [`${keyed.length} of ${commits.length} recent commits`] : []),
    ...(byBranches ? [`${keyedBranches.length} of ${names.length} branches`] : []),
  ];
  return { key: 'ids', value: { mode: 'tracker', projects }, evidence: `${parts.join(' and ')} carry a ticket key (${projects.join(', ')})` };
}

// The first path segment, when the whole segment fits a workspace name: a longer or dotted one leaves the group unmatched. The second group is set when the
// link goes on to an issue, a team or a project, where the first segment must name a workspace.
const LINEAR_LINK = /https?:\/\/linear\.app(?![A-Za-z0-9.-])(?:\/([A-Za-z0-9][A-Za-z0-9-]{0,62})(?![A-Za-z0-9_~%-]|\.[A-Za-z0-9])(\/(?:issue|team|project)\/)?)?/gi;
/** First path segments of linear.app that are Linear's own pages, not a workspace. */
const LINEAR_RESERVED = new Set([
  'login', 'signup', 'docs', 'changelog', 'pricing', 'features', 'about', 'blog', 'customers', 'contact', 'developers', 'integrations', 'method', 'readme', 'security', 'terms', 'privacy', 'download',
]);
const JIRA_LINK = /https?:\/\/([A-Za-z0-9][A-Za-z0-9-]{0,62})\.atlassian\.net(?![A-Za-z0-9.-])/gi;

/**
 * `tracker` from the first link to linear.app or atlassian.net found in README.md, then the files under `.github`, then the recent commit
 * messages. Jira needs the site (`https://<name>.atlassian.net`), which the link gives. Linear works without a url. Its workspace, never one of Linear's own pages, is
 * taken from the first link to an issue, a team or a project, and when there is none from the first link that names one, both within the first source that holds a link.
 * It gives `https://linear.app/<workspace>`, which lets accord status print each issue's link.
 */
function trackerLinks(root: string, commits: Commit[]): Proposal | undefined {
  const tracked = trackedFiles(root, ['README.md', '.github']);
  const sources: { where: string; text: () => string | undefined }[] = [
    ...tracked.filter((f) => f === 'README.md' || f.startsWith('.github/')).sort((x, y) => Number(y === 'README.md') - Number(x === 'README.md')).map((f) => ({ where: printable(f), text: () => readBounded(root, f) })),
    { where: 'commit messages', text: () => commits.map((c) => `${c.subject}\n${c.body}`).join('\n') },
  ];
  for (const { where, text } of sources) {
    const body = text();
    if (body === undefined) continue;
    const linear = [...body.matchAll(LINEAR_LINK)];
    const jira = [...body.matchAll(JIRA_LINK)];
    if (linear.length === 0 && jira.length === 0) continue;
    const jiraFirst = jira.length > 0 && (linear.length === 0 || (jira[0].index ?? 0) < (linear[0].index ?? 0));
    const n = jiraFirst ? jira.length : linear.length;
    const host = jiraFirst ? 'atlassian.net' : 'linear.app';
    const named = linear.filter((m) => m[1] !== undefined && !LINEAR_RESERVED.has(m[1].toLowerCase()));
    const workspace = (named.find((m) => m[2] !== undefined) ?? named[0])?.[1]?.toLowerCase();
    const value = jiraFirst
      ? { adapter: 'jira', url: `https://${jira[0][1].toLowerCase()}.atlassian.net` }
      : { adapter: 'linear', ...(workspace === undefined ? {} : { url: `https://linear.app/${workspace}` }) };
    return { key: 'tracker', value, evidence: `${n} ${host} link${n === 1 ? '' : 's'} in ${where}` };
  }
  return undefined;
}

/** A build file of the other clone that decides the test command, by its own name: the first row whose `match` holds wins, in this order (Ruling R20). */
const SUITES: { match: (file: string) => boolean; command: string }[] = [
  { match: (f) => /\.(?:sln|csproj)$/.test(f), command: 'dotnet test' },
  { match: (f) => f === 'package.json', command: 'npm test' },
  { match: (f) => f === 'go.mod', command: 'go test ./...' },
  { match: (f) => f === 'Cargo.toml', command: 'cargo test' },
  { match: (f) => f === 'pyproject.toml' || f === 'pytest.ini', command: 'pytest' },
  { match: (f) => f === 'pom.xml', command: 'mvn test' },
  { match: (f) => f === 'build.gradle' || f === 'build.gradle.kts', command: 'gradle test' },
];

/** The regular files directly in `dir` of `ref` in `clone`, as git lists them (paths from the root of the tree; `dir` empty: the root; a folder, a link and a submodule are left out), at most `MAX_ROOT_ENTRIES`; `undefined` when git could not list it. */
function treeFiles(clone: string, ref: string, dir: string): string[] | undefined {
  const raw = git(clone, dir === '' ? ['ls-tree', '-z', ref] : ['ls-tree', '-z', ref, dir + '/']);
  if (raw === undefined) return undefined;
  const files: string[] = [];
  for (const entry of raw.split('\0').slice(0, MAX_ROOT_ENTRIES)) {
    const tab = entry.indexOf('\t');
    if (tab < 0) continue;
    const [mode, type] = entry.slice(0, tab).split(' ');
    if (type === 'blob' && (mode === '100644' || mode === '100755')) files.push(entry.slice(tab + 1));
  }
  return files;
}

/** The regular files at the root of `ref` in `clone`; `undefined` when git could not list it. */
const rootFiles = (clone: string, ref: string): string[] | undefined => treeFiles(clone, ref, '');

/** The folders directly in `dir` of `ref` (full paths, no trailing slash), at most `MAX_ROOT_ENTRIES`; nothing when git could not list it. */
function treeFolders(clone: string, ref: string, dir: string): string[] {
  const raw = git(clone, ['ls-tree', '-z', ref, dir + '/']);
  if (raw === undefined) return [];
  const folders: string[] = [];
  for (const entry of raw.split('\0').slice(0, MAX_ROOT_ENTRIES)) {
    const tab = entry.indexOf('\t');
    if (tab >= 0 && entry.slice(0, tab).split(' ')[1] === 'tree') folders.push(entry.slice(tab + 1));
  }
  return folders;
}

/** One blob of `ref` as text, at most 1 MiB; `undefined` when it is absent or cannot be read. */
function blobText(clone: string, ref: string, path: string): string | undefined {
  try {
    return execFileSync('git', ['cat-file', 'blob', `${ref}:${path}`], { cwd: clone, ...GIT, maxBuffer: MAX_FILE_BYTES });
  } catch {
    return undefined;
  }
}

/** C0 controls, DEL and C1 controls: a code point no folder name of a workspace file may hold. */
const isControl = (code: number): boolean => code < 0x20 || (code >= 0x7f && code <= 0x9f);

/**
 * A folder entry of a workspace file as a safe path inside the clone, or `undefined` when it is not one: only a literal folder, or a folder with one trailing `/*` level, is kept (the second as `dir/*`).
 * An entry with `..`, an absolute path, a drive letter, a backslash, a colon, a leading dash, a control character, any other glob or a negation is skipped, so no read leaves the tree or goes deeper than one level.
 */
function workspaceEntry(entry: string): string | undefined {
  let text = entry.trim();
  while (text.startsWith('./')) text = text.slice(2);
  text = text.replace(/\/+$/, '');
  const wide = text.endsWith('/*');
  const folder = wide ? text.slice(0, -2) : text;
  if (folder === '' || folder.startsWith('/') || folder.startsWith('-')) return undefined;
  if (/[\\:*?[\]{}!]/.test(folder) || [...folder].some((c) => isControl(c.codePointAt(0) ?? 0))) return undefined;
  if (folder.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) return undefined;
  return wide ? `${folder}/*` : folder;
}

/** The strings of the `workspaces` array (or its `packages` array) of a package.json text; text that is not JSON of that shape gives none, and this never throws. */
function npmWorkspaces(text: string): string[] {
  try {
    const parsed = JSON.parse(text) as unknown;
    const list = typeof parsed === 'object' && parsed !== null && Object.hasOwn(parsed, 'workspaces') ? (parsed as Record<string, unknown>).workspaces : undefined;
    const packages = Array.isArray(list) ? list : typeof list === 'object' && list !== null && Object.hasOwn(list, 'packages') ? (list as Record<string, unknown>).packages : undefined;
    return Array.isArray(packages) ? packages.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

/** The entries of the top-level `packages:` list of a pnpm-workspace.yaml text: a block list or one flow list on the line. Any other shape gives none; this is a bounded line scan, not a YAML parser. */
function pnpmPackages(text: string): string[] {
  const unquote = (s: string): string => s.replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2');
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => /^packages\s*:/.test(l));
  if (at < 0) return [];
  const inline = lines[at].replace(/^packages\s*:/, '').trim();
  if (inline.startsWith('[')) return inline.replace(/\s+#.*$/, '').replace(/^\[|\]\s*$/g, '').split(',').map(unquote).filter((s) => s !== '');
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item === null) break;
    out.push(unquote(item[1]));
  }
  return out;
}

/** The folders of the `.csproj` project lines of a solution text; a solution writes its paths with backslashes, which are read as the folder separator. */
function slnFolders(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^Project\("[^"]*"\)\s*=\s*"[^"]*"\s*,\s*"([^"]+\.csproj)"/gim)) {
    const path = m[1].replace(/\\/g, '/');
    const at = path.lastIndexOf('/');
    if (at > 0) out.push(path.slice(0, at));
  }
  return out;
}

/**
 * The folders of another clone that its workspace files name, in the order the files list them (`package.json` `workspaces`, `pnpm-workspace.yaml` `packages:`, then the project lines of each root `.sln`),
 * repeated ones once, at most `MAX_WORKSPACE_FOLDERS`. Only a literal folder or one trailing `/*` level (one listing of that folder) is read; a folder that is unsafe, or is not a folder of the tree, is left out.
 * Every read is of `ref` through git, so nothing outside the clone's tree is opened.
 */
export function workspaceFolders(clone: string, ref: string, rootNames: readonly string[] = rootFiles(clone, ref) ?? []): string[] {
  const entries: string[] = [];
  const add = (list: string[]): void => void entries.push(...list.slice(0, MAX_ROOT_ENTRIES));
  if (rootNames.includes('package.json')) add(npmWorkspaces(blobText(clone, ref, 'package.json') ?? ''));
  if (rootNames.includes('pnpm-workspace.yaml')) add(pnpmPackages(blobText(clone, ref, 'pnpm-workspace.yaml') ?? ''));
  for (const name of rootNames.filter((n) => n.endsWith('.sln')).slice(0, MAX_SOLUTIONS)) add(slnFolders(blobText(clone, ref, name) ?? ''));
  const folders: string[] = [];
  const seen = new Set<string>();
  const push = (folder: string): void => {
    if (seen.has(folder) || folders.length >= MAX_WORKSPACE_FOLDERS) return;
    seen.add(folder);
    folders.push(folder);
  };
  for (const entry of entries) {
    const safe = workspaceEntry(entry);
    if (safe === undefined) continue;
    if (safe.endsWith('/*')) for (const sub of treeFolders(clone, ref, safe.slice(0, -2))) push(sub);
    else push(safe);
  }
  return folders;
}

/** Whether the package.json blob at `path` of `ref` has a `scripts.test` that is not npm init's placeholder (`echo "Error: no test specified" && exit 1`). */
function hasTestScript(clone: string, ref: string, path = 'package.json'): boolean {
  const text = blobText(clone, ref, path);
  if (text === undefined) return false;
  try {
    const parsed = JSON.parse(text) as unknown;
    const scripts = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>).scripts : undefined;
    const test = typeof scripts === 'object' && scripts !== null && Object.hasOwn(scripts, 'test') ? (scripts as Record<string, unknown>).test : undefined;
    return typeof test === 'string' && test.trim() !== '' && !/no test specified/i.test(test);
  } catch {
    return false;
  }
}

/**
 * Phase 08.9.3 D-06, Ruling R20: `repos.<name>.tests` for each declared repository that has none, from the files its clone tracks at its default tip. The clone is found like any command finds it but
 * nothing is stored (`store: false`); a repository with no usable clone, no default ref, or no build file at the root of its tip gets no proposal. Read-only: a tracked list, one blob, no command run.
 */
export function repoTestProposals(root: string, config: Pick<AccordConfig, 'repos'> | undefined): Proposal[] {
  if (config?.repos === undefined) return [];
  const out: Proposal[] = [];
  for (const name of Object.keys(config.repos).sort()) {
    if (config.repos[name].tests !== undefined) continue;
    const clone = resolveRepo(root, config, name, { store: false });
    if ('refused' in clone) continue;
    const ref = defaultRefOf(clone.path);
    if (ref === undefined || ref.startsWith('-')) continue;
    const top = rootFiles(clone.path, ref);
    if (top === undefined) continue;
    // the root's own build files first, then those of each workspace folder in the order the workspace files list them; the first row of the table that any of them matches wins
    const candidates: string[] = [...top].sort();
    for (const folder of workspaceFolders(clone.path, ref, top)) candidates.push(...(treeFiles(clone.path, ref, folder) ?? []).sort());
    for (const suite of SUITES) {
      const file = candidates.find((c) => {
        const base = c.slice(c.lastIndexOf('/') + 1);
        return suite.match(base) && (base !== 'package.json' || hasTestScript(clone.path, ref, c));
      });
      if (file === undefined) continue;
      out.push({ key: `repos.${name}.tests`, value: suite.command, evidence: `${name} tracks ${printable(file)}` });
      break;
    }
  }
  return out;
}

/**
 * Phase 11 D-12, Ruling R29: the names a tracked root package.json lists under `dependencies` and `devDependencies`, read as one `readBounded` read and a JSON parse that never throws. A repository with no
 * tracked package.json, or one that is not a JSON object, lists nothing: no proposal and no suggestion follow from it.
 */
function packageNames(root: string): Set<string> {
  if (!trackedFiles(root, ['package.json']).includes('package.json')) return new Set<string>();
  const text = readBounded(root, 'package.json');
  return text === undefined ? new Set<string>() : dependencyNames(text);
}

/** The names a package.json text lists under `dependencies` and `devDependencies`; text that is not a JSON object lists nothing, and this never throws. Pure: no file is read here. */
function dependencyNames(text: string): Set<string> {
  const names = new Set<string>();
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return names;
    for (const block of ['dependencies', 'devDependencies']) {
      const deps = Object.hasOwn(parsed, block) ? (parsed as Record<string, unknown>)[block] : undefined;
      if (typeof deps === 'object' && deps !== null && !Array.isArray(deps)) for (const name of Object.keys(deps)) names.add(name);
    }
  } catch {
    // not JSON: nothing is listed
  }
  return names;
}

/** The wdio config files a tracked root can hold, in the order wdio's own init writes them. */
const WDIO_CONFIGS = ['wdio.conf.ts', 'wdio.conf.js', 'wdio.conf.mjs', 'wdio.conf.cjs', 'wdio.conf.mts', 'wdio.conf.cts'];

/**
 * A browser test tool a package.json lists and the command that runs it with the screenshots written into `{dir}` (the ticket's evidence folder). Every command passes the folder through the
 * `ACCORD_EVIDENCE` variable for the team's own `@ui` tests to read, and never through the tool's own output argument (`--output`, `screenshotsFolder`): those tools clean their output folder
 * before a run, which would delete evidence already in the ticket's evidence folder. A leading `NAME=value` does not start in PowerShell or cmd, so each row's `note` tells the person to run it
 * in Git Bash on Windows. The first row whose package is listed wins; a row whose command needs a file the repository does not track gives no proposal rather than a guess.
 */
const BROWSER_TEST_NOTE = 'the command sets ACCORD_EVIDENCE the POSIX way, so on Windows run it in Git Bash';
const BROWSER_TEST_TOOLS: { packages: string[]; command: (root: string) => string | undefined; note: string }[] = [
  { packages: ['@playwright/test'], command: () => 'ACCORD_EVIDENCE={dir} npx playwright test --grep @ui', note: BROWSER_TEST_NOTE },
  { packages: ['cypress'], command: () => 'ACCORD_EVIDENCE={dir} npx cypress run', note: BROWSER_TEST_NOTE },
  {
    packages: ['@wdio/cli', 'webdriverio'],
    command: (root) => {
      const tracked = new Set(trackedFiles(root, WDIO_CONFIGS));
      const conf = WDIO_CONFIGS.find((f) => tracked.has(f));
      return conf === undefined ? undefined : `ACCORD_EVIDENCE={dir} npx wdio run ./${conf}`;
    },
    note: BROWSER_TEST_NOTE,
  },
];

/** `ui.screenshots` (tier a) from the browser test tool a package.json lists; the caller leaves it out when the key is already set. */
function uiScreenshotsProposal(root: string, listed: Set<string> = packageNames(root)): Proposal | undefined {
  if (listed.size === 0) return undefined;
  for (const tool of BROWSER_TEST_TOOLS) {
    const name = tool.packages.find((p) => listed.has(p));
    if (name === undefined) continue;
    const command = tool.command(root);
    if (command === undefined) continue;
    return { key: 'ui.screenshots', value: command, evidence: `package.json lists ${printable(name)}; ${tool.note}` };
  }
  return undefined;
}

/** What `accord init` can only say, never propose: a line of advice for a key's area, printed as `suggestion: <key>: <text>  (evidence: <text>)`. It is never a `proposal:` line, so the onboarding skill walks nothing for it. */
export interface Suggestion {
  /** the top-level config key the advice belongs to (`ui`), which places it under that key's area in `accord config areas` */
  key: string;
  text: string;
  evidence: string;
}

/** Phase 11 D-12, Ruling R29: package names that mark a web project. */
const WEB_MARKERS = ['react', 'react-dom', 'vue', 'svelte', '@sveltejs/kit', 'next', 'nuxt', '@angular/core', 'solid-js', 'preact', 'vite', 'astro'];
/** Phase 11 D-12, Ruling R29: package names that mark a desktop app. */
const DESKTOP_MARKERS = ['electron'];
/** Phase 11 D-12: the browser tools of the CLI kind named until the owner picks one (plan 11-19). No command of either is printed: agent-browser's flags are unverified. */
export const BROWSER_CLI_CANDIDATES = ['@playwright/cli', 'agent-browser'];
/** Phase 11 D-12: the desktop accessibility-tree tool named for an Electron app. */
const DESKTOP_TOOL = 'agent-desktop (Vercel Labs)';
const NO_INSTALL = "accord installs nothing without the owner's yes";
const MANUAL_TIER = "verify then uses a person's screenshots (tier manual) or the owner's check";

/**
 * GitHub #549: the screens of some tickets may live in a sibling repository that `repos:` declares. This returns one line of advice when exactly three things hold: `ui.screenshots` is not set,
 * this repository lists no web marker of its own, and a declared repository, taken in sorted order, has a clone on this machine whose package.json at the clone's default ref lists a web marker.
 * Nothing else silences it. Only the committed blob at that ref is read, never the clone's working tree, so a dependency not yet committed there gives no hint. Read-only: the clone is found
 * without storing its path, no process other than git is started, and with no `repos:` key no process is started at all. `listed` is this repository's package names when the caller has them.
 */
export function siblingUiSuggestion(root: string, config: Pick<AccordConfig, 'repos' | 'ui'> | undefined, listed?: Set<string>): Suggestion | undefined {
  if (config?.repos === undefined || Object.keys(config.repos).length === 0 || config.ui?.screenshots !== undefined) return undefined;
  const own = listed ?? packageNames(root);
  if (WEB_MARKERS.some((m) => own.has(m))) return undefined;
  for (const name of Object.keys(config.repos).sort()) {
    if (!/^[a-z][a-z0-9-]+$/.test(name)) continue;
    const clone = resolveRepo(root, config, name, { store: false });
    if ('refused' in clone) continue;
    const ref = defaultRefOf(clone.path);
    if (ref === undefined || ref.startsWith('-')) continue;
    let text: string;
    try {
      text = execFileSync('git', ['cat-file', 'blob', `${ref}:package.json`], { cwd: clone.path, ...GIT, maxBuffer: MAX_FILE_BYTES });
    } catch {
      continue;
    }
    const theirs = dependencyNames(text);
    const marker = WEB_MARKERS.find((m) => theirs.has(m));
    if (marker === undefined) continue;
    const shownName = printable(name);
    return {
      key: 'ui',
      evidence: `${shownName} package.json lists ${printable(marker)}`,
      text: `the screens of some tickets here may live in ${shownName}, a web project: such a ticket sets ui_repo: ${shownName}, and the one ui.screenshots command takes that screen's screenshots too, so it has to find the ${shownName} clone and start the stack itself; with no ui.screenshots command, ${MANUAL_TIER}`,
    };
  }
  return undefined;
}

/**
 * Phase 11 D-12 (11-ac-12), Rulings R29 and the plan 11-17 rulings: the UI evidence a project could get, by what a tracked package.json lists. Text only: nothing is installed, no file is written and no process
 * is started. With `ui.screenshots` set, or a tier (a) proposal (a browser test tool and its command), there is nothing to suggest. Otherwise an Electron app gets the desktop tool with its warning (Electron wins
 * over a web marker: a CLI browser tool cannot drive an Electron window), a web project that lists no browser test tool gets the browser tools of the CLI kind, and either gets the line that verify then falls
 * back to the manual tier or the owner's check. A project with no package.json, or neither a web nor a desktop marker, gets none.
 */
export function detectSuggestions(root: string): Suggestion[] {
  const configText = readBounded(root, 'accord/config.yml');
  const config = configText === undefined ? undefined : loadConfig('accord/config.yml', configText).config;
  if (config?.ui?.screenshots !== undefined) return [];
  const listed = packageNames(root);
  // GitHub #549: the sibling line comes last on every path below, whatever this repository's own lines are
  const sibling = siblingUiSuggestion(root, config, listed);
  const withSibling = (list: Suggestion[]): Suggestion[] => (sibling === undefined ? list : [...list, sibling]);
  if (uiScreenshotsProposal(root, listed) !== undefined) return withSibling([]);
  const desktop = DESKTOP_MARKERS.find((m) => listed.has(m));
  const web = WEB_MARKERS.find((m) => listed.has(m));
  const marker = desktop ?? web;
  if (marker === undefined) return withSibling([]);
  const evidence = `package.json lists ${printable(marker)}`;
  const toolListed = BROWSER_TEST_TOOLS.some((t) => t.packages.some((p) => listed.has(p)));
  const out: Suggestion[] = [];
  if (desktop !== undefined) {
    out.push({ key: 'ui', evidence, text: `${DESKTOP_TOOL}, a desktop accessibility-tree tool, would let the verifier drive this Electron app; it controls the whole machine and does not suit CI; ${NO_INSTALL}` });
  } else if (!toolListed) {
    out.push({ key: 'ui', evidence, text: `a browser tool of the CLI kind (${BROWSER_CLI_CANDIDATES.join(' or ')}, until the owner picks one) would let the verifier and ui.build and ui.review work drive and screenshot the running app through the shell, because a CLI tool needs no MCP setup; ${NO_INSTALL}` });
  }
  out.push({ key: 'ui', evidence, text: `with no command that takes screenshots here, ${MANUAL_TIER}` });
  return withSibling(out);
}

/**
 * Phase 8.4 D-08: why `accord config set` would not take a proposal's value, or `undefined` when it would. The proposal is applied to the repository's config.yml as `set` applies it (`apply`
 * is the step between the text edit and the check: `accord config set` adds the ids and commit subjects the edit keeps valid there, and a caller with no ticket data leaves it out), and refused
 * by `editRefusal`, the one definition `accord config set` itself uses: a result that fails the schema, or a floor problem at the edited key or a new one (review WR-03); and, for subjects,
 * one that collides with another kind's. With no readable config.yml nothing can be checked, so every proposal is refused. The file is read once; the returned function is the one
 * definition of the refusal, used by `accepted` (init's own proposals) and by `accord config areas --proposals`.
 */
export function refusal(
  root: string,
  apply: (path: string[], before: string, edited: string) => string | undefined = (_path, _before, edited) => edited,
): (p: Proposal) => string | undefined {
  const text = readBounded(root, 'accord/config.yml');
  return (p) => {
    if (text === undefined) return 'there is no accord/config.yml to check it against';
    const path = resolveKeyPath(p.key);
    if (path === undefined) return `no config key ${p.key}`;
    const edited = setConfigValue(text, path, p.value);
    const after = edited === undefined ? undefined : apply(path, text, edited);
    if (after === undefined) return `the value cannot be written at ${p.key}`;
    const refused = editRefusal(path, text, after);
    if (refused !== undefined) return refused.text;
    const loaded = loadConfig('accord/config.yml', after);
    if (loaded.config === undefined) return 'the file would not load';
    if (p.key === 'commits.subjects' && subjectCollisions(loaded.config).length > 0) return "its subjects collide with another kind's";
    return undefined;
  };
}

/** A filter over proposals: the ones `accord config set` would take (see `refusal`). */
function accepted(root: string): (p: Proposal) => boolean {
  const refuse = refusal(root);
  return (p) => refuse(p) === undefined;
}
