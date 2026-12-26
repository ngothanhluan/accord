// `accord diff-package` names every reviewer to dispatch (lens/pr.ts): one per lens, the integration reviewer over 1500 changed lines, the security reviewer when the security patterns match or cannot be read.
import { describe, expect, it } from 'vitest';
import { INTEGRATION_LINES, parseLens, PR_LENS_IDS, reviewersSection } from '../src/index.js';

const team = (name: string) => parseLens(`accord/lenses/${name}.md`, '- A team check.\n');
const CORE = ['intent', 'failure-paths', 'tests', 'docs', 'design'];
const INTEGRATION = '- integration — this package; over 1500 changed lines the five core lenses run per area, and this reviewer reads only the interfaces and links between the areas';

describe('reviewersSection', () => {
  it('risk:regression a small change with no security match lists one line per lens and nothing else', () => {
    expect([...PR_LENS_IDS]).toEqual(CORE);
    expect(reviewersSection({ lenses: [], lines: 40, security: false })).toEqual({ names: CORE, body: CORE.map((n) => `- ${n} — this package`).join('\n') });
  });

  it('risk:regression a team lens follows the core ones under the label its lens block carries', () => {
    const r = reviewersSection({ lenses: [team('db'), team('tests')], lines: 40, security: false });
    expect(r.names).toEqual([...CORE, 'db', 'team:tests']);
    expect(r.body.split('\n').slice(-2)).toEqual(['- db — this package', '- team:tests — this package']);
  });

  it('risk:regression 1500 changed lines list no integration reviewer and 1501 do, with the note on the areas', () => {
    expect(INTEGRATION_LINES).toBe(1500);
    expect(reviewersSection({ lenses: [], lines: 1500, security: false }).names).toEqual(CORE);
    const over = reviewersSection({ lenses: [], lines: 1501, security: false });
    expect(over.names).toEqual([...CORE, 'integration']);
    expect(over.body.split('\n').at(-1)).toBe(INTEGRATION);
  });

  it('risk:security a security match lists the security reviewer, who reads the second package', () => {
    const r = reviewersSection({ lenses: [], lines: 40, security: true });
    expect(r.names).toEqual([...CORE, 'security']);
    expect(r.body.split('\n').at(-1)).toBe('- security — the second package (--security)');
  });

  it('risk:regression the reviewers come in the order of the lenses, then integration, then security', () => {
    expect(reviewersSection({ lenses: [team('db')], lines: 2000, security: true }).names).toEqual([...CORE, 'db', 'integration', 'security']);
  });
});
