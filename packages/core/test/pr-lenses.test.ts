// Phase 10.1.1 D-01, D-02, D-18 Ruling: the five pull request lenses are core data, read through parseLens, and `lensesSection` prints them as `### Lens <id> (core)` blocks followed by the team lenses as
// `### Lens <name> (team)`, so the CLI and no model decides which lenses a pull request package names.
import { describe, expect, it } from 'vitest';
import { lensesSection, PR_LENS_IDS, PR_LENSES } from '../src/index.js';

const listItems = (body: string): string[] => body.split('\n').filter((l) => l.startsWith('- '));

describe('the five core pull request lenses (D-01, D-02)', () => {
  it('risk:parsing the five lenses come in the fixed order, each read with no problem and mode block (D-01, D-02)', () => {
    expect(PR_LENS_IDS).toEqual(['intent', 'failure-paths', 'tests', 'docs', 'design']);
    expect(PR_LENSES.map((l) => l.name)).toEqual(['intent', 'failure-paths', 'tests', 'docs', 'design']);
    for (const lens of PR_LENSES) {
      expect(lens.problems, lens.name).toEqual([]);
      expect(lens.mode, lens.name).toBe('block');
      expect(lens.paths, lens.name).toBeUndefined();
      expect(listItems(lens.body).length, lens.name).toBeGreaterThan(0);
    }
  });

  it('risk:parsing lensesSection with no team lens starts with the intent block and holds the five core blocks in order, each with its dispatch line and checklist (D-01, D-02)', () => {
    const text = lensesSection([]);
    expect(text.startsWith('### Lens intent (core)\n')).toBe(true);
    const headings = text.split('\n').filter((l) => l.startsWith('### '));
    expect(headings).toEqual(PR_LENS_IDS.map((id) => `### Lens ${id} (core)`));
    for (const lens of PR_LENSES) {
      const at = text.indexOf(`### Lens ${lens.name} (core)\n`);
      const block = text.slice(at, text.indexOf('\n### ', at + 1) === -1 ? undefined : text.indexOf('\n### ', at + 1));
      expect(block.split('\n')[1], lens.name).toBe(`dispatch accord-foreign-reviewer with lens ${lens.name}`);
      expect(block.split('\n')[2], lens.name).toBe('');
      expect(block, lens.name).toContain(lens.body.trim());
    }
  });
});
