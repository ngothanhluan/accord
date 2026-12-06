// 12-ac-6: the commands the build-stage skills forbid (`never run` and a backticked command) are named by no string literal of the task gate and no instruction line of a build-stage skill as a step to run.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { skills } from '../src/index.js';

/** Every backticked command that follows `never run` (any case) in a text, each once, in order of first appearance. */
export function forbiddenActions(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/never run\s+`([^`]+)`/gi)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

const BUILD_NO_PLAN = './build-no-plan.md';

/**
 * The lines that tell the agent to run a forbidden command: a sentence with `run` and, after it, a backticked forbidden command, that holds no `never`. A line that names ./build-no-plan.md may run
 * `accord tests baseline`, as the build stage allows once the plan stage has been left. Each result is `line <n>: <text>`.
 */
export function offences(forbidden: readonly string[], lines: readonly string[]): string[] {
  const out: string[] = [];
  lines.forEach((line, i) => {
    for (const sentence of line.split(/(?<=[.;:!?])\s+/)) {
      if (/\bnever\b/i.test(sentence)) continue;
      const at = sentence.search(/\brun\b/i);
      if (at < 0) continue;
      const after = sentence.slice(at);
      const hit = forbidden.find((c) => after.includes('`' + c) && !(c === 'accord tests baseline' && line.includes(BUILD_NO_PLAN)));
      if (hit !== undefined) out.push(`line ${i + 1}: ${line.trim()}`);
    }
  });
  return out;
}

/** Every string and template literal of a TypeScript source, comments and regular-expression literals skipped; an escape keeps its character. */
export function literals(source: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const two = source.slice(i, i + 2);
    if (two === '//') {
      while (i < source.length && source[i] !== '\n') i++;
    } else if (two === '/*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 2;
    } else if (c === "'" || c === '"' || c === '`') {
      let text = '';
      i++;
      while (i < source.length && source[i] !== c) {
        if (source[i] === '\\') i++;
        text += source[i] ?? '';
        i++;
      }
      i++;
      out.push(text);
    } else if (c === '/' && /[=(,:!&|?{};]\s*$/.test(source.slice(Math.max(0, i - 8), i))) {
      // a regular-expression literal: read to its closing slash, which an escape or a class does not end
      let inClass = false;
      i++;
      while (i < source.length && (inClass || source[i] !== '/') && source[i] !== '\n') {
        if (source[i] === '\\') i++;
        else if (source[i] === '[') inClass = true;
        else if (source[i] === ']') inClass = false;
        i++;
      }
      i++;
    } else {
      i++;
    }
  }
  return out;
}

/** The literals of a gate source that name a forbidden command at all: a gate message never names one. */
export const literalOffences = (forbidden: readonly string[], source: string): string[] => literals(source).filter((l) => forbidden.some((c) => l.includes(c)));

const read = (path: string): string => {
  const file = fileURLToPath(new URL('../../../' + path, import.meta.url));
  expect(existsSync(file), path).toBe(true);
  return readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
};
const buildSkills = Object.entries(skills)
  .filter(([key]) => /^accord\/build[^/]*\.md$/.test(key))
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

it('risk:regression forbiddenActions reads the commands the build skills say never to run (12-ac-6, D-07)', () => {
  const found = new Set(buildSkills.flatMap(([, text]) => forbiddenActions(text)));
  expect([...found].sort()).toEqual(['accord gate plan', 'accord tests baseline', 'build.regenerate']);
  expect(forbiddenActions('Never RUN `a b` and never run `c`, then run `d`')).toEqual(['a b', 'c']);
});

it('risk:regression offences flags a line that says to run a forbidden command and passes one that forbids or only names it (12-ac-6, D-07)', () => {
  const forbidden = ['accord gate plan', 'accord tests baseline'];
  expect(offences(forbidden, ['The plan changed, then run `accord gate plan`.'])).toHaveLength(1);
  expect(offences(forbidden, ['first line', 'then run `accord gate plan <id>` now'])).toEqual(['line 2: then run `accord gate plan <id>` now']);
  expect(offences(forbidden, ['never run `accord gate plan` to clear it'])).toEqual([]);
  expect(offences(forbidden, ['`./plan.md` reviews it (critic, then `accord gate plan`)'])).toEqual([]);
  expect(offences(forbidden, ['run `accord tests baseline` here'])).toHaveLength(1);
  expect(offences(forbidden, ['run `accord tests baseline` as `./build-no-plan.md` says'])).toEqual([]);
  expect(offences(forbidden, ['run `accord anchor <id>` and read the file'])).toEqual([]);
});

it('risk:regression a gate message that tells the agent to run a forbidden command is caught (12-ac-6, D-07)', () => {
  const forbidden = ['accord gate plan'];
  const bad = "// run `accord gate plan` is a comment\nreturn fail('plan.md changed: run `accord gate plan` to clear it');";
  expect(literalOffences(forbidden, bad)).toEqual(['plan.md changed: run `accord gate plan` to clear it']);
  const good = "return fail('plan.md changed: show the owner the diff'); // run `accord gate plan` is a comment\nconst re = /it's 'x'/;";
  expect(literalOffences(forbidden, good)).toEqual([]);
  expect(literals('const a = `x ${1} y`, b = "q\\"r";')).toEqual(['x ${1} y', 'q"r']);
});

it('risk:regression no literal of the task gate and no instruction line of a build-stage skill tells the agent to run a forbidden command (12-ac-6, D-07)', () => {
  expect(buildSkills.length).toBeGreaterThanOrEqual(3);
  const forbidden = [...new Set(buildSkills.flatMap(([, text]) => forbiddenActions(text)))];
  expect(forbidden.length).toBeGreaterThanOrEqual(3);
  for (const [key, text] of buildSkills) expect(offences(forbidden, text.split('\n')), key).toEqual([]);
  const task = read('packages/core/src/gate/task.ts');
  const read5 = literals(task);
  expect(read5.length, 'the scan read the string literals of gate/task.ts').toBeGreaterThan(5);
  expect(read5.some((l) => l.startsWith('plan.md changed since its plan_hash was recorded')), 'the scan reached the plan-changed message').toBe(true);
  expect(literalOffences(forbidden, task)).toEqual([]);
});

it('risk:regression the lane S skill states the grounds rule at round 2 from accord 0.4.1, as the code and review-record.md do (12-ac-6, D-07)', () => {
  const grounds = skills['accord/review-record.md'].split('\n').find((l) => l.startsWith('- The grounds rule uses the same count'));
  expect(grounds, 'review-record.md holds the grounds line').toBeDefined();
  expect(grounds).toContain('from round 2 (accord 0.4.1 and later; round 3 and Shoulds only before it)');
  const bullet = skills['accord/lane-s.md'].split('\n').find((l) => l.includes('**Grammar.**'));
  expect(bullet, 'lane-s.md holds the Grammar bullet').toBeDefined();
  expect(bullet).toContain('from round 2 (accord 0.4.1 and later; round 3 and Shoulds only before it): a new Must or Should also needs');
  expect(bullet).not.toContain('A new Should from round 3 also needs');
});
