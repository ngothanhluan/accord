// Phase 13 G2 (D-07, D-13): `accord upgrade`, run as the new version, prints the notes of its own package between the pin and itself, Changes to watch first.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { pinned as pinnedConfig } from '../../../test/helpers/lane.js';
import { commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { copyClone, makeTemplate } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

// The running version and the package's changelog are test inputs; every git call stays real.
const state = vi.hoisted(() => ({ version: '0.31.0', text: undefined as string | undefined }));
vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  const mocked = { ...m.default };
  Object.defineProperty(mocked, 'version', { get: () => state.version, enumerable: true });
  return { default: mocked };
});
vi.mock('../src/changelog.js', () => ({ ownChangelog: () => state.text }));

const PIN = '0.29.1';
const NEW = '0.31.0';

const CHANGELOG = [
  '# Changelog',
  '',
  'An intro that is no entry.',
  '',
  '## Unreleased',
  '',
  '### New',
  '',
  '- UNRELEASED-NEW',
  '',
  '### Changes to watch',
  '',
  '- UNRELEASED-WATCH',
  '',
  '### Fixes',
  '',
  '- UNRELEASED-FIX',
  '',
  `## ${NEW} — 2026-12-20`,
  '',
  '### New',
  '',
  '- NEW-LINE of 0.31.0.',
  '',
  '### Changes to watch',
  '',
  '- WATCH-LINE of 0.31.0.',
  '',
  '### Fixes',
  '',
  '- FIX-LINE of 0.31.0.',
  '',
  '## 0.30.0 — 2026-12-06',
  '',
  'PROSE-LINE of 0.30.0.',
  '',
  `## ${PIN} — 2026-12-05`,
  '',
  'PINNED-LINE of the release the pin names.',
  '',
  '## 0.32.0 — 2027-01-10',
  '',
  'FUTURE-LINE of a release newer than the running one.',
  '',
].join('\n');

const clones: Clone[] = [];
let plain: Clone;
let plainOther: string;

beforeAll(() => {
  plain = makeTemplate();
  plainOther = plain.otherClone();
}, 120_000);

afterAll(() => plain.cleanupAll());

afterEach(() => {
  state.version = NEW;
  state.text = undefined;
  for (const c of clones.splice(0)) c.cleanupAll();
});

/** A clone whose origin/main pins PIN. */
function pinnedClone(): Clone {
  const c = copyClone(plain, [plainOther]);
  clones.push(c);
  const o = c.others[0]!;
  writeFiles(o, { 'accord/config.yml': pinnedConfig(PIN) });
  commitMsg(o, 'pin ' + PIN);
  gitRun(o, 'push', '-q', 'origin', 'main');
  c.git('pull', '-q', '--ff-only', 'origin', 'main');
  return c;
}

const lines = (out: string): string[] => out.split('\n');

it('risk:regression accord upgrade prints the changes line after title and the Changes to watch of the newer release before its New line (D-07)', async () => {
  const c = pinnedClone();
  state.text = CHANGELOG;
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const out = lines(r.out);
  expect(out.slice(0, 3)).toEqual([`branch: upgrade/${NEW}`, 'base: main', `title: upgrade: accord ${NEW}`]);
  const at = out.findIndex((l) => l.startsWith('changes: '));
  expect(at).toBeGreaterThan(2);
  expect(out[at]).toBe(`changes: accord ${PIN} -> ${NEW} (2 releases)`);
  expect(out.findIndex((l) => l.includes('WATCH-LINE'))).toBeGreaterThan(at);
  expect(out.findIndex((l) => l.includes('NEW-LINE'))).toBeGreaterThan(out.findIndex((l) => l.includes('WATCH-LINE')));
  expect(out.findIndex((l) => l.includes('FIX-LINE'))).toBeGreaterThan(out.findIndex((l) => l.includes('NEW-LINE')));
  expect(out).toContain('  PROSE-LINE of 0.30.0.');
  for (const l of out.slice(at + 1).filter((x) => x !== '')) expect(l.startsWith('  '), l).toBe(true);
  // the pinned release, a newer one and Unreleased are not notes of this upgrade
  for (const never of ['PINNED-LINE', 'FUTURE-LINE', 'UNRELEASED']) expect(r.out).not.toContain(never);
});

const bodyOf = (out: string): string | undefined => lines(out).find((l) => l.startsWith('body-file: '))?.slice('body-file: '.length);

it('risk:regression accord upgrade prints body-file right after title and the file holds the fixed line, the Changes to watch and the Release links (D-13)', async () => {
  const c = pinnedClone();
  state.text = CHANGELOG;
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(lines(r.out).slice(0, 4)[3]).toMatch(/^body-file: /);
  const file = bodyOf(r.out)!;
  expect(file).toContain(`accord-upgrade-${NEW}.md`);
  expect(file.includes(String.fromCharCode(92))).toBe(false);
  const body = readFileSync(file, 'utf8');
  expect(body.startsWith('Moves the version pin and regenerates the skill files.\n')).toBe(true);
  expect(body).toContain('WATCH-LINE of 0.31.0.');
  for (const never of ['NEW-LINE', 'FIX-LINE', 'PROSE-LINE', 'PINNED-LINE', 'FUTURE-LINE', 'UNRELEASED']) expect(body).not.toContain(never);
  expect(body).toContain('https://github.com/ngothanhluan/accord/releases/tag/v0.31.0');
  expect(body).toContain('https://github.com/ngothanhluan/accord/releases/tag/v0.30.0');
  expect(body).not.toContain('git+');
  expect(r.out).not.toContain('UNRELEASED');
});

it('risk:regression a package with no CHANGELOG.md prints one changes line, writes no body file and the upgrade goes on (D-07)', async () => {
  const c = pinnedClone();
  state.text = undefined;
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toBe(`branch: upgrade/${NEW}\nbase: main\ntitle: upgrade: accord ${NEW}\nchanges: this accord package holds no CHANGELOG.md\n`);
  expect(r.err).toBe('');
  expect(existsSync(resolve(c.root, c.git('rev-parse', '--git-path', `accord-upgrade-${NEW}.md`).trim()))).toBe(false);
  expect(gitRun(c.remote, 'rev-parse', `upgrade/${NEW}`).trim()).toMatch(/^[0-9a-f]{40}$/);
});

it('risk:security a control character in an entry is a space in the terminal and in the body file (D-07)', async () => {
  const c = pinnedClone();
  state.text = CHANGELOG.replace('WATCH-LINE of 0.31.0.', 'WATCH-LINE\u001b[2J\rof\u009b0.31.0.').replace('NEW-LINE of 0.31.0.', 'NEW-LINE\u0007bell');
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  // eslint-disable-next-line no-control-regex -- the point of the test
  const control = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
  expect(r.out).not.toMatch(control);
  const body = readFileSync(bodyOf(r.out)!, 'utf8');
  expect(body).not.toMatch(control);
  expect(r.out).toContain('WATCH-LINE [2J of 0.31.0.');
  expect(body).toContain('WATCH-LINE [2J of 0.31.0.');
  expect(r.out).toContain('NEW-LINE bell');
});

it('risk:resource a changelog of 300 long entries gives a body of at most 60,000 code units that ends with the link to the full file (D-13)', async () => {
  const c = pinnedClone();
  const many = Array.from({ length: 300 }, (_, i) => `## 0.${400 - i}.0 — 2026-01-01\n\n### New\n\n- n\n\n### Changes to watch\n\n- W${i} ${'x'.repeat(1000)}\n\n### Fixes\n\n- f\n`).join('\n');
  state.text = '# Changelog\n\n' + many;
  state.version = '0.400.0';
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const body = readFileSync(bodyOf(r.out)!, 'utf8');
  expect(body.length).toBeLessThanOrEqual(60000);
  expect(body.trimEnd().split('\n').at(-1)).toBe('Older releases: https://github.com/ngothanhluan/accord/blob/main/CHANGELOG.md');
});

it('risk:regression a body file that cannot be written prints one warning, no body-file line, and the upgrade still exits 0 (D-07)', async () => {
  const c = pinnedClone();
  state.text = CHANGELOG;
  mkdirSync(resolve(c.root, c.git('rev-parse', '--git-path', `accord-upgrade-${NEW}.md`).trim()));
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).not.toContain('body-file:');
  expect(r.out).toContain(`changes: accord ${PIN} -> ${NEW} (2 releases)`);
  expect(r.err.trim().split('\n').filter((l) => l.startsWith('warning: the upgrade notes'))).toHaveLength(1);
  expect(r.err).toMatch(/^[\x20-\x7e\n]*$/);
});

it('risk:regression a pin equal to the running version still refuses and prints no notes (D-07)', async () => {
  const c = pinnedClone();
  state.text = CHANGELOG;
  state.version = PIN;
  const r = await run(['upgrade'], c.root);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain('not older than');
  expect(r.out).toBe('');
});
