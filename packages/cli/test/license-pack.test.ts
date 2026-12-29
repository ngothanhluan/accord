import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const generated = fileURLToPath(new URL('../LICENSE', import.meta.url));
const root = fileURLToPath(new URL('../../../LICENSE', import.meta.url));
const manifest = fileURLToPath(new URL('../package.json', import.meta.url));
const script = fileURLToPath(new URL('../scripts/gen-license.mjs', import.meta.url));
const BOM = String.fromCharCode(0xfeff);

describe('the licence file of the npm package', () => {
  // The same shape as the changelog copy: run the real generator into a throwaway file and compare bytes.
  it('risk:regression the licence copy matches what its generator writes from the repository file (drift)', () => {
    const out = join(tmpdir(), `accord-license-${process.pid}`);
    try {
      execFileSync(process.execPath, [script, out]);
      expect(readFileSync(generated, 'utf8'), 'packages/cli/LICENSE drifted: run npm run gen').toBe(readFileSync(out, 'utf8'));
    } finally {
      rmSync(out, { force: true });
    }
  });

  it('risk:regression is byte for byte the licence of the repository', () => {
    expect(readFileSync(generated), 'packages/cli/LICENSE differs from LICENSE: run npm run gen').toEqual(readFileSync(root));
  });

  it('risk:regression the package files list holds LICENSE', () => {
    const { files } = JSON.parse(readFileSync(manifest, 'utf8')) as { files: string[] };
    expect(files, 'packages/cli/package.json does not publish LICENSE').toContain('LICENSE');
  });

  it('risk:regression the licence copy is LF with no BOM on disk', () => {
    const raw = readFileSync(generated, 'utf8');
    expect(raw, 'packages/cli/LICENSE has CR').not.toContain('\r');
    expect(raw.startsWith(BOM), 'packages/cli/LICENSE has BOM').toBe(false);
  });
});
