// The line `accord pr` prints to open a pull request: the order of its flags, and which values go through the caller's shell quoting.
// `cli/test/pr-create-line.test.ts` takes the line through real tickets and runs it with bash.
import { describe, expect, it } from 'vitest';
import { createLine } from '../src/index.js';

/** A quoting that shows which values were handed to it. */
const marked = (value: string): string => `<${value}>`;

describe('the create line', () => {
  it('risk:regression a draft pull request of this repository carries --draft, the title in double quotes and the quoted body file', () => {
    expect(createLine({ title: 'T-1: Export', bodyFile: '/r/.git/accord-pr-T-1.md', draft: true }, marked)).toBe('create: gh pr create --draft --title "T-1: Export" --body-file </r/.git/accord-pr-T-1.md>');
  });

  it('risk:regression a ready pull request holds no --draft', () => {
    expect(createLine({ title: 'S-1: Export', bodyFile: 'b.md', draft: false }, marked)).toBe('create: gh pr create --title "S-1: Export" --body-file <b.md>');
  });

  it('risk:regression repository, head and base come first, each through the quoting, and each only when given', () => {
    expect(createLine({ title: 'T', bodyFile: 'b.md', draft: true, repo: 'acme/tools', head: 'slice/T-1/2', base: 'main' }, marked)).toBe(
      'create: gh pr create --repo <acme/tools> --head <slice/T-1/2> --base <main> --draft --title "T" --body-file <b.md>',
    );
    expect(createLine({ title: 'T', bodyFile: 'b.md', draft: false, head: 'backlog/E-1', base: 'main' }, marked)).toBe('create: gh pr create --head <backlog/E-1> --base <main> --title "T" --body-file <b.md>');
    expect(createLine({ title: 'T', bodyFile: 'b.md', draft: true, base: 't/T-1' }, marked)).toBe('create: gh pr create --base <t/T-1> --draft --title "T" --body-file <b.md>');
  });

  it('risk:security the title is written as it is between double quotes, never through the quoting', () => {
    expect(createLine({ title: "Don't stop & go; now!", bodyFile: 'b.md', draft: false }, marked)).toBe('create: gh pr create --title "Don\'t stop & go; now!" --body-file <b.md>');
  });
});
