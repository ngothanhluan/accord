// A ticket whose frontmatter has a `design:` link already has its design reference, so the approach stage asks it no visual options, as it asks none of a project with a tokens file or of a `ui: false` ticket.
// No gate refuses a missing option file; this is skill text only.
import { expect, it } from 'vitest';
import { skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { besidePath } from './helpers/stage-files.js';

const RUNTIMES: AccordConfig['runtimes'] = ['claude', 'codex', 'cursor', 'copilot'];
const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: [runtime],
});
const flat = (text: string): string => text.replace(/\s+/g, ' ');

it('risk:regression the rendered approach-ui.md names a ticket with a `design:` link among those that skip the visual options (item 27)', () => {
  const bad: string[] = [];
  let seen = 0;
  for (const runtime of RUNTIMES) {
    const targets = skillTargets(config(runtime));
    for (const dir of skillDirs(config(runtime))) {
      const path = besidePath('approach', 'approach-ui.md', dir);
      const text = flat(targets.find((t) => t.path === path)?.text ?? '');
      seen += 1;
      if (text === '') {
        bad.push(`${runtime}: ${path} is missing`);
        continue;
      }
      for (const p of ['A ticket whose project has a file at `design.tokens`, a ticket whose frontmatter has a `design:` link, and a `ui: false` ticket', 'skip all of it']) {
        if (!text.includes(p)) bad.push(`${runtime}: ${path} lacks: ${p}`);
      }
    }
  }
  expect(seen).toBeGreaterThan(1);
  expect(bad).toEqual([]);
});
