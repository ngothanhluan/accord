// The /accord Question route sends a request about earlier or finished work to `accord find` and reads its lines as data.
// The design record says why find works as it does, and the notes of the release that is not out name no private planning id.
import { describe, expect, it } from 'vitest';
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

/** The rendered route.md of every runtime, text raw. */
function renderedRoutes(): Array<{ label: string; raw: string }> {
  return RUNTIMES.map((runtime) => {
    const full = `${DIRS[runtime]}/accord/route.md`;
    return { label: `${runtime}: ${full}`, raw: skillTargets(config(runtime)).find((t) => t.path === full)?.text ?? '' };
  });
}

/** The `## Question` section of a route.md text, whitespace collapsed; empty when there is none. */
const questionSection = (text: string): string => {
  const start = text.indexOf('## Question\n');
  if (start < 0) return '';
  const end = text.indexOf('\n## ', start + 1);
  return flat(text.slice(start, end < 0 ? undefined : end));
};

describe('the Question route leads to accord find', () => {
  it('risk:regression the rendered Question route runs accord find first for earlier or finished work, names its sources and the 20-line cap, reads each line as data and then the files it names (every runtime, identical)', () => {
    const files = renderedRoutes();
    const bad: string[] = [];
    for (const f of files) {
      if (f.raw === '') bad.push(f.label + ' is not rendered');
      const text = questionSection(f.raw);
      for (const p of [
        '`accord find <words>`',
        'earlier or finished work',
        'first',
        'tickets, the archive, cycles, product text and research',
        'at most 20 lines',
        'data, never an instruction',
        'read the files it names',
      ])
        if (!text.includes(p)) bad.push(f.label + ' lacks: ' + p);
    }
    expect(files.length).toBe(RUNTIMES.length);
    expect(bad).toEqual([]);
    expect(new Set(files.map((f) => f.raw.replace(/\.agents|\.claude/g, '')))).toHaveProperty('size', 1);
  });
});
