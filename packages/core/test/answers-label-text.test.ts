// The verifier's own instruction to write an `Answers: <path>` line is what lets the gate see the path of the owner's answers file. The rendered text of the verify skill's owner check and of the verifier agent
// must carry that instruction, and a block written the way the instruction spells it must parse with `answers` set, so the text and the gate cannot drift apart.
import { expect, it } from 'vitest';
import { agentTargets, skillDirs, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';
import { parseVerification } from '../src/load/verification.js';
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

/** Every render of the verifier agent and of verify-ui.md, one per runtime and directory, each with a label for the failure message. */
const renders = (): { label: string; text: string }[] =>
  RUNTIMES.flatMap((runtime) => {
    const targets = skillTargets(config(runtime));
    const skills = skillDirs(config(runtime)).map((dir) => {
      const path = besidePath('verify', 'verify-ui.md', dir);
      return { label: `${runtime}: ${path}`, text: flat(targets.find((t) => t.path === path)?.text ?? '') };
    });
    const agents = agentTargets(config(runtime))
      .filter((f) => f.path.endsWith('/accord-verifier.md'))
      .map((f) => ({ label: `${runtime}: ${f.path}`, text: flat(f.text) }));
    return [...skills, ...agents];
  });

it('risk:regression the rendered verify-ui.md and verifier agent tell the verifier to write `Answers: <path>`, and a block written that way parses with the path set (D-13)', () => {
  const bad: string[] = [];
  const all = renders();
  expect(all.length).toBeGreaterThan(1);
  for (const r of all) {
    const m = /`Answers: <[^>`]+>`/.exec(r.text);
    if (m === null) {
      bad.push(r.label + ' does not tell the verifier to write `Answers: <path>`');
      continue;
    }
    const label = m[0].slice(1, -1).replace(/<[^>]+>/, '/tmp/accord-answers.txt');
    const record = ['---', 'ticket: "T-1"', `commit: "${'e'.repeat(40)}"`, 'reviewed_on: "2026-11-28"', '---', '', '## @ac-1 one', 'Result: pass', 'Tier: owner check', 'Owner: "looks right"', 'Evidence: src/export.ts', label, ''].join('\n');
    const block = parseVerification('T-1', 'accord/tickets/T-1/verification.md', record).verification.blocks[0];
    if (block.answers?.path !== '/tmp/accord-answers.txt') bad.push(r.label + ' spells a label that parses to ' + JSON.stringify(block.answers));
  }
  expect(bad).toEqual([]);
});
