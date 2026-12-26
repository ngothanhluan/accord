// ST-LN-37 37-ac-2 (D-03): verify's ci.md reads the default branch's rules with gh and gives the owner one line on whether
// the accord check is required and branches must be up to date. Asserted over the RENDERED text of every tool a runtime
// loads (skillTargets), not the source file, so a runtime that lost the section fails by name.
import { expect, it } from 'vitest';
import { skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { besidePath, stagePath } from './helpers/stage-files.js';

const RUNTIMES: AccordConfig['runtimes'] = ['claude', 'codex', 'cursor', 'copilot'];
const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: [runtime],
});

const flat = (text: string): string => text.replace(/\s+/g, ' ');
/** Every render of verify's ci.md under a runtime: one per skill directory the runtime loads. */
const ciFiles = (runtime: AccordConfig['runtimes'][number]) => {
  const wanted = new Set(skillDirs(config(runtime)).map((dir) => stagePath('verify', 'ci', dir)));
  return skillTargets(config(runtime)).filter((f) => wanted.has(f.path));
};
/** The phrases a text lacks, so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
/** The Required check section of a rendered ci.md: from its heading to the next `## ` heading. */
const requiredSection = (text: string): string => {
  const from = text.indexOf('## Required check');
  if (from < 0) return '';
  const next = text.indexOf('\n## ', from + 1);
  return next < 0 ? text.slice(from) : text.slice(from, next);
};

it('risk:regression verify reads the default branch\'s rules and reports one line on the required check and up-to-date branches (ST-LN-37 37-ac-2)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const files = ciFiles(runtime);
    if (files.length === 0) bad.push(runtime + ': ' + stagePath('verify', 'ci') + ' is missing');
    for (const f of files) {
      const [wait, required, finish] = ['## Wait', '## Required check', '## Finish'].map((h) => f.text.indexOf(h));
      if (!(wait > -1 && wait < required && required < finish)) bad.push(`${f.path}: ## Required check is not between ## Wait and ## Finish`);
      const section = flat(requiredSection(f.text));
      // Phase 10 plan 14 (10-ac-23): the reads and the match rules are `accord ci <id> --required`'s now (ci-required.test.ts pins them), so this section pins the call and the line it prints
      for (const p of lacks(section, [
        'Run `accord ci <id> --required`',
        'equals, character for character',
        'a failed read is `not checked`, never `no`',
        'accord check required: yes|no|not checked (<reason>); branches must be up to date: yes|no|not checked (<reason>)',
        'Make the accord check a merge gate',
        'accord init',
      ]))
        bad.push(f.path + ' lacks ' + p);
    }
  }
  expect(bad).toEqual([]);
});

/** The rendered finish.md of a runtime, under accord-verify and under the accord skill (lane S). */
const finishReports = (runtime: AccordConfig['runtimes'][number]) => {
  const wanted = new Set(skillDirs(config(runtime)).flatMap((dir) => [besidePath('verify', 'finish.md', dir), dir + '/accord/finish.md']));
  return skillTargets(config(runtime)).filter((f) => wanted.has(f.path));
};

it('risk:regression verify waits for the accord check on the tick commit and reports its verdict at finish (ST-LN-37 37-ac-1)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const files = ciFiles(runtime);
    if (files.length === 0) bad.push(runtime + ': ' + stagePath('verify', 'ci') + ' is missing');
    for (const f of files) {
      const text = flat(f.text);
      const finish = text.slice(text.indexOf('## Finish'));
      const ready = finish.indexOf('`gh pr ready`');
      const step4 = finish.indexOf(' 4. ');
      if (!(ready > -1 && step4 > ready)) bad.push(`${f.path}: Finish has no step 4 after the step holding gh pr ready`);
      const section = step4 > -1 ? finish.slice(step4) : '';
      for (const p of lacks(section, [
        '`<tick>` is `git rev-parse HEAD`',
        'gh run list --commit <tick>',
        'the workflow whose `name:` is in `.github/workflows/accord.yml`',
        'ten minutes',
        'thirty minutes',
        'gh run view <run-id> --json jobs',
        'gh run view <run-id> --log-failed',
        ': error <rule id>',
        './failure.md',
        'the fix commit leaves the tick bound to an older commit, so verify runs again',
        'accord check on <tick>: passed',
        'accord check on <tick>: failed: <rule ids>',
        'accord check on <tick>: not checked: <reason>',
      ]))
        bad.push(f.path + ' Finish step 4 lacks ' + p);
      if (finish.includes('Do not wait for CI again')) bad.push(f.path + ': Finish still says not to wait for CI again');
      if (!finish.includes('also finishes a session that stopped after the tick commit')) bad.push(f.path + ': Finish lost the sentence on a stopped session');
    }
    for (const f of finishReports(runtime)) if (!flat(f.text).includes("the accord check's verdict")) bad.push(f.path + " does not name the accord check's verdict among its status lines");
  }
  expect(bad).toEqual([]);
});

it('risk:regression the wait before the report still leaves the accord workflow out (ST-LN-37 37-ac-1)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const files = ciFiles(runtime);
    if (files.length === 0) bad.push(runtime + ': ' + stagePath('verify', 'ci') + ' is missing');
    for (const f of files) {
      const text = flat(f.text);
      const wait = text.slice(text.indexOf('## Wait'), text.indexOf('## Required check'));
      for (const p of lacks(wait, [
        '`accord ci` leaves out the workflow whose `name:` is in `.github/workflows/accord.yml`',
        'never send it to debug',
        'red by construction',
        'Finish step 4 waits for it on the tick commit',
      ]))
        bad.push(f.path + ' Wait lacks ' + p);
    }
  }
  expect(bad).toEqual([]);
});

it('risk:regression verify changes no GitHub setting (ST-LN-37 37-ac-2)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const files = ciFiles(runtime);
    if (files.length === 0) bad.push(runtime + ': ' + stagePath('verify', 'ci') + ' is missing');
    for (const f of files) {
      const section = requiredSection(f.text);
      if (section === '') bad.push(f.path + ': no Required check section');
      // Every `gh api` call in the file is a read: none holds a method flag or a write verb.
      for (const m of f.text.matchAll(/gh api[^\n]*/g))
        if (/(^|\s)(-X|--method|-f|-F|--field|--raw-field|--input)(\s|$)|\b(PUT|POST|PATCH|DELETE)\b/.test(m[0])) bad.push(`${f.path}: ${m[0]}`);
      if (/(^|\s)(-X|--method)(\s|$)|\b(PUT|POST|PATCH|DELETE)\b/.test(section)) bad.push(f.path + ': the Required check section names a write verb');
      if (!flat(section).includes('verify changes no GitHub setting')) bad.push(f.path + ' lacks "verify changes no GitHub setting"');
    }
  }
  expect(bad).toEqual([]);
});

it('risk:data-loss verify runs accord gate deletions, stops at exit 1 and reports exit 2 as not checked, never as nothing deleted', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const files = ciFiles(runtime);
    if (files.length === 0) bad.push(runtime + ': ' + stagePath('verify', 'ci') + ' is missing');
    for (const f of files) {
      const finish = flat(f.text).slice(flat(f.text).indexOf('## Finish'));
      const step = finish.slice(finish.indexOf(' 2. '), finish.indexOf(' 3. '));
      for (const p of lacks(step, [
        '`accord gate deletions`',
        'an approved or done ticket cannot be deleted before it is dropped',
        'Exit 0: go on.',
        'Exit 1: show its lines and stop, nothing is pushed.',
        'Exit 2: the check did not run, which is no failure',
        'the report says `deletion check: not checked` with the line the command printed',
        'CI still runs its own check there',
      ]))
        bad.push(f.path + ' Finish step 2 lacks ' + p);
      // the rule is the command's now: the skill neither reads the ticket by hand nor words a pass for a check that did not run
      for (const gone of [/nothing (was|is) deleted/i, /no approved or done ticket is deleted/i, /--diff-filter=D/, /approved_hash|ac_hash/]) if (gone.test(step)) bad.push(f.path + ' Finish step 2 still holds ' + gone);
    }
  }
  expect(bad).toEqual([]);
});

// Phase 10 plan 26 (10-ac-16, D-14, D-15): verify-ci.md is two `accord ci` calls and what to do on each final line; the one wait `accord ci` cannot make, the accord workflow alone on the tick commit, stays by hand and says why
it('risk:regression verify-ci.md holds the two accord ci calls and keeps the accord workflow\'s own wait by hand, saying why (10-ac-16, D-14)', () => {
  const bad: string[] = [];
  for (const runtime of RUNTIMES) {
    const files = ciFiles(runtime);
    if (files.length === 0) bad.push(runtime + ': ' + stagePath('verify', 'ci') + ' is missing');
    for (const f of files) {
      const text = flat(f.text);
      const calls: string[] = text.match(/`accord ci <id>[^`]*`/g) ?? [];
      if (!calls.includes('`accord ci <id> --commit <sha>`')) bad.push(f.path + ' lacks the wait call');
      if (!calls.includes('`accord ci <id> --required`')) bad.push(f.path + ' lacks the required-check call');
      for (const c of calls) if (!['`accord ci <id> --commit <sha>`', '`accord ci <id> --required`', '`accord ci <id>`'].includes(c)) bad.push(f.path + ' holds a third call ' + c);
      const finish = text.slice(text.indexOf('## Finish'));
      const step4 = finish.slice(finish.indexOf(' 4. '));
      if (!step4.includes('`accord ci` leaves that workflow out')) bad.push(f.path + ' Finish step 4 does not say why it reads the accord workflow by hand');
      if (text.includes('makes differ from the id')) bad.push(f.path + ' still explains the branch template: finish.md holds it');
    }
  }
  expect(bad).toEqual([]);
});
