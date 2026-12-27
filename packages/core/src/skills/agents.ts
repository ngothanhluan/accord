// Agent definitions as data: one authored file under agents/ becomes `.claude/agents/<name>.md`, with the
// model and effort filled in from `models:` in config.yml, falling back per field to AGENT_DEFAULTS, whose values and
// reasons docs/design.md gives under Routing.
// `route` is an authoring key and never ships. Same marker-and-hash drift rule as skills (D-111).
import { Document, Scalar, isScalar } from 'yaml';
import { agents } from '../generated/agents.js';
import { normaliseText, stringNumerics } from '../load/frontmatter.js';
import { contentHash, markerHash, readSource, stamp, withoutMarker } from './render.js';
import type { AgentKey } from '../generated/agents.js';
import type { AccordConfig, AgentAdditions, AgentRole, Effort, McpDefinition, McpEntry, RouteKey } from '../model/snapshot.js';
import type { SkillFile } from './targets.js';

export const agentDir = '.claude/agents';

export const AGENT_DEFAULTS: Record<RouteKey, { model: string; effort: Effort }> = {
  scout: { model: 'haiku', effort: 'low' },
  critic: { model: 'opus', effort: 'high' },
  planner: { model: 'opus', effort: 'high' },
  executor: { model: 'sonnet', effort: 'high' },
  // Phase 10.1 round r3 (docs/benchmark/round-r3.md): the owner accepted sonnet medium on 2026-12-04 (was sonnet high).
  reviewer: { model: 'sonnet', effort: 'medium' },
  // Phase 10.1 round r3 (docs/benchmark/round-r3.md): the owner accepted opus medium on 2026-12-04 (was opus high).
  'reviewer.final': { model: 'opus', effort: 'medium' },
  verifier: { model: 'sonnet', effort: 'medium' },
  debugger: { model: 'opus', effort: 'high' },
  researcher: { model: 'sonnet', effort: 'high' },
  // Phase 10 D-11: the judge's own key, so `models.judge` sets its model and effort and `models.reviewer` no longer does. Sonnet, high is what it rendered under the reviewer route; Phase 10.1's round r3 measured it (docs/benchmark/round-r3.md) and the owner kept sonnet high on 2026-12-04.
  judge: { model: 'sonnet', effort: 'high' },
};

// ST-LN-80: files accord rendered before and no longer renders. `skills sync` and `accord upgrade` remove one when its
// marker is intact; an edited copy stays.
// Phase 08.6 (D-05): the auditor's agent file retires the same way: an intact copy goes, an edited one stays.
// Phase 7 (07-01): the accord skill stopped loading these reference files; the stage skills still render their own.
// Phase 8.3 (08.3-05): the accord folder renders finish, lane, lane-r, lane-s and scout again, so they leave this list in that commit; `security` and `upgrade` stay.
// Phase 8.3 (08.3-24): `review-foreign` joins them. The foreign review became the command `accord-review-pr`; `accord/review-foreign.md` rendered from v0.8.0 to v0.10.0 and under no other name in this folder.
// Phase 8.3 (08.3-23): `onboard` joins them. The onboarding text became the command `accord-onboard`; `accord/onboard.md` rendered from v0.5.0 to v0.10.0 and under no other name.
// Phase 8.3 (08.3-25): `comments` joins them. The pull request feedback text became the command `accord-resolve-pr`; `accord/comments.md` rendered from v0.4.0 to v0.10.0 and under no other name.
const RETIRED_ACCORD_REFS = ['comments', 'onboard', 'review-foreign', 'security', 'upgrade'];

// Phase 8.3 D-01: command folders accord rendered and no longer renders, by installed folder name. Each list is every file the folder rendered in any
// release (SKILL.md plus the basename of each `loads:` entry, over the tags that held it), sorted by code point. A command that stops rendering is added
// here in the same commit, so `skills sync` and `accord upgrade` remove its intact files and `skills sync` the emptied folder; an edited file stays.
// `accord-queue`: v0.8.0 to v0.10.0 (queue/SKILL.md loaded ids.md, ask.md and similar.md in each).
// `accord-continue`, `accord-pickup`: v0.8.0 to v0.10.0 plus the branch (review-security.md, and security.md under its old name), the union of their `loads:` basenames.
// `accord-approach`: v0.2.0 to v0.10.0 (ask.md; critique.md from v0.4.0; approval.md and scout.md from v0.4.1; the branch renders the same five).
// `accord-intent`: v0.2.0 to v0.10.0 (ask, ids; lane.md from v0.3.0; research.md from v0.4.0; scout.md and discuss.md from v0.4.1; the branch renders the same seven).
// `accord-new`: v0.8.0 to v0.10.0 plus the branch (queue.md and review-security.md; security.md came from `review/security.md`; epic.md from `new/epic.md`).
// `accord-plan`: v0.2.0 to v0.10.0 (ask.md, baseline.md and critique.md from v0.2.0; legacy-round1.md from v0.4.1; resume.md from v0.6.0; the branch adds plan-baseline.md, plan-critique.md and plan-legacy-round1.md).
// `accord-build`: v0.2.0 to v0.10.0 (ask.md from v0.2.0; scout.md from v0.4.1; no-plan.md from v0.5.0; baseline.md from v0.5.1; waves.md from v0.6.0; the branch adds build-no-plan.md, build-waves.md and plan-baseline.md).
// `accord-review`: v0.2.0 to v0.10.0 (record.md and ask.md from v0.2.0; security.md from v0.7.0; the branch renders review-security.md for it).
// `accord-verify`: v0.2.0 to v0.10.0 (ci.md, ids.md, worktree.md, ask.md, failure.md from v0.2.0; finish.md from v0.3.0; resume.md from v0.6.0; writer.md from v0.7.0; deferred.md from v0.8.0; the branch renders verify-ci.md, verify-deferred.md and verify-writer.md in the folder).
export const RETIRED_SKILL_FOLDERS: Readonly<Record<string, readonly string[]>> = {
  'accord-approach': ['SKILL.md', 'approval.md', 'ask.md', 'critique.md', 'scout.md'],
  'accord-build': ['SKILL.md', 'ask.md', 'baseline.md', 'build-no-plan.md', 'build-waves.md', 'no-plan.md', 'plan-baseline.md', 'scout.md', 'waves.md'],
  'accord-continue': [
    'SKILL.md', 'ask.md', 'failure.md', 'finish.md', 'ids.md', 'lane-r.md', 'lane-s.md', 'lane.md', 'review-security.md', 'scout.md', 'security.md', 'similar.md', 'worktree.md',
  ],
  'accord-intent': ['SKILL.md', 'ask.md', 'discuss.md', 'ids.md', 'lane.md', 'research.md', 'scout.md'],
  'accord-new': [
    'SKILL.md', 'ask.md', 'epic.md', 'failure.md', 'finish.md', 'ids.md', 'lane-r.md', 'lane-s.md', 'lane.md', 'queue.md', 'review-foreign.md', 'review-security.md', 'route.md', 'scout.md',
    'security.md', 'similar.md', 'worktree.md',
  ],
  'accord-pickup': ['SKILL.md', 'ask.md', 'failure.md', 'ids.md', 'worktree.md'],
  'accord-plan': ['SKILL.md', 'ask.md', 'baseline.md', 'critique.md', 'legacy-round1.md', 'plan-baseline.md', 'plan-critique.md', 'plan-legacy-round1.md', 'resume.md'],
  'accord-queue': ['SKILL.md', 'ask.md', 'ids.md', 'similar.md'],
  'accord-review': ['SKILL.md', 'ask.md', 'record.md', 'review-security.md', 'security.md'],
  'accord-verify': ['SKILL.md', 'ask.md', 'ci.md', 'deferred.md', 'failure.md', 'finish.md', 'ids.md', 'resume.md', 'verify-ci.md', 'verify-deferred.md', 'verify-writer.md', 'worktree.md', 'writer.md'],
};

// `accord-upgrade` still renders. From v0.8.0 to v0.38.1 it also loaded these two files, only because worktree.md links them, while its own rule told the agent to use neither, so every upgrade read
// them for nothing. `skills sync` and `accord upgrade` remove an intact copy and keep an edited one.
const UPGRADE_RETIRED: readonly string[] = ['failure.md', 'ids.md'];

export const RETIRED_FILES: readonly string[] = [
  agentDir + '/accord-architect.md',
  agentDir + '/accord-auditor.md',
  ...['.claude/skills', '.agents/skills'].flatMap((dir) => RETIRED_ACCORD_REFS.map((name) => dir + '/accord/' + name + '.md')),
  ...['.claude/skills', '.agents/skills'].flatMap((dir) =>
    Object.entries(RETIRED_SKILL_FOLDERS).flatMap(([folder, held]) => held.map((file) => dir + '/' + folder + '/' + file)),
  ),
  ...['.claude/skills', '.agents/skills'].flatMap((dir) => UPGRADE_RETIRED.map((file) => dir + '/accord-upgrade/' + file)),
];

// Phase 11 Security Ruling (T-11-02): the foreign reviewer routes to `reviewer` and the judge to its own `judge` key (Phase 10 D-11), but their guarantee is that no text in a pull request can make
// them run a command (docs/design.md, Agents). So no `agents:` addition ever reaches their files: `agentTargets` renders them with no extra, whatever `agents:` holds.
export const NO_ADDITIONS: readonly AgentKey[] = ['judge.md', 'foreign-reviewer.md'];

// Phase 11 D-07 (Ruling R15, R16): a static agent file cannot depend on the ticket (Claude Code preloads a listed skill into every dispatch), so `ui.build` and `ui.review` each render
// a second copy of the executor and of the reviewer, under its own name, that carries the skill. `accord brief` names the executor copy for a `ui: true` ticket, and the review dispatch
// names the reviewer copy for the `ui` lens. The plain agents never carry the skill, and the judge and the foreign reviewer are never copied (NO_ADDITIONS).
export const UI_EXECUTOR = 'accord-executor-ui';
export const UI_REVIEWER = 'accord-reviewer-ui';
// The final review's `ui` lens runs on the final reviewer's model, so it needs its own copy of the UI reviewer: the per-round copy runs on the cheaper reviewer model, and a ticket's closing UI judgement would
// otherwise be the one final check on that model. It replaces the single UI reviewer the final review used before, and renders only when `ui.review` is set.
export const UI_FINAL_REVIEWER = 'accord-final-reviewer-ui';
/** The agent that lists the gray areas of a ticket for the discuss stage. It renders on the `planner` route, takes that route's additions and writes no file. */
export const DISCUSSER_AGENT = 'accord-discusser';
/** Every executor agent a session may be told to dispatch for a task: the plain one, and the UI one when `ui.build` is set. */
export const EXECUTOR_AGENTS: readonly string[] = ['accord-executor', UI_EXECUTOR];
/**
 * GitHub #520: the lens reviewers a session dispatches while a ticket is at review, which the PreToolUse hook judges against the pairs `accord review-package` prints. The judge and the foreign reviewer
 * are not lens reviewers and are never judged. The early hook path (hook-early.ts) imports this list, and the launcher's literal copy (launcher/accord.mjs) is pinned to it by a core test.
 */
export const REVIEWER_AGENTS: readonly string[] = ['accord-reviewer', UI_REVIEWER, 'accord-final-reviewer', UI_FINAL_REVIEWER];

// Phase 11 D-02 (the lock Ruling): the tools a team may never add to a role, because the role's authored rule forbids them. One row per route key, the names the
// agent's own text rules out; a tool is compared on the name before its `(` (`Bash(git push *)` is `Bash`), without regard to case. An `mcp__<server>__*` entry
// is never refused (D-03). `agentTargets` renders around a refused entry and never throws; `accord skills sync` and `lint.agents-config` report it by name.
// WR-04: the tools that run a command in the background, change the working folder, or reach outside the session (publish, schedule, message). A role that runs no command (the researcher, the scout,
// the critic and the planner) locks all of them from this one list, so a row cannot drift from the others; a reviewer runs tests and git, so it locks only the tools that reach outside (OUTWARD_TOOLS).
const OUTWARD_TOOLS: readonly string[] = ['Artifact', 'ShareOnboardingGuide', 'RemoteTrigger', 'CronCreate', 'SendMessage'];
const NO_OUTREACH: readonly string[] = ['Monitor', 'EnterWorktree', 'ExitWorktree', ...OUTWARD_TOOLS, 'TaskStop'];

export const AGENT_LOCKS: Readonly<Record<AgentRole, readonly string[]>> = {
  // scout.md and critic.md: "you read; you never edit a file", and neither runs a command or dispatches another agent
  scout: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell', ...NO_OUTREACH, 'Agent', 'Task'],
  critic: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash', 'PowerShell', ...NO_OUTREACH, 'Agent', 'Task'],
  // planner.md: "you write only plan.md (direction.md in direction mode)"; it holds Write and Edit for that, runs no command and dispatches no agent
  planner: ['Bash', 'PowerShell', 'NotebookEdit', ...NO_OUTREACH, 'Agent', 'Task'],
  // executor.md: it builds, writes code, runs commands and commits, and never dispatches another agent
  executor: ['Agent', 'Task'],
  // reviewer.md: "you never edit a file"; a reviewer reads, runs tests and runs git to read, and never dispatches another agent
  reviewer: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', ...OUTWARD_TOOLS, 'Agent', 'Task'],
  'reviewer.final': ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', ...OUTWARD_TOOLS, 'Agent', 'Task'],
  // verifier.md and debugger.md: each writes one file (verification.md, debug.md) with Write and Edit and runs commands; neither edits a notebook or dispatches another agent
  verifier: ['NotebookEdit', 'Agent', 'Task'],
  debugger: ['NotebookEdit', 'Agent', 'Task'],
  // researcher.md: "you write no file and run no command"; it authors `disallowedTools` and no `tools`, so this row is that list, and any `tools` entry is refused (RESEARCHER_NO_TOOLS)
  researcher: ['Edit', 'Write', 'NotebookEdit', 'Bash', 'PowerShell', ...NO_OUTREACH, 'Agent', 'Task'],
};

/** The rule text of each role that a refused entry quotes: what the agent's own definition says it never does. */
const LOCK_RULE: Readonly<Record<AgentRole, string>> = {
  scout: 'the scout only reads; it never edits a file, runs a command or dispatches another agent',
  critic: 'the critic only reads; it never edits a file, runs a command or dispatches another agent',
  planner: 'the planner writes plan.md and direction.md only; it runs no command, edits no notebook and dispatches no agent',
  executor: 'the executor never dispatches another agent',
  reviewer: 'the reviewer never edits a file and never dispatches another agent',
  'reviewer.final': 'the final reviewer never edits a file and never dispatches another agent',
  verifier: 'the verifier edits no notebook and dispatches no agent',
  debugger: 'the debugger edits no notebook and dispatches no agent',
  researcher: 'the researcher only reads and searches',
};

/** The researcher authors no `tools` allowlist (it inherits what a subagent gets, less its `disallowedTools`), so an `agents.researcher.tools` entry adds nothing and is refused whatever it names (T-11-05). */
const RESEARCHER_NO_TOOLS = 'the researcher authors no tools allowlist, so a tools entry adds nothing; it reads and searches with what its subagent gets, less the tools its rule forbids';

/** One entry of `agents.<role>` that accord refuses. `index` is the entry's place in its list, for the lint pointer; `reason` is one text with its fix. */
export interface AgentProblem {
  role: AgentRole;
  field: 'tools' | 'mcp';
  index: number;
  entry: string;
  reason: string;
}

/** What is left of an entry once every balanced bracket group, innermost first and so nested ones too, is replaced by `gap`. */
function outsideGroups(entry: string, gap: string): string {
  let rest = entry;
  for (let next = rest.replace(/\([^()]*\)/g, gap); next !== rest; next = rest.replace(/\([^()]*\)/g, gap)) rest = next;
  return rest;
}

/** A piece of an entry cut at the first bracket still in it, so `Write)` reads as Write. */
const cutAtBracket = (piece: string): string => piece.replace(/[()].*$/s, '').trim();

/** The names of an entry read with its groups closed up, so `Wr(x)ite()` reads as Write. */
const closedUpNames = (entry: string): string[] => outsideGroups(entry, '').split(',').map(cutAtBracket).flatMap((piece) => piece.split(/\s+/));

/**
 * The tool names an entry stands for. A parenthesised specifier belongs to the tool before it, as the host reads `Agent(worker, researcher)`, so what it holds names nothing and each balanced group becomes a
 * space. What is left is split on commas and white space, so a second tool after a specifier is a name of its own. The host's documentation covers a comma-separated list; reading a space as a separator too
 * can only refuse more. A bracket with no partner is cut at too, and both sides are read, so `Write)` and `)Write` both read as Write. A `*` counts only when it stands alone: one that touches such a
 * bracket, as in `Bash(echo ")" *)`, is the end of a specifier.
 */
function toolNames(entry: string): string[] {
  const pieces = outsideGroups(entry, ' ').split(/[\s,]+/);
  return pieces.flatMap((piece) => (piece === '*' ? [piece] : piece.split(/[()]+/).filter((name) => name !== '*'))).filter((name) => name !== '');
}

/** The reason an `agents.<role>.tools` entry is refused, or undefined when the role takes it. An `mcp__` entry is never refused (D-03): it names a server, not a built-in tool. */
function toolProblem(role: AgentRole, entry: string): string | undefined {
  const fix = ` - fix: remove ${entry} from agents.${role}.tools in accord/config.yml`;
  // D-03: a server is allowed on every role, read-only ones included; the shape holds no comma or space, so it cannot carry a second tool.
  if (/^mcp__[A-Za-z0-9._*-]+$/.test(entry)) return undefined;
  if (role === 'researcher') return RESEARCHER_NO_TOOLS + fix;
  const locked = AGENT_LOCKS[role].map((name) => name.toLowerCase());
  const isLocked = (name: string): boolean => locked.includes(name.toLowerCase());
  // A lone `*` stands for every tool, the locked ones included. It is not looked for in the closed-up reading: closing the groups can leave the `*` that ends a specifier standing alone.
  const refused = toolNames(entry).some((name) => name === '*' || isLocked(name)) || closedUpNames(entry).some(isLocked);
  return refused ? LOCK_RULE[role] + fix : undefined;
}

// The planner writes plan.md and direction.md, so a team may give it tools that write. The discusser writes no file, so it takes none of them, nor the planner's locked tools, nor `*`, which stands for every tool.
const NOT_FOR_DISCUSSER: readonly string[] = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', ...AGENT_LOCKS.planner, '*'].map((name) => name.toLowerCase());

/**
 * True for an `agents.planner.tools` entry the discusser does not take; the whole entry is then left out. Its names are the ones the locks read and also the ones two other readings find: one in which a
 * specifier ends at its first `)`, and one in which the groups are closed up, so `Wr(x)ite()` reads as Write. A tool cannot reach the discusser by being spelled in a way only one reading sees.
 */
function writesOrRuns(entry: string): boolean {
  const firstClose = entry.replace(/\([^)]*\)/g, ' ').split(/[()]/);
  const names = [...toolNames(entry), ...closedUpNames(entry), ...firstClose.flatMap((piece) => piece.split(/[\s,]+/))];
  return names.some((name) => NOT_FOR_DISCUSSER.includes(name.toLowerCase()));
}

/** The name an inline server definition is written under, and its definition; a plain name has no definition. */
const serverParts = (entry: McpEntry): { name: string; def?: McpDefinition } => {
  if (typeof entry === 'string') return { name: entry };
  const name = Object.keys(entry)[0] as string;
  return { name, def: entry[name] };
};

/** The shortest path segment of an inline server url that reads as a token: letters, digits, `-` and `_` only, with a letter and a digit in it. A hash or a UUID has both; a long slug or a run of digits does not. */
const TOKEN_SEGMENT_MIN = 32;

/** The first path segment of `url` (after the authority) that looks like a token, or undefined. Nothing else about a path is judged. */
function tokenSegment(url: string): string | undefined {
  const path = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*(\/.*)?$/s.exec(url)?.[1] ?? '';
  return path.split('/').find((s) => s.length >= TOKEN_SEGMENT_MIN && /^[A-Za-z0-9_-]+$/.test(s) && /[A-Za-z]/.test(s) && /[0-9]/.test(s));
}

/**
 * The reason an `agents.<role>.mcp` entry is refused, or undefined (D-17, T-11-03). A plain name is a server the person installed in Claude Code. An inline `stdio` definition would run a
 * command taken from a committed file on every teammate's machine, outside accord's trust record. An inline `http`, `sse` or `ws` definition needs its `url`, and carries no `command`
 * or `args` (a remote server has none to run).
 */
function mcpProblem(role: AgentRole, entry: McpEntry): string | undefined {
  const { name, def } = serverParts(entry);
  if (def === undefined) return undefined;
  const fix = `install the server in Claude Code and name it in agents.${role}.mcp`;
  if (def.type === 'stdio') {
    return `an inline stdio server would run a command from a committed file on every teammate's machine, outside accord's trust record - fix: ${fix}, or give an http, sse or ws server a url`;
  }
  if (def.url === undefined || def.url === '') return `an inline ${def.type} server with no url cannot be reached - fix: add its url, or ${fix}`;
  if (def.command !== undefined || def.args !== undefined) {
    return `an inline ${def.type} server carries a command, which would run from a committed file on every teammate's machine - fix: remove command and args from ${name}, or ${fix}`;
  }
  // A query string, a fragment or userinfo is where a token rides, and a committed agent file would hand it to every teammate; so does a long mixed letter-and-digit path segment.
  const checked = `a query string, a fragment or userinfo; accord refuses those and a path segment of ${TOKEN_SEGMENT_MIN} or more letters, digits, - and _ that holds both a letter and a digit`;
  if (/[?#]/.test(def.url) || /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*@/.test(def.url)) {
    return `an inline ${def.type} server url carries ${checked}; a credential or token in a url is refused because the agent file is committed - fix: ${fix}`;
  }
  const segment = tokenSegment(def.url);
  if (segment !== undefined) {
    return `an inline ${def.type} server url holds a path segment that looks like a token ("${segment}"); keep the token out of the url, because the agent file is committed - fix: ${fix}`;
  }
  return undefined;
}

/** Every entry of `agents:` that breaks a role's rule, in config order. Empty for a config with no `agents:` key. Pure. */
export function agentsProblems(config: AccordConfig | undefined): AgentProblem[] {
  const out: AgentProblem[] = [];
  for (const [role, add] of Object.entries(config?.agents ?? {}) as [AgentRole, AgentAdditions | undefined][]) {
    (add?.tools ?? []).forEach((entry, index) => {
      const reason = toolProblem(role, entry);
      if (reason !== undefined) out.push({ role, field: 'tools', index, entry, reason });
    });
    (add?.mcp ?? []).forEach((server, index) => {
      const reason = mcpProblem(role, server);
      if (reason !== undefined) out.push({ role, field: 'mcp', index, entry: serverParts(server).name, reason });
    });
  }
  return out;
}

/** The text `accord skills sync` (and `accord init`) prints when `agentsProblems` is not empty: one line per problem, then that nothing was written. */
export function agentsRefusal(problems: readonly AgentProblem[]): string {
  return [...problems.map((p) => `agents.${p.role}.${p.field}: ${p.entry}: ${p.reason}`), 'nothing was written'].join('\n');
}

/** True for a copy accord rendered that nobody edited: its marker hash equals the hash of the text around it. */
export function isIntactRender(text: string): boolean {
  const onDisk = normaliseText(text);
  const stored = markerHash(onDisk);
  return stored !== undefined && stored === contentHash(withoutMarker(onDisk));
}

const options = { schema: 'core', customTags: stringNumerics } as const;
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function source(key: AgentKey): { yaml: Record<string, unknown>; body: string } {
  const text = agents[key];
  if (text === undefined) throw new Error('unknown agent definition: ' + key);
  const read = readSource(text);
  if ('problem' in read) throw new Error('agent definition ' + key + ': ' + read.problem);
  return read;
}

/** What a team's `agents:` entry adds to one rendered agent (Phase 11 D-01): the merged `tools` string (only when the authored source has one), `skills`, `mcpServers`. */
export interface AgentExtra {
  tools?: string;
  skills?: readonly string[];
  mcpServers?: readonly McpEntry[];
}

const serverName = (entry: McpEntry): string => (typeof entry === 'string' ? entry : (Object.keys(entry)[0] as string));

/** An authored `tools:` value as a list: a comma-separated string (the form every agent source uses) or a YAML list. */
function toolList(authored: unknown): string[] {
  if (typeof authored === 'string') return authored.split(',').map((t) => t.trim()).filter((t) => t !== '');
  if (Array.isArray(authored)) return authored.filter((t): t is string => typeof t === 'string');
  return [];
}

/**
 * The extra frontmatter for one render of one agent (D-01). `routeKey` is the key of `agents:` that addresses it; `authored` is the agent source's own frontmatter.
 * `tools` is written only when the source authored one: an agent with none inherits every tool, and a `tools:` line would turn it into a narrow allowlist
 * (the researcher, T-11-05). Where there is one, the added tools follow the authored ones, and each server not already covered gets `mcp__<server>__*`, so it is reachable.
 * Empty lists and an absent entry give an empty object, so a config with no `agents:` renders every file as before.
 * `leaveOut` names the added tools one agent of the role does not take, on top of the role's own lock.
 */
export function agentFields(config: AccordConfig, routeKey: AgentRole, authored: Record<string, unknown>, leaveOut: (entry: string) => boolean = () => false): AgentExtra {
  const add = config.agents?.[routeKey];
  if (add === undefined) return {};
  const out: AgentExtra = {};
  if (add.skills !== undefined && add.skills.length > 0) out.skills = [...add.skills];
  // D-17: an inline server that would run a command, or has no url, is left out, as a refused tool is below; sync and lint report it.
  const servers = (add.mcp ?? []).filter((server) => mcpProblem(routeKey, server) === undefined);
  if (servers.length > 0) out.mcpServers = [...servers];
  if (authored.tools !== undefined && authored.tools !== null) {
    const tools = toolList(authored.tools);
    // D-02: a tool the role's rule forbids is left out, never thrown on, so gate done, init and the exempt-copies reader keep working on a bad entry; sync and lint report it.
    for (const extra of add.tools ?? []) if (toolProblem(routeKey, extra) === undefined && !leaveOut(extra) && !tools.includes(extra)) tools.push(extra);
    for (const entry of servers) {
      const name = serverName(entry);
      if (!tools.includes('mcp__' + name + '__*') && !tools.includes('mcp__' + name)) tools.push('mcp__' + name + '__*');
    }
    if (add.tools !== undefined || servers.length > 0) out.tools = tools.join(', ');
  }
  return out;
}

/** `extra` with `skill` first in its `skills` list and not listed twice: the skill of a UI role leads, the role's own `agents.<role>.skills` follow. */
const withSkillFirst = (extra: AgentExtra, skill: string): AgentExtra => ({ ...extra, skills: [skill, ...(extra.skills ?? []).filter((s) => s !== skill)] });

/** The agent as it lands on disk: name, description, tools and disallowedTools (when authored), model, effort, skills and mcpServers (when added), marker, body. */
export function renderAgent(key: AgentKey, route: { model: string; effort: Effort }, name?: string, extra: AgentExtra = {}): string {
  const { yaml, body } = source(key);
  if (typeof yaml.route !== 'string' || !Object.hasOwn(AGENT_DEFAULTS, yaml.route)) {
    throw new Error(`agent ${key}: unknown route ${String(yaml.route)}`);
  }
  const fields: [string, unknown][] = [
    ['name', name ?? yaml.name],
    ['description', yaml.description],
    ['tools', extra.tools ?? yaml.tools],
    ['disallowedTools', yaml.disallowedTools],
    ['model', route.model],
    ['effort', route.effort],
    ['skills', extra.skills],
    ['mcpServers', extra.mcpServers],
  ];
  const doc = new Document({}, options);
  for (const [field, value] of fields) {
    if (value === undefined) continue;
    const node = doc.createNode(value);
    if (isScalar(node) && typeof value === 'string') node.type = Scalar.QUOTE_DOUBLE;
    doc.set(field, node);
  }
  return stamp('---\n' + doc.toString({ lineWidth: 0 }).replace(/\n$/, '') + '\n---\n', body);
}

/** Every agent file this configuration installs, sorted by path; empty unless the claude runtime is declared. */
export function agentTargets(config: AccordConfig): SkillFile[] {
  if (!config.runtimes.includes('claude')) return [];
  // an agent file is rendered from the route's own `model` and `effort` only. The reviewer routes also take `lens`, `lane` and `trigger` keys (the dispatch line and `accord config explain` read those through reviewerRoute); spreading
  // the whole entry would carry them into the file, and a nested-only route keeps the default model.
  const route = (key: RouteKey): { model: string; effort: Effort } => {
    const set = config.models?.[key] as { model?: string; effort?: Effort } | undefined;
    return { model: set?.model ?? AGENT_DEFAULTS[key].model, effort: set?.effort ?? AGENT_DEFAULTS[key].effort };
  };
  const out: SkillFile[] = [];
  for (const key of Object.keys(agents) as AgentKey[]) {
    const { yaml } = source(key);
    const routeKey = yaml.route as RouteKey;
    // Phase 11 D-01: the additions of `agents.<route key>`; the judge and the foreign reviewer take none (NO_ADDITIONS; the judge has no `agents:` key at all, D-11).
    const leaveOut = yaml.name === DISCUSSER_AGENT ? writesOrRuns : undefined;
    const extra = (rk: RouteKey): AgentExtra => (NO_ADDITIONS.includes(key) || rk === 'judge' ? {} : agentFields(config, rk, yaml, leaveOut));
    out.push({ path: agentDir + '/' + String(yaml.name) + '.md', text: renderAgent(key, route(routeKey), undefined, extra(routeKey)) });
    // Phase 11 D-07 (R15): the UI executor, rendered from the executor definition under the `executor` route, with the `ui.build` skill first.
    if (key === 'executor.md' && config.ui?.build !== undefined) {
      out.push({ path: agentDir + '/' + UI_EXECUTOR + '.md', text: renderAgent(key, route(routeKey), UI_EXECUTOR, withSkillFirst(extra(routeKey), config.ui.build)) });
    }
    // Phase 11 D-07 (R16): the UI reviewer, rendered from the reviewer definition under the `reviewer` route, with the `ui.review` skill first. The judge and the foreign reviewer render from other definitions and never get it (T-11-25).
    if (key === 'reviewer.md' && config.ui?.review !== undefined) {
      out.push({ path: agentDir + '/' + UI_REVIEWER + '.md', text: renderAgent(key, route(routeKey), UI_REVIEWER, withSkillFirst(extra(routeKey), config.ui.review)) });
    }
    // The final reviewer is a second render of the reviewer definition, routed separately and given only `agents.reviewer.final`.
    if (key === 'reviewer.md') {
      out.push({
        path: agentDir + '/accord-final-reviewer.md',
        text: renderAgent(key, route('reviewer.final'), 'accord-final-reviewer', extra('reviewer.final')),
      });
      // The final reviewer's UI copy: the same definition at the final reviewer's route, the `ui.review` skill first, and only the additions of `agents.reviewer.final`. With no `ui.review` there is no UI skill to vary, so no file.
      if (config.ui?.review !== undefined) {
        out.push({
          path: agentDir + '/' + UI_FINAL_REVIEWER + '.md',
          text: renderAgent(key, route('reviewer.final'), UI_FINAL_REVIEWER, withSkillFirst(extra('reviewer.final'), config.ui.review)),
        });
      }
    }
  }
  return out.sort((a, b) => cmp(a.path, b.path));
}
