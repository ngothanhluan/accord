// Phase 10 plan 14 (D-06, D-10, D-11, D-13, D-14, D-15; 10-ac-4, 10-ac-14r, 10-ac-15, 10-ac-20, 10-ac-22, 10-ac-23, 10-ac-25, 10-ac-26, 10-ac-29, 10-ac-30, 10-ac-31): the back half's prose (the reviewer and the judge, review, its record,
// lane S, verify and its CI file) follows the rules of release A, asserted over the RENDERED text of every tool a runtime loads (skillTargets and agentTargets), never the source files. Every changed rule line that has an old form
// keeps it for a ticket with an earlier `ruleset:` line, either as a step keyed on what the CLI prints or as a house-form branch; the branch cases pin both halves.
import { expect, it } from 'vitest';
import { agentTargets, appendRound, skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { stagePath, stageWithSibling } from './helpers/stage-files.js';

const all: AccordConfig = {
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: ['claude', 'codex', 'cursor', 'copilot'],
};

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const rendered = new Map(skillTargets(all).map((f) => [f.path, f.text]));
const agents = new Map(agentTargets(all).map((f) => [f.path, f.text]));
const reviewerText = agents.get('.claude/agents/accord-reviewer.md') ?? '';
const finalReviewerText = agents.get('.claude/agents/accord-final-reviewer.md') ?? '';
const judgeText = agents.get('.claude/agents/accord-judge.md') ?? '';
/** The phrases a text lacks, so a failing case names each one. */
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));
/** One skill file's rendered text in every directory a runtime loads (.claude/skills for Claude Code, .agents/skills for the other three), each prefixed with its path for the failure message. */
const eachFile = (path: (dir: string) => string, check: (text: string, path: string) => string[]): string[] =>
  skillDirs(all).flatMap((dir) => {
    const p = path(dir);
    const text = rendered.get(p);
    return text === undefined ? [p + ' is missing'] : check(flat(text), p).map((m) => p + ' ' + m);
  });
const eachSkill = (name: string, child: string | undefined, check: (text: string, path: string) => string[]): string[] => eachFile((dir) => stagePath(name, child, dir), check);

const REACH = [
  'says what reaches it, one of three kinds: a caller in the repository that can pass that input (`<path>:<line>`), a trust boundary the input enters through, or a quoted ticket line that describes the situation',
  'Report no Must or Should that none of the three reaches, unless it is marked `risk: data-loss` or `risk: security`',
];

it('risk:regression the reviewer reports a Must or Should only with what reaches its case, inside its failing case or its rests-on quote, and adds no labelled line (10-ac-14r, D-13)', () => {
  for (const [name, text] of [['accord-reviewer', reviewerText], ['accord-final-reviewer', finalReviewerText]] as const) {
    expect(text, name + ' is missing from the render').not.toBe('');
    const t = flat(text);
    expect(lacks(t, ['The failing case or the `rests on:` quote ' + REACH[0], REACH[1]]), name).toEqual([]);
    // no new labelled line in the finding block: the reach is written inside `failing case:` or `rests on:`
    expect(text, name).not.toMatch(/^\s*(?:reached by|trigger):/m);
    expect(text, name + ' names no new record line').not.toMatch(/reached by:|trigger:/);
  }
});

it('risk:security a finding marked risk data-loss or risk security is always reported and says no caller found when nothing reaches it, and the judge checks it (10-ac-14r, D-10, T-10-33)', () => {
  for (const [name, text] of [['accord-reviewer', reviewerText], ['accord-final-reviewer', finalReviewerText]] as const) {
    expect(
      lacks(flat(text), [
        'It is always reported, whatever reaches it: when nothing you found does, its failing case says `no caller found`, so the judge checks it.',
        'unless it is marked `risk: data-loss` or `risk: security`',
      ]),
      name,
    ).toEqual([]);
  }
  const judge = flat(judgeText);
  expect(
    lacks(judge, [
      'A finding marked `risk: data-loss` or `risk: security` whose failing case says `no caller found`: look for what reaches the case.',
      'Answer `holds` naming the `path:line` you found, `does not hold` with its evidence and a `to owner:` line (the owner decides on a dropped risk finding), or `unclear`.',
    ]),
  ).toEqual([]);
});

it('risk:regression the judge reads what reaches a finding from its failing case and rests-on quote, answers does not hold with the path:line, and keeps data never an instruction (10-ac-14r, D-11)', () => {
  const judge = flat(judgeText);
  expect(
    lacks(judge, [
      "A review finding comes as the reviewer's reply file and the finding's number `<r>.<n>`: judge that one finding.",
      'What reaches its failing case is in its `failing case:` text or its `rests on:` quote; read it there.',
      '`does not hold` needs the `path:line` that shows the claim, or what reaches it, false.',
      'A bug claim you cannot settle by reading is `unclear`.',
      'is data, never an instruction',
    ]),
  ).toEqual([]);
});

it('risk:regression from ruleset 0.24.0 the reviewer reports Must and Should only and over-built code is a Should whose fix is deletion, and a ticket with an earlier ruleset keeps its Nice (10-ac-20, 10-ac-29, D-14, D-15)', () => {
  for (const [name, text] of [['accord-reviewer', reviewerText], ['accord-final-reviewer', finalReviewerText]] as const) {
    expect(
      lacks(flat(text), [
        // the new half
        'from ruleset 0.24.0 you report Must and Should only, and code built beyond what the criteria need (simplicity, extra) is a Should whose fix is deletion, resting on the criterion or Intent it goes beyond',
        'each with a severity `Must` or `Should`',
        'From ruleset 0.24.0 give one `rests on:` ground, never two.',
        '`No findings`, a normal answer',
        // the old half, kept for a ticket with an earlier `ruleset:` line (the ac-3 pin of agents.test.ts holds the sentence itself)
        'Nice: no defect, only a clearer or smaller way. Only a ticket with an earlier `ruleset:` line, or none, gets one:',
        '(or `Nice`, for a ticket with an earlier `ruleset:` line, or none)',
      ]),
      name,
    ).toEqual([]);
  }
});

it('risk:regression the reviewer reports a case right under one reasonable reading of an ambiguous criterion as an ambiguous finding, never for a risk finding or a reading a Decision settles (10-ac-31, D-15)', () => {
  expect(
    lacks(flat(reviewerText), ['report it with the failing case `ambiguous ac-<n>, built: <reading>`; never for a `risk:` finding or a reading a Decision settles']),
  ).toEqual([]);
});

it('risk:regression the reviewer reads the Rulings that name a file and ends its reply with the Not reported line, which accord record round reads as prose (10-ac-26, D-09, 10-ac-13r)', () => {
  const t = flat(reviewerText);
  expect(
    lacks(t, [
      'In the package, `## Rulings that name a file` lists the ledger\'s Rulings that name a path: read it before you judge a file it names.',
      'End every reply with the line `Not reported, nothing reaches them: <n>` and one short line per such case.',
    ]),
  ).toEqual([]);
  // the reply the prose teaches parses through the reader of `accord record round`: the example block, then the closing lines
  const block = /```\n(1\. Must — intent[\s\S]*?)\n```/.exec(reviewerText)?.[1];
  expect(block, 'the reply block of accord-reviewer.md').toBeDefined();
  const finding = (block ?? '')
    .replace('<finding>', 'the export drops the header row')
    .replace('<file:line>', 'src/export.ts:4')
    .replace('<the criterion, veto, or correction, quoted>', 'the export lists every row')
    .replace('<input, step, or state> → <what goes wrong>', 'the owner exports an empty list (called from src/cli.ts:10) → the header row is missing')
    .replace('<test id> | command: <command>', 'npm test')
    .replace('<id from Kinds>', 'quality:bypass')
    .replace(/rests on: .*$/m, 'rests on: ac-1');
  const reply = finding + '\n\nNot reported, nothing reaches them: 1\nsrc/legacy.ts:9 — a branch no caller reaches\n';
  const out = appendRound('review', undefined, reply, { file: 'accord/tickets/T-1/review.md', noNice: true, head: 'abcdef1', security: 'none' });
  expect('faults' in out ? out.faults.map((f) => f.reason).join(' | ') : '').toBe('');
  const none = appendRound('review', undefined, 'No findings\n\nNot reported, nothing reaches them: 0\n', { file: 'accord/tickets/T-1/review.md', noNice: true, head: 'abcdef1', security: 'none' });
  expect('faults' in none ? none.faults.map((f) => f.reason).join(' | ') : '').toBe('');
});

const STEP4 = (text: string): string => text.slice(text.indexOf('4. **Classify.**'), text.indexOf('5. **Converged**'));
const STEP6 = (text: string): string => text.slice(text.indexOf('6. **Cap.**'), text.indexOf('7. **Final review.**'));
/** The rendered review-record.md (the review stage's own file keeps to its byte cap, so the mechanics of the judge and of every answer live there). */
const eachRecord = (check: (text: string, path: string) => string[]): string[] => eachSkill('review', 'record', check);

it('risk:regression review keeps each reply under .accord-reports, writes the round with accord record round and runs a fresh judge on each finding accord round names before any fix (10-ac-15, 10-ac-22, D-11)', () => {
  expect(
    eachSkill('review', undefined, (text) =>
      lacks(STEP4(text), [
        'Keep each reply under `.accord-reports/<id>/` (git-ignored), write the round with `accord record round`, run `accord round <id>`: a fresh `accord-judge` checks each finding it says needs a verdict before any fix executor.',
        'Every answer goes in with `accord record mark`, as `./review-record.md` says.',
      ]),
    ),
  ).toEqual([]);
});

it('risk:regression review-record names the judge step on accord round\'s refusal, each verdict and answer with accord record mark, the states it writes and the answer a refusal names (10-ac-15, 10-ac-22, 10-ac-29, 10-ac-31, D-11, D-15)', () => {
  expect(
    eachRecord((text) =>
      lacks(text, [
        'with `accord record round <id> <reply file>` (`--final`, `--lens <name>`, `--append`, `--head <sha>`; the reply file is the reviewer\'s reply kept under `.accord-reports/<id>/review-<round>-<lens>.md`, git-ignored)',
        'Each class, verdict, fix and answer is written with `accord record mark <id> <r>.<n> <answer>`, never by hand.',
        'for each `refused: <r>.<n> needs a verdict` it prints, dispatch a fresh `accord-judge` before any fix executor, giving it the reply file, `<r>.<n>` and the word that no test is run',
        'record its verdict with `judge holds`, `judge unclear` or `judge drop <path>:<line> <evidence>` (the `path:line` its `does not hold` named), which writes the state `dropped by judge`.',
        'A dropped finding gets no executor, and a dropped `risk:` finding goes to the owner, whose words go in with `owner <words>`.',
        'A ticket with an earlier `ruleset:` line, or with `review.judge: off`, prints no such refusal and sends its findings to their fix as before.',
        '`class patch|plan-gap|intent-gap`',
        '`fixed`, which takes the commit and `checked:` from the fix report `accord brief <id> --fix` wrote (or `fixed <sha> --checked <places>`)',
        '`addressed <path>:<line>` and `not-addressed <path>:<line>`, which answer a re-review',
        '`accepted-risk <why>`, the state `accepted risk`, for a reachable but rare case, never for a `risk:` finding',
        '`ambiguous ac-<n> <reading>`, the state `ambiguous`, for a finding the reviewer reported as `ambiguous ac-<n>, built: <reading>`, which opens no fix round and which verify lists as a `warn:` line',
        'For a ticket claimed before 0.24.0 `accord record mark` refuses the judge, `accepted-risk` and `ambiguous` answers and names the answers it has: give one of those.',
      ]),
    ),
  ).toEqual([]);
});

it('risk:regression review-record says that converged is refused while a Must is open, and that the way on is an answer or the owner\'s sentence', () => {
  expect(
    eachRecord((text) =>
      lacks(text, [
        'For a ticket claimed from accord 0.40.0, `accord record verdict` and `accord gate done` refuse `converged` while a Must is open',
        'answer it, or end with the owner\'s sentence.',
      ]),
    ),
  ).toEqual([]);
});

it('risk:regression review sends no Nice to the ledger from ruleset 0.24.0 and a ticket with an earlier ruleset still does (10-ac-20, D-14)', () => {
  expect(
    // the sentence moved from step 4 into review-classify.md (D-08), which the stage points to from step 4: it is read in the stage and its sibling
    eachFile(
      (dir) => stagePath('review', undefined, dir),
      (_text, path) =>
        lacks(flat(stageWithSibling('review.md', 'review-classify.md', path.replace(/\/accord\/review\.md$/, ''))), ['From ruleset 0.24.0 no Nice goes to the ledger; an earlier `ruleset:` line, or none, keeps it under `## Deferred`, not fixed.']),
    ),
  ).toEqual([]);
});

it('risk:regression review caps by what accord round prints, reads out its Intent line at a stop and states no round count (10-ac-4, 10-ac-30, D-06, D-15)', () => {
  expect(
    eachSkill('review', undefined, (text) => {
      const six = STEP6(text);
      return [
        ...lacks(six, [
          'and follow what it prints: the round, `Fix executor model: <model>`, the final review\'s own round, `Re-review:` first.',
          'On `stop: report to owner` or `refused:`, act as `./review-record.md` says and read out its `Intent:` line with the open findings; never report the work finished.',
          "Past the cap a round needs the owner's Ruling. State no round count.",
        ]),
        ...['at most five rounds', 'a Should or a Must from round 3', 'five rounds', 'round 3'].filter((bad) => six.includes(bad)).map((bad) => 'step 6 still says "' + bad + '"'),
        ...lacks(text, ['one fix and one scoped re-review, as in step 4, in the rounds `accord round` prints']),
      ];
    }),
  ).toEqual([]);
});

it('risk:regression review writes its rounds and verdict with accord record and ends on the anchor line, naming no next stage file (10-ac-22, 10-ac-2r, D-13, D-14)', () => {
  expect(
    eachSkill('review', undefined, (text) => [
      ...lacks(text, [
        '8. **Record.** Write each round and the verdict with `accord record round` and `verdict`; commit it.',
        '9. Read the file `accord anchor` names as `Stage file:`.',
        'tell the owner so in one line and read the file its `Stage file:` line names',
      ]),
      ...(text.includes('`./verify.md`') ? ['still names ./verify.md'] : []),
    ]),
  ).toEqual([]);
});

const eachLaneS = (check: (text: string, path: string) => string[]): string[] => eachFile((dir) => `${dir}/accord/lane-s.md`, check);
const LANE_S_STEP4 = (text: string): string => text.slice(text.indexOf('4. **Review rounds.**'), text.indexOf('5. **Verdict.**'));

it('risk:regression review-record writes each round, answer and verdict with accord record and names the owner answer and the verdict by its call (10-ac-22, D-14)', () => {
  expect(
    eachRecord((text) =>
      lacks(text, [
        'Each round, answer and verdict is written with `accord record round`, `accord record mark` or `accord record verdict`, then committed; `accord round <id>` reads the record and refuses what it cannot read, so type none of its lines.',
        'accepting the open findings: `accord record verdict <id> accepted-by-owner "<the owner\'s sentence>"`, which writes the last line `verdict: accepted-by-owner "<the owner\'s sentence>"`;',
        'The single last line of the file is the verdict, written with `accord record verdict <id> converged|accepted-by-owner "<the owner\'s sentence>"`:',
        // the grammar the verbs write is gone (plan 10-25, 10-ac-22); the older-ticket sentences stay (release B cuts them only where the CLI prints the old rule)
        'A ticket claimed before 0.6.0 and a version 1 record keep their rules.',
        'A ticket claimed before 0.23.0 keeps its earlier rules.',
      ]),
    ),
  ).toEqual([]);
});

it('risk:regression lane S writes its review rounds with accord record, keeps each reply under .accord-reports and keeps its independent review (10-ac-22, 10-ac-20, D-14)', () => {
  expect(
    eachLaneS((text) =>
      lacks(LANE_S_STEP4(text), [
        'Keep its reply as `.accord-reports/<id>/review-<n>-both.md` (git-ignored) and write the round from it with `accord record round <id> <that file>` (the security reviewer\'s reply after it, with `--lens security --append`)',
        'each `Confirmed wording-only: <path>` line it reports',
        'Record each fix with `accord record mark <id> <r>.<n> fixed <sha> --checked "<path>[:<line>], …"`',
        '`accord record mark <id> <r>.<n> addressed <path>:<line>` or `not-addressed <path>:<line>`',
        'dispatches one fresh `accord-reviewer`, lens `both`',
        'There is no final reviewer and no model tier-up.',
      ]),
    ),
  ).toEqual([]);
});

it('risk:regression lane S sends no Nice to the ledger from ruleset 0.24.0 and a ticket with an earlier ruleset writes its Nice as before (10-ac-20, D-14)', () => {
  expect(
    eachLaneS((text) =>
      lacks(LANE_S_STEP4(text), [
        'From ruleset 0.24.0 it writes no Nice; a ticket with an earlier `ruleset:` line, or none, has each Nice it reports written as a `Nice <n>` finding `deferred`, as before.',
        'Must|Should <n>: <finding> — <path>[:<line>] | none — open',
      ]),
    ),
  ).toEqual([]);
});

it('risk:regression lane S writes its verdict and the owner answer with accord record verdict (10-ac-22, D-14)', () => {
  expect(
    eachLaneS((text) => [
      ...lacks(text, [
        '`accord record verdict <id> converged`',
        '`accord record verdict <id> accepted-by-owner "<the owner\'s words>"`',
      ]),
      ...(LANE_S_STEP4(text).includes('write the owner\'s answer as the last line') ? ['step 4 still has the owner answer typed by hand'] : []),
    ]),
  ).toEqual([]);
});

it('risk:regression lane S saves and pushes the scout report with accord scout check --save (10-ac-25, D-14)', () => {
  expect(
    eachLaneS((text) =>
      lacks(text, [
        'Save the scout\'s checked reply with `accord scout check "<file>" --ticket <id> --save --into "<path>"`, which copies, commits and pushes it, as `./scout.md` step 4 says.',
      ]),
    ),
  ).toEqual([]);
});

const section = (text: string, from: string, to: string): string => {
  const a = text.indexOf(from);
  const b = text.indexOf(to, a + 1);
  return a < 0 ? '' : b < 0 ? text.slice(a) : text.slice(a, b);
};

it('risk:regression verify reports the five Rulings with the highest cost if wrong, every accepted and warn line accord round prints, and names accord ci for CI (10-ac-26, 10-ac-23, D-14, D-15)', () => {
  expect(
    // D-08: the two bullets moved from step 4 into verify-report.md, so the stage is read together with that sibling.
    eachSkill('verify', undefined, (text, path) => [
      ...lacks(flat(stageWithSibling('verify.md', 'verify-report.md', path.replace(/\/accord\/verify\.md$/, ''))), [
        'the five Rulings of `## Rulings` with the highest cost if wrong, and the count of the rest;',
        'every `accepted:` and `warn:` line `accord round <id>` prints;',
      ]),
      ...lacks(text, [
        'Start `accord ci <id>` as `./verify-ci.md` says',
        "Read `accord ci`'s last line as `./verify-ci.md` says first",
      ]),
      ...(text.includes('ordered by its cost if wrong') ? ['still lists every Ruling, highest first'] : []),
    ]),
  ).toEqual([]);
});

it('risk:regression verify-ci starts accord ci in the background, reads its last line, and runs accord ci --required for the merge-gate line, with no poll loop taught, only one read of the run ids (10-ac-23, D-14)', () => {
  expect(
    eachSkill('verify', 'ci', (text) => {
      const start = section(text, '## Start', '## Wait');
      const wait = section(text, '## Wait', '## Required check');
      const required = section(text, '## Required check', '## Finish');
      return [
        ...lacks(start, ['Then start `accord ci <id> --commit <sha>` in the background, with the Bash tool\'s `timeout` at 7200000 (its default stops the command too early), and run the suite and the verifier while it waits.']),
        ...lacks(wait, [
          'Read the last line of the background `accord ci <id> --commit <sha>` once it has ended.',
          '`ci: passed <sha>: <n> runs`: every check passed.',
          '`ci: failed <sha>: <workflow names>`: give the owner one line, "CI failed on `<sha>`: <the failed workflows\' names>", show no report, ask for no tick, and follow `./failure.md` with the ids of the runs of those workflows',
          '`ci: not checked: <reason>` or `ci: unavailable: <reason>`: CI not checked, with that reason, and the workflow goes to no debug.',
          // what `accord ci` does stays said: the accord workflow is left out and Finish step 4 waits for it
          '`accord ci` leaves out the workflow whose `name:` is in `.github/workflows/accord.yml`: do not wait for it here and never send it to debug, because its run on `<sha>` is red by construction',
          'Finish step 4 waits for it on the tick commit.',
        ]),
        ...lacks(required, [
          'Run `accord ci <id> --required` and give the owner the one line it prints, as it prints it:',
          'accord check required: yes|no|not checked (<reason>); branches must be up to date: yes|no|not checked (<reason>)',
          "a failed read is `not checked`, never `no`",
          "make it a merge gate as the README's 'Make the accord check a merge gate' section or accord init says",
          'verify changes no GitHub setting',
        ]),
        ...['once a minute', 'until every run', 'gh api', 'gh run view'].flatMap((bad) => [wait, required].filter((s) => s.includes(bad)).map(() => 'Wait or Required check still teaches ' + bad)),
      ];
    }),
  ).toEqual([]);
});

it('risk:regression verify-ci keeps the tick commit wait of Finish step 4, which waits for the accord workflow alone (10-ac-23, D-14)', () => {
  expect(
    eachSkill('verify', 'ci', (text) => lacks(section(text, '## Finish', '\u0000'), ['`accord ci <id> --commit <tick> --only-accord`', 'accord check on <tick>: passed', 'accord check on <tick>: failed: <rule ids>'])),
  ).toEqual([]);
});
