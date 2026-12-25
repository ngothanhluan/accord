import { actionFor, agentMotion, agentRows, answerLine, BACKGROUND, BLINK_MS, BURST_MS, briefTask, cells, clean, currentOf, cutCells, detailOutcome, detailView, effectsOf, failure, failureKey, FLASH_MS, flashOn, FRAME_RATE, isAccordAgent, layoutOf, outcome, ROLL_MS, runsAccord, setCustom, setMark, setMotion, setPalette, setPlace, setStyle, settingsOf, settingsView, tabLabels, tabParts, tabRows, ticketView, toggleEffect, toolLabel, view, widgetView } from './view.js';

// Phase 08.7 D-02, probe row A3 (headless session of 2026-11-23): the `$.agent.list()` entry joins a subagent event by its `id`, which equals the event's `agentId`.
const LIST_ID_KEY = 'id';
const ROSTER_MAX = 50;

let state;
let query = '';
// the open ticket detail, undefined while the dashboard shows
let detail;
// Phase 08.7 D-10: the lane ticket this worktree claimed, `{ id, state }` with the `show` result in state; undefined when the dashboard names none
let ticket;
// Phase 08.7 D-03: the tab the person pressed, 'ticket' or 'dashboard'; undefined until one is pressed
let picked;
// Phase 08.7 D-02: set once the pane was opened in this session (by start or by /accord-panel); until then no subagent event reads an agent list or draws anything
let active = false;
// Phase 08.7 D-06: `/accord-panel` is registered once per session, at every session start whatever the surface
let commandReady = false;
// Phase 08.7 D-01, D-02: the accord agents this mod saw start, `agentId` -> `{ type, startTime, state, running, unsure?, durationMs?, endTime? }`, `state` one of running, waiting, done and failed (`running` holds for the first two); display only, never a label or a description
const roster = new Map();
// Phase 08.8.1 L-06: set while the main loop waits for the person (its turn ended, or its AskUserQuestion call is open), `{ since, line? }`; display only
let waiting;
// Phase 08.8.1-07 L-03: this person's settings, read from the mod's own `$.store` when the pane opens (the defaults when it holds none or the read fails); the settings view edits this value and Save keeps it
let settings = settingsOf(undefined);
// whether the settings view shows in place of the tab's content
let settingsOpen = false;
// Phase 08.8.1-07 L-02: the text typed into a settings field until it is submitted, by the field's key, and the newest refusal `{ key, text }`
let drafts = {};
// How often Enter was pressed in each text field. The host empties a field on Enter and fills it again only when the value drawn differs from the one drawn last under the same key, and the pane draws every typed letter,
// so the kept text would never come back: each Enter gives the field a new key (seen live in Claude Code 2.1.358; the keyboard focus stays on the field).
const entered = {};
const fieldKey = (key) => (entered[key] === undefined ? key : `${key}#${entered[key]}`);
const noteEnter = (key) => {
  entered[key] = (entered[key] ?? 0) + 1;
};
let notice;
// Phase 08.8.1-08 D-03: the one redraw timer, `{ timer, ms }`; undefined while nothing runs or plays
let frame;
// Phase 08.8.1-08 L-01: the burst a finished task started, `{ at, seed, from, to }`, and how many have started (a seed's variety); display only
let burst;
let burstSeq = 0;
// Phase 08.8.1-09 L-06: the time a failed gate entry newly appeared, `{ at }`; the failure box flashes for FLASH_MS from it. Display only.
let failFlash;
// the surfaces the pane has been drawn on in this session; a draw off the terminal caps the rate at 10 a second
const drawn = new Set();
let debounce;
// whether the host's `$.agent.list()` answered with a list at its last call; the agents block is drawn only then. The host's nouns are only ever called (a call that throws means the host lacks the noun), never read as values.
let listing = false;

// Phase 08.8.1-07 L-03, L-04: one read of the person's settings; a store that is missing, throws or holds anything invalid gives the defaults, field by field
async function loadSettings($) {
  try {
    settings = settingsOf(await $.store.get('settings'));
  } catch {
    settings = settingsOf(undefined);
  }
}

// the rows a wrapped text takes in a pane `columns` wide; one when the pane reports no width
const rowsAt = (text, columns) => (typeof columns === 'number' && columns > 0 ? Math.max(1, Math.ceil(cells(text) / columns)) : 1);

// one row's text, ended with `…` when the pane is narrower
const cutTo = (text, columns) => (typeof columns === 'number' && columns > 0 && cells(text) > columns ? cutCells(text, columns - 1) + '…' : text);
// what a person who switched accord off for the clone reads when they open the pane; the launcher command works in every tool
const OFF_NOTICE = 'accord is off for you in this clone: run node .claude/accord.mjs on to switch it on';

// Redraws without ever throwing into a hook
function redraw($) {
  try {
    void Promise.resolve($.ui.invalidate('ui.render')).catch(() => {});
  } catch {
    // a host without the call: nothing to redraw
  }
}

// Phase 08.8.1 IN-01: the pane is display only; a throw from the host inside an awaited call never stops the event's chain
async function guarded(work) {
  try {
    await work();
  } catch {
    // display only
  }
}

// the same for the redraws the loaders and the hooks await
const invalidate = ($) => guarded(() => $.ui.invalidate('ui.render'));

// Phase 08.8.1 D-01, L-06 (probe row P1): a subagent's tool call sets its roster row's last tool and, from the report path it reads or writes, its task. Only the label and a number are kept.
function noteTool($, e) {
  const agent = roster.get(e.agentId);
  if (agent === undefined || !agent.running) return;
  let changed = false;
  // a tool call says the agent works, whatever the host's list still said when its turn started
  if (agent.state === 'waiting') {
    setState(agent, 'running', Date.now());
    changed = true;
  }
  const label = toolLabel(e);
  if (label !== undefined && label !== agent.tool) {
    agent.tool = label;
    // Phase 08.8.1-08 L-01: the time the label changed, so the typed activity line types it from there
    agent.toolAt = Date.now();
    changed = true;
  }
  const task = ticket === undefined ? undefined : briefTask(e.file_path, ticket.id);
  if (task !== undefined && task !== agent.task) {
    agent.task = task;
    changed = true;
  }
  if (changed) redraw($);
}

const shownTab = () => (ticket === undefined ? 'dashboard' : (picked ?? 'ticket'));
const runningAgents = () => [...roster.values()].filter((a) => a.running).length;

// Phase 08.8.1-08 D-03: the one redraw timer. It exists only while the ticket tab shows (no widget, settings view closed) and an accord agent runs; at FRAME_RATE a second (at most 10 off the terminal) while any effect is on,
// else once a second for the running agents' clocks. Nothing running means no timer at all. One timer at a time, cancelled when no longer wanted or when its period changes; a host without `$.clock` gets none.
function ensureFrames($, widget = false) {
  const surfaces = drawn.size === 0 ? ['terminal'] : [...drawn];
  const effects = new Set(surfaces.flatMap((s) => [...effectsOf(settings, s)]));
  const moving = effects.size > 0;
  const rate = surfaces.some((s) => s !== 'terminal') ? Math.min(FRAME_RATE, 10) : FRAME_RATE;
  // Phase 08.8.1-08 L-01: a burst keeps the timer for as long as an effect it drives (sparkles, the rolling counter) is on
  const bursting = burst !== undefined && Date.now() - burst.at < (effects.has('confetti') ? BURST_MS : effects.has('roll') ? ROLL_MS : 0);
  // Phase 08.8.1-09 D-03, L-06: a blink (the first BLINK_MS of a wait) or a flash (FLASH_MS) keeps the timer too, but only while an effect is on; after them nothing wants it
  const blinking = moving && waiting !== undefined && Date.now() - waiting.since < BLINK_MS;
  const flashing = moving && failFlash !== undefined && Date.now() - failFlash.at >= 0 && Date.now() - failFlash.at < FLASH_MS;
  const want = !widget && shownTab() === 'ticket' && !settingsOpen && (runningAgents() > 0 || (moving && (bursting || blinking || flashing)));
  const ms = want ? (moving ? Math.round(1000 / rate) : 1000) : undefined;
  if (frame !== undefined && frame.ms !== ms) {
    frame.timer.cancel();
    frame = undefined;
  }
  if (ms !== undefined && frame === undefined) {
    try {
      // Phase 08.8.1 review WR-02: through the guarded redraw, so a host that rejects or throws on a tick never raises an unhandled rejection 12 times a second
      frame = { timer: $.clock.every(ms, () => redraw($)), ms };
    } catch {
      frame = undefined;
    }
  }
}

// Keeps the roster at ROSTER_MAX: the oldest finished entry goes first, then the oldest start.
function trimRoster() {
  while (roster.size > ROSTER_MAX) {
    const entries = [...roster.entries()];
    const done = entries.filter(([, a]) => !a.running).sort((x, y) => (x[1].endTime ?? 0) - (y[1].endTime ?? 0));
    const [oldest] = done.length > 0 ? done : entries.sort((x, y) => x[1].startTime - y[1].startTime);
    roster.delete(oldest[0]);
  }
}

// Reads the host's agent list; `listing` follows whether it answered with a list, so a host without `$.agent` never draws the block.
async function readList($) {
  try {
    const list = await $.agent.list();
    listing = Array.isArray(list);
    return listing ? list : undefined;
  } catch {
    listing = false;
    return undefined;
  }
}

// The type is on the `$.agent.list()` entry, not on the event: read the list once at the subagent's turn start and keep only an accord agent.
async function noteAgent($, agentId) {
  const was = listing;
  const list = await readList($);
  const entry = list?.find((a) => typeof a === 'object' && a !== null && a[LIST_ID_KEY] === agentId);
  if (entry === undefined || !isAccordAgent(entry.type)) {
    if (was !== listing) await invalidate($);
    return;
  }
  // a turn is starting, so whatever the list says of an earlier end, only a wait is kept
  const state = stateOf(entry.status) === 'waiting' ? 'waiting' : 'running';
  roster.set(agentId, { type: entry.type, startTime: typeof entry.startTime === 'number' ? entry.startTime : Date.now(), state, running: true });
  trimRoster();
  ensureFrames($);
  await invalidate($);
}

const TERMINAL_STATUS = ['completed', 'failed', 'killed'];
// the reasons of `turn.complete` for an agent that did not finish its work; `answer`, or no reason, is one that did
const STOPPED_REASONS = ['aborted', 'refusal', 'error'];

// The one reading of the host's words for an agent, a status of its list or a reason of `turn.complete`: running, waiting, done or failed; a word of neither says nothing
function stateOf(word) {
  if (word === 'completed') return 'done';
  if (TERMINAL_STATUS.includes(word) || STOPPED_REASONS.includes(word)) return 'failed';
  return word === 'running' || word === 'waiting' ? word : undefined;
}

const listed = (list, id) => list?.find((x) => typeof x === 'object' && x !== null && x[LIST_ID_KEY] === id);

// The one writer of an entry's state. A waiting agent counts as running and keeps its clock; a finished one keeps its own time, `durationMs` when the host sent one. A failure stays: no later word makes it a finished one.
function setState(a, state, now, durationMs) {
  a.state = a.state === 'failed' ? 'failed' : state;
  a.running = a.state === 'running' || a.state === 'waiting';
  if (a.running) {
    delete a.durationMs;
    delete a.endTime;
  } else if (durationMs !== undefined || a.endTime === undefined) {
    a.durationMs = durationMs ?? now - a.startTime;
    a.endTime = now;
  }
}

// Phase 08.8.1 W5 (08.7 review WR-05): marks a running roster entry the host's list no longer shows, or lists with a terminal status, as finished with its own time, so no agent and no redraw timer outlives a missed `turn.complete`.
// A finished entry is read again too while the list has not said how it ended (`unsure`): a failure the list names later is kept.
async function reconcile($) {
  if (!active || ![...roster.values()].some((a) => a.running || a.unsure === true)) return;
  const list = await readList($);
  if (list === undefined) return;
  const now = Date.now();
  for (const [id, a] of roster) {
    const entry = listed(list, id);
    const said = stateOf(entry?.status);
    // Phase 08.8.1 review WR-04: the host's AgentStatus is pending, running, waiting, idle, completed, failed or killed; only a missing entry or a terminal status ends an agent, never another word
    if (a.running) {
      if (entry === undefined) setState(a, 'done', now);
      else if (said !== undefined) setState(a, said, now);
    } else {
      // the list can be behind the turn's end: a wait it names then brings the agent back
      if (said === 'failed' || (a.unsure === true && said === 'waiting')) setState(a, said, now);
      if (entry === undefined || said === 'done') a.unsure = false;
    }
  }
  ensureFrames($);
}

// One refresh after an accord agent ends, debounced 3 seconds so a burst of agents costs one run.
function scheduleTicketRefresh($) {
  if (ticket === undefined) return;
  debounce?.cancel();
  try {
    debounce = $.clock.after(3000, async () => {
      debounce = undefined;
      const pane = (await $.ui.panes()).find((p) => p.id === 'accord-panel');
      if (pane?.isPlaced === true) void refresh($);
      else if (pane) stale = true;
    });
  } catch {
    // a host without `$.clock`: refresh at once
    debounce = undefined;
    void refresh($);
  }
}

// Phase 08.9.2 D-01: every process the pane starts is the hook launcher at the pinned version, run with `node`; the argv is one array with no shell, and the root is one word whatever it holds.
// the session root does not change inside a session: read once, then every run starts without waiting for it
let rootText;
async function rootOf($) {
  rootText ??= String(await $.session.root()).replace(/[\\/]+$/, '');
  return rootText;
}

async function cli($, words) {
  const root = rootText ?? (await rootOf($));
  // the root is also the working directory: the CLI looks for its repository there, and a shell `cd` into a nested one must not change which accord folder is read
  return $.process.run(['node', root + '/.claude/accord.mjs', 'ACCORD_PACKAGE_VERSION', ...words], { timeoutMs: 120000, cwd: root });
}

// Phase 08.9.2 D-06: the text of the dashboard run the pane draws now. Display only: no gate, record or decision reads it or the cache.
let drawnText;
// counts the draw-path runs that settled; a background run that began before the newest one is dropped, since its picture is older than the one drawn
let generation = 0;
let fetching = false;
// counts the pictures the background fetch drew, so a refresh that began before one and then fails says nothing
let fetchedDraws = 0;
// the lines above the tabs' content: the message of a refresh that failed while a picture stayed drawn, and whether a typed /accord-panel found accord switched off for the clone
let refreshError;
let saysOff = false;

// a path as words joined by `/` with `.` and `..` resolved; a `rel` that starts at a root (a slash, a backslash or a drive) replaces `base`
function joinPath(base, rel) {
  const abs = /^([\\/]|[A-Za-z]:)/.test(rel);
  const out = [];
  for (const part of (abs ? rel : base + '/' + rel).split(/[\\/]+/)) {
    if (part === '.') continue;
    if (part === '..') {
      if (out.length > 1) out.pop();
      continue;
    }
    out.push(part);
  }
  return out.join('/');
}

// Phase 08.9.2 D-06: the session's git folder through `$.fs` alone (no git process): `.git` is a folder, or a file whose `gitdir:` line names this worktree's folder. Undefined when it cannot be read.
async function gitDirOf($, root) {
  try {
    const dot = root.replace(/[\\/]+/g, '/') + '/.git';
    const kind = (await $.fs.stat(dot))?.kind;
    if (kind === 'dir') return dot;
    if (kind !== 'file') return undefined;
    const line = /^gitdir:\s*(.+?)\s*$/m.exec(String(await $.fs.read(dot)));
    return line === null ? undefined : joinPath(root, line[1]);
  } catch {
    return undefined;
  }
}

// the folder every worktree of the clone shares: the `commondir` file of a worktree's folder, else the folder itself
async function commonDirOf($, gitDir) {
  try {
    const text = String(await $.fs.read(gitDir + '/commondir')).trim();
    if (text !== '') return joinPath(gitDir, text);
  } catch {
    // a main checkout has no commondir
  }
  return gitDir;
}

// Phase 08.9.2 D-03: whether this person switched accord off for the clone (the marker file in the common folder); a folder that cannot be read counts as on
async function isOff($, root) {
  try {
    const dir = await gitDirOf($, root);
    return dir !== undefined && (await $.fs.exists((await commonDirOf($, dir)) + '/accord-off')) === true;
  } catch {
    return false;
  }
}

// Phase 08.9.2 D-06, T-08.9.2-32: the saved dashboard, from the worktree's git folder and then the plugin store; used only when it is this version's, parses as JSON and is a dashboard the view accepts. Never a gate's input.
async function readCache($, root) {
  const candidates = [];
  const dir = await gitDirOf($, root);
  if (dir !== undefined) {
    try {
      candidates.push(await $.fs.read(dir + '/accord-panel.json'));
    } catch {
      // not there, or refused: the store is tried next
    }
  }
  try {
    candidates.push(await $.store.get('cache:' + root));
  } catch {
    // no store
  }
  for (const raw of candidates) {
    try {
      const saved = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (typeof saved !== 'object' || saved === null || saved.v !== 'ACCORD_PACKAGE_VERSION' || typeof saved.text !== 'string') continue;
      const read = outcome({ exitCode: 0, stdout: saved.text, stderr: '' });
      if (read.dashboard !== undefined) return { text: saved.text, state: read };
    } catch {
      // a file that is not JSON is no cache
    }
  }
  return undefined;
}

// Phase 08.9.2 D-06 (RESEARCH A4): into the worktree's git folder; a refusal, or no folder, moves it to the plugin store under `cache:<root>`
async function writeCache($, root, text) {
  const saved = { v: 'ACCORD_PACKAGE_VERSION', savedAt: Date.now(), text };
  const dir = await gitDirOf($, root);
  if (dir !== undefined) {
    try {
      await $.fs.write(dir + '/accord-panel.json', JSON.stringify(saved));
      return;
    } catch {
      // the host refuses the folder
    }
  }
  try {
    await $.store.set('cache:' + root, saved);
  } catch {
    // display only
  }
}

// the saved result drawn first, once, when nothing is drawn yet
async function primeFromCache($) {
  if (state !== undefined) return;
  try {
    const saved = await readCache($, await rootOf($));
    if (saved === undefined || state !== undefined) return;
    state = saved.state;
    drawnText = saved.text;
    syncTicket($);
  } catch {
    // display only: nothing cached
  }
}

// Phase 08.9.2 D-06 Ruling (background fetch): the run that fetches, off the draw path and single-flight; it redraws only when its text differs from the drawn text, and a failed or older run changes nothing.
async function backgroundFetch($) {
  if (fetching) return;
  fetching = true;
  const began = generation;
  try {
    const run = await cli($, ['dashboard', '--json']);
    if (run.exitCode !== 0 || run.stdout === drawnText || began !== generation) return;
    const fetched = outcome(run);
    if (fetched.dashboard === undefined) return;
    state = fetched;
    drawnText = run.stdout;
    fetchedDraws += 1;
    // this picture is newer than a refresh that failed, so its line goes
    refreshError = undefined;
    syncTicket($);
    await invalidate($);
    await writeCache($, await rootOf($), drawnText);
  } catch {
    // display only: the drawn state stays
  } finally {
    fetching = false;
    await absorbOwnFetch($);
  }
}

let running = false;
let again = false;
// set when a turn completes while the pane is open but not drawn; the next draw refreshes
let stale = false;

async function refresh($) {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      const began = fetchedDraws;
      let good = false;
      // a failure replaces the state only while nothing is drawn; beside a drawn picture it is kept as one line, unless a newer picture was drawn during this run
      const failed = (result) => {
        if (fetchedDraws !== began) return;
        if (state?.dashboard === undefined) state = result;
        else refreshError = result.message;
      };
      try {
        // Phase 08.9.2 D-05: the draw path is one run from local refs; the claimed ticket's detail comes in the same output as `currentDetail`
        const run = await cli($, ['dashboard', '--json', '--no-fetch']);
        const result = outcome(run);
        generation += 1;
        good = result.dashboard !== undefined;
        if (good) {
          state = result;
          drawnText = run.stdout;
          refreshError = undefined;
        } else failed(result);
      } catch (err) {
        failed(failure(err));
      }
      if (saysOff) saysOff = await isOff($, await rootOf($).catch(() => ''));
      syncTicket($);
      await reconcile($);
      await invalidate($);
      // Phase 08.9.2 D-06: what was drawn is saved, then the run that fetches starts in the background
      if (good) {
        await guarded(async () => writeCache($, await rootOf($), drawnText));
        void backgroundFetch($);
      }
    } while (again);
  } finally {
    running = false;
  }
}

// Phase 15 D-18, SC-7: another session's commit in another worktree of the clone shows within about 5 seconds, with no turn taken here and no server (D-16). A second, separate timer reads a change mark every MARK_POLL_MS through `$.fs` alone
// (no process: Phase 08.9.2 D-01) and calls the single-flight `refresh` only when the mark moved, so an idle tick costs file reads and nothing else. The dashboard run it triggers is the draw path's own, from local refs.
const MARK_POLL_MS = 1000;
// the most worktree folders one tick reads
const MARK_WORKTREES_MAX = 100;
// the clone's common git folder, resolved once per session
let markCommon;
// the mark timer while it runs: `{ timer, common, last, busy }`
let mark;
let markStarting;
// when a start was last declined (headless, off, not placed); a draw within MARK_POLL_MS of it does not ask again, an explicit open does
let markDeclined = 0;
// set while `$.ui.open` runs, so the draw it raises does not start a timer before the open's own caller does
let settling = false;
// Phase 15 D-18: a headless session (no interactive terminal or desktop client) never has a mark timer
let headless = false;

// the clone's common git folder through `$.fs` alone; undefined when it cannot be read
async function commonOf($) {
  const dir = await gitDirOf($, await rootOf($));
  return dir === undefined ? undefined : commonDirOf($, dir);
}

// the reflog of each linked worktree, from the host's folder listing; a host without `list`, or whose listing answers no list, gets them from the CLI's own record (`<id>\t<folder>` lines) and each folder's `.git` file. The folders never come from ticket text (T-15-11).
// The host call is only ever called, never read as a value: Claude Code 2.1.332 refuses a module that reads a `$` call as a value (GitHub #398).
async function worktreeLogs($, common) {
  const logs = [];
  let listed;
  try {
    listed = await $.fs.list(common + '/worktrees');
  } catch {
    // no `list` on this host, or a clone with no linked worktree has no such folder
  }
  if (Array.isArray(listed)) {
    for (const entry of listed) {
      if (entry?.kind === 'dir' && typeof entry.name === 'string' && !/[\\/]/.test(entry.name)) logs.push(common + '/worktrees/' + entry.name + '/logs/HEAD');
    }
    return logs.slice(0, MARK_WORKTREES_MAX);
  }
  try {
    for (const line of String(await $.fs.read(common + '/accord/worktrees')).split('\n').slice(0, MARK_WORKTREES_MAX)) {
      const tab = line.indexOf('\t');
      if (tab <= 0) continue;
      const folder = line.slice(tab + 1).trim().replace(/\\/g, '/');
      try {
        const named = /^gitdir:\s*(.+?)\s*$/m.exec(String(await $.fs.read(folder + '/.git')));
        if (named !== null) logs.push(joinPath(folder, named[1]) + '/logs/HEAD');
      } catch {
        // a folder that is gone or unreadable adds nothing
      }
    }
  } catch {
    // no record
  }
  return logs;
}

// The change mark: the size, and the modification time when the host reports one, of the head reflog, each linked worktree's head reflog, packed-refs and the holds file of the common folder, as one string. A commit in any worktree appends to
// its head reflog, so the mark moves; a file that is not there reads as absent, and the same everywhere-absent reads as undefined (nothing to compare).
// The limit: another session's fetch is not seen. A fetch appends to no head reflog and writes remote-tracking ref files the mark does not read, so with no reflog moving there is no movement and the pane shows the fetch at its next refresh.
async function changeMark($, common) {
  const files = [common + '/logs/HEAD', common + '/packed-refs', common + '/accord/holds', ...(await worktreeLogs($, common))];
  const parts = await Promise.all(files.map((file) => markPart($, file)));
  return parts.every((p) => p === undefined) ? undefined : parts.map((p, i) => p ?? files[i] + ':-').join('|');
}

// one file's entry of the mark; undefined when the file is not there
async function markPart($, file) {
  try {
    const s = await $.fs.stat(file);
    return file + ':' + (typeof s?.size === 'number' ? s.size : '') + ':' + (typeof s?.mtimeMs === 'number' ? s.mtimeMs : '');
  } catch {
    return undefined;
  }
}

// The pane's own background fetch rewrites packed-refs, which the mark lists, so the mark moved by that fetch alone must not read as another session's change (a refresh, then a fetch, then a refresh, and so on). When the fetch ends, only the packed-refs entry of the
// kept mark is read anew: a commit another worktree made while the fetch ran is a different entry, stays unread, and the next tick still finds it. packed-refs stays in the mark, because a pack-refs run by another session is news.
async function absorbOwnFetch($) {
  const m = mark;
  if (m === undefined) return;
  try {
    const file = m.common + '/packed-refs';
    const part = (await markPart($, file)) ?? file + ':-';
    if (mark !== m) return;
    const at = typeof m.last === 'string' ? m.last.indexOf('|' + file + ':') : -1;
    if (at < 0) {
      m.last = await changeMark($, m.common);
      return;
    }
    const end = m.last.indexOf('|', at + 1);
    m.last = m.last.slice(0, at + 1) + part + (end < 0 ? '' : m.last.slice(end));
  } catch {
    // display only: the next tick may start one refresh more
  }
}

// Whether the mark timer should run now: the session is interactive, the pane is placed and accord is on for the clone (no `accord-off` marker in the common folder). A folder that cannot be read counts as on, as `isOff` does.
async function markWanted($, common) {
  if (headless) return false;
  try {
    const pane = (await $.ui.panes()).find((p) => p.id === 'accord-panel');
    if (pane?.isPlaced !== true) return false;
  } catch {
    return false;
  }
  try {
    return (await $.fs.exists(common + '/accord-off')) !== true;
  } catch {
    return true;
  }
}

// Stops the timer; the next open or draw may start one again.
function stopMark(m) {
  if (mark !== m) return;
  mark = undefined;
  try {
    m.timer.cancel();
  } catch {
    // display only
  }
}

// One tick: a moved mark runs the dashboard once through the single-flight refresh; an unmoved or unreadable one starts nothing.
async function markTick($, m) {
  if (mark !== m || m.busy) return;
  m.busy = true;
  try {
    // every tick asks again, so a pane closed or unplaced between ticks, or accord switched off, ends the timer
    if (!(await markWanted($, m.common))) {
      stopMark(m);
      return;
    }
    const now = await changeMark($, m.common);
    if (now === undefined || now === m.last) return;
    m.last = now;
    void refresh($).catch(() => {});
  } catch {
    // display only
  } finally {
    m.busy = false;
  }
}

// The one mark timer, with its own handle apart from the frame timer. The mark at the start is the baseline, so only a change after the pane drew is news.
async function ensureMarkTimer($, explicit = false) {
  if (mark !== undefined) return;
  if (markStarting !== undefined) return markStarting;
  if (!explicit && Date.now() - markDeclined < MARK_POLL_MS) return;
  markStarting = (async () => {
    try {
      markCommon ??= await commonOf($);
      if (markCommon === undefined || !(await markWanted($, markCommon))) {
        markDeclined = Date.now();
        return;
      }
      const m = { common: markCommon, last: await changeMark($, markCommon), busy: false, timer: undefined };
      m.timer = $.clock.every(MARK_POLL_MS, () => markTick($, m));
      mark = m;
    } catch {
      // a host without `$.clock`, or a folder that cannot be read: no mark timer
      mark = undefined;
      markDeclined = Date.now();
    } finally {
      markStarting = undefined;
    }
  })();
  return markStarting;
}

// Follows the dashboard's `current`: a new id replaces the ticket, no id clears the ticket and the picked tab, a failed dashboard run keeps both. The ticket tab's state is the dashboard's own `currentDetail` (Phase 08.9.2 D-05), read through the same `detailOutcome` a `show` result goes through.
function syncTicket($) {
  if (state?.dashboard === undefined) return;
  const id = currentOf(state);
  if (id === undefined) {
    if (ticket !== undefined) clearRoster($);
    ticket = undefined;
    picked = undefined;
    settingsOpen = false;
    return;
  }
  if (ticket?.id !== id) {
    // Phase 08.8.1 W5: a change of ticket clears the roster, so the agents of the last ticket do not stay in the new one's block
    if (ticket !== undefined) clearRoster($);
    ticket = { id };
  }
  const given = state.dashboard.currentDetail;
  // a detail that names another ticket than `current` is not this ticket's; a dashboard with none keeps what the tab holds, and a tab that holds nothing says so instead of loading for ever
  const result = typeof given === 'object' && given !== null && given.id === id ? detailOutcome({ exitCode: 0, stdout: JSON.stringify(given), stderr: '' }) : ticket.state === undefined ? detailOutcome({ exitCode: 0, stdout: '', stderr: '' }) : undefined;
  if (result === undefined) return;
  noteBurst(ticket, result);
  noteFailure(ticket, result);
  ticket.state = result;
  ensureFrames($);
}

function clearRoster($) {
  roster.clear();
  ensureFrames($);
}

// Phase 08.8.1-08 L-01: a `show` result whose `tasksDone` is above the last one this ticket gave starts one burst; the first result of a ticket, an equal count and a lower one start none.
function noteBurst(held, result) {
  const done = result?.ticket?.tasksDone;
  if (typeof done !== 'number') return;
  const was = held.done;
  held.done = done;
  if (typeof was === 'number' && done > was) {
    burstSeq += 1;
    const at = Date.now();
    burst = { at, seed: (Math.imul(done, 2654435761) ^ Math.imul(burstSeq, 40503) ^ at) >>> 0, from: was, to: done };
  }
}

// Phase 08.8.1-09 L-06: a `show` result whose newest gate run failed with an entry this ticket has not shown starts one flash; the same entry again, or no failure, starts none. A result that holds no ticket (a failed run) changes nothing.
function noteFailure(held, result) {
  if (typeof result?.ticket !== 'object' || result.ticket === null) return;
  const key = failureKey(result.ticket.log);
  // the ticket's first result only records what is there: a failure the pane meets on opening is not new
  const first = !Object.hasOwn(held, 'failSeen');
  held.failSeen = true;
  if (key === held.failKey) return;
  held.failKey = key;
  if (key !== undefined && !first) failFlash = { at: Date.now() };
}

// Phase 08.8.1 IN-03: one single-flight loader for the open detail's `show`; since Phase 08.9.2 D-05 it is the only `show` the pane runs.
const flight = { running: false, again: false };

// Runs `show` for the open detail's id; a result for an id no longer held is dropped.
async function loadShow($) {
  if (flight.running) {
    flight.again = true;
    return;
  }
  flight.running = true;
  try {
    do {
      flight.again = false;
      const id = detail?.id;
      if (id === undefined) break;
      let result;
      try {
        result = detailOutcome(await cli($, ['show', id, '--json']));
      } catch (err) {
        result = failure(err);
      }
      if (detail?.id === id) detail.state = result;
      await invalidate($);
    } while (flight.again);
  } finally {
    flight.running = false;
  }
}

// Phase 08.9.2 D-05: one dashboard run, whose `currentDetail` also refreshes the ticket tab; an open detail runs its own `show`.
function refreshAll($) {
  void refresh($).catch(() => {});
  if (detail) void loadShow($);
}

async function openDetail($, open) {
  detail = { id: open.id };
  const loading = loadShow($); // starts the run before the first redraw so a press runs it at once
  await invalidate($);
  await loading;
}

// D-06: the command exists on every surface, a headless session included; registered once per session.
async function ensureCommand($) {
  if (commandReady) return;
  commandReady = true;
  try {
    await $.command.register({ name: 'accord-panel', description: 'Open the accord pane' });
  } catch (err) {
    commandReady = false; // Phase 08.8.1 IN-01: a failed register is tried again at the next session event
    throw err;
  }
}

// Whether a desktop client is attached; the host's `$.session.surfaces()` lists the surfaces by name, and a host that cannot say counts as none.
async function desktopAttached($) {
  try {
    const list = await $.session.surfaces();
    return Array.isArray(list) && list.includes('desktop');
  } catch {
    return false;
  }
}

// Opens the pane unasked, once per session: the terminal's and the Desktop Code tab's session start and a desktop client's attach all come here.
// Phase 08.8.1 IN-01: `active` is set only after `$.ui.open` resolved, so a failed open is tried again at the next start; `opening` keeps two starts at once from opening twice.
let opening = false;
async function start($) {
  if (active || opening) return;
  opening = true;
  try {
    // Phase 08.9.2 D-03: while this person switched accord off for the clone the pane does not open unasked and no process runs; a typed /accord-panel (the command.run binding below) does not come here
    if (await isOff($, await rootOf($).catch(() => ''))) return;
    await readList($);
    await loadSettings($);
    // Phase 08.9.2 D-06: the last result is drawn by the first draw, before any process runs
    await primeFromCache($);
    settling = true;
    try {
      await $.ui.open({ id: 'accord-panel', title: 'accord' });
    } finally {
      settling = false;
    }
    active = true;
  } finally {
    opening = false;
  }
  await guarded(async () => {
    const pane = (await $.ui.panes()).find((p) => p.id === 'accord-panel');
    if (pane && pane.isPlaced === false) $.ui.toast('Run /accord-panel to show the accord dashboard');
  });
  void refresh($);
  await guarded(() => ensureMarkTimer($, true));
}

export function register(on) {
  // D-06: every session start registers the command; only an interactive terminal or desktop client gets the pane opened unasked. A headless session pays nothing more.
  on('session.start', async ($, e, next) => {
    headless = !(e.isInteractive === true && (e.surface === 'terminal' || e.surface === 'desktop'));
    await guarded(async () => {
      await ensureCommand($);
      if (e.isInteractive === true && (e.surface === 'terminal' || e.surface === 'desktop')) await start($);
    });
    return next(e);
  });

  // D-06: a desktop client joins the running session through an attach, which the terminal's own binding does not raise
  on('session.attach', async ($, e, next) => {
    if (e.surface === 'desktop') {
      headless = false;
      await guarded(async () => {
        await ensureCommand($);
        await start($);
        await ensureMarkTimer($, true);
      });
    }
    return next(e);
  });

  on('command.run', { command: 'accord-panel' }, async ($) => {
    await readList($);
    await loadSettings($);
    await primeFromCache($);
    // only here, where the person asked for the pane: a session start stays silent for a person who switched accord off
    saysOff = await isOff($, await rootOf($).catch(() => ''));
    settling = true;
    let opened;
    try {
      opened = await $.ui.open({ id: 'accord-panel', title: 'accord', focus: true });
    } finally {
      settling = false;
    }
    active = true;
    const pane = (await $.ui.panes()).find((p) => p.id === 'accord-panel');
    if (pane && pane.isPlaced === false) {
      // with a desktop client attached the narrow terminal is not the likely cause: name the engine's own reason, cleaned (T-08.7-20)
      if (await desktopAttached($)) {
        const reason = typeof opened?.reason === 'string' ? clean(opened.reason) : '';
        $.ui.toast('The accord pane could not be placed here' + (reason === '' ? '' : ': ' + reason));
      } else $.ui.toast('The terminal is too narrow for the accord pane: it needs 110 columns');
    }
    void refresh($);
    await guarded(() => ensureMarkTimer($, true));
    return {};
  });

  // D-02: a subagent's turn start reads the agent list once, for the roster only; it runs no accord command
  on('turn.start', async ($, e, next) => {
    // Phase 08.8.1 L-06: a main-loop turn starting ends the waiting state
    if (typeof e.agentId !== 'string' && waiting !== undefined) {
      waiting = undefined;
      redraw($);
    }
    if (active && typeof e.agentId === 'string') await guarded(() => noteAgent($, e.agentId));
    return next(e);
  });

  // Phase 08.8.1 D-01, L-05, L-06 (probe rows P1, P2): the hook only records display state, in a try, and returns what the call returned with `e` unchanged. A subagent's call sets its row; a main-loop accord command schedules one debounced `show` refresh after it ran; an open AskUserQuestion call reads as waiting.
  on('tool.call', async ($, e, next) => {
    let asking;
    let refreshAfter = false;
    try {
      if (active && typeof e === 'object' && e !== null) {
        if (typeof e.agentId === 'string') noteTool($, e);
        else if (e.tool === 'AskUserQuestion') {
          asking = { since: Date.now() };
          waiting = asking;
          redraw($);
        } else refreshAfter = runsAccord(e);
      }
    } catch {
      // display only: a failed read of the call never reaches the call
    }
    try {
      return await next(e);
    } finally {
      try {
        if (asking !== undefined && waiting === asking) {
          waiting = undefined;
          redraw($);
        }
        if (refreshAfter) scheduleTicketRefresh($);
      } catch {
        // display only
      }
    }
  });

  on('turn.complete', async ($, e, next) => {
    await guarded(async () => {
      const agent = typeof e.agentId === 'string' ? roster.get(e.agentId) : undefined;
      if (agent !== undefined) {
        // an accord agent ended: keep its own time (the list entry may be gone by now), then one debounced ticket refresh
        const reason = stateOf(e.reason);
        // the reason never says that an agent waits, and can come before the list names a failure: the list is asked too
        const said = reason === 'failed' ? undefined : stateOf(listed(await readList($), e.agentId)?.status);
        const state = reason === 'failed' || said === 'failed' ? 'failed' : said === 'waiting' ? 'waiting' : 'done';
        setState(agent, state, Date.now(), typeof e.durationMs === 'number' ? e.durationMs : undefined);
        agent.unsure = agent.state === 'done' && said !== 'done';
        ensureFrames($);
        scheduleTicketRefresh($);
        await invalidate($);
        return;
      }
      // Phase 08.8.1 L-06 (probe row P8): the main loop's turn ended, so it waits for the person; the last line of its answer is kept when the host sent one
      if (active && typeof e.agentId !== 'string') waiting = { since: Date.now(), line: answerLine(e.answer) };
      // Phase 08.8.1 W5: the roster follows the host's list at each main-loop turn end
      if (typeof e.agentId !== 'string') await reconcile($);
      const pane = e.agentId ? undefined : (await $.ui.panes()).find((p) => p.id === 'accord-panel');
      if (pane?.isPlaced === true) {
        redraw($);
        refreshAll($);
      } else if (pane) stale = true;
    });
    return next(e);
  });

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId !== 'accord-panel') return next(e);
    if (stale) {
      stale = false;
      refreshAll($);
    }
    const { Box, Text, Button, Input, Progress } = $.ui.resolve(e);
    // D-06: where desktop shows the pane as a widget, clicks may not reach it: the two tab summaries (or the hint and the dashboard summary) as text, no Button
    const widget = e.props?.placement === 'widget';
    // Phase 08.8.1-08 D-03: the surface of this draw; a draw off the terminal caps the frame rate (the timer follows at its next check, which is this one)
    const surface = typeof e.surface === 'string' ? e.surface : 'terminal';
    drawn.add(surface);
    ensureFrames($, widget);
    // Phase 15 D-18: a draw of the placed pane starts the mark timer when none runs (a reopened pane), unless an open is still settling
    if (!settling) void ensureMarkTimer($);
    const columns = e.props?.bodyColumns;
    // the off line wraps in a narrow pane so its command is never cut; the failure is one row
    const notices = [
      ...(saysOff ? [{ text: OFF_NOTICE, wrap: 'wrap' }] : []),
      ...(refreshError === undefined ? [] : [{ text: cutTo('refresh failed: ' + (refreshError.split('\n').map(clean).find((l) => l !== '') ?? ''), columns), wrap: 'truncate' }]),
    ];
    const noticeEls = notices.map((n) => Text({ color: 'warning', wrap: n.wrap, children: [n.text] }));
    if (widget) return Box({ flexDirection: 'column', children: [...noticeEls, ...widgetView({ state, ticket, running: runningAgents() }).map((line) => Text({ children: [line] }))] });
    const children = [];
    const redrawNow = () => void $.ui.invalidate('ui.render');
    // Phase 08.8.1-07 L-03, L-02, L-01: the settings view. A field holds what its person typed until Enter; a refusal keeps the old value and says why under the row. `s` typed into a field is text: the pane has no key handler of its own.
    const settingsParts = () => {
      const sv = settingsView(settings);
      const edit = (value) => {
        settings = value;
        redrawNow();
      };
      const submit = (key, apply) => (text) => {
        delete drafts[key];
        noteEnter(key);
        const r = apply(text);
        if (r.settings !== undefined) settings = r.settings;
        notice = r.refused === undefined ? undefined : { key, text: r.refused };
        redrawNow();
      };
      const field = (key, label, value, apply) =>
        Input({
          key: fieldKey(key),
          label,
          value: drafts[key] ?? value,
          onInput: (text) => {
            drafts[key] = text;
            redrawNow();
          },
          onSubmit: submit(key, apply),
        });
      const note = (key) => (notice?.key === key ? [Text({ color: 'red', wrap: 'wrap', children: [notice.text] })] : []);
      const row = (label, kids) => Box({ flexDirection: 'row', columnGap: 1, children: [Box({ width: 8, flexShrink: 0, children: [Text({ dimColor: true, children: [label] })] }), Box({ flexDirection: 'row', flexWrap: 'wrap', columnGap: 2, flexShrink: 1, children: kids })] });
      const choice = (key, label, selected, onPress, children) => Button({ key, label, variant: selected ? 'primary' : 'secondary', onPress, ...(children ? { children } : {}) });
      return [
        Box({
          flexDirection: 'column',
          borderStyle: 'round',
          children: [
            Box({ flexDirection: 'row', columnGap: 2, children: [Text({ bold: true, children: ['settings'] }), Text({ dimColor: true, children: ['yours only · kept on this machine, not in the repo'] })] }),
            row(
              'colour',
              sv.palettes.map((p) => choice('palette:' + p.name, p.name, p.selected, () => edit(setPalette(settings, p.name)), [Text({ bold: p.selected, children: [p.name] }), ...p.swatch.map((c) => Text({ color: c.color, children: [c.ch] }))])),
            ),
            row(
              'style',
              sv.styles.map((st) => choice('style:' + st.key, st.label, st.selected, () => edit(setStyle(settings, st.key)))),
            ),
            row('custom', sv.custom.map((c, i) => Box({ flexDirection: 'row', columnGap: 1, children: [Text({ color: c.color, children: ['██'] }), field(c.key, c.label, c.value, (text) => setCustom(settings, i, text))] }))),
            ...sv.custom.flatMap((c) => note(c.key)),
            row(
              'places',
              sv.places.map((p) => Box({ flexDirection: 'column', children: [Box({ flexDirection: 'row', columnGap: 1, children: [Text({ color: p.color, children: ['██'] }), field('place:' + p.key, p.label, p.value, (text) => setPlace(settings, p.key, text, BACKGROUND))] }), ...note('place:' + p.key)] })),
            ),
            Text({ dimColor: true, children: ['auto follows the colour above · or type #rrggbb, e.g. title #4f8ef7, agents #ff5f6d'] }),
            row(
              'marks',
              sv.marks.map((m) => Box({ flexDirection: 'column', children: [field('mark:' + m.key, m.label, m.value, (text) => setMark(settings, m.key, text)), ...note('mark:' + m.key)] })),
            ),
            row(
              'badges',
              sv.badges.map((b) => Box({ flexDirection: 'column', children: [field(b.key, b.label, b.value, (text) => setMark(settings, b.key, text)), ...note(b.key)] })),
            ),
            Text({ dimColor: true, wrap: 'wrap', children: ['marks and badges: one or two characters or emoji · auto for the default · kept for you only'] }),
            row('motion', [...sv.motions.map((m) => choice('motion:' + m.name, m.name, m.selected, () => edit(setMotion(settings, m.name)))), ...(sv.mine ? [Text({ bold: true, children: ['mine'] })] : [])]),
            row(
              'effects',
              sv.effects.map((f) => choice('effect:' + f.key, f.label, f.on, () => edit(toggleEffect(settings, f.key)), [Text({ ...(f.on && !f.cut ? {} : { dimColor: true }), children: [`${f.on && !f.cut ? '[x]' : '[ ]'} ${f.label}${f.cut ? ' · cut for speed' : ''}`] })])),
            ),
            Box({
              flexDirection: 'row',
              columnGap: 2,
              children: [
                Button({
                  key: 'save',
                  label: 'Save',
                  variant: 'primary',
                  onPress: () => {
                    void guarded(async () => {
                      try {
                        await $.store.set('settings', settings);
                        $.ui.toast('saved for you only');
                      } catch {
                        $.ui.toast('your settings could not be saved');
                      }
                    });
                  },
                }),
                Button({
                  key: 'default',
                  label: 'Default',
                  onPress: () => {
                    drafts = {};
                    notice = undefined;
                    edit(settingsOf(undefined));
                  },
                }),
                Button({
                  key: 'settings:back',
                  label: 'Back',
                  onPress: () => {
                    settingsOpen = false;
                    redrawNow();
                  },
                }),
                Text({ dimColor: true, children: ['everyone starts on aurora · gradient · lively'] }),
              ],
            }),
          ],
        }),
      ];
    };
    const run = (action) => () => void $.command.run({ command: action.command, args: action.args });
    // D-03: the ticket tab shows while a ticket is in flight, unless the person picked the dashboard; with none in flight the pane is the dashboard alone
    const tab = shownTab();
    const pick = (which) => () => {
      picked = which;
      settingsOpen = false;
      void $.ui.invalidate('ui.render');
    };
    let tabsRows = 1;
    if (ticket !== undefined) {
      const labels = tabLabels({ state, ticket, running: runningAgents(), settings, waiting });
      const t = labels.ticket;
      // issue 342: the tabs line has no brackets: each tab is a plain Button (`1: ` and its parts) and the row wraps; the parts drop the dashboard's counts before the line runs past the pane
      const parts = tabParts({ labels, columns: e.props?.bodyColumns });
      tabsRows = tabRows({ parts, columns: e.props?.bodyColumns });
      const drawParts = (list) =>
        list.flatMap((p, i) => [...(i > 0 ? [' '] : []), Text({ ...(p.color ? { color: p.color } : {}), ...(p.bold ? { bold: true } : {}), ...(p.dim ? { dimColor: true } : {}), children: [p.text] })]);
      // both tab Buttons keep their hotkeys on both tabs and neither takes focus by itself
      children.push(
        Box({
          flexDirection: 'row',
          flexWrap: 'wrap',
          columnGap: 2,
          children: [
            Button({ key: 'tab:ticket', hotkey: '1', plain: true, ...(tab === 'ticket' ? {} : { dimColor: true }), variant: tab === 'ticket' ? 'primary' : 'secondary', label: t.label, onPress: pick('ticket'), children: drawParts(parts.ticket) }),
            Button({ key: 'tab:dashboard', hotkey: '2', plain: true, ...(tab === 'dashboard' ? {} : { dimColor: true }), variant: tab === 'dashboard' ? 'primary' : 'secondary', label: labels.dashboard.label, onPress: pick('dashboard'), children: drawParts(parts.dashboard) }),
            // Phase 08.8.1-07 L-03 (Ruling): the one `s` key; it takes no focus by itself and the pane has no key handler of its own, so an `s` typed into a focused field is text
            Button({
              key: 'settings',
              hotkey: 's',
              plain: true,
              ...(settingsOpen ? {} : { dimColor: true }),
              variant: settingsOpen ? 'primary' : 'secondary',
              label: 'settings',
              onPress: () => {
                settingsOpen = !settingsOpen;
                void $.ui.invalidate('ui.render');
              },
              children: drawParts(parts.settings),
            }),
          ],
        }),
      );
    }
    children.push(...noticeEls);
    if (ticket !== undefined && settingsOpen) {
      children.push(...settingsParts());
      return Box({ flexDirection: 'column', children });
    }
    if (tab === 'ticket') {
      const nowMs = Date.now();
      // Phase 08.8.1-08 D-03, L-01: motion draws only while an agent runs or the burst of a finished task plays; an idle pane draws its still colours
      const effects = effectsOf(settings, surface);
      const bursting = burst !== undefined && nowMs - burst.at >= 0 && nowMs - burst.at < (effects.has('confetti') ? BURST_MS : effects.has('roll') ? ROLL_MS : 0);
      const fx = runningAgents() > 0 || bursting ? effects : new Set();
      // Phase 08.8.1-09 L-06, D-03: the blink and the flash play wherever any effect is on (not under motion off), also with no agent running
      const flash = effects.size > 0 && failFlash !== undefined && flashOn(nowMs, failFlash.at);
      const motion = { effects: fx, blinks: effects.size > 0, ...(flash ? { flash: true } : {}), ...(bursting ? { burst } : {}), columns: e.props?.bodyColumns };
      const viewArgs = { ticket, now: Math.floor(nowMs / 1000), nowMs, agents: [...roster].map(([key, a]) => ({ key, ...a })), waiting, settings, motion };
      const tv = ticketView(viewArgs);
      // Phase 08.8.1 L-07: the rows drawn above the LOG block, counted as the blocks are built (the tabs row, one row or more when it wraps; a bordered block is its rows plus two borders and a heading), so the log can take the rows the pane has left
      let used = (ticket !== undefined ? tabsRows : 0) + notices.reduce((n, line) => n + rowsAt(line.text, columns), 0);
      if (tv.message) {
        for (const line of tv.message) children.push(Text({ children: [line] }));
      } else {
        // Phase 08.8.1-09 L-01: the mission preset's heartbeat is the tab's first row, one coloured Text per cell
        if (tv.heartbeat !== undefined) {
          used += 1;
          children.push(Text({ wrap: 'truncate', children: tv.heartbeat.map((c) => Text({ color: c.color, children: [c.ch] })) }));
        }
        // Phase 08.8.1-07 L-01, L-02: the title in the person's colours, one Text per character inside one Text
        children.push(Text({ bold: true, wrap: 'truncate', children: tv.titleRun.map((r) => Text({ color: r.color, children: [r.ch] })) }));
        // Phase 08.8.1 D-05: the CLI's not-committed line takes the stage track's place; issue 342: the track is one connected line, one Text per segment; D-02: a plan-changed line goes right under it
        children.push(
          tv.notCommitted === undefined
            ? Text({ wrap: 'truncate', children: tv.track.map((seg) => Text({ ...(seg.color ? { color: seg.color } : {}), ...(seg.bold ? { bold: true } : {}), children: [seg.text] })) })
            : Text({ bold: true, color: 'warning', wrap: 'wrap', children: [tv.notCommitted] }),
        );
        if (tv.times !== undefined) {
          used += rowsAt(tv.times, e.props?.bodyColumns);
          children.push(Text({ dimColor: true, wrap: 'wrap', children: [tv.times] }));
        }
        if (tv.planUncommitted !== undefined) children.push(Text({ bold: true, color: 'warning', wrap: 'wrap', children: [tv.planUncommitted] }));
        if (tv.planChanged !== undefined) children.push(Text({ bold: true, color: 'warning', wrap: 'wrap', children: [tv.planChanged] }));
        used += 2 + (tv.planUncommitted === undefined ? 0 : 1) + (tv.planChanged === undefined ? 0 : 1);
        // D-04: below the head, in order: the gate failure, the current work, the progress, the review rounds, the criteria and the session log, none of them boxed. Nothing here names context, tokens or cost (D-08).
        const widest = (list) => Math.max(...list.map(cells));
        // issue 342: the gate failure sits right under the head, where the design draws its failed state: `✗` and the head, the reason under it
        if (tv.failure) {
          used += tv.failure.text === '' ? 2 : 3;
          // Phase 08.8.1-09 L-06: for FLASH_MS after it appeared the head flashes between red and the person's failure colour
          const failColor = tv.failure.flash === true ? 'red' : tv.colors.fail;
          children.push(
            Box({
              flexDirection: 'column',
              marginTop: 1,
              children: [
                Box({ flexDirection: 'row', columnGap: 1, children: [Text({ bold: true, color: failColor, children: ['✗'] }), Text({ bold: true, color: failColor, children: [tv.failure.head] })] }),
                ...(tv.failure.text === '' ? [] : [Box({ paddingLeft: 2, children: [Text({ wrap: 'wrap', children: [tv.failure.text] })] })]),
              ],
            }),
          );
        }
        // issue 342: the current work: a head row (the mark, the head line, the running agent's time), the task title under it and one row per accord agent, in one borderless group
        // issue 342 (owner check against sketch 004 G): a gate failure takes the work head's place, unless the head is the waiting line
        const [headLine, second] = tv.failure !== undefined && tv.now?.[0]?.diamond === undefined ? [] : (tv.now ?? []);
        // the running agent's time shows once: on the head when a head shows, else on its own row
        const timeOnHead = headLine !== undefined && tv.headTime !== undefined ? tv.headKey : undefined;
        // D-01, D-02: the accord agents running now and finished ones, from subagent events; drawn only where the host has an agent list, and no row when there is none. CR-01: a ticket with no head line (not committed) still shows them.
        const agentEls = listing
          ? agentRows(
              [...roster].map(([key, a]) => ({ key, ...a })),
              nowMs,
              settings,
            ).map((a, i) => {
              // Phase 08.8.1-08 L-07, L-01: a running agent's mark is a spinner; its row may add the equalizer and the typed activity line
              const look = agentMotion(a, roster.get(a.key), fx, nowMs, i);
              return Box({
                paddingLeft: 2,
                flexDirection: 'row',
                columnGap: 1,
                children: [
                  Text({ color: tv.colors[a.badgePlace], ...(a.state === 'done' ? { dimColor: true } : {}), children: [(look.mark ?? a.badge) + ' ' + (a.mark === undefined ? '' : a.mark + ' ') + a.name] }),
                  ...(a.key === timeOnHead ? [] : [Text({ dimColor: true, children: [a.time] })]),
                  // Phase 08.8.1 L-06: the task the mod saw the agent read or write a report for
                  ...(a.task === undefined ? [] : [Text({ dimColor: true, children: ['task ' + a.task] })]),
                  ...(look.eq === undefined ? [] : [Text({ color: tv.colors.agents, children: [look.eq] })]),
                  // the tool it called last: typed out while the typing effect is on, else plain (D-04: the pane has no other source for what an agent is doing)
                  ...(look.typed !== undefined ? [Text({ dimColor: true, wrap: 'truncate', children: [look.typed] })] : a.running && a.tool !== undefined ? [Text({ dimColor: true, wrap: 'truncate', children: [a.tool] })] : []),
                ],
              });
            })
          : [];
        if (headLine !== undefined) {
          // Phase 08.8.1-09 L-06: the waiting line leads with its diamond, in the line's colour; else a still ✦ in the live line's colour (a moving glyph would be a thirteenth effect)
          const mark = headLine.diamond ?? '✦';
          // Phase 08.8.1-08 L-01: while the shimmer is on the head line is one coloured Text per character, the glow moving with the frame
          const head = headLine.run !== undefined ? Text({ bold: true, wrap: 'truncate', children: headLine.run.map((r) => Text({ color: r.color, children: [r.ch] })) }) : Text({ bold: true, color: headLine.color, wrap: 'truncate', children: [headLine.text] });
          const work = [
            Box({ flexDirection: 'row', columnGap: 1, children: [Text({ bold: true, color: headLine.color, children: [mark] }), head, Box({ flexGrow: 1 }), ...(tv.headTime === undefined ? [] : [Text({ dimColor: true, children: [tv.headTime] })])] }),
            ...(second === undefined ? [] : [Box({ paddingLeft: 2, children: [Text({ wrap: 'truncate', children: [second.text] })] })]),
            ...agentEls,
          ];
          used += 2 + (second === undefined ? 0 : 1) + agentEls.length;
          children.push(Box({ flexDirection: 'column', marginTop: 1, children: work }));
        } else if (agentEls.length > 0) {
          used += 1 + agentEls.length;
          children.push(Box({ flexDirection: 'column', marginTop: 1, children: agentEls }));
        }
        // issue 342: the progress: one gradient bar with `n of m`, then one row per task (✓ done, ✦ current, · todo); a not-committed ticket has neither key
        if (tv.tasks || tv.barRow) {
          // a pane that reports no width draws the compact rows; the covers join the row only at a reported wide width
          const wide = typeof e.props?.bodyColumns === 'number' && layoutOf(e.props.bodyColumns) === 'wide';
          const bar =
            tv.barRow === undefined
              ? []
              : [Box({ flexDirection: 'row', columnGap: 1, children: [Text({ children: tv.barRow.cells.map((c) => Text({ color: c.color, children: [c.ch] })) }), Text({ bold: true, color: tv.barRow.color, children: [tv.barRow.counter] })] })];
          // Phase 08.8.1-08 L-01: the sparkles of a finished task, an absolute overlay of three rows over the group
          const sparks =
            tv.sparks === undefined
              ? []
              : [Box({ position: 'absolute', top: 1, left: 0, flexDirection: 'column', children: tv.sparks.map((row) => Text({ children: row.map((seg) => Text({ ...(seg.color ? { color: seg.color } : {}), children: [seg.text] })) })) })];
          const taskBoxes = (tv.tasks ?? []).map((r) =>
            Box({
              flexDirection: 'row',
              columnGap: 1,
              children: [
                Text({ ...(r.state === 'done' ? { color: tv.colors.tick } : r.state === 'current' ? { bold: true, color: tv.colors.now } : { dimColor: true }), children: [r.mark] }),
                Text({ dimColor: r.state === 'todo', children: [String(r.n)] }),
                Box({ flexGrow: 1, flexShrink: 1, children: [Text({ wrap: 'truncate', ...(r.state === 'current' ? { bold: true } : {}), ...(r.state === 'todo' ? { dimColor: true } : {}), children: [r.title] })] }),
                ...(wide && r.covers.length > 0 ? [Text({ dimColor: true, children: [r.covers.join(' ')] })] : []),
              ],
            }),
          );
          used += 1 + bar.length + taskBoxes.length;
          children.push(Box({ flexDirection: 'column', marginTop: 1, paddingLeft: 2, children: [...bar, ...taskBoxes, ...sparks] }));
        }
        if (tv.review) {
          // Phase 10 999.60: a round with lenses is a column, its row and one truncating line per lens under it; a round with none is the row alone, as it was
          const rounds = tv.review.rounds.map((r) => {
            const row = Box({
              flexDirection: 'row',
              columnGap: 1,
              paddingLeft: 2,
              children: [Text({ bold: true, children: [r.head] }), ...r.parts.map((p) => Text({ children: [p] })), ...(r.security ? [Text({ dimColor: true, children: [r.security] })] : [])],
            });
            return r.lenses === undefined ? row : Box({ flexDirection: 'column', children: [row, ...r.lenses.map((l) => Box({ paddingLeft: 4, children: [Text({ dimColor: true, wrap: 'truncate', children: [l] })] }))] });
          });
          used += 2 + rounds.length + tv.review.rounds.reduce((n, r) => n + (r.lenses === undefined ? 0 : r.lenses.length), 0);
          children.push(Box({ flexDirection: 'column', marginTop: 1, children: [Text({ dimColor: true, children: [tv.review.heading] }), ...rounds] }));
        }
        if (tv.criteria) {
          const idWidth = widest(tv.criteria.map((c) => c.id));
          // issue 342: the criteria: a dim label with how many are tested, a row of chips (✓ passing, ✗ failing, ◌ in flight, ○ open), then the list with each label and the verifier's result
          const chipColor = (c) => (c.chip === '✓' ? tv.colors.tick : c.chip === '✗' ? tv.colors.fail : tv.colors.criteria);
          const chips = tv.criteria.map((c) =>
            Box({
              flexDirection: 'row',
              columnGap: 1,
              children: [Text({ color: chipColor(c), children: [c.chip] }), Text({ ...(c.inFlight ? { bold: true } : {}), color: c.idColor, children: [c.id] })],
            }),
          );
          const rows = tv.criteria.map((c) =>
            Box({
              flexDirection: 'row',
              columnGap: 1,
              children: [
                Box({ width: idWidth, flexShrink: 0, children: [Text({ dimColor: true, children: [c.id] })] }),
                // Phase 08.8.1 L-07: no flexGrow, so the label and the verifier cell follow the title and do not sit at the far right
                Box({ flexShrink: 1, children: [Text({ wrap: 'truncate', children: [c.title] })] }),
                Box({
                  flexShrink: 0,
                  flexDirection: 'row',
                  columnGap: 1,
                  children: [
                    // issue 342 (sketch 004 G): a label the chip already says (passing, untested) is not repeated
                    ...(c.chipSays ? [] : [Text({ ...(c.color === 'dim' ? { dimColor: true } : { color: c.color }), children: [c.label] })]),
                    // Phase 08.8.1 D-06: the verifier's result beside the label
                    ...(c.verification ? [Text({ color: c.verification.color, children: [c.verification.text] })] : []),
                  ],
                }),
              ],
            }),
          );
          used += 3 + rows.length;
          children.push(
            Box({
              flexDirection: 'column',
              marginTop: 1,
              children: [Box({ flexDirection: 'row', columnGap: 1, children: [Text({ dimColor: true, children: [tv.criteriaHead.label] }), Text({ dimColor: true, children: [tv.criteriaHead.count] })] }), Box({ flexDirection: 'row', flexWrap: 'wrap', columnGap: 2, children: chips }), ...rows],
            }),
          );
        }
        if (tv.log) {
          // Phase 08.8.1 L-07: the log takes the rows the pane's room leaves (its label row and the blank line above it come off); no usable number keeps the eight lines
          const bodyRows = e.props?.scroll?.bodyRows;
          const logs = typeof bodyRows === 'number' ? ticketView({ ...viewArgs, room: bodyRows - used - 2 }).log : tv.log;
          const ageWidth = widest(logs.map((l) => l.age));
          const whoWidth = widest(logs.map((l) => l.who));
          // issue 342: `lately`, one row per entry as age, who and a sentence; the newest row's who and sentence in the log colour and its sentence bold, a failed gate sentence in the failure colour
          const rows = logs.map((l) =>
            Box({
              flexDirection: 'row',
              columnGap: 1,
              children: [
                Box({ width: ageWidth, flexShrink: 0, children: [Text({ dimColor: true, children: [l.age] })] }),
                Box({ width: whoWidth, flexShrink: 0, children: [Text({ ...(l.newest ? { color: tv.colors.log } : { dimColor: true }), children: [l.who] })] }),
                Box({ flexGrow: 1, flexShrink: 1, children: [Text({ wrap: 'truncate', ...(l.fail ? { color: tv.colors.fail } : l.newest ? { color: tv.colors.log } : {}), ...(l.newest ? { bold: true } : {}), children: [l.ticker ?? l.say] })] }),
              ],
            }),
          );
          children.push(Box({ flexDirection: 'column', marginTop: 1, children: [Text({ dimColor: true, children: ['lately'] }), ...rows] }));
        }
      }
      return Box({ flexDirection: 'column', children });
    }
    if (detail) {
      const d = detailView({ ...detail, action: actionFor(state, detail.id) });
      const bar = [
        Button({
          key: d.back.key,
          label: d.back.label,
          onPress: () => {
            detail = undefined;
            void $.ui.invalidate('ui.render');
          },
        }),
      ];
      if (d.action) bar.push(Button({ key: d.action.key, label: d.action.label, onPress: run(d.action) }));
      children.push(Box({ flexDirection: 'row', columnGap: 2, children: bar }));
      const wrapped = (props, text) => Text({ wrap: 'wrap', ...props, children: [text] });
      if (d.message) {
        for (const line of d.message) children.push(wrapped({}, line));
      } else {
        children.push(wrapped({ bold: true }, d.title));
        for (const f of d.facts) children.push(wrapped({}, f));
        children.push(Box({ marginTop: 1, flexDirection: 'column', children: [wrapped({ bold: true, color: 'cyan' }, 'Intent'), ...d.intent.map((l) => wrapped({}, l))] }));
        for (const c of d.criteria) {
          children.push(
            Box({
              marginTop: 1,
              flexDirection: 'column',
              children: [wrapped({ bold: true }, c.head), ...c.steps.map((st) => wrapped({}, st)), ...c.facts.map((f) => wrapped({ dimColor: true }, f))],
            }),
          );
        }
      }
      return Box({ flexDirection: 'column', children });
    }
    const v = view(state, query, e.props?.bodyColumns, Date.now());
    // A drawn Input holds its value until the next draw, so every draw passes the stored text.
    const search = () =>
      Input({
        key: fieldKey('search'),
        label: 'Search',
        placeholder: 'ticket id or title, or a new request',
        // A-04 (probe row A4 `keys: field takes digits`): while a ticket is in flight the tab keys 1 and 2 exist, so the field takes focus only when clicked
        ...(ticket === undefined ? { autoFocus: true } : {}),
        value: query,
        onInput: (text) => {
          query = text;
          void $.ui.invalidate('ui.render');
        },
        onSubmit: () => {
          noteEnter('search');
          void $.ui.invalidate('ui.render');
        },
      });
    if (v.message) {
      if (state === undefined) children.push(search());
      for (const line of v.message) children.push(Text({ children: [line] }));
    } else {
      if (v.hint) children.push(Text({ dimColor: true, children: [v.hint] }));
      children.push(search());
      if (v.noMatch) children.push(Text({ children: [v.noMatch] }));
      if (v.newRequest) children.push(Button({ key: v.newRequest.key, label: v.newRequest.label, onPress: run(v.newRequest) }));
      const { widths, layout } = v;
      // D-03, D-05: the columns follow the width the pane reports: wide ID, bar, lane, stage, title; mid drops the lane; narrow drops the stage text too
      const withLane = layout === 'wide';
      const withStage = layout !== 'narrow';
      const cellBoxes = (id, bar, lane, stage, title) => [
        Box({ width: widths.id, flexShrink: 0, children: [id] }),
        bar,
        ...(withLane ? [Box({ width: widths.lane, flexShrink: 0, children: [lane] })] : []),
        ...(withStage ? [Box({ width: widths.stage, flexShrink: 0, children: [stage] })] : []),
        Box({ flexGrow: 1, flexShrink: 1, children: [title] }),
      ];
      const line = (kids) => Box({ flexDirection: 'row', columnGap: 2, children: kids });
      // one 1-column Box per stage cell, coloured for done and current cells; a one-space Text gives each cell its line, so an empty Box cannot collapse to no height
      const barBox = (r) =>
        Box({
          width: widths.bar,
          flexShrink: 0,
          flexDirection: 'row',
          children: (r.bar ?? []).map((c) =>
            Box({ width: 1, flexShrink: 0, ...(c.state === 'done' || c.state === 'current' ? { backgroundColor: c.color } : {}), children: [Text({ children: [' '] })] }),
          ),
        });
      // an epic's progress spans the bar and lane columns (the bar column alone when the lane is dropped); an engine without Progress, or an epic with no children, shows the count as text
      const progressBox = (r) => {
        const span = widths.bar + (withLane ? widths.lane + 2 : 0);
        const p = r.progress;
        if (p === undefined) return Box({ width: span, flexShrink: 0, children: [] });
        if (typeof Progress === 'function' && p.max > 0) return Box({ width: span, flexShrink: 0, children: [Progress({ ...p, color: 'green' })] });
        return Box({ width: Math.max(span, cells(p.valueText)), flexShrink: 0, children: [Text({ children: [p.valueText] })] });
      };
      for (const s of v.sections) {
        const body = [Text({ bold: true, color: 'cyan', children: [s.heading] })];
        if (s.rows.length > 0) {
          const header = ['ID', 'LANE', 'STAGE', 'TITLE'].map((w) => Text({ dimColor: true, children: [w] }));
          body.push(line(cellBoxes(header[0], Box({ width: widths.bar, flexShrink: 0 }), header[1], header[2], header[3])));
        }
        for (const r of s.rows) {
          const stage = Text({ children: [r.stage], ...(r.stageColor ? { color: r.stageColor } : {}) });
          const idCell = r.open
            ? Button({
                key: r.open.key,
                label: r.open.id,
                plain: true,
                // the id of the ticket in flight shows its tab instead of opening a detail (D-03)
                onPress: r.open.id === ticket?.id ? pick('ticket') : () => void openDetail($, r.open),
                children: [Text({ bold: true, underline: true, color: 'suggestion', children: [r.id] })],
              })
            : Text({ bold: true, children: [r.id] });
          const epic = s.heading === 'EPICS';
          const kids = cellBoxes(idCell, epic ? progressBox(r) : barBox(r), Text({ children: [r.lane] }), stage, Text({ wrap: 'truncate', children: [r.title] }));
          // an epic's progress box already spans the lane column, so the lane cell leaves the epic row
          if (epic && withLane) kids.splice(2, 1);
          body.push(line(kids));
          if (r.blockedBy || r.who || r.waiting) {
            const sub = [Box({ width: widths.id, flexShrink: 0 })];
            if (r.waiting) sub.push(Text({ color: 'yellow', children: [r.waiting] }));
            if (r.blockedBy) sub.push(Text({ color: 'red', children: [r.blockedBy] }));
            if (r.who) sub.push(Text({ dimColor: true, children: [r.who] }));
            body.push(line(sub));
          }
        }
        if (s.rows.length === 0) body.push(Text({ dimColor: true, children: ['none'] }));
        if (s.more > 0) body.push(Text({ dimColor: true, children: ['+' + s.more + ' more'] }));
        children.push(Box({ marginTop: 1, flexDirection: 'column', borderStyle: 'round', paddingX: 1, children: body }));
      }
      children.push(Text({ dimColor: true, children: [v.summary] }));
    }
    return Box({ flexDirection: 'column', children });
  });
}
