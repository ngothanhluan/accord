import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const generated = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url));
const manifest = fileURLToPath(new URL('../package.json', import.meta.url));
const script = fileURLToPath(new URL('../scripts/gen-changelog.mjs', import.meta.url));
const BOM = String.fromCharCode(0xfeff);

describe('generated CHANGELOG.md of the npm package', () => {
  // The same shape as the README copy: run the real generator into a throwaway file and compare bytes,
  // so the test holds no second copy of the rules the generator applies.
  it('risk:regression matches what the generator produces from the repository root file (drift) (D-06)', () => {
    const out = join(tmpdir(), `accord-changelog-${process.pid}.md`);
    try {
      execFileSync(process.execPath, [script, out]);
      expect(readFileSync(generated, 'utf8'), 'packages/cli/CHANGELOG.md drifted: run npm run gen').toBe(
        readFileSync(out, 'utf8'),
      );
    } finally {
      rmSync(out, { force: true });
    }
  });

  it('risk:regression the package files list holds CHANGELOG.md (D-06)', () => {
    const { files } = JSON.parse(readFileSync(manifest, 'utf8')) as { files: string[] };
    expect(files, 'packages/cli/package.json does not publish CHANGELOG.md').toContain('CHANGELOG.md');
  });

  it('risk:regression names its generator on the first line (D-06)', () => {
    const first = readFileSync(generated, 'utf8').split('\n')[0];
    expect(first, 'packages/cli/CHANGELOG.md lost its banner: run npm run gen').toContain('gen-changelog.mjs');
  });

  it('risk:regression is LF with no BOM on disk (D-06)', () => {
    const raw = readFileSync(generated, 'utf8');
    expect(raw, 'packages/cli/CHANGELOG.md has CR').not.toContain('\r');
    expect(raw.startsWith(BOM), 'packages/cli/CHANGELOG.md has BOM').toBe(false);
  });

  // The registry page and a dependency bot show this file from their own origin, so a link that only
  // resolves inside the repository would send a reader to a 404.
  it('risk:regression leaves no repository-relative link (D-06)', () => {
    const links = [...readFileSync(generated, 'utf8').matchAll(/\]\(([^)]+)\)/g)].map(([, href]) => href);
    expect(links.length, 'packages/cli/CHANGELOG.md has no links at all, which is not what this checks').toBeGreaterThan(0);
    for (const href of links) {
      expect(href, `packages/cli/CHANGELOG.md links ${href}, which resolves to nothing off the repository`).toMatch(
        /^(?:\w+:|\/\/|#)/,
      );
    }
  });
});
