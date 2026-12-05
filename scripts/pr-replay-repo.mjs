// Git side of the pull request review replay (Phase 10.1.1 plan 12, D-21): where each review round of a merged pull request stood, and a replay repository that holds those commits without the ticket's own records,
// so no original finding reaches a reviewer through the tree or the diff. Reads the real repository with git only; writes only the new replay folder. No model is called, nothing is pushed or posted.
// Conventions of the 10.1 replay scripts: git through execFileSync('git', [...]), paths printed with `/`, no npx or npm from code.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { setPin } from './r3-replay.mjs';

const GIT_OPTS = { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
// The identity of every commit a replay makes; the host's git config (signing, hooks, line endings) never matters.
const IDENT = ['-c', 'user.name=bench', '-c', 'user.email=bench@example.invalid', '-c', 'commit.gpgsign=false'];
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const HEX40 = /^[0-9a-f]{40}$/;

// An `input` text needs stdin open: the default stdio ignores it.
const git = (cwd, args, opts = {}) => execFileSync('git', ['-c', 'log.showSignature=false', '-c', 'core.autocrlf=false', ...args], { cwd, ...GIT_OPTS, ...(opts.input === undefined ? {} : { stdio: ['pipe', 'pipe', 'pipe'] }), ...opts });
const norm = (p) => path.resolve(p).replace(/\\/g, '/');
const why = (e) => String(e?.stderr || e?.message || e).trim().split('\n').slice(-2).join(' ');

/** The ref the merged pull requests are read from: origin/main, else main, else HEAD. */
export function defaultRef(repo) {
  for (const ref of ['origin/main', 'main', 'HEAD']) {
    try { git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]); return ref; } catch { /* try the next */ }
  }
  throw new Error(`${repo} has no commit to read pull requests from`);
}

const mergeOf = (repo, pr, ref) => {
  const prefix = `Merge pull request #${pr} `;
  const rows = git(repo, ['log', '--no-show-signature', '--first-parent', '--merges', '-z', '--format=%H%x1f%s', ref, '--']).split('\0').filter(Boolean).map((r) => r.split('\x1f'));
  const hit = rows.find(([, subject]) => subject.startsWith(prefix));
  if (!hit) throw new Error(`no merge commit "${prefix}..." on the first-parent history of ${ref}`);
  return { sha: hit[0], subject: hit[1] };
};

const ticketOf = (subject) => /(?:^|[\s/])t\/([A-Za-z0-9][A-Za-z0-9._-]*)\s*$/.exec(subject)?.[1];
const reviewPath = (ticket) => `accord/tickets/${ticket}/review.md`;

/** The ticket's own review record at the merged branch's tip (the text a replay must never show a reviewer). */
export function reviewText(repo, spec) {
  try { return git(repo, ['show', `${spec.merge}^2:${reviewPath(spec.ticket)}`]); } catch (e) { throw new Error(`${reviewPath(spec.ticket)} is not at the tip of pull request #${spec.pr}: ${why(e)}`, { cause: e }); }
}

// The commit the branch grew from: the parent of the oldest commit on the branch's first-parent line that main (M^1) does not hold. A branch that merged main in later has a newer merge-base,
// and the rounds reviewed before that merge would then differ from the base by main's own changes in reverse; the fork point does not.
function forkPoint(repo, merge) {
  const line = git(repo, ['rev-list', '--first-parent', `${merge}^1..${merge}^2`]).split('\n').filter(Boolean);
  if (!line.length) throw new Error(`pull request merge ${merge} brought no commit of its own`);
  const oldest = line[line.length - 1];
  return git(repo, ['rev-parse', `${oldest}^1`]).trim();
}

// Where a review record that was written in one commit still shows its rounds: each finding of v2 says `fixed in <sha>`. A round that fixed something was reviewed at the parent of its earliest fix; a round with no fix
// (deferrals only, or no findings) was reviewed at the code the last fixing round left. `order` maps each commit of the branch (oldest first) to its index.
function headsByFixes(repo, text, order, tip) {
  const blocks = text.split(/^(?=## Round \d+[ \t]*\r?$)/m).map((b) => ({ k: Number(/^## Round (\d+)/.exec(b)?.[1]), body: b })).filter((b) => Number.isInteger(b.k));
  const resolve = (tok) => {
    try {
      const sha = git(repo, ['rev-parse', '--verify', '--quiet', `${tok}^{commit}`]).trim();
      return order.has(sha) ? sha : undefined;
    } catch { return undefined; }
  };
  const rounds = [];
  let lastFix;
  let any = false;
  for (const { k, body } of blocks) {
    const toks = [...body.matchAll(/fixed in ((?:[0-9a-f]{7,40})(?:(?:,|\s+and)\s+[0-9a-f]{7,40})*)/gi)].flatMap((m) => m[1].match(/[0-9a-f]{7,40}/gi) ?? []);
    const fixes = [...new Set(toks.map(resolve).filter(Boolean))].sort((a, b) => order.get(a) - order.get(b));
    let head;
    if (fixes.length) {
      any = true;
      head = git(repo, ['rev-parse', `${fixes[0]}^1`]).trim();
      lastFix = fixes[fixes.length - 1];
    } else head = lastFix ?? tip;
    rounds.push({ k, head });
  }
  return any ? rounds : undefined;
}

/**
 * Where each review round of pull request `pr` stood, from git alone: `{ pr, merge, base, ticket, method, rounds: [{ k, head }] }`.
 * `merge` is the merge commit found by its subject on the first-parent history of `ref` (default origin/main); `ticket` comes from the `t/<id>` branch in the subject; `base` is where the branch grew from.
 * `method: 'heading'`: for each `## Round <k>` heading of the ticket's review.md the head is the parent of the first commit of the branch that adds that heading line (the commit the round reviewed).
 * A record written in one commit gives the same head for several rounds; then, when its findings say `fixed in <sha>`, `method: 'fixed-in'` takes each round's head from its fix commits (headsByFixes).
 */
export function roundHeads(repo, pr, ref = defaultRef(repo)) {
  const found = mergeOf(repo, pr, ref);
  const ticket = ticketOf(found.subject);
  if (!ticket || !SAFE_ID.test(ticket)) throw new Error(`the merge subject "${found.subject}" names no t/<ticket> branch`);
  const merge = found.sha;
  const spec = { pr, merge, base: forkPoint(repo, merge), ticket, method: 'heading', rounds: [] };
  const file = reviewPath(ticket);
  const text = reviewText(repo, spec);
  const ks = [...new Set([...text.matchAll(/^## Round (\d+)[ \t]*\r?$/gm)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  if (!ks.length) throw new Error(`${file} of pull request #${pr} holds no "## Round <k>" heading`);
  for (const k of ks) {
    const heading = `## Round ${k}`;
    const candidates = git(repo, ['log', '--no-show-signature', '--reverse', '--format=%H', `-S${heading}`, `${spec.base}..${merge}^2`, '--', file]).split('\n').filter(Boolean);
    let head;
    for (const c of candidates) {
      const patch = git(repo, ['show', '--no-show-signature', '--format=', '--no-color', c, '--', file]).split('\n').map((l) => l.replace(/\r$/, ''));
      if (patch.includes(`+${heading}`)) { head = git(repo, ['rev-parse', `${c}^1`]).trim(); break; }
    }
    if (!head) throw new Error(`"${heading}" is added by no commit of the branch of pull request #${pr}`);
    spec.rounds.push({ k, head });
  }
  const order = new Map(git(repo, ['rev-list', '--reverse', '--topo-order', `${spec.base}..${merge}^2`]).split('\n').filter(Boolean).map((sha, i) => [sha, i]));
  order.set(spec.base, -1);
  const index = (sha) => order.get(sha) ?? -2;
  const rising = spec.rounds.every((r, i) => i === 0 || index(r.head) > index(spec.rounds[i - 1].head));
  if (!rising) {
    const byFixes = headsByFixes(repo, text, order, git(repo, ['rev-parse', `${merge}^2`]).trim());
    if (byFixes && byFixes.every((r, i) => index(r.head) > -2 && (i === 0 || index(r.head) >= index(byFixes[i - 1].head)))) {
      spec.method = 'fixed-in';
      spec.rounds = byFixes;
    }
  }
  return spec;
}

/** The ticket file at the tip of the merged branch: what the change is for (the replay's description is made from it). */
export function ticketText(repo, spec) {
  try { return git(repo, ['show', `${spec.merge}^2:accord/tickets/${spec.ticket}.md`]); } catch (e) { throw new Error(`accord/tickets/${spec.ticket}.md is not at the tip of pull request #${spec.pr}: ${why(e)}`, { cause: e }); }
}

/** Every merged ticket pull request with its `## Round` count: `[{ pr, ticket, rounds, lines? }]`, most rounds first. `lines` (changed lines of the pull request) only for three rounds or more. */
export function listCandidates(repo, ref = defaultRef(repo)) {
  const rows = git(repo, ['log', '--no-show-signature', '--first-parent', '--merges', '-z', '--format=%H%x1f%s', ref, '--']).split('\0').filter(Boolean).map((r) => r.split('\x1f'));
  const out = [];
  for (const [sha, subject] of rows) {
    const pr = /^Merge pull request #(\d+) /.exec(subject)?.[1];
    const ticket = ticketOf(subject);
    if (!pr || !ticket || !SAFE_ID.test(ticket)) continue;
    let text;
    try { text = git(repo, ['show', `${sha}^2:${reviewPath(ticket)}`]); } catch { continue; }
    const rounds = new Set([...text.matchAll(/^## Round (\d+)[ \t]*\r?$/gm)].map((m) => m[1])).size;
    if (!rounds) continue;
    let lines;
    if (rounds >= 3) {
      lines = 0;
      for (const l of git(repo, ['diff', '--numstat', '-z', '--no-renames', `${sha}^1...${sha}^2`, '--']).split('\0')) {
        const m = /^(\d+|-)\t(\d+|-)\t/.exec(l);
        if (m) lines += (m[1] === '-' ? 0 : Number(m[1])) + (m[2] === '-' ? 0 : Number(m[2]));
      }
    }
    out.push({ pr: Number(pr), ticket, rounds, ...(lines === undefined ? {} : { lines }), merge: sha });
  }
  return out.sort((a, b) => b.rounds - a.rounds || a.pr - b.pr);
}

/** The files that differ between two commits of a repository (sorted, `/` paths). */
export function changedBetween(dir, from, to) {
  return git(dir, ['diff', '--name-only', '-z', '--no-renames', from, to, '--']).split('\0').filter(Boolean).sort();
}

/** The texts of `texts` that any of `files` holds (the order of `texts` kept); a missing file holds none. An empty text is refused, it would match everything. */
export function leakInFiles(files, texts) {
  for (const t of texts) if (typeof t !== 'string' || t === '') throw new Error('leakInFiles: a text is empty');
  const found = new Set();
  const needles = texts.map((t) => Buffer.from(t, 'utf8'));
  for (const f of files) {
    let blob;
    try { blob = fs.readFileSync(f); } catch { continue; }
    needles.forEach((n, i) => { if (blob.includes(n)) found.add(i); });
  }
  return texts.filter((_, i) => found.has(i));
}

// `git ls-tree -r -z` entries of a commit: [{ mode, type, sha, path }].
function treeOf(repo, sha) {
  return git(repo, ['ls-tree', '-r', '-z', sha]).split('\0').filter(Boolean).map((e) => {
    const tab = e.indexOf('\t');
    const [mode, type, id] = e.slice(0, tab).split(' ');
    return { mode, type, sha: id, path: e.slice(tab + 1) };
  });
}

/**
 * Build the replay repository of `spec` (what roundHeads returned) in the new or empty folder `dir`: a commit for the base and one for each round head, in order, each with the previous as its parent.
 * Every tree is the original tree without `accord/tickets/<id>.md` and `accord/tickets/<id>/`, with the `accord:` pin of `accord/config.yml` set to `version`. The commit messages say nothing of the original.
 * `main` stands at the base (so the conventions a package prints are those of the pull request's start), `replay-r<k>` at each round's head, the folder's files at the base. Self-contained: the original objects are
 * borrowed through an alternate only while the commits are made, then packed in and the alternate removed. Returns `{ dir, base, rounds: [{ k, original, head }], map }`, `map` original sha to replay sha.
 */
export function buildReplayRepo(repo, spec, dir, version) {
  if (!SAFE_ID.test(spec?.ticket ?? '')) throw new Error(`ticket ${JSON.stringify(spec?.ticket)} is not an id`);
  if (!HEX40.test(spec.base ?? '') || !(spec.rounds ?? []).every((r) => HEX40.test(r.head ?? ''))) throw new Error('the spec holds a sha that is not 40 hex characters');
  if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error(`the pin version is not x.y.z: ${JSON.stringify(version)}`);
  const target = norm(dir);
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) throw new Error(`${target} is not empty`);
  const own = `accord/tickets/${spec.ticket}.md`;
  const ownDir = `accord/tickets/${spec.ticket}/`;
  const objects = norm(git(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']).trim());
  fs.mkdirSync(target, { recursive: true });
  const made = fs.readdirSync(target).length === 0;
  try {
    git(target, ['init', '-q', '-b', 'main']);
    git(target, ['config', 'core.longpaths', 'true']);
    fs.mkdirSync(path.join(target, '.git', 'objects', 'info'), { recursive: true });
    fs.writeFileSync(path.join(target, '.git', 'objects', 'info', 'alternates'), objects + '\n');
    fs.appendFileSync(path.join(target, '.git', 'info', 'exclude'), '.accord-reports/\n');
    const index = path.join(target, '.git', 'bench-index');
    const map = {};
    const steps = [{ k: 0, original: spec.base, label: 'base' }, ...spec.rounds.map((r) => ({ k: r.k, original: r.head, label: `round ${r.k} head` }))];
    let parent;
    for (const step of steps) {
      if (map[step.original]) continue;
      const lines = [];
      let sawConfig = false;
      for (const e of treeOf(repo, step.original)) {
        if (e.path === own || e.path.startsWith(ownDir)) continue;
        let sha = e.sha;
        if (e.path === 'accord/config.yml' && e.type === 'blob') {
          sawConfig = true;
          const text = git(repo, ['cat-file', 'blob', e.sha], { encoding: 'buffer' }).toString('utf8');
          sha = git(target, ['hash-object', '-w', '--stdin'], { input: setPin(text, version) }).trim();
        }
        lines.push(`${e.mode} ${sha}\t${e.path}\0`);
      }
      if (!sawConfig) {
        const sha = git(target, ['hash-object', '-w', '--stdin'], { input: `accord: "${version}"\n` }).trim();
        lines.push(`100644 ${sha}\taccord/config.yml\0`);
      }
      fs.rmSync(index, { force: true });
      const env = { ...process.env, GIT_INDEX_FILE: index };
      git(target, ['update-index', '--add', '-z', '--index-info'], { input: lines.join(''), env });
      const tree = git(target, ['write-tree'], { env }).trim();
      const sha = git(target, [...IDENT, 'commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', `replay pr${spec.pr} ${step.label}`]).trim();
      map[step.original] = sha;
      parent = sha;
    }
    fs.rmSync(index, { force: true });
    const base = map[spec.base];
    git(target, ['update-ref', 'refs/heads/main', base]);
    for (const r of spec.rounds) git(target, ['update-ref', `refs/heads/replay-r${r.k}`, map[r.head]]);
    // Pack every object the new commits reach (the borrowed ones too: no -l), then drop the alternate.
    git(target, ['repack', '-a', '-d', '-q']);
    fs.rmSync(path.join(target, '.git', 'objects', 'info', 'alternates'), { force: true });
    git(target, ['fsck', '--no-dangling', '--connectivity-only']);
    git(target, ['checkout', '-q', '-f', 'main']);
    return { dir: target, base, rounds: spec.rounds.map((r) => ({ k: r.k, original: r.head, head: map[r.head] })), map };
  } catch (e) {
    if (made) fs.rmSync(target, { recursive: true, force: true, maxRetries: 5 });
    throw e;
  }
}
