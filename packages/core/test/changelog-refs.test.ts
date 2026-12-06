// The release notes file is CHANGELOG.md at the repository root. The script adapter contract that the
// README links lives in a subheading of the design doc, so a reader is not sent into release history.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const readme = read('../../../README.md');
const design = read('../../../docs/design.md');
const changelog = read('../../../CHANGELOG.md');
const NUL = String.fromCharCode(0);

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

describe('no reader is sent to the old notes path (D-06)', () => {
  it('risk:regression no tracked file outside finished tickets and the changelog names the old path (D-06)', () => {
    // Built from two parts, so this file never matches itself by accident.
    const old = ['docs/', 'releases.md'].join('');
    const skip = (path: string): boolean =>
      path.startsWith('accord/tickets/') ||
      path === 'CHANGELOG.md' ||
      path === 'packages/cli/CHANGELOG.md' ||
      path === 'packages/core/test/changelog-refs.test.ts';
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
      .toString('utf8')
      .split(NUL)
      .filter((path) => path !== '' && !skip(path));
    let scanned = 0;
    const holders: string[] = [];
    for (const path of tracked) {
      let bytes: Buffer;
      try {
        bytes = readFileSync(join(root, path));
      } catch {
        continue; // a tracked file deleted in the working tree
      }
      if (bytes.includes(0)) continue; // binary
      scanned += 1;
      if (bytes.toString('utf8').includes(old)) holders.push(path);
    }
    expect(scanned, 'the scan read too few files to mean anything').toBeGreaterThan(100);
    expect(holders, 'these files still name the old notes path; point them at CHANGELOG.md').toEqual([]);
  });

  // Each comment line of pin.ts that now names CHANGELOG.md was edited, so it states its reason in words:
  // no private planning id of the shapes the comment ratchet counts, and none of the two other shapes.
  it('risk:regression the edited comment lines of pin.ts hold no private planning id (D-06)', () => {
    const PRIVATE = /\b(?:D-\d+|Phase \d+(?:\.\d+)*)\b/;
    const edited = read('../src/round/pin.ts')
      .split('\n')
      .filter((line) => line.includes('CHANGELOG.md'));
    expect(edited.length, 'pin.ts names CHANGELOG.md on no comment line').toBeGreaterThan(0);
    for (const line of edited) {
      expect(line, 'a private planning id stayed on an edited comment line').not.toMatch(PRIVATE);
      expect(line, 'an acceptance id stayed on an edited comment line').not.toContain('10-ac-');
      expect(line, 'a plan id stayed on an edited comment line').not.toContain('plan 10-05');
    }
  });
});
