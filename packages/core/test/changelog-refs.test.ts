// The release notes file is CHANGELOG.md at the repository root. The script adapter contract that the
// README links lives in a subheading of the design doc, so a reader is not sent into release history.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const readme = read('../../../README.md');
const design = read('../../../docs/design.md');
const changelog = read('../../../CHANGELOG.md');

describe('the script adapter contract has a stable home (D-06)', () => {
  it('risk:regression README.md links the contract at the design subheading, which holds the 0.5.0 text word for word (D-06)', () => {
    expect(readme, 'README.md does not link docs/design.md#script-adapter-contract').toContain(
      '](docs/design.md#script-adapter-contract)',
    );

    const section6 = design.slice(design.indexOf('## 6. '), design.indexOf('## 7. '));
    const heading = section6.indexOf('\n### Script adapter contract\n');
    expect(heading, 'docs/design.md section 6 has no "### Script adapter contract" subheading').toBeGreaterThan(-1);
    expect(section6.indexOf('Adapter `none` must be fully usable'), 'the subheading must follow the section text').toBeLessThan(
      heading,
    );

    // The 0.5.0 entry's bullet, without its list marker and its "(from 0.5.0)" mark, is the contract text.
    const bullet = changelog.split('\n').find((line) => line.startsWith('- The script adapter, contract version 1 (from 0.5.0): '));
    expect(bullet, 'CHANGELOG.md lost the 0.5.0 contract bullet').toBeDefined();
    const contract = (bullet as string).replace(/^- /, '').replace(' (from 0.5.0)', '');
    expect(contract.length).toBeGreaterThan(500);
    expect(section6.slice(heading), 'the contract text in docs/design.md differs from the 0.5.0 entry').toContain(contract);
  });
});
