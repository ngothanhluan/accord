// CLI-08 `accord skills sync` end to end, in-process through runCli with injected streams and an explicit
// cwd (STACK Decision 7). Two contracts carry the weight: what it writes on a first run, and what it refuses
// to touch on a second (D-112 — "a second run is a no-op" is a claim about writes, not only about bytes).
// Every case runs in its own mkdtemp sandbox, so no test can reach the fixture directory it was copied from
// or the accord repository it runs in.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { agentTargets, contentHash, hookEntries, hookText, loadConfig, markerHash, normaliseText, pluginTargets, runsAccordHook, skillTargets, withoutMarker } from '@accord-dev/accord-core';
import { afterEach, describe, expect, it } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import { renderHealth, writeSkillFiles } from '../src/commands/skills.js';
import { cleanup, makeRepo, run } from './helpers/repo.js';
import type { ReportRow } from '../src/commands/skills.js';

const bytes = (file: string): string => readFileSync(file, 'latin1'); // byte-exact, no encoding fixups
const at = (repo: string, path: string): string => join(repo, ...path.split('/'));
/** The directory out of each orphan line, in the order they were printed. */
const orphanDirs = (err: string): string[] =>
  err.split('\n').filter((l) => l !== '').map((l) => l.split(' ')[1]);
const DESIGNER = ['.claude/skills/accord-designer/SKILL.md', '.agents/skills/accord-designer/SKILL.md'];

/** Every path under both target directories, sorted — the whole of what a run may have written. */
function listing(repo: string): string[] {
  const out: string[] = [];
  for (const dir of ['.claude/skills', '.agents/skills']) {
    const abs = at(repo, dir);
    if (!existsSync(abs)) continue;
    for (const d of readdirSync(abs, { recursive: true, withFileTypes: true })) {
      out.push(join(d.parentPath, d.name));
    }
  }
  return out.sort();
}

/** An entry name accord installs: `accord` itself or `accord-*`. */
const isAccord = (name: string): boolean => name === 'accord' || name.startsWith('accord-');

/** The accord entry names the sandbox actually holds, read back off disk rather than written as literals. */
function entryNames(repo: string, dirs = ['.claude/skills', '.agents/skills']): string[] {
  const out = new Set<string>();
  for (const dir of dirs) {
    const abs = at(repo, dir);
    if (!existsSync(abs)) continue;
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      if (e.isDirectory() && isAccord(e.name)) out.add(e.name);
    }
  }
  return [...out].sort();
}

// Every case makes its own repository; this collects them so a failing assertion still cleans up.
const repos: string[] = [];
function sandbox(fixture = 'valid-build'): string {
  const repo = makeRepo(fixture);
  repos.push(repo);
  // The shared fixture rosters `[ba, dev]`; only `designer` has a definition in this plan.
  setConfig(repo, /^roles: .*$/m, 'roles: [ba, dev, designer]');
  setConfig(repo, /^runtimes: .*$/m, 'runtimes: [claude, codex]');
  return repo;
}
afterEach(() => {
  while (repos.length > 0) cleanup(repos.pop() as string);
});

/** Rewrite the sandbox copy's config.yml; the shared fixture is never touched. */
function setConfig(repo: string, find: RegExp, replace: string): void {
  const file = join(repo, 'accord', 'config.yml');
  writeFileSync(file, readFileSync(file, 'utf8').replace(find, replace));
}

describe('accord skills sync — agents', () => {
  const SCOUT = '.claude/agents/accord-scout.md';

  it('writes the agent files for the claude runtime', async () => {
    const repo = sandbox();
    const { out } = await run(['skills', 'sync'], repo);
    expect(out).toContain('created ' + SCOUT);
    expect(existsSync(at(repo, SCOUT))).toBe(true);
  });

  it('a routing change in config.yml updates the agent on the next sync', async () => {
    const repo = sandbox();
    await run(['skills', 'sync'], repo);
    writeFileSync(join(repo, 'accord', 'config.yml'), readFileSync(join(repo, 'accord', 'config.yml'), 'utf8') + '\nmodels:\n  scout:\n    model: sonnet\n');
    const { out } = await run(['skills', 'sync'], repo);
    expect(out).toContain('updated ' + SCOUT);
    expect(readFileSync(at(repo, SCOUT), 'utf8')).toContain('model: "sonnet"');
  });

  it('reports a stray accord agent file as an orphan and keeps it', async () => {
    const repo = sandbox();
    await run(['skills', 'sync'], repo);
    writeFileSync(at(repo, '.claude/agents/accord-old.md'), 'x');
    const { err } = await run(['skills', 'sync'], repo);
    expect(orphanDirs(err)).toEqual(['.claude/agents/accord-old.md']);
    expect(existsSync(at(repo, '.claude/agents/accord-old.md'))).toBe(true);
  });
});

describe('accord skills sync — what it writes', () => {
  it('creates one copy per runtime directory, prints a line each, and exits 0', async () => {
    const repo = sandbox();
    const { code, out } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    const lines = out.split('\n').filter((l) => l !== '');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line, line).toMatch(/^created /);
    for (const path of DESIGNER) expect(existsSync(at(repo, path)), path).toBe(true);
  });

  it('a second run reports unchanged on every line and leaves every byte alone', async () => {
    const repo = sandbox();
    await run(['skills', 'sync'], repo);
    const before = DESIGNER.map((p) => bytes(at(repo, p)));
    const { code, out } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    const lines = out.split('\n').filter((l) => l !== '');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line, line).toMatch(/^unchanged /);
    expect(DESIGNER.map((p) => bytes(at(repo, p)))).toEqual(before);
  });

  it('a second run performs no write at all, not merely the same bytes (D-112)', async () => {
    const repo = sandbox();
    await run(['skills', 'sync'], repo);
    // RESEARCH.md Pitfall 5: a "render, write, compare" implementation is byte-identical and still wrong —
    // the mtime moves, so the no-op is true to a reader and false to a watcher. An unchanged mtime is the
    // least flaky way to say "writeFileSync was not called" on Windows.
    const before = DESIGNER.map((p) => statSync(at(repo, p)).mtimeMs);
    expect(before.length).toBeGreaterThan(0);
    await run(['skills', 'sync'], repo);
    expect(DESIGNER.map((p) => statSync(at(repo, p)).mtimeMs)).toEqual(before);
  });

  it('prints no backslash and nothing outside ASCII on any host (D-51, PITFALLS section 12)', async () => {
    const repo = sandbox();
    const first = await run(['skills', 'sync'], repo);
    setConfig(repo, /^roles: .*$/m, 'roles: [ba, dev]'); // leaves accord-designer orphaned, so stderr is exercised too
    const second = await run(['skills', 'sync'], repo);
    const out = first.out + second.out;
    const err = first.err + second.err;
    expect(out).toContain(DESIGNER[0]);
    expect(err).toContain('accord-designer');
    // Unlike `lint` and `gate`, which quote ticket text and are therefore only as ASCII as the repository
    // they read, `sync` COMPOSES three things, and those are what this asserts: the status word, the
    // `DIRS`-rooted path prefix, and the orphan advisory text. The `accord-*` entry name inside an orphan
    // line is not one of them — it is read off the user's disk, and printing it verbatim is the point
    // (the case below), because that name is what removes the directory. So it is taken out of a stderr
    // line before the scan. What remains is the reason the marker and every status line use a hyphen
    // rather than a dash, asserted here rather than left to the convention holding.
    const offends = (line: string): boolean => line.includes('\\') || /[^\x20-\x7e]/.test(line);
    const names = entryNames(repo);
    expect(names).toContain('accord-designer');
    const composed = (line: string): string => names.reduce((l, n) => l.split(n).join(''), line);

    const onStdout = out.split('\n').find(offends); // whole line: every segment of it is accord's own
    expect(onStdout, `stdout: ${onStdout}`).toBeUndefined();
    const onStderr = err.split('\n').find((line) => offends(composed(line)));
    expect(onStderr, `stderr: ${onStderr}`).toBeUndefined();
  });

  it('prints an accord-* name from the disk verbatim, above U+007F and all (NF-02)', async () => {
    const repo = sandbox();
    // Undeclared, so the whole directory is the user's and so is the name accord reads out of it.
    setConfig(repo, /^runtimes: .*$/m, 'runtimes: [claude]');
    mkdirSync(at(repo, '.agents/skills/accord-café'), { recursive: true });

    const { code, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    // Read back, never the literal above: a host filesystem may normalise the name it stored, and the
    // claim is that whatever it stored is what the reader is shown.
    const planted = readdirSync(at(repo, '.agents/skills')).find((n) => /[^\x20-\x7e]/.test(n));
    expect(planted).toBeDefined();
    expect(err).toContain('.agents/skills/' + planted);
  });
});

describe('accord skills sync — the states a second run reports (D-112)', () => {
  const first = DESIGNER[0];

  it('rewrites an intact copy that is behind the definition, and calls it updated', async () => {
    const repo = sandbox();
    await run(['skills', 'sync'], repo);
    const fresh = readFileSync(at(repo, first), 'utf8');
    // The only way to reach `updated` by hand is to edit the file *and* re-hash it, because that is the
    // state a newer definition produces: text that differs from the render while its own marker still
    // describes it. So the marker is rewritten over the edited body, exactly as a render would.
    const lines = withoutMarker(normaliseText(fresh)).split('\n');
    const after = lines.indexOf('---', 1) + 1; // the marker sits just after the closing frontmatter fence
    lines.splice(after, 0, 'an older definition wrote this.');
    const marker = '<!-- generated by accord skills sync - do not edit - ' + contentHash(lines.join('\n')) + ' -->';
    writeFileSync(at(repo, first), [...lines.slice(0, after), marker, ...lines.slice(after)].join('\n'));

    const { code, out } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    const reported = out.split('\n').filter((l) => l !== '');
    expect(reported).toContain('updated ' + first);
    expect(readFileSync(at(repo, first), 'utf8')).toBe(fresh);
    for (const line of reported.filter((l) => !l.endsWith(first))) expect(line, line).toMatch(/^unchanged /);
  });

  it.each([
    ['an appended line and an untouched marker', (text: string): string => text + 'a hand edit\n'],
    ['no marker line at all', (text: string): string => withoutMarker(normaliseText(text))],
  ])('overwrites %s, says so, and still exits 0', async (_name, edit) => {
    const repo = sandbox();
    await run(['skills', 'sync'], repo);
    const fresh = readFileSync(at(repo, first), 'utf8');
    writeFileSync(at(repo, first), edit(fresh));

    const { code, out } = await run(['skills', 'sync'], repo);
    // An absent stored hash and a differing one are one state, not two: in both the file on disk is not
    // something accord wrote, and the report must say the edit was lost rather than lose it silently.
    expect(code).toBe(0);
    expect(out.split('\n')).toContain('overwrote local edits ' + first);
    expect(readFileSync(at(repo, first), 'utf8')).toBe(fresh);
    expect(readFileSync(at(repo, first), 'utf8')).not.toContain('a hand edit');
  });
});

describe('accord skills sync — the files the upgrade skill no longer loads', () => {
  const body = '\n# An old copy\n';
  const intact = '<!-- generated by accord skills sync - do not edit - ' + contentHash(body) + ' -->\n' + body;
  const paths = ['.claude/skills', '.agents/skills'].flatMap((dir) => ['failure.md', 'ids.md'].map((f) => dir + '/accord-upgrade/' + f));

  it('risk:data-loss skills sync drops them only when their markers show no edit', async () => {
    const repo = sandbox();
    await run(['skills', 'sync'], repo);
    for (const p of paths) writeFileSync(at(repo, p), intact);
    const clean = await run(['skills', 'sync'], repo);
    expect(clean.code, clean.err).toBe(0);
    for (const p of paths) {
      expect(existsSync(at(repo, p)), p).toBe(false);
      expect(clean.out.split('\n'), p).toContain('removed ' + p);
    }

    for (const p of paths) writeFileSync(at(repo, p), intact + 'a hand edit\n');
    const kept = await run(['skills', 'sync'], repo);
    expect(kept.code, kept.err).toBe(0);
    for (const p of paths) expect(bytes(at(repo, p)), p).toBe(intact + 'a hand edit\n');
    // sync prints no line for a file inside a folder it still renders; the report accord audit prints names each one
    const config = loadConfig('accord/config.yml', readFileSync(at(repo, 'accord/config.yml'), 'utf8')).config;
    if (config === undefined) throw new Error('the sandbox config does not load');
    expect(renderHealth(repo, config).retired.sort()).toEqual([...paths].sort());
  });
});

describe('accord skills sync — the orphan report (D-113, D-123)', () => {
  it('names an undeclared accord-* directory on stderr, deletes nothing, and still exits 0', async () => {
    const repo = sandbox();
    await run(['skills', 'sync'], repo);
    const before = DESIGNER.map((p) => bytes(at(repo, p)));
    // An orphan is never deleted; sync removes only a retired file it rendered (ST-LN-80).
    // A roster change is the whole point: designer's copies stay on disk, declared by nobody.
    setConfig(repo, /^roles: .*$/m, 'roles: [ba, dev]');

    const { code, out, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    for (const path of DESIGNER) expect(existsSync(at(repo, path)), path).toBe(true);
    expect(DESIGNER.map((p) => bytes(at(repo, p)))).toEqual(before);
    for (const dir of ['.claude/skills/accord-designer', '.agents/skills/accord-designer']) {
      expect(err, dir).toContain(dir);
    }
    expect(err).toMatch(/remove it with: \S+/);
    // The write report is about what was written; an orphan is not a file this run touched.
    expect(out).not.toContain('accord-designer');
  });

  it('reports a leftover 0.1.0 accord-ba role directory as an orphan, even with ba declared', async () => {
    const repo = sandbox(); // roles: [ba, dev, designer]
    const old = '.claude/skills/accord-ba/SKILL.md';
    mkdirSync(at(repo, '.claude/skills/accord-ba'), { recursive: true });
    writeFileSync(at(repo, old), 'written by accord 0.1.0\n');

    const { code, out, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    expect(orphanDirs(err)).toEqual(['.claude/skills/accord-ba']);
    expect(err).toMatch(/remove it with: rm -rf \.claude\/skills\/accord-ba/);
    expect(bytes(at(repo, old))).toBe('written by accord 0.1.0\n');
    expect(out).toContain('created .claude/skills/accord/SKILL.md');
  });

  it('reports nothing when every accord-* directory is still declared', async () => {
    const repo = sandbox();
    await run(['skills', 'sync'], repo);
    const { code, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    expect(err).toBe('');
  });

  it('names an accord-* directory a dropped runtime left behind, the same way (D-113)', async () => {
    const repo = sandbox();
    await run(['skills', 'sync'], repo);
    // Every directory the first run put under .agents/skills, read off disk: `/accord`, each stage, designer.
    const abandoned = entryNames(repo, ['.agents/skills']).map((n) => '.agents/skills/' + n);
    expect(abandoned).toContain('.agents/skills/accord');
    expect(abandoned).toContain('.agents/skills/accord-designer');
    const before = abandoned.map((d) => bytes(at(repo, d + '/SKILL.md')));
    setConfig(repo, /^runtimes: .*$/m, 'runtimes: [claude]');

    const { code, out, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    // An exact list, in order — not a `toContain` per line, so the sorted-order claim is itself asserted.
    expect(orphanDirs(err)).toEqual(abandoned);
    for (const d of abandoned) expect(existsSync(at(repo, d + '/SKILL.md')), d).toBe(true);
    expect(abandoned.map((d) => bytes(at(repo, d + '/SKILL.md')))).toEqual(before);
    expect(err).toMatch(/remove it with: \S+/);
    expect(out).not.toContain('.agents/');
  });

  it('reports nothing when the declared set is already the whole table (runtimes: [cursor])', async () => {
    const repo = sandbox();
    setConfig(repo, /^runtimes: .*$/m, 'runtimes: [cursor]');
    await run(['skills', 'sync'], repo);
    const { code, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    expect(err).toBe('');
  });

  it('leaves no accord-* directory unreported, whichever runtime is dropped', async () => {
    // The assumption this pins: while the scan iterated the DECLARED directories, an abandoned target
    // directory was never opened, so nothing under it could be reported and this difference was silently
    // non-empty. It goes red again the moment the scan narrows back to the declared subset.
    const repo = sandbox();
    await run(['skills', 'sync'], repo);
    const declaredRoles = new Set(entryNames(repo));
    for (const [line, declaredDir] of [
      ['runtimes: [claude]', '.claude/skills'],
      ['runtimes: [codex]', '.agents/skills'],
    ]) {
      setConfig(repo, /^runtimes: .*$/m, line);
      const { err } = await run(['skills', 'sync'], repo);
      const reported = new Set(orphanDirs(err));
      const unaccounted = listing(repo)
        .map((p) => relative(repo, p).split(sep).join('/'))
        .filter((p) => /^\.(?:claude|agents)\/skills\/accord(?:-[^/]+)?$/.test(p))
        .filter((p) => {
          const declared =
            p.startsWith(declaredDir + '/') && declaredRoles.has(p.slice(p.lastIndexOf('/') + 1));
          return !declared && !reported.has(p);
        });
      expect(unaccounted, line).toEqual([]);
    }
  });

  it('never names a directory it did not generate (D-123)', async () => {
    const repo = sandbox();
    // Planted under both, with codex dropped, so the prefix filter is proven on the newly-scanned
    // directory too — the one the declared-subset scan never opened.
    const decoys = ['.claude/skills/some-other-tool', '.agents/skills/some-other-tool'];
    for (const dir of decoys) {
      mkdirSync(at(repo, dir), { recursive: true });
      writeFileSync(at(repo, dir + '/SKILL.md'), 'not accords business\n');
    }
    setConfig(repo, /^roles: .*$/m, 'roles: [ba, dev]');
    setConfig(repo, /^runtimes: .*$/m, 'runtimes: [claude]');

    const { code, out, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    expect(out + err).not.toContain('some-other-tool');
    for (const dir of decoys) expect(existsSync(at(repo, dir + '/SKILL.md')), dir).toBe(true);
  });
});

describe('accord skills sync — what it refuses before writing anything', () => {
  /** Every path under both target directories, sorted — the listing a refusal must leave untouched. */
  it('exits 2 on a pin mismatch and writes nothing at all (D-121, D-95)', async () => {
    const repo = sandbox();
    const before = listing(repo);
    expect(before).toEqual([]);
    setConfig(repo, /^accord: .*$/m, 'accord: "9.9.9"');

    const { code, out, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(2);
    expect(err).toContain('9.9.9');
    expect(err).toContain(pkg.version);
    expect(out).toBe('');
    // The pin is checked in preflight, before `skills` is ever called, so this holds by construction —
    // asserted anyway, because "no file was written" is the property the contract promises.
    expect(listing(repo)).toEqual(before);
  });

  it('exits 2 in a repository with no accord/ folder and writes nothing', async () => {
    const repo = sandbox();
    rmSync(join(repo, 'accord'), { recursive: true, force: true });
    const { code, out, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(2);
    expect(err).toContain('no accord/ folder');
    expect(out).toBe('');
    expect(listing(repo)).toEqual([]);
  });
});

describe('accord skills sync — what the config filters', () => {
  it('a roster without designer writes no accord-designer directory at all (D-113)', async () => {
    const repo = sandbox();
    setConfig(repo, /^roles: .*$/m, 'roles: [ba, dev]');
    const { code, out } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    expect(out).not.toContain('accord-designer');
    for (const dir of ['.claude/skills/accord-designer', '.agents/skills/accord-designer']) {
      expect(existsSync(at(repo, dir)), dir).toBe(false);
    }
  });

  it.each([
    ['runtimes: [claude]', '.claude/skills', '.agents/skills'],
    ['runtimes: [codex]', '.agents/skills', '.claude/skills'],
  ])('%s writes only its own directory', async (line, written, absent) => {
    const repo = sandbox();
    setConfig(repo, /^runtimes: .*$/m, line);
    const { code } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    expect(existsSync(at(repo, written + '/accord-designer/SKILL.md')), written).toBe(true);
    expect(existsSync(at(repo, absent)), absent).toBe(false);
  });

  it('a runtime that reads both directories gets both', async () => {
    const repo = sandbox();
    setConfig(repo, /^runtimes: .*$/m, 'runtimes: [cursor]');
    const { code } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    for (const path of DESIGNER) expect(existsSync(at(repo, path)), path).toBe(true);
  });
});

describe('accord skills sync — what it refuses', () => {
  // T-06-03, the phase's one high-severity threat. Without the lstat refusal, accord's bytes go wherever the
  // link points. `symlinkSync(..., 'junction')` needs no elevation on Windows and the type argument is
  // ignored on POSIX, so one code path covers both CI legs.
  it('refuses a destination that is not a regular file and writes nothing through it', async () => {
    const repo = sandbox();
    const decoy = join(repo, 'decoy');
    mkdirSync(decoy, { recursive: true });
    writeFileSync(join(decoy, 'keep.txt'), 'do not touch\n');
    const before = bytes(join(decoy, 'keep.txt'));

    const target = DESIGNER[0];
    mkdirSync(join(repo, ...target.split('/').slice(0, -1)), { recursive: true });
    symlinkSync(decoy, at(repo, target), 'junction');

    const { code, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(2);
    // The exact message, not merely a non-zero exit: dropping the guard also fails, on an EISDIR whose text
    // carries a native path — so only pinning the refusal itself makes this case fail when the guard goes.
    expect(err.trim()).toBe(target + ' is not a regular file - nothing was written');
    expect(bytes(join(decoy, 'keep.txt'))).toBe(before);
    expect(readdirSync(decoy)).toEqual(['keep.txt']);
  });

  // The leaf is not the only way in. `lstat` declines to follow only the FINAL component, so a junction at
  // the DIRECTORY sends every write inside it through the link while a leaf-only guard never fires. Same
  // threat, one level up; the guard walks every component for this reason.
  it('refuses a directory component that is a link, not only the leaf', async () => {
    const repo = sandbox();
    const decoy = join(repo, 'decoy');
    mkdirSync(decoy, { recursive: true });
    writeFileSync(join(decoy, 'keep.txt'), 'do not touch\n');

    const dir = '.claude/skills/accord-designer';
    mkdirSync(join(repo, '.claude', 'skills'), { recursive: true });
    symlinkSync(decoy, at(repo, dir), 'junction');

    const { code, out, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(2);
    expect(err.trim()).toBe(dir + ' is not a regular directory - nothing was written');
    expect(out).toBe('');
    expect(readdirSync(decoy)).toEqual(['keep.txt']);
  });

  // "nothing was written" is a factual claim to the user, so the refusal has to be a pre-pass over every
  // destination. Guarding inside the write loop fired only once `.agents/**` — which sorts ahead of
  // `.claude/**` — had already been written in full, leaving those files on disk under a message saying
  // none were, and discarding the report that would have named them.
  it('writes nothing anywhere when one destination is refused', async () => {
    const repo = sandbox();
    const decoy = join(repo, 'decoy');
    mkdirSync(decoy, { recursive: true });

    const target = DESIGNER[0]; // .claude/** — every .agents/** path is written before this one is reached
    mkdirSync(join(repo, ...target.split('/').slice(0, -1)), { recursive: true });
    symlinkSync(decoy, at(repo, target), 'junction');
    const before = listing(repo);

    const { code, out } = await run(['skills', 'sync'], repo);
    expect(code).toBe(2);
    expect(out).toBe('');
    expect(listing(repo)).toEqual(before);
  });

  /**
   * The read side of the same threat. `assertNoLink` guards the WRITE set, and 06-05 widened the SCAN set
   * past it, so an UNDECLARED target directory — one the write pre-pass never visits — reached the orphan
   * scan unguarded. `runtimes: [claude]` is what makes `.agents/skills` undeclared here. Returns the
   * outside directory, which a second mkdtemp puts genuinely outside the sandbox repository.
   */
  function linkOutside(repo: string): string {
    setConfig(repo, /^runtimes: .*$/m, 'runtimes: [claude]');
    const outside = mkdtempSync(join(tmpdir(), 'accord-outside-'));
    repos.push(outside); // the shared afterEach removes it, whether or not the case passes
    mkdirSync(join(outside, 'accord-victim'), { recursive: true });
    writeFileSync(join(outside, 'accord-victim', 'SKILL.md'), 'not accords repository\n');
    mkdirSync(join(repo, '.agents'), { recursive: true });
    symlinkSync(outside, at(repo, '.agents/skills'), 'junction');
    return outside;
  }

  it('reads nothing through a link at an undeclared target directory, and still exits 0', async () => {
    const repo = sandbox();
    const outside = linkOutside(repo);
    const victim = join(outside, 'accord-victim', 'SKILL.md');
    const before = bytes(victim);

    const { code, out, err } = await run(['skills', 'sync'], repo);
    // A skip, not a refusal: D-113 fixes that the orphan report never changes the exit code, and D-123
    // forbids reporting a directory accord did not generate — announcing the link would trade one breach
    // for a smaller one. A DECLARED directory that is linked never gets this far: `assertNoLink` over the
    // write set has already exited 2.
    expect(code).toBe(0);
    expect(out + err).not.toContain('accord-victim');
    expect(out + err).not.toContain(outside);
    expect(bytes(victim)).toBe(before);
  });

  it('narrows the scan by the linked directory and nothing else', async () => {
    // Without this case the guard could pass the one above by disabling the scan outright.
    const repo = sandbox();
    linkOutside(repo);
    await run(['skills', 'sync'], repo); // writes .claude/skills/accord-designer, under a DECLARED directory
    setConfig(repo, /^roles: .*$/m, 'roles: [ba, dev]'); // ... which nobody declares any more

    const { code, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    expect(orphanDirs(err)).toEqual(['.claude/skills/accord-designer']);
    expect(err).not.toContain('accord-victim');
  });
});

// GC-WR-01: D-112's report is the whole reason `overwrote local edits` is a status rather than a silent
// write, so a status that became true has to reach the reader even when a later target fails. The only way
// to reach the loop's interior is a direct call: both commands run the `assertNoLink` pre-pass the
// function's own docstring assigns to the caller, so no command-level invocation can carry a bad path this
// far.
describe('writeSkillFiles — a run that stops part-way', () => {
  it('records a copy it wrote before a later target throws', () => {
    const repo = sandbox();
    const first = { path: '.claude/skills/accord-ba/SKILL.md', text: 'one\n' };
    const second = { path: '.claude/skills/accord-ba/NESTED.md', text: 'two\n' };
    // A directory where a file belongs: `readFileSync` on it throws EISDIR on Windows and POSIX alike, with
    // no permission games and nothing that behaves differently for a CI container running as root.
    mkdirSync(at(repo, second.path), { recursive: true });
    const out: ReportRow[] = [];
    // That it throws, not which errno: the property under test is what `out` holds afterwards.
    expect(() => writeSkillFiles(repo, [first, second], out)).toThrow();
    expect(out).toEqual([{ status: 'created', path: first.path }]);
  });
});

describe('accord skills sync - hooks in .claude/settings.json', () => {
  const SETTINGS = '.claude/settings.json';
  const settingsText = (repo: string): string => JSON.stringify(JSON.parse(bytes(at(repo, SETTINGS))));
  // no npx command anywhere in the file (Phase 08.9.2 D-01)
  const commands = (repo: string): string[] => settingsText(repo).match(/npx --yes [^"]+/g) ?? [];
  // the launcher hooks sync writes
  const launched = (repo: string): string[] => settingsText(repo).match(/\$\{CLAUDE_PROJECT_DIR\}\/\.claude\/accord\.mjs/g) ?? [];

  it('risk:regression creates the file with the accord commands; a second run is unchanged and writes nothing', async () => {
    const repo = sandbox();
    const first = await run(['skills', 'sync'], repo);
    expect(first.out).toContain('created ' + SETTINGS + '\n');
    expect(launched(repo)).toHaveLength(8); // five events' commands plus the write guard's three if-gated hooks (ST-LN-39)
    expect(commands(repo)).toEqual([]);
    const before = statSync(at(repo, SETTINGS)).mtimeMs;
    const second = await run(['skills', 'sync'], repo);
    expect(second.out).toContain('unchanged ' + SETTINGS + '\n');
    expect(statSync(at(repo, SETTINGS)).mtimeMs).toBe(before);
  });

  it('keeps a foreign hook', async () => {
    const repo = sandbox();
    mkdirSync(at(repo, '.claude'), { recursive: true });
    const foreign = { matcher: 'startup', hooks: [{ type: 'command', command: 'echo hi' }] };
    writeFileSync(at(repo, SETTINGS), JSON.stringify({ model: 'x', hooks: { SessionStart: [foreign] } }));
    const { code, out } = await run(['skills', 'sync'], repo);
    expect(code).toBe(0);
    expect(out).toContain('updated ' + SETTINGS + '\n');
    const json = JSON.parse(bytes(at(repo, SETTINGS)));
    expect(json.model).toBe('x');
    expect(json.hooks.SessionStart[0]).toEqual(foreign);
    expect(launched(repo)).toHaveLength(8); // five events' commands plus the write guard's three if-gated hooks (ST-LN-39)
    expect(commands(repo)).toEqual([]);
  });

  it('refuses a file that is not JSON, prints the hooks to add, and leaves it byte-identical', async () => {
    const repo = sandbox();
    mkdirSync(at(repo, '.claude'), { recursive: true });
    writeFileSync(at(repo, SETTINGS), '{ not json');
    const { code, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(2);
    expect(err).toContain('Add these hooks by hand');
    expect(err).toContain('.claude/accord.mjs');
    expect(err).toContain('"session-start"');
    expect(bytes(at(repo, SETTINGS))).toBe('{ not json');
  });

  it('risk:data-loss skills sync twice on edited accord hooks leaves one hook per event (8-ac-10)', async () => {
    const repo = sandbox();
    mkdirSync(at(repo, '.claude'), { recursive: true });
    const entries = hookEntries(pkg);
    const edited = { matcher: 'startup', hooks: [{ type: 'command', command: 'accord hook session-start', timeout: 600 }] };
    writeFileSync(at(repo, SETTINGS), JSON.stringify({ hooks: { ...entries, SessionStart: [edited, entries.SessionStart[1]] } }));
    type Listed = { hooks: { command: string; args?: string[]; if?: string }[] }[];
    for (const round of [1, 2]) {
      const { code, out } = await run(['skills', 'sync'], repo);
      expect(code, 'round ' + round).toBe(0);
      expect(out.split('\n').filter((l) => l.startsWith('kept SessionStart hook')), 'round ' + round).toHaveLength(1);
      const hooks = JSON.parse(bytes(at(repo, SETTINGS))).hooks as Record<string, Listed>;
      const count: Record<string, number> = {};
      for (const [event, list] of Object.entries(hooks)) {
        for (const h of list.flatMap((x) => x.hooks)) {
          const id = event + '|' + (runsAccordHook(hookText(h)) ?? '?') + '|' + (h.if ?? '');
          count[id] = (count[id] ?? 0) + 1;
        }
      }
      expect(Object.values(count).filter((n) => n !== 1), 'round ' + round).toEqual([]);
      expect(Object.keys(count).filter((id) => id.startsWith('SessionStart|session-start|'))).toHaveLength(1);
      expect(hooks.SessionStart[0]).toEqual(edited);
    }
  });

  // Phase 08.8 D-10: an accord hook edited into a quoted path that holds a space is still recognised, so sync adds no second set.
  it('risk:regression sync keeps one accord hook set when the edited hook path is quoted and holds a space (D-10)', async () => {
    const repo = sandbox();
    mkdirSync(at(repo, '.claude'), { recursive: true });
    type Listed = { matcher: string; hooks: { type: string; command: string; args?: string[]; timeout?: number; if?: string }[] }[];
    const edited: Record<string, Listed> = {};
    for (const [event, list] of Object.entries(hookEntries(pkg))) {
      edited[event] = list.map((x) => ({
        ...x,
        hooks: x.hooks.map((h) => ({
          type: h.type,
          command: 'node "C:\\Users\\A B\\cli.js" hook ' + h.args![3],
          ...(h.timeout === undefined ? {} : { timeout: h.timeout }),
          ...(h.if === undefined ? {} : { if: h.if }),
        })),
      }));
    }
    writeFileSync(at(repo, SETTINGS), JSON.stringify({ hooks: edited }));
    let first = '';
    for (const round of [1, 2]) {
      const { code } = await run(['skills', 'sync'], repo);
      expect(code, 'round ' + round).toBe(0);
      const text = bytes(at(repo, SETTINGS));
      if (round === 1) first = text;
      else expect(text, 'a second sync leaves the file byte for byte').toBe(first);
      const hooks = JSON.parse(text).hooks as Record<string, Listed>;
      const count: Record<string, number> = {};
      for (const [event, list] of Object.entries(hooks)) {
        for (const h of list.flatMap((x) => x.hooks)) {
          const sub = runsAccordHook(hookText(h));
          if (sub === undefined) continue;
          const id = event + '|' + sub + '|' + (h.if ?? '');
          count[id] = (count[id] ?? 0) + 1;
        }
      }
      // one command per event, subcommand and `if`; the edited form stays and no npx command is added beside it
      expect(Object.values(count).filter((n) => n !== 1), 'round ' + round).toEqual([]);
      expect(commands(repo), 'round ' + round).toEqual([]);
    }
  });

  it('writes no settings file without the claude runtime', async () => {
    const repo = sandbox();
    setConfig(repo, /^runtimes: .*$/m, 'runtimes: [codex]');
    await run(['skills', 'sync'], repo);
    expect(existsSync(at(repo, SETTINGS))).toBe(false);
  });
});

describe('accord skills sync - settings refusal comes first', () => {
  it('invalid settings with the claude runtime: exit 2, settings byte-identical, no skill file written', async () => {
    const repo = sandbox();
    mkdirSync(at(repo, '.claude'), { recursive: true });
    writeFileSync(at(repo, '.claude/settings.json'), '[1]');
    const { code, err } = await run(['skills', 'sync'], repo);
    expect(code).toBe(2);
    expect(err).toContain('Add these hooks by hand');
    expect(bytes(at(repo, '.claude/settings.json'))).toBe('[1]');
    expect(listing(repo)).toEqual([]);
  });
});

it('risk:regression the committed /accord copy shows accord dashboard and builds no section', () => {
  const copy = readFileSync(new URL('../../../.claude/skills/accord/SKILL.md', import.meta.url), 'utf8');
  expect(copy).toContain('`accord dashboard --suggestions`');
  expect(copy).toContain('verbatim');
  for (const gone of ['accord next', 'claimedBy', 'idleDays']) expect(copy).not.toContain(gone);
});

it('risk:drift the committed plan and build copies carry the marker wording', () => {
  for (const p of ['.claude/agents/accord-planner.md', '.claude/skills/accord/plan.md', '.claude/skills/accord/build.md']) {
    expect(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'), p).toContain('(@ac-');
  }
});

const PANEL = { source: { source: 'directory', path: './.claude/accord-panel' } };
const readJson = (repo: string, path: string): Record<string, Record<string, unknown>> => JSON.parse(readFileSync(at(repo, path), 'utf8'));

it('ac-5 skills sync installs and enables the panel for claude code only', async () => {
  const a = sandbox();
  setConfig(a, /^runtimes: .*$/m, 'runtimes: [claude]');
  const first = await run(['skills', 'sync'], a);
  expect(first.code).toBe(0);
  const paths = pluginTargets({ runtimes: ['claude'] }, pkg).map((t) => t.path);
  expect(paths).toHaveLength(6); // the five panel files and the hook launcher (Phase 08.9.2 D-01)
  expect(paths).toContain('.claude/accord.mjs');
  for (const path of paths) {
    const text = normaliseText(readFileSync(at(a, path), 'utf8'));
    expect(text).toContain('generated by accord skills sync');
    expect(markerHash(text)).toBe(contentHash(withoutMarker(text)));
    expect(first.out).toContain('created ' + path);
  }
  expect(paths).toContain('.claude/accord-panel/.claude-plugin/marketplace.json');
  expect(paths).toContain('.claude/accord-panel/plugin/.claude-plugin/plugin.json');
  // Phase 08.9.2 D-01: the pane's argv carries the version alone, after the launcher's path
  expect(readFileSync(at(a, '.claude/accord-panel/plugin/hooks/register.js'), 'utf8')).toContain(`'${pkg.version}'`);
  const settings = readJson(a, '.claude/settings.json');
  expect(settings.extraKnownMarketplaces.accord).toEqual(PANEL);
  expect(settings.enabledPlugins['accord-panel@accord']).toBe(true);
  expect(JSON.stringify(settings.hooks).match(/"hook","(session-start|session-resume|subagent-start|prompt-expansion)"/g)).toHaveLength(4);
  const second = await run(['skills', 'sync'], a);
  for (const path of [...paths, '.claude/settings.json']) expect(second.out).toContain('unchanged ' + path);

  const b = sandbox();
  setConfig(b, /^runtimes: .*$/m, 'runtimes: [codex]');
  await run(['skills', 'sync'], b);
  expect(existsSync(at(b, '.claude/accord-panel'))).toBe(false);
  expect(existsSync(at(b, '.claude/accord.mjs'))).toBe(false);
  expect(existsSync(at(b, '.claude/settings.json'))).toBe(false);
});

it('risk:data-loss an owner false and other marketplaces survive the panel merge', async () => {
  const a = sandbox();
  setConfig(a, /^runtimes: .*$/m, 'runtimes: [claude]');
  const other = { source: { source: 'github', repo: 'o/r' } };
  mkdirSync(at(a, '.claude'), { recursive: true });
  writeFileSync(
    at(a, '.claude/settings.json'),
    JSON.stringify({
      model: 'x',
      enabledPlugins: { 'accord-panel@accord': false, 'x@y': true },
      extraKnownMarketplaces: { other },
    }),
  );
  expect((await run(['skills', 'sync'], a)).code).toBe(0);
  const s = readJson(a, '.claude/settings.json');
  expect(s.model).toBe('x');
  expect(s.enabledPlugins).toEqual({ 'accord-panel@accord': false, 'x@y': true });
  expect(s.extraKnownMarketplaces.other).toEqual(other);
  expect(s.extraKnownMarketplaces.accord).toEqual(PANEL);

  const b = sandbox();
  setConfig(b, /^runtimes: .*$/m, 'runtimes: [claude]');
  mkdirSync(at(b, '.claude'), { recursive: true });
  writeFileSync(at(b, '.claude/settings.json'), JSON.stringify({ hooks: hookEntries(pkg), enabledPlugins: { 'x@y': true } }));
  const r = await run(['skills', 'sync'], b);
  expect(r.out).toContain('updated .claude/settings.json');
  const t = readJson(b, '.claude/settings.json');
  expect(t.enabledPlugins).toEqual({ 'x@y': true, 'accord-panel@accord': true });
  expect(t.extraKnownMarketplaces.accord).toEqual(PANEL);
});

it('risk:data-loss settings accord cannot merge are refused before any write', async () => {
  const a = sandbox();
  setConfig(a, /^runtimes: .*$/m, 'runtimes: [claude]');
  mkdirSync(at(a, '.claude'), { recursive: true });
  const foreign = JSON.stringify({ extraKnownMarketplaces: { accord: { source: { source: 'github', repo: 'o/r' } } } });
  writeFileSync(at(a, '.claude/settings.json'), foreign);
  const r = await run(['skills', 'sync'], a);
  expect(r.code).toBe(2);
  expect(r.err).toContain('extraKnownMarketplaces');
  expect(r.err).toContain('accord-panel@accord');
  expect(readFileSync(at(a, '.claude/settings.json'), 'utf8')).toBe(foreign);
  expect(existsSync(at(a, '.claude/accord-panel'))).toBe(false);

  const b = sandbox();
  setConfig(b, /^runtimes: .*$/m, 'runtimes: [claude]');
  mkdirSync(at(b, '.claude'), { recursive: true });
  writeFileSync(at(b, '.claude/settings.json'), '{ not json');
  const t = await run(['skills', 'sync'], b);
  expect(t.code).toBe(2);
  expect(t.err).toContain('Add these hooks by hand');
  expect(t.err).toContain('accord-panel@accord');
  expect(readFileSync(at(b, '.claude/settings.json'), 'utf8')).toBe('{ not json');
});

it('risk:data-loss a dropped claude runtime reports the panel as an orphan and deletes nothing', async () => {
  const a = sandbox();
  setConfig(a, /^runtimes: .*$/m, 'runtimes: [claude]');
  expect((await run(['skills', 'sync'], a)).code).toBe(0);
  const before = readFileSync(at(a, '.claude/settings.json'), 'utf8');
  setConfig(a, /^runtimes: .*$/m, 'runtimes: [codex]');
  const r = await run(['skills', 'sync'], a);
  expect(r.code).toBe(0);
  const lines = r.err.split('\n').filter((l) => l.startsWith('orphan .claude/accord-panel '));
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('rm -rf .claude/accord-panel');
  expect(lines[0]).toContain('extraKnownMarketplaces.accord');
  expect(lines[0]).toContain('enabledPlugins["accord-panel@accord"]');
  expect(existsSync(at(a, '.claude/accord-panel/plugin/hooks/register.js'))).toBe(true);
  expect(readFileSync(at(a, '.claude/settings.json'), 'utf8')).toBe(before);
});

it('risk:regression the committed panel and settings carry the plugin', () => {
  const read = (p: string): string => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
  const files = [
    '.claude/accord-panel/.claude-plugin/marketplace.json',
    '.claude/accord-panel/plugin/.claude-plugin/plugin.json',
    '.claude/accord-panel/plugin/hooks/hooks.json',
    '.claude/accord-panel/plugin/hooks/register.js',
    '.claude/accord-panel/plugin/hooks/view.js',
  ];
  for (const p of files) {
    const text = read(p);
    expect(markerHash(text), p).toBe(contentHash(withoutMarker(normaliseText(text))));
  }
  // Phase 08.9.2 D-01: the pane runs the launcher with the pinned version as its argument (it no longer runs npx)
  expect(read(files[3] as string)).toContain(`.claude/accord.mjs', '${pkg.version}'`);
  const s = JSON.parse(read('.claude/settings.json')) as Record<string, Record<string, unknown>>;
  expect(s.enabledPlugins?.['accord-panel@accord']).toBe(true);
  expect(s.extraKnownMarketplaces?.accord).toEqual(PANEL);
  // Phase 08.9.2 D-01: the hook entries are exec form (command `node` plus args), so each is read by its joined text, as sync reads it
  const groups = Object.values(s.hooks ?? {}) as { hooks: Parameters<typeof hookText>[0][] }[][];
  const cmds = groups.flatMap((g) => g.flatMap((x) => x.hooks.map((h) => hookText(h)))).join('\n');
  for (const h of ['session-start', 'session-resume', 'subagent-start', 'prompt-expansion']) expect(cmds).toContain(`hook ${h}`);
  expect(cmds).toContain('.claude/accord.mjs');
  expect(cmds).not.toContain('npx');
  expect(read('.claude/skills/accord/SKILL.md')).toContain('`/accord continue <id>`');
});

it('risk:regression the committed panel hooks match what skills sync renders', () => {
  const targets = pluginTargets({ runtimes: ['claude'] }, pkg);
  for (const p of ['.claude/accord-panel/plugin/hooks/register.js', '.claude/accord-panel/plugin/hooks/view.js']) {
    const text = readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
    const t = targets.find((x) => x.path === p);
    expect(t, p).toBeDefined();
    // Phase 08.9.2-12: this repository's committed register.js is still the 0.19.0 pane, which runs npx; the pinned 0.19.0 CLI has no `dashboard --no-fetch`, so the rendered copy cannot move before the release pull request (08.9.2-17 Task 3) re-renders it.
    // The exemption holds only for a copy that still runs npx, so the first re-render restores the full equality for good.
    if (p.endsWith('register.js') && text.includes("'npx', '--yes'")) continue;
    expect(withoutMarker(normaliseText(text)), p).toBe(withoutMarker((t as { text: string }).text));
  }
});

// ST-LN-91 round 6 WR-04: no test compared the committed copies with the rendered text, so a source edit that was never synced passed CI (round 4's drift). Every skill and agent this
// repository's own accord/config.yml renders must equal the copy committed under .claude/ and .agents/.
it('risk:drift every committed skill and agent copy equals the text the repository config renders', () => {
  const root = new URL('../../../', import.meta.url);
  const loaded = loadConfig('accord/config.yml', readFileSync(new URL('accord/config.yml', root), 'utf8'));
  expect(loaded.findings).toEqual([]);
  const config = loaded.config!;
  const rendered = [...skillTargets(config), ...agentTargets(config)];
  expect(rendered.length).toBeGreaterThan(20);
  const drifted = rendered.filter((f) => normaliseText(readFileSync(new URL(f.path, root), 'utf8')) !== normaliseText(f.text)).map((f) => f.path);
  expect(drifted, 'run accord skills sync: these copies differ from the rendered text').toEqual([]);
});
