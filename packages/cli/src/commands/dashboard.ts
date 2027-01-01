// ST-LN-2 `accord dashboard`: the ranked sections for the viewer (git user.email), as text or JSON.
import { join } from 'node:path';
import { dashboard, isDone, loadSnapshot, scoutStart, scoutSuggestions, setupSteps } from '@accord-dev/accord-core';
import { readCleanLog } from '../load/clean-log.js';
import { gitDirsOf } from '../load/gitdir.js';
import { defaultRefOf, gitUserEmail, loadClaimView, remoteRefs, UsageError, withDefaultRef, withQueued } from '../load/fs.js';
import { doneOnDefaultBranch } from '../load/done-on-default.js';
import { withMergedClaims } from '../load/merged-state.js';
import { scoutStats } from '../load/scout-stats.js';
import { scriptRefusal, shown } from '../load/script-trust.js';
import { declared } from './trust.js';
import { renderedFiles } from './branch-fact.js';
import { whoFor } from '../load/who.js';
import { activeTicket } from './anchor.js';
import { conventionsNotice } from './audit.js';
import { dashboardFetchLimitMs, dashboardPrReadLimitMs } from './fetch-limit.js';
import { defaultBranchPin, upgradeNotice } from './notice.js';
import { prLines } from './pr-lines.js';
import { fetchOrigin } from './worktree.js';
import { renderDashboard } from '../render/dashboard.js';
import { stagesOffLines } from '../render/stages-off.js';
import { dashboardForJson, dashboardForText } from '../render/who.js';
import type { CommandContext } from '../run.js';
import { detailJson } from './show.js';

/** The one line that offers the log of what session starts cleaned, while it holds an entry; a time that is no date leaves the day out, since the file can be edited by hand. */
function cleanLogOffer(root: string): string[] {
  const common = gitDirsOf(root)?.commonDir;
  const entries = common === undefined ? [] : readCleanLog(join(common, 'accord'));
  if (entries.length === 0) return [];
  const day = /^\d{4}-\d{2}-\d{2}/.exec(entries[entries.length - 1].at)?.[0];
  return [`clean log: ${entries.length} line(s)${day === undefined ? '' : `, last ${day}`} - accord worktree clean --log shows them`];
}

/** The pull requests that wait for the person, and one line when `gh` is there and the read of them failed. */
function waitingPulls(ctx: CommandContext): string[] {
  const { lines, failed } = prLines(ctx, ctx.root, dashboardPrReadLimitMs());
  return failed === undefined ? lines : [`pull requests: not read (${shown(failed)})`];
}

/**
 * The text with its extra lines on top of the count line: first the pull requests in `pulls`, then one `stages off for lane <L>: ...` line per lane with a stage off (ST-LN-50 D-08), then the offer of the clean log. They stand
 * above the count line and never at either end of the text: the upgrade skill reads the first line, and `/accord` reads its commands from the last line before any `suggest:` line.
 */
function aboveCount(ctx: CommandContext, text: string, pulls: readonly string[]): string {
  const lines = [...pulls, ...stagesOffLines(ctx.snapshot.config), ...cleanLogOffer(ctx.root)];
  const at = text.lastIndexOf('\n\n') + 2; // the summary and the actions are the last block
  return lines.length === 0 || at < 2 ? text : text.slice(0, at) + lines.join('\n') + '\n' + text.slice(at);
}

/**
 * The pin of origin's default branch, from the snapshot the command already holds; a clone without origin holds its local default there, which is
 * not compared. A config this CLI's schema refused is read for its pin alone, since a newer release may have added a key.
 */
function originPin(ctx: CommandContext): string | undefined {
  const at = ctx.snapshot.defaultRef;
  if (at === undefined || !at.ref.startsWith('refs/remotes/origin/')) return undefined;
  return at.snapshot.config?.accord ?? defaultBranchPin(ctx.root);
}

/** ST-LN-16: the claim view `preflight` builds, read again after a fetch moved origin's refs; the pin was checked on the first read and the fetch changes no file of the checkout. */
function reloaded(ctx: CommandContext, inFull = false): CommandContext {
  const parts = loadClaimView(ctx.root, { picture: 'repository' });
  const only = inFull ? undefined : ctx.frontmatterOnly;
  // Phase 08.9.2 D-08: the command's own parse memo, so a reload re-parses only the files the fetch changed; a reload reads the dropped bodies the way the first load did (`inFull` reads them whole).
  const options = { ...(ctx.memo === undefined ? {} : { memo: ctx.memo }), ...(only === undefined ? {} : { frontmatterOnly: only }) };
  const loaded = loadSnapshot(parts.view, options);
  const plain = parts.checkout === parts.view ? loaded : loadSnapshot(parts.checkout, options);
  const next: CommandContext = { ...ctx, snapshot: withMergedClaims(withDefaultRef(ctx.root, loaded, parts.refs, ctx.memo, only)), plain, branch: parts.branch, claimRefs: parts.claimRefs };
  if (inFull) delete next.frontmatterOnly;
  return next;
}

/**
 * Phase 08.7 D-10: the lane ticket this checkout's branch claims, for the flightdeck pane's ticket tab, read by the anchor's own reader (`activeTicket`: the branch the load already read and the
 * templates in force) so the pane never parses a branch. Undefined on the default branch, a detached HEAD, a branch naming no ticket, a ticket with no `lane:` (`show` refuses it) and when git could
 * not say the branch; a throw never fails the dashboard.
 */
function currentTicket(ctx: CommandContext): string | undefined {
  try {
    const id = activeTicket(ctx.root, ctx.snapshot, ctx.branch);
    if (id === undefined || !Object.hasOwn(ctx.snapshot.tickets, id)) return undefined;
    return ctx.snapshot.tickets[id]?.frontmatter?.lane === undefined ? undefined : id;
  } catch {
    return undefined;
  }
}

/**
 * Phase 08.9.2 D-05: the detail of the current ticket, the very object `show <id> --json` prints, read from the claim view the dashboard read (before queued drafts join it, as `show` reads none). A ticket the load read for
 * its frontmatter only (a dropped one) has no body in this view, so it is read whole first, as `show` reads it. A throw leaves the key out of the dashboard, with one line naming the ticket, and never fails it.
 */
function currentDetail(ctx: CommandContext, id: string): Record<string, unknown> | undefined {
  try {
    const status = ctx.snapshot.tickets[id]?.frontmatter?.status;
    const whole = status !== undefined && ctx.frontmatterOnly?.includes(status) === true ? reloaded(ctx, true) : ctx;
    return detailJson(whole, id);
  } catch {
    ctx.stderr.write('dashboard: the detail of ' + id + ' could not be read, going on without it\n');
    return undefined;
  }
}

/**
 * Phase 9 D-11, D-09: one `suggest: <text>` line per scout suggestion over the last scored tickets with run records, read from the default ref; computed only here, when `/accord` asks with `--suggestions` (9-ac-11).
 * Nothing is written and no ticket is made: a line becomes a ticket only on the owner's yes. A failure to read git says nothing.
 */
function suggestLines(ctx: CommandContext): string[] {
  const config = ctx.snapshot.config;
  const ref = ctx.snapshot.defaultRef?.ref ?? defaultRefOf(ctx.root);
  if (ref === undefined) return [];
  const at = ctx.snapshot.defaultRef?.snapshot;
  const stats = scoutStats(ctx.root, {
    ref,
    rendered: config === undefined ? [] : renderedFiles(config).map((f) => f.path),
    done: (id) => (at !== undefined && Object.hasOwn(at.tickets, id) ? isDone(at, id) : doneOnDefaultBranch(ctx.root, id)),
  });
  return scoutSuggestions(stats, scoutStart(config?.models)).map((s) => s.text);
}

/**
 * The setup steps this machine lacks, for the typed dashboard only: a declared script this person has not allowed for its current command text, a `people` list that does not hold their git email,
 * and the tracker's MCP server when the session named its servers and has none of it. Read from the person's own trust record and git identity; nothing is stored, and a failed read never fails the dashboard.
 */
function setupFor(ctx: CommandContext, viewer: string, mcpServers: string[] | undefined): string[] {
  const people = ctx.snapshot.config?.people;
  // a list that does not name this person's email, compared without case; no list, or one that is not a mapping, says nothing
  const listed = typeof people !== 'object' || people === null || Array.isArray(people) ? undefined : Object.keys(people).some((k) => k.toLowerCase() === viewer.toLowerCase());
  return setupSteps({ adapter: ctx.snapshot.config?.tracker?.adapter, mcpServers, untrusted: untrustedKinds(ctx), listed });
}

/** The script kinds the config declares that this person has not allowed; a throw while reading the trust record leaves the step out. */
function untrustedKinds(ctx: CommandContext): string[] {
  try {
    return declared(ctx).filter((s) => scriptRefusal(ctx.root, s.kind, s.command) !== undefined).map((s) => s.kind);
  } catch {
    return [];
  }
}

const MCP_NAME = /^[A-Za-z0-9_.-]{1,64}$/;

/** The `--mcp-servers` value as a list of names: `none` is an empty list; a name outside the allowed form is a usage error that names the flag and the form and never the value. */
function mcpServersOf(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  if (value.trim().toLowerCase() === 'none') return [];
  const names = value.split(',').map((n) => n.trim());
  if (!names.every((n) => MCP_NAME.test(n))) {
    throw new UsageError('--mcp-servers takes server names (letters, digits, . _ -, at most 64 each), comma-separated, or none - nothing was read');
  }
  return names;
}

export async function dashboardCommand(first: CommandContext, options: { json?: boolean; fetch?: boolean; suggestions?: boolean; mcpServers?: string }): Promise<number> {
  if (options.suggestions === true && options.json === true) throw new UsageError('--suggestions prints text lines and does not go with --json; nothing was read');
  const mcpServers = mcpServersOf(options.mcpServers);
  const viewer = gitUserEmail(first.root);
  if (viewer === '') throw new UsageError('git user.email is not set - set it with git config user.email <you@example.com>');
  // ST-LN-16 D-19: one bounded fetch before anything is read, so a teammate's pushed claim and a draft queued on a backlog branch show without a manual one. A failure goes on with the refs
  // already here: text says so in one line before the sections, JSON in the field `offline`; with no origin nothing is fetched and nothing is said.
  // Phase 08.9.2 D-06: `--no-fetch` draws from the refs already in this clone and starts no git process for them: nothing is fetched, nothing is said, `offline` stays out of the JSON.
  const before = options.fetch === false ? undefined : remoteRefs(first.root);
  const f: { fetched: 'ok' | 'failed' | 'none'; why?: string } =
    options.fetch === false ? { fetched: 'none' } : fetchOrigin(first, undefined, { ms: dashboardFetchLimitMs(), quiet: options.json === true, keep: true });
  // the claim view is read again only when the fetch moved a ref: a fetch that found nothing new leaves the first read as it was
  const read = f.fetched === 'ok' && (before === undefined || remoteRefs(first.root) !== before) ? reloaded(first) : first;
  const ctx: CommandContext = { ...read, snapshot: withQueued(read.root, read.snapshot) };
  if (!options.json) {
    const line = await upgradeNotice(originPin(ctx) ?? ctx.snapshot.config?.accord);
    if (line !== undefined) ctx.stdout.write(line + '\n');
    // Phase 8.1 D-11: one line while the conventions file exists and holds no convention line; text only, never a refusal, and the audit is not run
    const conventions = conventionsNotice(ctx.root);
    if (conventions !== undefined) ctx.stdout.write(conventions + '\n');
  }
  const d = dashboard(ctx.snapshot, viewer, Math.floor(Date.now() / 1000), ctx.plain);
  // Phase 8.2 D-07, D-08: how a person is shown runs after the data is computed, so the viewer's own tickets are still matched by email; the JSON keeps `claimedBy` and adds `claimedByShown` in initials mode only.
  const who = whoFor(ctx.root, ctx.snapshot.config);
  const json = who.mode === 'initials' ? dashboardForJson(d, who.show) : d;
  // Phase 08.7 D-10: `current` sits after the dashboard's own keys and before `offline`; JSON only, the text is unchanged (D-09)
  const current = options.json ? currentTicket(ctx) : undefined;
  // Phase 08.9.2 D-05: `currentDetail` follows `current` and comes before `offline`; absent when there is no current ticket
  const detail = current === undefined ? undefined : currentDetail(read, current);
  ctx.stdout.write(
    options.json
      ? JSON.stringify({ ...json, ...(current === undefined ? {} : { current }), ...(detail === undefined ? {} : { currentDetail: detail }), ...(f.why === undefined ? {} : { offline: f.why }) }, null, 2) + '\n'
      : aboveCount(ctx, renderDashboard(dashboardForText(d, who.show), undefined, setupFor(ctx, viewer, mcpServers)), options.fetch === false ? [] : waitingPulls(ctx)),
  );
  if (options.suggestions === true) for (const line of suggestLines(ctx)) ctx.stdout.write(line + '\n');
  return 0;
}
