// Replays of round r3 (Phase 10.1 plan 04): a folder an agent works in, cut from a commit of this repository so that the ticket it holds runs under the rules of the CLI that
// prepared it (Pitfall 1) and nothing in the folder or its git history holds the answer (Pitfall 2). No model is called here.
//   snapshot: one root commit made from the base's tree plus its `apply` files, minus its `remove` list, then the claim commit. For parts whose agent has no Bash.
//   history:  the base's ancestry only, then the `apply` files and the claim as new commits. For parts whose agent has Bash.
// A replay has no remote, so nothing can be pushed to the real repository. Runner exit codes (when a runner uses this module): 0 done, 1 a check failed, 2 usage or environment.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execSync } from 'node:child_process';
import { parse as parseYaml } from 'yaml';

export const MARKER = 'accord-bench-r3';
const GIT_OPTS = { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
// The identity of every commit a replay makes; the host's git config (signing, hooks, line endings) never matters.
const IDENT = ['-c', 'user.name=bench', '-c', 'user.email=bench@example.invalid', '-c', 'commit.gpgsign=false'];
const SHA40 = /^[0-9a-f]{40}$/;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PLAIN = /^\d+\.\d+\.\d+$/;
const BOM = '\uFEFF';

const git = (cwd, args, opts = {}) => execFileSync('git', ['-c', 'log.showSignature=false', '-c', 'core.autocrlf=false', ...args], { cwd, ...GIT_OPTS, ...opts });
const why = (e) => String(e?.stderr || e?.message || e).trim().split('\n').slice(-2).join(' ');
// Stored and printed paths use `/`.
const norm = (p) => path.resolve(p).replace(/\\/g, '/');
// A path inside a replay: not empty, not absolute, no backslash, no `..` segment.
const unsafe = (p) => typeof p !== 'string' || p === '' || /^\/|^[A-Za-z]:|\\|(^|\/)\.\.(\/|$)/.test(p);
const literal = (p) => ':(literal)' + p;

// ---- pure: the claim commit's edits ---------------------------------------------------------------------------------------
/** `accord/config.yml` text with its `accord:` line set to `version`, quoting kept as the file has it; every other byte stays. A file with no such line gets one first. */
export function setPin(text, version) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let found = false;
  const next = text.replace(/^(accord:[ \t]*)("[^"\r\n]*"|'[^'\r\n]*'|[^\s#"']+)/m, (_, key, value) => {
    found = true;
    const q = value[0] === '"' || value[0] === "'" ? value[0] : '';
    return key + q + version + q;
  });
  if (found) return next;
  const body = text.startsWith(BOM) ? text.slice(1) : text;
  return (text.startsWith(BOM) ? BOM : '') + `accord: "${version}"${eol}` + body;
}

/** A ticket's text with the `ruleset:` line of its frontmatter set to `"version"`: the line is replaced where it stands, or added as the last key. Throws when the text has no frontmatter. */
export function setRuleset(text, version) {
  const m = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/.exec(text);
  if (m === null) throw new Error('the ticket has no frontmatter');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const line = `ruleset: "${version}"`;
  const body = /^ruleset:[^\r\n]*$/m.test(m[2]) ? m[2].replace(/^ruleset:[^\r\n]*$/m, line) : m[2] === '' ? line : m[2] + eol + line;
  return m[1] + body + m[3] + text.slice(m[0].length);
}

// ---- runner: git ---------------------------------------------------------------------------------------------------------
// Bring `base` (with its ancestry, no tags, no other ref) from `main` into `dir`. First form: the real repository's upload-pack with any sha allowed, which writes nothing in it.
// Only when that fails, a temporary ref refs/bench-r3/fetch-<n> in main that this call deletes before it returns. Returns which form worked.
function fetchBase(main, dir, base) {
  try {
    git(dir, ['fetch', '-q', '--no-tags', '--upload-pack', 'git -c uploadpack.allowAnySHA1InWant=true upload-pack', main, base]);
    return 'upload-pack';
  } catch (first) {
    const ref = `refs/bench-r3/fetch-${process.pid}-${Date.now()}`;
    try {
      git(main, ['update-ref', ref, base]);
      try {
        git(dir, ['fetch', '-q', '--no-tags', main, ref]);
      } finally {
        git(main, ['update-ref', '-d', ref]);
      }
      return 'temp-ref';
    } catch (second) {
      throw new Error(`could not fetch ${base} from ${main}: ${why(first)}; with a temporary ref: ${why(second)}`, { cause: second });
    }
  }
}

// Commit what is staged in `dir` with `subject` as the message (a file, verbatim), allowing an empty commit; the message file lives in .git, never in the working tree.
function commitAll(dir, subject) {
  const file = path.join(dir, '.git', 'accord-bench-msg');
  fs.writeFileSync(file, subject + '\n');
  try {
    git(dir, [...IDENT, 'commit', '-q', '--no-verify', '--allow-empty', '-F', file, '--cleanup=verbatim']);
  } finally {
    fs.rmSync(file, { force: true });
  }
  return git(dir, ['rev-parse', 'HEAD']).trim();
}

// Delete the tracked paths of `remove` from the working tree and the index; returns the ones that matched nothing.
function removePaths(dir, remove) {
  const missing = [];
  for (const raw of remove) {
    const p = raw.replace(/\/+$/, '');
    const tracked = git(dir, ['ls-files', '-z', '--', literal(p)]).split('\0').filter(Boolean);
    if (tracked.length === 0) { missing.push(raw); continue; }
    git(dir, ['rm', '-r', '-q', '-f', '--', literal(p)]);
  }
  return missing;
}

// The claim commit: `accord/config.yml` pins `version`, the ticket's frontmatter holds `ruleset: "version"`, the subject is `claim: <ticket>`. claimPinBefore reads exactly these first (pin.ts, claim-facts.ts),
// so the ticket answers by the rules of that version whatever its own claim said. The commit is the newest of the replay, and nothing reaches it from a default ref (a replay has none).
function claimCommit(dir, ticket, version) {
  const config = path.join(dir, 'accord', 'config.yml');
  const rel = `accord/tickets/${ticket}.md`;
  const file = path.join(dir, rel);
  if (!fs.existsSync(config)) throw new Error('accord/config.yml is missing at the base');
  if (!fs.existsSync(file)) throw new Error(`${rel} is missing at the base`);
  fs.writeFileSync(config, setPin(fs.readFileSync(config, 'utf8'), version));
  fs.writeFileSync(file, setRuleset(fs.readFileSync(file, 'utf8'), version));
  git(dir, ['add', '--', literal('accord/config.yml'), literal(rel)]);
  return commitAll(dir, `claim: ${ticket}`);
}

// Stage the `apply` files, then the `write` files, then the remove list: each `apply` file is read at its commit of the real repository, each `write` file is the text given (a file as it is at a commit, with
// lines taken out, say), then the remove list goes. Returns the remove paths that matched nothing.
// Both modes use it, so an apply file and a remove list mean the same in a snapshot and in a history replay.
function stageApplyAndRemove(main, dir, apply, remove, write = []) {
  const put = (rel, content) => {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    git(dir, ['add', '--', literal(rel)]);
  };
  for (const a of apply) put(a.path, git(main, ['cat-file', 'blob', `${a.from}:${a.path}`], { encoding: 'buffer' }));
  for (const w of write) put(w.path, w.text);
  return removePaths(dir, remove);
}

// Apply and remove in one commit before the claim (history mode). Returns the remove paths that matched nothing.
function applyAndRemove(main, dir, apply, remove, write) {
  const missing = stageApplyAndRemove(main, dir, apply, remove, write);
  let changed = false;
  try { git(dir, ['diff', '--cached', '--quiet']); } catch { changed = true; }
  if (changed) commitAll(dir, 'bench r3 apply');
  return missing;
}

// The `setup:` commands of the replay's own config (else the real repository's, else `npm ci`), each in the replay, then `npm run build` unless one of them already is it.
// The commands are this repository's own, read from its history as benchmark.mjs setupAt reads them.
function runSetup(main, dir) {
  const setupOf = (root) => {
    try {
      const list = parseYaml(fs.readFileSync(path.join(root, 'accord', 'config.yml'), 'utf8'))?.setup;
      return Array.isArray(list) ? list.filter((c) => typeof c === 'string') : undefined;
    } catch { return undefined; }
  };
  const commands = setupOf(dir) ?? setupOf(main) ?? ['npm ci'];
  const run = (command) => execSync(command, { cwd: dir, stdio: ['ignore', 2, 2] });
  for (const c of commands) run(c);
  const hasBuild = (() => { try { return typeof JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts?.build === 'string'; } catch { return false; } })();
  if (hasBuild && !commands.some((c) => /^npm run build\b/.test(c.trim()))) run('npm run build');
}

const versionOf = (cli) => {
  if (!path.isAbsolute(cli) || !fs.existsSync(cli)) throw new Error(`cli must be the absolute path of a built cli.js: ${cli}`);
  const v = execFileSync(process.execPath, [cli, '--version'], GIT_OPTS).trim();
  if (!PLAIN.test(v)) throw new Error(`${cli} --version printed ${JSON.stringify(v)}, not x.y.z`);
  return v;
};

/**
 * Cut a replay of `ticket` at `base` (a 40-hex commit of the repository `main`) into the new folder `dir`.
 * `mode` is `snapshot` or `history`; `remove` lists tracked paths to delete (relative, `/`); `apply` lists `{ path, from }` (either mode), a file read at commit `from` of `main`, written before the remove list is applied; `write` lists `{ path, text }`, a file written as given in the same step (plan 09's plan-critic-out build: a ledger with the critic's lines taken out);
 * `claim.version` is the version the claim commit pins, else the version `cli` (an absolute path of a built packages/cli/dist/cli.js) prints.
 * Returns `{ dir, head, base, mode, fetch, missing }`. Refuses an existing `dir` and unsafe paths before anything is made; a failure after that removes the folder this call made.
 */
export function prepareReplay(main, spec) {
  const { ticket, base, mode, remove = [], apply = [], write = [], claim, cli, setup = false, sync = false } = spec;
  if (typeof spec.dir !== 'string' || spec.dir === '') throw new Error('dir is required');
  const dir = norm(spec.dir);
  if (!['snapshot', 'history'].includes(mode)) throw new Error(`mode must be snapshot or history, not ${JSON.stringify(mode)}`);
  if (!SAFE_ID.test(ticket ?? '')) throw new Error(`ticket ${JSON.stringify(ticket)} is not an id`);
  if (!SHA40.test(base ?? '')) throw new Error(`base must be 40 hex characters: ${JSON.stringify(base)}`);
  for (const p of remove) if (unsafe(p)) throw new Error(`remove path ${JSON.stringify(p)} is empty, absolute, holds a backslash or holds ..`);
  for (const a of apply) {
    if (unsafe(a?.path)) throw new Error(`apply path ${JSON.stringify(a?.path)} is empty, absolute, holds a backslash or holds ..`);
    if (!SHA40.test(a?.from ?? '')) throw new Error(`apply from must be 40 hex characters: ${JSON.stringify(a?.from)}`);
  }
  for (const w of write) {
    if (unsafe(w?.path)) throw new Error(`write path ${JSON.stringify(w?.path)} is empty, absolute, holds a backslash or holds ..`);
    if (typeof w.text !== 'string') throw new Error(`write text of ${w.path} must be a string`);
  }
  if (sync && cli === undefined) throw new Error('sync needs cli: the absolute path of a built cli.js');
  const version = claim?.version ?? (cli === undefined ? undefined : versionOf(cli));
  if (version === undefined || !PLAIN.test(version)) throw new Error(`the claim version is missing or not x.y.z: name claim.version or cli (${JSON.stringify(version)})`);
  if (fs.existsSync(dir)) throw new Error(`${dir} already exists`);
  try { git(main, ['cat-file', '-e', `${base}^{commit}`]); } catch (e) { throw new Error(`${base} is not a commit of ${main}: ${why(e)}`, { cause: e }); }

  fs.mkdirSync(dir, { recursive: true });
  try {
    git(dir, ['init', '-q', '-b', 'bench']);
    fs.writeFileSync(path.join(dir, '.git', MARKER), dir);
    const fetched = fetchBase(main, dir, base);
    let missing;
    if (mode === 'snapshot') {
      git(dir, ['checkout', '-q', '--orphan', 'bench', base]);
      // The apply files and the remove list are part of the one root commit, so the snapshot stays a single root plus the claim.
      missing = stageApplyAndRemove(main, dir, apply, remove, write);
      commitAll(dir, `bench r3 snapshot of ${ticket} at ${base}`);
      // Everything of the real history goes: the fetched commits are no longer reachable, so they are pruned with their reflogs.
      fs.rmSync(path.join(dir, '.git', 'FETCH_HEAD'), { force: true });
      git(dir, ['reflog', 'expire', '--expire=now', '--all']);
      git(dir, ['gc', '-q', '--prune=now']);
    } else {
      // The base's ancestry and nothing after it; the apply files and the remove list are new commits on top of it.
      git(dir, ['checkout', '-q', '-B', 'bench', base]);
      fs.rmSync(path.join(dir, '.git', 'FETCH_HEAD'), { force: true });
      missing = applyAndRemove(main, dir, apply, remove, write);
    }
    const head = claimCommit(dir, ticket, version);
    if (sync) execFileSync(process.execPath, [cli, 'skills', 'sync'], { cwd: dir, ...GIT_OPTS });
    if (setup) runSetup(main, dir);
    return { dir, head, base, mode, fetch: fetched, missing };
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    throw e;
  }
}

/** Delete a replay: only a folder whose `.git/accord-bench-r3` names that same folder. Any other folder, a git repository included, is refused and left as it is. */
export function removeReplay(dir) {
  const d = norm(dir);
  const named = (() => { try { return fs.readFileSync(path.join(d, '.git', MARKER), 'utf8'); } catch { return undefined; } })();
  if (named !== d) throw new Error(`${d} holds no bench marker (${MARKER}) naming it; nothing was deleted`);
  fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 });
}

/**
 * The texts of `texts` that a replay still holds: in a tracked file of its working tree (the whole text, a text of several lines included) or in any commit reachable from a ref (`git log --all -S`).
 * The order of `texts` is kept. An empty text is refused, since it would match everything. A known text is searched whole, as it is recorded; plan 06 passes the first 60 characters of each.
 */
export function leakCheck(dir, texts) {
  if (!Array.isArray(texts)) throw new Error('leakCheck: texts must be an array');
  for (const t of texts) if (typeof t !== 'string' || t === '') throw new Error('leakCheck: a text is empty');
  const found = new Set();
  const needles = texts.map((t) => Buffer.from(t, 'utf8'));
  for (const name of git(dir, ['ls-files', '-z']).split('\0').filter(Boolean)) {
    let blob;
    try { blob = fs.readFileSync(path.join(dir, name)); } catch { continue; } // deleted from the tree or not a file
    needles.forEach((n, i) => { if (blob.includes(n)) found.add(i); });
  }
  texts.forEach((t, i) => {
    if (!found.has(i) && git(dir, ['log', '--all', '--no-show-signature', `-S${t}`, '--format=%h']).trim() !== '') found.add(i);
  });
  return texts.filter((_, i) => found.has(i));
}
