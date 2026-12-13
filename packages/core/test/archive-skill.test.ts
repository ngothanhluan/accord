// The archive steps of the /accord route: nothing archives on its own, the owner sees the moves first and answers one question, and the pull request is the owner's to merge.
// The accord SKILL.md stays under its byte cap in every roster, and the one sentence dropped to make room still stands in the side files read on that route.
import { expect, it } from 'vitest';
import { skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const RUNTIMES: AccordConfig['runtimes'] = ['claude', 'codex', 'cursor', 'copilot'];
const DIRS: Record<AccordConfig['runtimes'][number], string> = { claude: '.claude/skills', cursor: '.agents/skills', codex: '.agents/skills', copilot: '.agents/skills' };
const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: [runtime],
});

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const lacks = (text: string, parts: readonly string[]): string[] => parts.filter((p) => !text.includes(p));

/** The rendered `path` (below the runtime's skill directory) of every runtime, text raw. */
function rendered(path: string): Array<{ label: string; raw: string }> {
  return RUNTIMES.map((runtime) => {
    const full = `${DIRS[runtime]}/${path}`;
    return { label: `${runtime}: ${full}`, raw: skillTargets(config(runtime)).find((t) => t.path === full)?.text ?? '' };
  });
}

it('risk:regression the rendered archive.md runs the dry run first, asks one question, runs accord archive only on a yes and leaves the merge to the owner (every runtime, identical)', () => {
  const files = rendered('accord/archive.md');
  const bad: string[] = [];
  for (const f of files) {
    if (f.raw === '') bad.push(f.label + ' is not rendered');
    const text = flat(f.raw);
    for (const p of lacks(text, [
      '`accord archive --dry-run`',
      '`moved:`',
      '`held:`',
      '`nothing to archive`',
      'one question',
      'On no, run nothing',
      'On yes run `accord archive`',
      '`gh pr create --head <branch> --base <base> --title "<title>" --body "<the moved: lines>"`',
      'The owner merges the pull request',
      'never runs on its own',
      'does not run the session check',
    ])) bad.push(f.label + ' lacks: ' + p);
    // the dry run comes before the question and the question before the real run
    const dry = text.indexOf('accord archive --dry-run');
    const ask = text.indexOf('On no, run nothing');
    const real = text.indexOf('On yes run `accord archive`');
    if (!(dry >= 0 && dry < ask && ask < real)) bad.push(f.label + ' does not order the dry run, the question and the real run');
  }
  expect(files.length).toBe(RUNTIMES.length);
  expect(bad).toEqual([]);
  expect(new Set(files.map((f) => f.raw.replace(/\.agents|\.claude/g, '')))).toHaveProperty('size', 1);
});

it('risk:regression the rendered archive.md never edits a file under accord/archive/ and never moves a held ticket by hand', () => {
  const bad: string[] = [];
  for (const f of rendered('accord/archive.md')) {
    const text = flat(f.raw);
    for (const p of lacks(text, ['A `held:` line stays where it is', 'never moved by hand', 'renames only', 'no file under `accord/archive/` is edited'])) bad.push(f.label + ' lacks: ' + p);
  }
  expect(bad).toEqual([]);
});

it('risk:regression the rendered route.md has an archive section that follows ./archive.md and runs no session check', () => {
  const bad: string[] = [];
  for (const f of rendered('accord/route.md')) {
    const text = flat(f.raw);
    const start = text.indexOf('## Archive finished tickets');
    const end = text.indexOf('## ', start + 1);
    const section = start < 0 ? '' : text.slice(start, end < 0 ? undefined : end);
    if (section === '') bad.push(f.label + ' has no archive section');
    for (const p of lacks(section, ['`./archive.md`', 'session check'])) bad.push(f.label + ' archive section lacks: ' + p);
    if (!/no session check|not run the session check|session check does not run/.test(section)) bad.push(f.label + ' archive section does not say the session check does not run');
    if (start >= 0 && start > text.indexOf('## Where the session check runs')) bad.push(f.label + ' archive section comes after the session check section');
  }
  expect(bad).toEqual([]);
});

it('risk:regression the rendered accord SKILL.md names ./archive.md in the route sentence, dropped one queue sentence, is within 6000 bytes in every runtime, and queue.md still says the session check does not run', () => {
  const bad: string[] = [];
  for (const f of rendered('accord/SKILL.md')) {
    const text = flat(f.raw);
    if (!text.includes('`./route.md` says where the check runs for any other text; its routes include `./archive.md` and `./cycle.md`.')) bad.push(f.label + ' lacks the route sentence naming ./archive.md');
    if (text.includes('queued idea')) bad.push(f.label + ' still holds the queue section closing sentence');
    if (!text.includes('`/accord queue <idea>` follows `./queue.md`')) bad.push(f.label + ' lost the queue route');
    const bytes = Buffer.byteLength(f.raw, 'utf8');
    if (bytes > 6000) bad.push(`${f.label} is ${bytes} bytes, over the 6000 cap`);
    if (bytes > 5990) bad.push(`${f.label} is ${bytes} bytes, over the 5990 budget this plan keeps`);
  }
  expect(bad).toEqual([]);
  // the point of the dropped sentence stands where the queue route reads
  for (const f of rendered('accord/queue.md')) expect(flat(f.raw), f.label).toContain('it does not run the session check');
  for (const f of rendered('accord/route.md')) expect(flat(f.raw), f.label).toContain('runs only on the change, research and existing-ticket routes');
});

it('risk:regression the audit skill step 5 has an archive-due line that follows the archive steps of /accord and moves nothing without the owner\'s yes (every runtime, identical)', () => {
  const bad: string[] = [];
  const files = rendered('accord-audit/SKILL.md');
  for (const f of files) {
    const line = f.raw.split('\n').find((l) => l.startsWith('   - `archive-due`: ')) ?? '';
    if (line === '') bad.push(f.label + ' has no archive-due line under step 5');
    for (const p of lacks(flat(line), ['follow the archive steps of `/accord`', '`accord archive --dry-run`', 'move nothing without the owner\'s yes'])) bad.push(f.label + ' archive-due line lacks: ' + p);
    const text = f.raw;
    if (text.indexOf('`archive-due`') < text.indexOf('5. Give each work-hygiene gap') || text.indexOf('`archive-due`') > text.indexOf('6. Give each code-quality')) bad.push(f.label + ' archive-due line is not inside step 5');
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > 6000) bad.push(`${f.label} is ${bytes} bytes, over the 6000 cap`);
    if (text.split('\n').length > 120) bad.push(f.label + ' is over 120 lines');
  }
  expect(files.length).toBe(RUNTIMES.length);
  expect(bad).toEqual([]);
});
