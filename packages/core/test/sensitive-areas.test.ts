// The sensitive areas are named by one phrase. A rendered text has no include and an agent cannot read a skill file, so every place spells the areas out, and a place that
// words them otherwise gives the same ticket another answer at another stage. Asserted over the RENDERED text of every tool a runtime loads.
import { describe, expect, it } from 'vitest';
import { agentTargets, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const RUNTIMES: AccordConfig['runtimes'] = ['claude', 'codex', 'cursor', 'copilot'];
const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: [runtime],
});

const SENSITIVE = 'auth, money, migration, data deletion, or a path under `sensitive:` in `accord/config.yml`';
/** The words that find a place, however the rest of its list is worded. */
const NAMED = 'data deletion';
/** A mention of the scenarios that says how many; "the failure scenarios" alone asks for none. */
const COUNTED = /\b(?:one|two|three|four|five|six|\d+) (?:concrete )?failure scenarios/g;

const flat = (text: string): string => text.replace(/\s+/g, ' ');
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
const renders = (runtime: AccordConfig['runtimes'][number]) => [...agentTargets(config(runtime)), ...skillTargets(config(runtime))];
/** Every render of one agent or skill file under every runtime, whitespace collapsed; a name nothing renders fails the case that asks for it. */
const textsOf = (name: string): { where: string; text: string }[] => {
  const found = RUNTIMES.flatMap((runtime) => renders(runtime).filter((f) => nameOf(f.path) === name).map((f) => ({ where: `${runtime} ${f.path}`, text: flat(f.text) })));
  expect(found.length, `${name} is not rendered`).toBeGreaterThan(0);
  return found;
};
const between = (text: string, from: string, to: string): string => {
  const at = text.indexOf(from);
  if (at < 0) return '';
  const end = text.indexOf(to, at + from.length);
  return text.slice(at, end < 0 ? text.length : end);
};

describe('one phrase names the sensitive areas', () => {
  it('risk:security every rendered text that names data deletion names it inside the one phrase, in nine places', () => {
    const places = new Set<string>();
    const otherwise = new Map<string, string>();
    for (const runtime of RUNTIMES)
      for (const f of renders(runtime)) {
        const text = flat(f.text);
        let n = 0;
        for (let i = text.indexOf(NAMED); i >= 0; i = text.indexOf(NAMED, i + NAMED.length)) {
          const place = `${nameOf(f.path)} ${++n}`;
          places.add(place);
          const from = i - SENSITIVE.indexOf(NAMED);
          if (from < 0 || text.slice(from, from + SENSITIVE.length) !== SENSITIVE) otherwise.set(place, text.slice(Math.max(0, i - 60), i + NAMED.length + 50));
        }
      }
    expect(Object.fromEntries(otherwise)).toEqual({});
    expect([...places].sort()).toEqual([
      'accord-critic 1',
      'accord-critic 2',
      'accord-planner 1',
      'approach 1',
      'approach 2',
      'approach-critique 1',
      'lane 1',
      'plan-critique 1',
      'plan-legacy-round1 1',
    ]);
  });

  it('risk:security the approach dispatch, the critic and the planner ask for failure scenarios on the whole phrase, a listed path included', () => {
    const asks: [string, string, string, string][] = [
      ['approach-critique', '## The rounds', 'From round 2', `When the ticket touches ${SENSITIVE}, ask it for`],
      ['accord-critic', 'Mode `approach`:', 'Mode `plan`:', `When the ticket touches ${SENSITIVE}, give`],
      ['accord-planner', '## Mode direction', '## Mode split', `When the ticket touches ${SENSITIVE}, three failure scenarios`],
    ];
    const bad: string[] = [];
    for (const [name, from, to, sentence] of asks)
      for (const f of textsOf(name)) if (!between(f.text, from, to).includes(sentence)) bad.push(`${f.where}: ${from} lacks ${sentence}`);
    expect(bad).toEqual([]);
  });

  it('risk:regression each of these texts asks for three failure scenarios, as before', () => {
    const counts: Record<string, string[]> = {
      'approach-critique': ['three concrete failure scenarios'],
      'accord-critic': ['three concrete failure scenarios'],
      'accord-planner': ['three failure scenarios'],
      approach: ['three failure scenarios', 'three failure scenarios'],
    };
    for (const [name, want] of Object.entries(counts))
      for (const f of textsOf(name)) expect(f.text.match(COUNTED), f.where).toEqual(want);
  });
});
