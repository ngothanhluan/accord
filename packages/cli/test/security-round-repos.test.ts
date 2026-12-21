// A security package for one recorded round reads every repository the round covered: `accord review-package <id> --security --round <k>` of a ticket planned across repositories prints a
// `### Repository <name>` section and `<name>:<path>` triggers for each other repository, over the range from the newest tip an earlier round recorded for it (else baseline_<name>) to the tip round k
// recorded. A round that recorded no tip of a repository says so. Real git in two sibling clones.
import { expect, it } from 'vitest';
import { commitAll, run, writeFiles } from './helpers/repo.js';
import { builtInTools, ONE_TOOLS_TASK, plannedTools, slice, task, toolsWt } from './helpers/repos-build.js';
import { reposCopy, useRepoSandboxes, type Repos } from './helpers/repos.js';

useRepoSandboxes();

const REVIEW = 'accord/tickets/ST-9/review.md';
const SECRET = 'class Tools { string password = "x"; }\n';

/** The part of a package from `### Repository tools` to the next heading of its own level or a higher one, or the end. */
function toolsSection(out: string): string {
  const at = out.indexOf('### Repository tools\n');
  if (at < 0) return '';
  const rest = out.slice(at);
  const next = rest.slice(4).search(/\n#{1,3} /);
  return next < 0 ? rest : rest.slice(0, next + 4);
}

interface Built {
  /** baseline_tools of the plan. */
  baseline: string;
  /** The tip of the tools slice after rounds 1 and 2. */
  a: string;
  b: string;
}

/**
 * ST-9 planned with one task in tools, built in tools twice (`a` is a plain change, `b` adds a secret-named string) with a commit here after each; review.md is written with two rounds whose heads are the
 * commits here. `tips` says what each round records: the `Repository tip:` lines it holds.
 */
async function twoRounds(r: Repos, tips: (a: string, b: string) => [string[], string[]]): Promise<Built> {
  const { toolsSha } = await plannedTools(r, ONE_TOOLS_TASK);
  const a = await builtInTools(r, { executorReport: false });
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 2;\n' });
  const h1 = commitAll(r.svc, 'svc round one');
  writeFiles(toolsWt(r), { 'src/Tools.cs': SECRET });
  const b = commitAll(toolsWt(r), 'tools round two');
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 3;\n' });
  const h2 = commitAll(r.svc, 'svc round two');
  const [first, second] = tips(a, b);
  const round = (n: number, head: string, lines: string[]): string => `## Round ${n} head ${head}\n\n${[...lines, 'No findings', 'Security: no pattern matched'].join('\n')}\n`;
  writeFiles(r.svc, { [REVIEW]: `Round record: 2\n\n${round(1, h1, first)}\n${round(2, h2, second)}` });
  commitAll(r.svc, 'review rounds');
  return { baseline: toolsSha, a, b };
}

it('risk:security a security round package prints the tools range of that round, from the tip an earlier round recorded, with its hunks and a tools: trigger', async () => {
  const r = reposCopy();
  await twoRounds(r, (a, b) => [[`Repository tip: tools slice 1 ${a}`], [`Repository tip: tools slice 1 ${b}`]]);

  const two = await run(['review-package', 'ST-9', '--security', '--round', '2'], r.svc);
  expect(two.code, two.out + two.err).toBe(0);
  const hunks = two.out.slice(two.out.indexOf('\n## Matched hunks\n') + 1);
  const section = toolsSection(hunks);
  expect(section).toContain('+class Tools { string password = "x"; }');
  // the range of round 2 starts at the tip round 1 recorded, so round 1's own change is not an added line of it
  expect(section).not.toContain('+class Tools { int one; }');
  expect(two.out).toContain('tools:src/Tools.cs:1: secret-name');

  // round 1 starts at baseline_tools and ends at the tip it recorded
  const one = await run(['review-package', 'ST-9', '--security', '--round', '1'], r.svc);
  expect(one.code, one.out + one.err).toBe(0);
  const first = toolsSection(one.out.slice(one.out.indexOf('\n## Matched hunks\n') + 1));
  expect(first).toContain('### Repository tools');
  expect(first).not.toContain('password');
  expect(one.out).not.toContain('tools:src/Tools.cs:1: secret-name');
}, 180_000);

it('risk:security a round that recorded no tip of tools prints a line naming tools and the round, in the triggers and in its section, and exits 0', async () => {
  const r = reposCopy();
  await twoRounds(r, (a) => [[`Repository tip: tools slice 1 ${a}`], []]);

  const res = await run(['review-package', 'ST-9', '--security', '--round', '2'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  const section = toolsSection(res.out.slice(res.out.indexOf('\n## Matched hunks\n') + 1));
  expect(section).toContain('(cannot tell: ');
  expect(section).toContain('round 2 recorded no tip of tools');
  // the triggers say it too, so a reviewer never reads "none" for a repository that was not read
  const triggers = res.out.slice(res.out.indexOf('## Security triggers'), res.out.indexOf('## Matched hunks'));
  expect(triggers).toContain('round 2 recorded no tip of tools');
  expect(triggers).not.toContain('(none: no pattern matched)');
}, 180_000);

it('risk:regression a ticket with no repo: work prints a security round package with no Repository section', async () => {
  const r = reposCopy();
  await plannedTools(r, [task(1, 'src/svc.ts', 'export#writes', 'none'), slice(1, '1')].join('\n'));
  writeFiles(r.svc, { 'src/svc.ts': 'export const svc = 2;\n' });
  const head = commitAll(r.svc, 'svc round one');
  writeFiles(r.svc, { [REVIEW]: `Round record: 2\n\n## Round 1 head ${head}\n\nNo findings\nSecurity: no pattern matched\n` });
  commitAll(r.svc, 'review round');

  const res = await run(['review-package', 'ST-9', '--security', '--round', '1'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).toContain('# Security package: ST-9 (');
  expect(res.out).toContain('\n## Checklist\n');
  expect(res.out).toContain('\n## Security triggers\n\n(none: no pattern matched)');
  expect(res.out).not.toContain('### Repository');
}, 180_000);
