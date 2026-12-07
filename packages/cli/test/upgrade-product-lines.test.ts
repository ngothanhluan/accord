// Phase 14 plan 04: `accord upgrade` is where the product files of a team written before rule ids existed get fixed. It gives each id-less rule line of business-rules.md a ticketless id and
// names it by file and line, and it names the lines of glossary.md and business-rules.md that accord withholds or never delivers, never quoting any of them. Real git with a bare origin.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { ruleLines } from '@accord-dev/accord-core';
import pkg from '../package.json' with { type: 'json' };
import { commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { copyClone, makeTemplate } from './helpers/worktree.js';
import type { Clone } from './helpers/worktree.js';

vi.mock('../src/changelog.js', () => ({ ownChangelog: () => undefined }));

const v = pkg.version;
const NO_NOTES = 'changes: this accord package holds no CHANGELOG.md\n';
const THREE = `branch: upgrade/${v}\nbase: main\ntitle: upgrade: accord ${v}\n`;
const RULES = 'accord/product/business-rules.md';
const GLOSSARY = 'accord/product/glossary.md';
const PEOPLE = 'people:\n  fixture@example.invalid: AB\nlegacy_ids:\n  - ST-9\n'; // the lane fixture ticket predates the ST-<initials>-<n> convention a people table switches on
const GLOSSARY_FIX = 'rewrite it as - **<term>** — <meaning>, or move it into the comment';

let template: Clone;
let templateOther: string;
const clones: Clone[] = [];
afterEach(() => {
  for (const c of clones.splice(0)) c.cleanupAll();
});

beforeAll(() => {
  template = makeTemplate();
  templateOther = template.otherClone();
  gitRun(templateOther, 'config', 'gc.auto', '0');
  // an older pin, so the upgrade has something to move
  const cfg = readFileSync(join(templateOther, 'accord/config.yml'), 'utf8');
  writeFiles(templateOther, { 'accord/config.yml': cfg.replace(/^accord: .*$/m, 'accord: "0.0.9"') });
  commitMsg(templateOther, 'pin 0.0.9');
  gitRun(templateOther, 'push', '-q', 'origin', 'main');
}, 120_000);

afterAll(() => template.cleanupAll());

/** A clone of the template whose origin main also holds `files` (and, with `people`, an entry for the git email of the fixtures). */
function repo(files: Record<string, string>, people = true): Clone & { others: string[] } {
  const c = copyClone(template, [templateOther]);
  clones.push(c);
  const o = c.others[0];
  gitRun(o, 'config', 'core.autocrlf', 'false'); // the CRLF case must reach origin as written
  const extra: Record<string, string> = { ...files };
  if (people) extra['accord/config.yml'] = readFileSync(join(o, 'accord/config.yml'), 'utf8').replace(/\r\n/g, '\n') + PEOPLE;
  writeFiles(o, extra);
  commitMsg(o, 'product files');
  gitRun(o, 'push', '-q', 'origin', 'main');
  return c;
}

const stamps = (): string[] => [new Date().toISOString().slice(0, 10).replaceAll('-', '')];
const idOf = (out: string, line: number): string | undefined => new RegExp(`^rule id: ${RULES}:${line}: (\\d{8}-AB\\.r\\d+)$`, 'm').exec(out)?.[1];

const BEFORE = [
  '# Business rules',
  '',
  '<!-- one rule per bullet -->',
  '',
  '- billing: Amounts are rounded half away from zero',
  '- Sample rule: a request older than 30 days is treated as expired',
  '- shipping: Orders over 100 ship free — enforced by: prose',
  '- Rejected: not a rule — a flat fee — the owner said no',
  '',
].join('\n');

it('risk:data-loss upgrade puts a ticketless id on each id-less rule line, prints each by file and line, and changes nothing else (D-16 T-14-11)', async () => {
  const c = repo({ [RULES]: BEFORE });
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const first = idOf(r.out, 5);
  const second = idOf(r.out, 7);
  expect(first, r.out).toBeDefined();
  expect(second, r.out).toBeDefined();
  expect(r.out).toBe(`${THREE}rule id: ${RULES}:5: ${first}\nrule id: ${RULES}:7: ${second}\n${NO_NOTES}`);
  expect(first).toMatch(/\.r1$/);
  expect(second).toMatch(/\.r2$/);
  expect(stamps()).toContain((first as string).slice(0, 8));

  const after = gitRun(c.remote, 'show', `upgrade/${v}:${RULES}`);
  expect(after).toBe(BEFORE.replace('- billing: ', `- ${first} billing: `).replace('- shipping: ', `- ${second} shipping: `));
  // with the ids taken off again the file is the original, byte for byte (T-14-11)
  expect(after.replace(`${first} `, '').replace(`${second} `, '')).toBe(BEFORE);
  // the sample line and the Rejected line got none, and every live line now parses as a rule or a Rejected line
  const lines = ruleLines(after);
  expect(lines.filter((l) => l.kind === 'rule').map((l) => l.id)).toEqual([first, second]);
  expect(lines.filter((l) => l.kind === 'other')).toEqual([]);
  expect(gitRun(c.remote, 'rev-list', '--count', `main..upgrade/${v}`).trim()).toBe('1');
});

it('risk:data-loss upgrade keeps CRLF line ends and a BOM when it puts ids in (D-16 T-14-11)', async () => {
  const bom = String.fromCharCode(0xfeff);
  const original = bom + BEFORE.replace(/\n/g, '\r\n');
  const c = repo({ [RULES]: original });
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const after = gitRun(c.remote, 'show', `upgrade/${v}:${RULES}`);
  const id = idOf(r.out, 5) as string;
  expect(after.startsWith(bom + '# Business rules\r\n')).toBe(true);
  expect(after).toContain(`- ${id} billing: Amounts are rounded half away from zero\r\n`);
  expect(after.replace(/- \d{8}-AB\.r\d+ /g, '- ')).toBe(original);
});

it('risk:security upgrade with id-less rule lines and no people entry for the git email is refused naming the fix, and pushes nothing (D-16 R1)', async () => {
  const c = repo({ [RULES]: BEFORE }, false);
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.out + r.err).toBe(2);
  expect(r.err).toContain('people');
  expect(r.err).toContain('fixture@example.invalid');
  expect(r.err).toContain('nothing was created');
  expect(r.out).toBe('');
  expect(gitRun(c.remote, 'branch', '--list', 'upgrade/*').trim()).toBe('');
});

it('risk:regression a file whose rule lines already have ids gets no rule id line and is left as it is (D-16)', async () => {
  const withIds = BEFORE.replace('- billing: ', '- 20261101-AB.r1 billing: ').replace('- shipping: ', '- ST-1.r2 shipping: ');
  const c = repo({ [RULES]: withIds }, false);
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toBe(`${THREE}${NO_NOTES}`);
  expect(gitRun(c.remote, 'show', `upgrade/${v}:${RULES}`)).toBe(withIds);
});

it('risk:regression an id-less line that no id can make a rule line is named, left as written, and needs no people entry (D-16)', async () => {
  const text = '# Business rules\n\n- Amounts are rounded half away from zero\n* shipping: Orders over 100 ship free\n';
  const c = repo({ [RULES]: text }, false);
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const named = r.out.split('\n').filter((l) => l.startsWith('rule line:'));
  expect(named).toHaveLength(2);
  expect(named[0]).toContain(`rule line: ${RULES}:3: `);
  expect(named[1]).toContain(`rule line: ${RULES}:4: `);
  expect(r.out + r.err).not.toContain('Amounts are rounded');
  expect(r.out + r.err).not.toContain('Orders over 100');
  expect(r.out).not.toContain('rule id:');
  expect(gitRun(c.remote, 'show', `upgrade/${v}:${RULES}`)).toBe(text);
});

it('risk:security upgrade lists a hidden-character line of glossary.md and of business-rules.md as unsafe lines and never prints the line (D-16)', async () => {
  const bidi = String.fromCodePoint(0x202e);
  const glossary = `# Glossary\n\n- **Invoice** — a bill\n- **Credit${bidi}note** — a refund\n`;
  const rules = `# Business rules\n\n- Rejected: not a rule — a${bidi}flat fee — the owner said no\n`;
  const c = repo({ [GLOSSARY]: glossary, [RULES]: rules }, false);
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  const unsafe = r.out.split('\n').filter((l) => l.startsWith('unsafe line:'));
  expect(unsafe).toHaveLength(2);
  expect(unsafe[0]).toContain(`unsafe line: ${GLOSSARY}:4: `);
  expect(unsafe[1]).toContain(`unsafe line: ${RULES}:3: `);
  expect(r.out + r.err).not.toContain('Credit');
  expect(r.out + r.err).not.toContain('flat fee');
  expect(r.out + r.err).not.toContain(bidi);
  expect(gitRun(c.remote, 'show', `upgrade/${v}:${GLOSSARY}`)).toBe(glossary);
});

it('risk:regression upgrade names a free-form glossary line by file and line, never quotes it, and leaves glossary.md as it was (D-15 R5)', async () => {
  const glossary = '# Glossary\n\n- **Invoice** — a bill\nThe team also says refund when it means credit note.\n';
  const c = repo({ [GLOSSARY]: glossary }, false);
  const r = await run(['upgrade'], c.root);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toBe(`${THREE}glossary line: ${GLOSSARY}:4: not a glossary entry - fix: ${GLOSSARY_FIX}\n${NO_NOTES}`);
  expect(r.out + r.err).not.toContain('refund');
  expect(gitRun(c.remote, 'show', `upgrade/${v}:${GLOSSARY}`)).toBe(glossary);
  expect(gitRun(c.remote, 'diff', '--name-only', 'main', `upgrade/${v}`, '--', GLOSSARY).trim()).toBe('');
});
