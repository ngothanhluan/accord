// Phase 13 G2 (D-07, D-13): `accord upgrade`, run as the new version, prints the notes of its own package between the pin and itself, Changes to watch first.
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
