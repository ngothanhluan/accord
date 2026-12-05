// Phase 10.1.1 D-01, D-02, D-18 Ruling: the five pull request lenses are core data, read through parseLens, and `lensesSection` prints them as `### Lens <id> (core)` blocks followed by the team lenses as
// `### Lens <name> (team)`, so the CLI and no model decides which lenses a pull request package names.
import { describe, expect, it } from 'vitest';
import { lensesSection, parseLens, PR_LENS_IDS, PR_LENSES, SMELL_LENS } from '../src/index.js';
import type { LensFile } from '../src/index.js';

const team = (name: string, text: string): LensFile => parseLens(`accord/lenses/${name}.md`, text);
const byName = (name: string): LensFile => PR_LENSES.find((l) => l.name === name) as LensFile;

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

describe('the lens checklists and the team blocks (D-01, D-02, D-18 Ruling)', () => {
  it('risk:parsing the failure-paths checklist carries the reach rule and the risk exception (D-01 Ruling)', () => {
    const body = byName('failure-paths').body;
    expect(body).toContain('reaches');
    expect(body).toContain('risk:');
    expect(body).toContain('path:line');
    expect(body).toContain('trust boundary');
  });

  it('risk:parsing the design body is its own items first, then every smell item once (D-18 Ruling)', () => {
    const items = listItems(byName('design').body);
    const smell = listItems(SMELL_LENS.body);
    expect(smell.length).toBeGreaterThan(5);
    for (const item of smell) expect(items.filter((i) => i === item), item).toHaveLength(1);
    const own = items.slice(0, items.length - smell.length);
    expect(items.slice(own.length)).toEqual(smell);
    expect(own.length).toBeGreaterThan(0);
    expect(own.join(' ')).toContain('conventions');
    expect(own.join(' ')).toContain('Layers and ports');
    expect(own.join(' ')).toContain('nearest existing pattern');
    // the other four never hold a smell item
    for (const lens of PR_LENSES.filter((l) => l.name !== 'design')) for (const item of smell) expect(lens.body, lens.name).not.toContain(item);
  });

  it('risk:parsing a team lens named like a core one prints as its own team block after the core block (Finding 13, D-02)', () => {
    const text = lensesSection([team('tests', '---\npaths: [src/db/]\non_finding: warn\n---\n\n- Every query uses parameters.\n')]);
    const core = text.indexOf('### Lens tests (core)');
    const own = text.indexOf('### Lens tests (team)');
    expect(core).toBeGreaterThan(-1);
    expect(own).toBeGreaterThan(core);
    expect(text).toContain('### Lens tests (team)\non_finding: warn, kept on each finding; paths: src/db/; dispatch accord-foreign-reviewer with lens tests\n\n- Every query uses parameters.');
  });

  it('risk:parsing a team lens with no paths prints every change, and team blocks keep the order given, after the five core blocks (D-02)', () => {
    const text = lensesSection([team('zeta', '- one\n'), team('alpha', '---\non_finding: block\n---\n- two\n- three\n')]);
    expect(text).toContain('### Lens zeta (team)\non_finding: ask, kept on each finding; paths: every change; dispatch accord-foreign-reviewer with lens zeta\n\n- one');
    expect(text.indexOf('### Lens zeta (team)')).toBeLessThan(text.indexOf('### Lens alpha (team)'));
    expect(text.indexOf('### Lens design (core)')).toBeLessThan(text.indexOf('### Lens zeta (team)'));
    expect(text).toContain('- two\n- three');
    expect(text.split('\n').filter((l) => l.startsWith('### '))).toHaveLength(7);
  });
});
