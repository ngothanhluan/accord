// The review blind spots of GitHub #523: generic defect kinds, the early-return finding on any condition of the environment, and the verifier's pass over each Intent sentence. Asserted over the RENDERED
// agent and skill text, since that is what an agent follows; sources wrap lines, so the text is flattened before it is matched.
import { expect, it } from 'vitest';
import { agentTargets, FINDING_KINDS, kindValid } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const config = (ui?: AccordConfig['ui']): AccordConfig => ({
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev', 'designer'],
  runtimes: ['claude'],
  ...(ui === undefined ? {} : { ui }),
});

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const agentText = (path: string): string => flat(agentTargets(config({ review: 'impeccable' })).find((f) => f.path === path)?.text ?? '');
const REVIEWERS = ['.claude/agents/accord-reviewer.md', '.claude/agents/accord-reviewer-ui.md', '.claude/agents/accord-final-reviewer.md'];

it('risk:regression the five generic defect kinds are on the list and the quality lens of every rendered reviewer asks for each (#523)', () => {
  for (const id of ['quality:poison-item', 'quality:unbounded-expansion', 'quality:stale-snapshot', 'quality:partial-failure-replay', 'quality:one-not-many']) {
    expect(FINDING_KINDS, id).toContain(id);
    expect(kindValid(id), id).toBe(true);
  }
  for (const path of REVIEWERS) {
    const text = agentText(path);
    const lens = text.slice(text.indexOf('Lens `quality`:'), text.indexOf('Lens `security`:'));
    expect(lens, path).not.toBe('');
    for (const part of ['holds up the queue behind it', 'not the items they expand into', 'after later calls changed it', 'a crash between two writes', 'fails for two or more']) {
      expect(lens, `${path}: ${part}`).toContain(part);
    }
  }
});
