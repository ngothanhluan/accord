// withEvidenceBytes reads at most the first 12 bytes of each evidence screenshot of a ticket the screenshot rule judges and records `ok` (PNG, JPEG or WebP signature), `empty` or `unknown-type`; a GIF
// header in a .png file is unknown-type and a .gif file is never read; `accord gate done` then warns by file name and the verdict is unchanged. Real files in a temporary repository, real git for the gate case.
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { loadSnapshot, UI_EVIDENCE_FROM } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { CONFIG, LANE_BODY, laneTicket, pinned } from '../../../test/helpers/lane.js';
import { withEvidenceBytes } from '../src/load/evidence-bytes.js';
import { cleanup, commitMsg, gitRun, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.23.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const SHA = 'e'.repeat(40);
const FOLDER = 'accord/tickets/T-1/evidence/';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ')]);
const GIF = Buffer.from('GIF89a......');
const RECORD = ['---', 'ticket: "T-1"', `commit: "${SHA}"`, 'reviewed_on: "2026-11-28"', '---', '', '## @ac-1 export writes a csv', 'Result: pass', 'Tier: command', `Evidence commit: ${SHA.slice(0, 7)}`, 'Evidence: src/export.ts', ''].join('\n');
const BODY = laneTicket('T-1').replace('@ac-1 @test:export#writes-csv', '@ac-1 @ui').replace('ui: false', 'ui: true');

/** A temporary repository holding `shots` (file name under the evidence folder to bytes), and a snapshot of it claimed at the ui evidence release. */
function box(shots: Record<string, Buffer>): { root: string; snapshot: RepoSnapshot } {
  const root = mkdtempSync(join(tmpdir(), 'accord-cli-'));
  dirs.push(root);
  const files: Record<string, string> = { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': BODY, 'accord/tickets/T-1/verification.md': RECORD, 'src/export.ts': 'export const w = 1;\n' };
  for (const [name, bytes] of Object.entries(shots)) {
    mkdirSync(dirname(join(root, FOLDER, name)), { recursive: true });
    writeFileSync(join(root, FOLDER, name), bytes);
  }
  const tree = [...Object.keys(files), ...Object.keys(shots).map((n) => FOLDER + n)].sort();
  return { root, snapshot: { ...loadSnapshot({ files, tree }), claimPins: { 'T-1': { pin: UI_EVIDENCE_FROM } } } };
}
const judged = (shots: Record<string, Buffer>): Record<string, string> => {
  const b = box(shots);
  return withEvidenceBytes(b.root, b.snapshot, 'T-1').evidenceBytes ?? {};
};

it('risk:parsing a PNG, a JPEG and a WebP signature are ok, whatever the extension says (D-05)', () => {
  expect(judged({ 'ac-1-a.png': PNG, 'ac-1-b.jpg': JPEG, 'ac-1-c.webp': WEBP, 'ac-1-d.jpeg': PNG, 'ac-1-e.png': WEBP })).toEqual({
    [FOLDER + 'ac-1-a.png']: 'ok', [FOLDER + 'ac-1-b.jpg']: 'ok', [FOLDER + 'ac-1-c.webp']: 'ok', [FOLDER + 'ac-1-d.jpeg']: 'ok', [FOLDER + 'ac-1-e.png']: 'ok',
  });
});

it('risk:parsing a zero-byte file is empty and text named .png is unknown-type (D-05, edge RVT-11 empty)', () => {
  expect(judged({ 'ac-1-a.png': Buffer.alloc(0), 'ac-1-b.png': Buffer.from('hello'), 'ac-1-c.png': Buffer.from('RIFF....WAVEfmt ') })).toEqual({
    [FOLDER + 'ac-1-a.png']: 'empty', [FOLDER + 'ac-1-b.png']: 'unknown-type', [FOLDER + 'ac-1-c.png']: 'unknown-type',
  });
});

it('risk:parsing a GIF header in a .png file is unknown-type, and a .gif file is never read (D-16)', () => {
  expect(judged({ 'ac-1-a.png': GIF, 'ac-1-b.gif': GIF })).toEqual({ [FOLDER + 'ac-1-a.png']: 'unknown-type' });
});

it('risk:regression a ticket the screenshot rule does not judge, a file of another scenario and a symlinked file record nothing (D-05)', () => {
  const plain = box({ 'ac-1-a.png': Buffer.alloc(0) });
  expect(withEvidenceBytes(plain.root, { ...plain.snapshot, claimPins: {} }, 'T-9')).toEqual({ ...plain.snapshot, claimPins: {} });
  expect(judged({ 'ac-2-a.png': Buffer.alloc(0) })).toEqual({});
  const linked = box({});
  const target = join(linked.root, 'real.png');
  writeFileSync(target, Buffer.alloc(0));
  try {
    mkdirSync(join(linked.root, FOLDER), { recursive: true });
    symlinkSync(target, join(linked.root, FOLDER, 'ac-1-a.png'));
  } catch {
    return; // this host may not create links; nothing to check there
  }
  const snapshot = { ...linked.snapshot, tree: [...linked.snapshot.tree, FOLDER + 'ac-1-a.png'] };
  expect(withEvidenceBytes(linked.root, snapshot, 'T-1').evidenceBytes ?? {}).toEqual({});
});

it('risk:regression gate done warns by file name for a text file named .png, and the finding is a warning that adds no error (D-05)', async () => {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  gitRun(repo, 'config', 'user.email', 'an@example.com');
  gitRun(repo, 'config', 'user.name', 'an');
  gitRun(repo, 'config', 'commit.gpgsign', 'false');
  writeFiles(repo, {
    'accord/config.yml': pinned('0.23.0'),
    'accord/tickets/T-1.md': laneTicket('T-1', { body: LANE_BODY.replace('@ac-1 @test:export#writes-csv', '@ac-1 @ui') }).replace('ui: false', 'ui: true'),
    'src/export.ts': 'export const write = 1;\n',
  });
  const sha = commitMsg(repo, 'base').slice(0, 12);
  gitRun(repo, 'branch', '-M', 'main');
  gitRun(repo, 'switch', '-q', '-c', 't/T-1');
  const record = RECORD.replace(SHA, sha).replace(`Evidence commit: ${SHA.slice(0, 7)}`, `Evidence commit: ${sha}`);
  writeFiles(repo, { 'accord/tickets/T-1/verification.md': record, [FOLDER + 'ac-1-home.png']: 'hello' });
  const r = await run(['gate', 'done', 'T-1', '--json'], repo);
  const all = JSON.parse(r.out).findings as { rule: string; level: string; reason: string }[];
  const bytes = all.filter((f) => f.rule === 'gate.ui-evidence-bytes');
  expect(bytes).toHaveLength(1);
  expect(bytes[0].level).toBe('warning');
  expect(bytes[0].reason).toContain(FOLDER + 'ac-1-home.png');
  expect(all.filter((f) => f.rule === 'gate.ui-evidence-missing')).toEqual([]);
}, 180_000);
