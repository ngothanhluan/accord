// A package whose security triggers could not be read says `(cannot tell: ...)` in its text, and the skill dispatches the security reviewer for such a line as for any trigger; the pair printed on the
// `reviewer:` line must therefore be the one a trigger gets, not the one of a package with none.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadSnapshot } from '@accord-dev/accord-core';
import { securitySections } from '../src/commands/review-package.js';
import { loadFromFs } from '../src/load/fs.js';
import { pinned } from '../../../test/helpers/lane.js';
import { cleanup, makeEmptyRepo, writeFiles } from './helpers/repo.js';

it('risk:fail-open a security reading that could not tell counts as a trigger for the reviewer pair', () => {
  const repo = makeEmptyRepo();
  const elsewhere = mkdtempSync(join(tmpdir(), 'accord-cli-nogit-'));
  try {
    writeFiles(repo, { 'accord/config.yml': pinned('0.34.0') });
    const s = loadSnapshot(loadFromFs(repo));
    // the folder is no repository, so the copies the package leaves out cannot be read
    const sec = securitySections(s, '', ['.claude/accord-panel/plugin/hooks/register.js'], false, { root: elsewhere, head: 'HEAD' });
    expect(sec.triggers.startsWith('(cannot tell:')).toBe(true);
    expect(sec.triggered).toBe(true);
  } finally {
    cleanup(elsewhere);
    cleanup(repo);
  }
});
