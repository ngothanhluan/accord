// What `accord ci <id> --only-accord` reads out of the accord run: the verdict its jobs give, and the failing rules of the failed log. Both are pure; `cli/test/ci-only-accord.test.ts` takes them through the command.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { accordRunVerdict, deletionLine, failingRules } from '../src/index.js';
import { workflowYml } from '../src/scaffold/workflow.js';

const job = (conclusion: unknown, name = 'gate'): unknown => ({ name, status: 'completed', conclusion });

/** A line as `gh run view --log-failed` prints it: job, step and timestamp before the text the step wrote. */
const line = (text: string): string => `lint and gate\tlint and gate\t2026-12-24T05:27:14.3475804Z ${text}`;
const EXIT = line('##[error]Process completed with exit code 1.');

describe('the verdict of the accord run', () => {
  it('risk:regression every job success is passed', () => {
    expect(accordRunVerdict([job('success'), job('success', 'two')], 'success')).toEqual({ kind: 'passed' });
  });

  it.each(['failure', 'timed_out', 'startup_failure', 'FAILURE'])('risk:regression a job concluded %s is failed, whatever the others say', (conclusion) => {
    expect(accordRunVerdict([job('success'), job('skipped'), job(conclusion)], 'failure')).toEqual({ kind: 'failed' });
  });

  it('risk:regression any other conclusion is not checked, naming the job and the conclusion, even in a run that succeeded', () => {
    expect(accordRunVerdict([job('success'), job('skipped', 'gate'), job('cancelled', 'two')], 'success')).toEqual({ kind: 'not-checked', reason: 'gate concluded skipped; two concluded cancelled' });
  });

  it('risk:data-loss a job with no readable conclusion, and a job list that is no list, are never passed', () => {
    expect(accordRunVerdict([job('success'), job(null, 'two')], 'success')).toEqual({ kind: 'not-checked', reason: 'two concluded nothing' });
    expect(accordRunVerdict([job('success'), 'gate'], 'success').kind).toBe('not-checked');
    for (const jobs of [undefined, null, 'success', { conclusion: 'success' }]) {
      expect(accordRunVerdict(jobs, 'success')).toEqual({ kind: 'not-checked', reason: 'gh printed no list of jobs' });
    }
  });

  it('risk:regression a run without jobs is judged by its own conclusion', () => {
    expect(accordRunVerdict([], 'success')).toEqual({ kind: 'passed' });
    expect(accordRunVerdict([], 'startup_failure')).toEqual({ kind: 'failed' });
    expect(accordRunVerdict([], 'cancelled')).toEqual({ kind: 'not-checked', reason: 'the accord run concluded cancelled' });
    expect(accordRunVerdict([], null)).toEqual({ kind: 'not-checked', reason: 'the accord run concluded nothing' });
  });
});

describe('the failing rules of the failed log', () => {
  it('risk:regression gives each rule id of an error line once, in log order, and no warning', () => {
    const log = [
      line('accord/tickets/T-1.md:44: warning lint.sentinel contains placeholder'),
      line('node_modules/.cache/accord/junit.xml: error lint.test-untraced test "a#b" is named by no scenario'),
      line('accord/tickets/T-1.md:3: error schema.additionalProperties must NOT have additional properties'),
      line('accord/tickets/T-2.md: error gate.ac-untraced @ac-1 has no test'),
      line('accord/tickets/T-3.md: error lint.test-untraced again'),
      line('3 errors, 1 warnings'),
      EXIT,
    ].join('\r\n');
    expect(failingRules(log)).toEqual({ rules: ['lint.test-untraced', 'schema.additionalProperties', 'gate.ac-untraced'] });
  });

  it('risk:security an error rule written inside a reason, or in the echoed script of the step, is not taken', () => {
    const log = [
      line('##[group]Run set -u'),
      line('\u001b[36;1mecho "x: error fake.script "\u001b[0m'),
      line('x: error fake.echoed y'),
      line('##[endgroup]'),
      line('accord/tickets/T-1.md: warning lint.sentinel contains "x: error fake.reason y"'),
      line('accord/tickets/T-1.md: error ac.missing no criteria'),
      EXIT,
    ].join('\n');
    expect(failingRules(log)).toEqual({ rules: ['ac.missing'] });
  });

  it('risk:regression without a rule id the line of the deletion check is given, not what the step wrote after it', () => {
    const refusal = 'T-1: an approved or done ticket cannot be deleted before it is dropped - restore the file';
    expect(failingRules([line('0 errors, 2 warnings'), line(refusal), line('no ticket file changed in this pull request - nothing to gate'), EXIT].join('\n'))).toEqual({ rules: [], line: refusal });
    const unreadable = 'T-2: dropped at the base but its ## Dropped reason cannot be read - fix it';
    expect(failingRules([line(unreadable), line('done'), EXIT].join('\n'))).toEqual({ rules: [], line: unreadable });
  });

  /** What the script's variables hold in the sentences below. */
  const SAMPLE: Record<string, string> = { changed_path: 'accord/archive/ST-9.md', added_path: 'accord/archive/ST-9/plan.md', id: 'ST-3' };
  /** The script's sentences that report and do not fail the check. */
  const NOT_A_REFUSAL = [
    'no ticket file changed in this pull request - nothing to gate',
    'not gating ST-3 - dropped and this pull request changes nothing outside accord/',
    'not gating ST-3 - not approved and this pull request changes nothing outside accord/',
  ];

  /** Every sentence the generated script itself prints, read from its text: an `echo` or `printf` of words, not the ones that hand a variable on. */
  function scriptSentences(): string[] {
    const code = workflowYml('@x/accord', '1.2.3').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    const printed = [...code.matchAll(/\b(?:echo|printf)\s+("(?:[^"\\]|\\.)*"|'[^']*')/g)].map((m) => m[1].slice(1, -1));
    return printed
      .filter((said) => /\s/.test(said.replace(/\$\{[^}]*\}|\$\w+/g, '').trim()))
      .map((said) =>
        said.replace(/\$\{?(\w+)\}?/g, (_, name: string) => {
          expect(SAMPLE[name], `a sample for $${name} in: ${said}`).toBeDefined();
          return SAMPLE[name];
        }),
      );
  }

  it('risk:regression every sentence of the generated script that fails the check is given as the failing line, also after a later step passed, and beside the rule ids', () => {
    const sentences = scriptSentences();
    expect(sentences).toEqual(expect.arrayContaining(NOT_A_REFUSAL));
    // the command the script runs says these on its own: the deletion lines of core, and why it did not run
    const refusals = [...sentences.filter((s) => !NOT_A_REFUSAL.includes(s)), deletionLine('T-1', 'not-dropped'), deletionLine('T-2', 'unreadable'), "the deletion check was not run: git cannot read the base 'x'"];
    expect(refusals.length).toBeGreaterThanOrEqual(9);
    const error = line('accord/tickets/T-4.md: error lint.heading-missing no ## Intent');
    for (const sentence of refusals) {
      const given = sentence.slice(0, 200);
      expect(failingRules([line(sentence), line('0 errors, 0 warnings'), EXIT].join('\n')), sentence).toEqual({ rules: [], line: given });
      expect(failingRules([error, line(sentence), line('0 errors, 0 warnings'), EXIT].join('\n')), sentence).toEqual({ rules: ['lint.heading-missing'], line: given });
    }
  });

  it('risk:regression a finding that only quotes a refusal sentence is not given as one', () => {
    const quoted = line('accord/tickets/T-1.md: warning lint.sentinel contains "T-1: its lane cannot drop after approval"');
    expect(failingRules([line('accord/tickets/T-1.md: error ac.missing no criteria'), quoted, EXIT].join('\n'))).toEqual({ rules: ['ac.missing'] });
  });

  it('risk:regression without a rule id or a deletion line, an error line is given, else the last line before the exit', () => {
    expect(failingRules([line('npm error code E404'), line('npm error 404 Not Found'), EXIT].join('\n'))).toEqual({ rules: [], line: 'npm error code E404' });
    expect(failingRules([line('##[error]The runner has received a shutdown signal.'), line('bye')].join('\n'))).toEqual({ rules: [], line: '##[error]The runner has received a shutdown signal.' });
    expect(failingRules([line('building'), line('the pin and the running version differ'), line(''), EXIT].join('\n'))).toEqual({ rules: [], line: 'the pin and the running version differ' });
    expect(failingRules('')).toEqual({ rules: [] });
    expect(failingRules(EXIT)).toEqual({ rules: [] });
  });

  it('risk:security the line given holds no control or escape character and is cut to 200 characters', () => {
    const found = failingRules([line(`\u001b]0;title\u0007\u001b[31mbad\u001b[0m\u0007\u009b2J\u202e ${'x'.repeat(400)}`), EXIT].join('\n')).line as string;
    expect(found.startsWith('bad xxx'), found).toBe(true);
    expect(found).toHaveLength(200);
    expect(/[\p{Cc}\p{Cf}]/u.test(found)).toBe(false);
  });
});

describe('the comments of the accord workflow', () => {
  // The number of a decision, a threat or a finding, or of a plan: none of them opens for a reader of the workflow, and a team numbers its own decisions the same way.
  const PRIVATE = /(?<![\w-])(?:D-\d+|L-\d{2}|T-\d+(?:\.\d+)*-\d+|(?:CR|WR|IN)-\d+|RVT-\d+|999\.\d+)(?![\w-])|(?<![\w.-])\d+(?:\.\d+)*-ac-\d+|\bPhase \d+|\bplan \d+\b/;
  // A line that names a public ticket is left out: every reader can open that ticket and the decisions it holds.
  const PUBLIC = /\b(?:ST|BUG)-LN-\d+\b/;
  const citing = (text: string): string[] => text.split(/\r?\n/).filter((l) => PRIVATE.test(l) && !PUBLIC.test(l)).map((l) => l.trim());

  it('risk:regression the generated workflow, and the workflow file of this repository, hold no private planning id, and keep the line that names a public ticket', () => {
    const own = readFileSync(new URL('../../../.github/workflows/accord.yml', import.meta.url), 'utf8');
    for (const [name, text] of [['generated', workflowYml('@x/accord', '1.2.3')], ['accord.yml', own]] as const) {
      expect.soft(citing(text), name).toEqual([]);
      expect(text, name).toContain('dropped its lane after approval (ST-LN-58 ');
    }
  });
});
