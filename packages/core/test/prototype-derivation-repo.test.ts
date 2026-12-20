// A prototype's "Derived from:" line may name a file in another repository as `<name>:<path>` when `repos:` declares the name; whether the file is there is the host's fact, read in that repository's clone.
import { describe, expect, it } from 'vitest';
import { lintSnapshot, loadSnapshot, siblingDerivations } from '../src/index.js';
import { CONFIG } from '../../../test/helpers/lane.js';

const WITH_WEB = CONFIG + ['repos:', '  web:', '    remote: https://github.com/acme/web.git', ''].join('\n');
const PROTOTYPE = 'accord/assets/PROTO-1/prototype.html';

/** A snapshot whose one prototype derives from `paths`, in a repository that declares `web` (or, with `declared` false, nothing). */
function snapshotOf(paths: string[], declared = true, derivedFiles?: Record<string, boolean>) {
  const html = ['<!--', 'accord prototype for ticket PROTO-1', `Derived from: ${paths[0]}`, ...paths.slice(1).map((p) => `- ${p}`), '-->', '<html></html>', ''].join('\n');
  const snapshot = loadSnapshot({ files: { 'accord/config.yml': declared ? WITH_WEB : CONFIG, [PROTOTYPE]: html }, tree: ['src/tokens.css'] });
  return derivedFiles === undefined ? snapshot : { ...snapshot, derivedFiles };
}
const derivation = (paths: string[], declared = true, derivedFiles?: Record<string, boolean>) =>
  lintSnapshot(snapshotOf(paths, declared, derivedFiles)).findings.filter((f) => f.rule === 'lint.prototype-derivation').map((f) => f.reason);

describe('risk:regression a prototype derived from a file in another repository', () => {
  it('risk:regression a declared name is accepted with no finding, and listed for the host to check in its clone', () => {
    expect(derivation(['web:src/Button.tsx'])).toEqual([]);
    expect(siblingDerivations(snapshotOf(['web:src/Button.tsx', 'src/tokens.css']))).toEqual([{ repo: 'web', path: 'src/Button.tsx' }]);
  });

  it('risk:regression a name the config does not declare keeps the finding that the path is not in the repository', () => {
    expect(derivation(['web:src/Button.tsx'], false)).toEqual(['"Derived from:" path "web:src/Button.tsx" is not in the repository']);
    expect(siblingDerivations(snapshotOf(['web:src/Button.tsx'], false))).toEqual([]);
  });

  it('risk:security a declared name with a path that leaves the repository keeps the finding', () => {
    expect(derivation(['web:../x'])).toEqual(['"Derived from:" path "web:../x" is not in the repository']);
    expect(derivation(['web:/etc/passwd'])).toEqual(['"Derived from:" path "web:/etc/passwd" is not in the repository']);
  });

  it('risk:regression a file the host found missing in the clone is a finding that names it, and a file it found or never read is none', () => {
    expect(derivation(['web:src/Button.tsx'], true, { 'web:src/Button.tsx': false })).toEqual(['"Derived from:" path "web:src/Button.tsx" is not in the web clone']);
    expect(derivation(['web:src/Button.tsx'], true, { 'web:src/Button.tsx': true })).toEqual([]);
    expect(derivation(['web:src/Button.tsx'], true, {})).toEqual([]);
  });
});
