// The verify stage runs the `ui.screenshots` command only as `accord screenshots <id>` prints it: that verb checks that `accord trust` allowed exactly that command text. The rendered tier 1 of verify-ui.md must
// tell the session to run the verb, to run only a `screenshots:` line's command, to go on to the next tier on `screenshots refused:`, and must no longer tell it to take the command out of config.yml itself.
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

/** The text of `text` from the first occurrence of `from` to the next occurrence of `to` (or the end). */
function between(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  if (start < 0) return '';
  const end = text.indexOf(to, start + from.length);
  return end < 0 ? text.slice(start) : text.slice(start, end);
}

it('risk:security the rendered verify-ui.md tier 1 runs accord screenshots <id>, runs only the printed command, goes on at screenshots refused, and no longer reads the command from config.yml itself (D-12)', () => {
  const bad: string[] = [];
  let seen = 0;
  for (const runtime of RUNTIMES) {
    const targets = skillTargets(config(runtime));
    for (const dir of skillDirs(config(runtime))) {
      const path = besidePath('verify', 'verify-ui.md', dir);
      const text = flat(targets.find((t) => t.path === path)?.text ?? '');
      const label = `${runtime}: ${path}`;
      seen += 1;
      if (text === '') {
        bad.push(label + ' is missing');
        continue;
      }
      const tier1 = between(text, '1. **Command.**', '2. **Verifier.**');
      for (const p of ['`accord screenshots <id>`', '`screenshots: <command>`', 'exactly as printed', '`screenshots refused:`', '`accord trust`', 'next tier', '`Tier: command`']) {
        if (!tier1.includes(p)) bad.push(label + ' tier 1 lacks: ' + p);
      }
      if (tier1.includes('run that command yourself')) bad.push(label + ' tier 1 still tells the session to run the config.yml command itself');
      if (/with `\{dir\}` replaced by/.test(tier1)) bad.push(label + ' tier 1 still tells the session to fill in `{dir}` itself');
    }
  }
  expect(seen).toBeGreaterThan(1);
  expect(bad).toEqual([]);
});
