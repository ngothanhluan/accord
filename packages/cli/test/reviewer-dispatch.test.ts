// GitHub #520: the PreToolUse hook refuses a reviewer (accord-reviewer, accord-reviewer-ui, accord-final-reviewer) dispatched at a model and effort accord prints for no reviewer of the ticket while the ticket is
// at review, and lists the pairs that are printed. Claude Code 2.1.339 sends `tool_input.effort`, so the hook compares model and effort (REVIEWER_EFFORT_CHECKED); the pure function is also checked with the effort
// comparison off, the owner's fallback for a host that sends none. The last case is the invariant: every pair `accord review-package` prints is allowed. Real git in temporary sandboxes, the release mocked to 0.34.0.
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { checkReviewerDispatch, loadSnapshot, REVIEWER_AGENTS, reviewerDispatchLine, reviewerRoute } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { building, CONFIG, laneTicket, P } from '../../../test/helpers/lane.js';
import { REVIEWER_EFFORT_CHECKED } from '../src/commands/hook.js';
import { hookEarly } from '../src/commands/hook-early.js';
import { loadFromFs } from '../src/load/fs.js';
import { withClaimPins } from '../src/load/claim-facts.js';
import { cleanup, commitMsg, gitRun, run, writeFiles } from './helpers/repo.js';
import { claimedRepo, codeCommit, reviewed, should } from './helpers/review-budget.js';

vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.34.0' } };
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

/**
 * A lane `lane` ticket claimed at `pin`, approved, with both plan tasks done in the ledger and a review.md of round 1 with one open finding and no verdict, so progressOf says review. `extra` are config
 * lines left in the working tree.
 */
function atReview(pin = '0.34.0', lane = 'M', extra = ''): string {
  const files: Record<string, string> = {};
  building(files, 'T-1', { lane });
  const repo = reviewed(pin, [{ lines: [should(1)] }], { extra: { [P('T-1')]: files[P('T-1')] } });
  dirs.push(repo);
  writeFiles(repo, { 'accord/tickets/T-1/ledger.md': ['## Tasks', '- task 1 done abc1234', '- task 2 done abc1234', ''].join('\n') });
  commitMsg(repo, 'T-1 ledger');
  if (extra !== '') writeFiles(repo, { 'accord/config.yml': CONFIG + extra });
  return repo;
}

const input = (repo: string, toolInput: Record<string, unknown>, tool = 'Agent') =>
  JSON.stringify({ session_id: 's-1', cwd: repo, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { description: 'review', prompt: 'review the package', ...toolInput } });
const dispatch = async (repo: string, toolInput: Record<string, unknown>, tool = 'Agent') => {
  const r = await run(['hook', 'pre-tool-use'], repo, {}, input(repo, toolInput, tool));
  expect(r.code).toBe(0);
  expect(r.err).toBe('');
  return JSON.parse(r.out) as { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } };
};
const reasonOf = (out: Awaited<ReturnType<typeof dispatch>>): string | undefined => (out.hookSpecificOutput?.permissionDecision === 'deny' ? out.hookSpecificOutput.permissionDecisionReason : undefined);
const reviewer = (o: Record<string, unknown>) => ({ subagent_type: 'accord-reviewer', ...o });

it('risk:regression the probe says Claude Code sends effort, so the hook compares model and effort', () => {
  expect(REVIEWER_EFFORT_CHECKED).toBe(true);
});

it('risk:security a reviewer dispatched at a pair accord prints for no reviewer is refused with the right pairs listed; a printed pair is allowed', async () => {
  const repo = atReview();
  const refused = reasonOf(await dispatch(repo, reviewer({ model: 'haiku' })));
  expect(refused).toContain('accord: accord-reviewer for T-1 was dispatched with model=haiku effort=medium, a pair accord prints for no reviewer of this ticket');
  expect(refused).toContain('model=sonnet effort=medium (no lens, no trigger)');
  expect(refused).toContain('model=opus effort=high (lens adversarial');
  expect(refused).toContain('the reviewer: line of accord review-package names the one for this review');
  // the sonnet medium pair, the agent file's own, and the adversarial pair opus high
  expect(await dispatch(repo, reviewer({ model: 'sonnet', effort: 'medium' }))).toEqual({});
  expect(await dispatch(repo, reviewer({}))).toEqual({});
  expect(await dispatch(repo, reviewer({ model: 'opus', effort: 'high' }))).toEqual({});
  // a printed model at an effort that is no printed pair, or with the agent file's effort left in, is refused
  expect(reasonOf(await dispatch(repo, reviewer({ model: 'sonnet', effort: 'low' })))).toContain('was dispatched with model=sonnet effort=low');
  expect(reasonOf(await dispatch(repo, reviewer({ model: 'opus' })))).toContain('was dispatched with model=opus effort=medium');
  // the Task tool carries the same call
  expect(reasonOf(await dispatch(repo, reviewer({ model: 'haiku' }), 'Task'))).toContain('model=haiku');
}, 240_000);

it('risk:calculation models.reviewer.lane.M.model opus: a dispatch with no model (the agent file keeps sonnet) is refused and the reason names opus', async () => {
  const repo = atReview('0.34.0', 'M', 'models:\n  reviewer:\n    lane:\n      M: { model: opus }\n');
  const reason = reasonOf(await dispatch(repo, reviewer({})));
  expect(reason).toContain('was dispatched with model=sonnet effort=medium');
  expect(reason).toContain('model=opus effort=medium (no lens, no trigger)');
  expect(await dispatch(repo, reviewer({ model: 'opus', effort: 'medium' }))).toEqual({});
}, 240_000);

it('risk:security accord-final-reviewer prints opus: sonnet is refused, opus allowed', async () => {
  const repo = atReview();
  const reason = reasonOf(await dispatch(repo, { subagent_type: 'accord-final-reviewer', model: 'sonnet', effort: 'medium' }));
  expect(reason).toContain('accord-final-reviewer for T-1 was dispatched with model=sonnet effort=medium');
  expect(reason).toContain('model=opus effort=medium (no lens, no trigger)');
  expect(await dispatch(repo, { subagent_type: 'accord-final-reviewer', model: 'opus' })).toEqual({});
  expect(await dispatch(repo, { subagent_type: 'accord-final-reviewer' })).toEqual({});
}, 240_000);

it('risk:security the hook cannot see the lens: an adversarial dispatch at the reviewer default passes (the accepted residual)', async () => {
  const repo = atReview();
  expect(await dispatch(repo, { ...reviewer({ model: 'sonnet', effort: 'medium' }), prompt: 'run lens adversarial on lens-adversarial.md' })).toEqual({});
}, 240_000);

it('risk:regression allowed without a check: the judge, the foreign reviewer, other tools, a ticket claimed at 0.33.1, a lane S ticket, unparsable stdin', async () => {
  const repo = atReview();
  for (const agent of ['accord-judge', 'accord-foreign-reviewer', 'general-purpose']) expect(await dispatch(repo, { subagent_type: agent, model: 'haiku' })).toEqual({});
  expect(await run(['hook', 'pre-tool-use'], repo, {}, 'not json')).toMatchObject({ code: 0, out: '{}\n' });
  const old = atReview('0.33.1');
  expect(await dispatch(old, reviewer({ model: 'haiku' }))).toEqual({});
  const small = atReview('0.34.0', 'S');
  expect(await dispatch(small, reviewer({ model: 'haiku' }))).toEqual({});
}, 360_000);

it('risk:regression a ticket still at build is allowed any reviewer dispatch', async () => {
  const repo = claimedRepo('0.34.0', { 'accord/tickets/T-1.md': laneTicket('T-1', { lane: 'M' }) });
  dirs.push(repo);
  codeCommit(repo, 'one');
  expect(await dispatch(repo, reviewer({ model: 'haiku' }))).toEqual({});
}, 240_000);

/** The snapshot the hook judges: the working tree, the claim pin read from git. */
function snapshotOf(repo: string): RepoSnapshot {
  return withClaimPins(repo, { ...loadSnapshot(loadFromFs(repo)), git: { commit: 'HEAD', authors: {} } }, 'T-1');
}

it('risk:calculation the pure check compares the effort only when asked: an effort that is no printed pair is refused with the check on and allowed with it off', () => {
  const repo = atReview();
  const snap = snapshotOf(repo);
  expect(checkReviewerDispatch(snap, 'T-1', 'accord-reviewer', 'sonnet', 'low', true)).toContain('model=sonnet effort=low');
  expect(checkReviewerDispatch(snap, 'T-1', 'accord-reviewer', 'sonnet', 'low', false)).toBeUndefined();
  expect(checkReviewerDispatch(snap, 'T-1', 'accord-reviewer', 'sonnet', 'low')).toBeUndefined();
  // with the check off the refusal prints the model alone for the dispatch and still prints effort= for each pair
  const off = checkReviewerDispatch(snap, 'T-1', 'accord-reviewer', 'haiku', 'low', false);
  expect(off).toContain('was dispatched with model=haiku, a pair accord prints');
  expect(off).toContain('model=sonnet effort=medium');
  // a model or an effort that names nothing comparable is allowed
  expect(checkReviewerDispatch(snap, 'T-1', 'accord-reviewer', 'inherit', undefined, true)).toBeUndefined();
  expect(checkReviewerDispatch(snap, 'T-1', 'accord-reviewer', 'sonnet', 'turbo', true)).toBeUndefined();
  expect(checkReviewerDispatch(snap, 'T-1', 'accord-judge', 'haiku', 'low', true)).toBeUndefined();
}, 240_000);

it('risk:regression every pair accord review-package prints for the ticket is allowed by the check (the printed pairs invariant)', async () => {
  const keys =
    'sensitive:\n  auth: [src/auth/]\nmodels:\n  reviewer:\n    lane:\n      L: { model: opus }\n    lens:\n      security: { model: sonnet, effort: high }\n    trigger:\n      sensitive: { effort: high }\n';
  const repo = atReview('0.34.0', 'L', keys);
  writeFiles(repo, { 'src/auth/login.ts': 'export const login = 1;\n' });
  // only the new path: a committed accord/config.yml would itself be a security trigger of every package
  gitRun(repo, 'add', 'src/auth/login.ts');
  gitRun(repo, 'commit', '-q', '-m', 'auth code');
  const baseline = /baseline: (\S+)/.exec(readFileSync(join(repo, 'accord/tickets/T-1/plan.md'), 'utf8'))?.[1] ?? '';
  const snap = snapshotOf(repo);
  const printed: { agent: string; model: string; effort: string }[] = [];
  const read = (text: string): void => {
    for (const m of text.matchAll(/dispatch (accord-[a-z-]+) model=(\w+) effort=(\w+)/g)) printed.push({ agent: m[1], model: m[2], effort: m[3] });
  };
  for (const args of [['review-package', 'T-1', '--out', 'p.md'], ['review-package', 'T-1', '--security', '--out', 's.md'], ['review-package', 'T-1', '--base', baseline, '--out', 'f.md']]) {
    const r = await run(args, repo);
    expect(r.code, r.err + r.out).toBe(0);
    read(r.out);
    read(readFileSync(join(repo, '.accord-reports', 'T-1', args[args.length - 1]), 'utf8'));
  }
  expect(printed.some((p) => p.agent === 'accord-final-reviewer')).toBe(true);
  expect(printed.length).toBeGreaterThanOrEqual(4);
  for (const p of printed) expect(checkReviewerDispatch(snap, 'T-1', p.agent, p.model, p.effort, true), `${p.agent} ${p.model} ${p.effort}`).toBeUndefined();
  // the pair that model and effort of the lane L key and the sensitive trigger give is among them
  expect(printed.some((p) => p.model === 'opus' && p.effort === 'high')).toBe(true);
}, 360_000);

it('risk:regression every dispatch line accord prints for a model it cannot name, with or without an effort, is allowed by the check', () => {
  const repo = atReview('0.34.0', 'M');
  const snap = snapshotOf(repo);
  const configs: Record<string, unknown>[] = [
    { reviewer: { lens: { adversarial: { model: 'claude-fable-5' } } } },
    { reviewer: { lane: { M: { model: 'claude-fable-5', effort: 'low' } } } },
    { reviewer: { trigger: { sensitive: { model: 'claude-fable-5', effort: 'max' } } }, 'reviewer.final': { lane: { M: { model: 'claude-fable-5', effort: 'xhigh' } } } },
    { reviewer: { model: 'claude-fable-5', lens: { security: { model: 'inherit', effort: 'xhigh' } } } },
    { reviewer: { model: 'claude-opus-4-5', lane: { M: { model: 'claude-fable-5', effort: 'high' } } } },
  ];
  const states = [[], ['security'], ['sensitive'], ['security', 'sensitive']] as const;
  let lines = 0;
  for (const models of configs) {
    const config = { ...snap.config, models } as RepoSnapshot['config'];
    const judged = { ...snap, config } as RepoSnapshot;
    for (const agent of ['accord-reviewer', 'accord-final-reviewer']) {
      for (const lens of agent === 'accord-reviewer' ? [undefined, 'adversarial', 'smell', 'security'] : [undefined]) {
        for (const triggers of states) {
          const final = agent === 'accord-final-reviewer';
          const line = reviewerDispatchLine(agent, reviewerRoute(config, { route: final ? 'reviewer.final' : 'reviewer', ...(lens === undefined ? {} : { lens }), lane: 'M', triggers: [...triggers] }));
          const model = /model=(\w+)/.exec(line)?.[1];
          const effort = /effort=(\w+)/.exec(line)?.[1];
          lines += 1;
          expect(checkReviewerDispatch(judged, 'T-1', agent, model, effort, true), `${JSON.stringify(models)} ${agent} ${lens} ${triggers.join('+')}: ${line}`).toBeUndefined();
        }
      }
    }
  }
  expect(lines).toBe(configs.length * 20);
}, 240_000);

it('risk:regression the early path (stdin alone) leaves every reviewer agent to the CLI and still answers the judge and the foreign reviewer at once', () => {
  const early = (agent: string): { code: number | undefined; out: string } => {
    let out = '';
    const sink = { write: (t: string): boolean => ((out += t), true) } as unknown as NodeJS.WritableStream;
    const stdin = JSON.stringify({ tool_name: 'Agent', tool_input: { subagent_type: agent, model: 'haiku' } });
    return { code: hookEarly({ cwd: tmpdir(), stdout: sink, stderr: sink, stdin }, 'pre-tool-use'), out };
  };
  for (const agent of REVIEWER_AGENTS) expect(early(agent), agent).toEqual({ code: undefined, out: '' });
  for (const agent of ['accord-judge', 'accord-foreign-reviewer']) expect(early(agent), agent).toEqual({ code: 0, out: '{}\n' });
});

it('risk:security with models.reviewer.trigger.security set, the pair of a package that names the trigger and the pair of one that does not are both allowed (the hook does not depend on which trigger a round read)', () => {
  const repo = atReview('0.34.0', 'M', 'models:\n  reviewer:\n    trigger:\n      security: { model: opus, effort: max }\n');
  const snap = snapshotOf(repo);
  expect(checkReviewerDispatch(snap, 'T-1', 'accord-reviewer', 'opus', 'max', true)).toBeUndefined();
  expect(checkReviewerDispatch(snap, 'T-1', 'accord-reviewer', 'sonnet', 'medium', true)).toBeUndefined();
  expect(checkReviewerDispatch(snap, 'T-1', 'accord-reviewer', 'haiku', 'medium', true)).toContain('model=opus effort=max (no lens, trigger security)');
}, 240_000);
