// Phase 9 D-05, D-06, D-07 (9-ac-3, 9-ac-4): after a clean reply `accord scout check` lists the tracked files wired to the reply's `## Files` (importers, tests that import a seed), fails until each is answered under `## Wiring`,
// counts only `## Files` toward the lane, and asks for the answer with one dispatch that is not a repair. Real git, in-process runCli; the reply lives in its own temp folder outside the repository.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { CONFIG } from '../../../test/helpers/lane.js';
import { cleanup, commitMsg, makeEmptyRepo, run, writeFiles } from './helpers/repo.js';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) cleanup(dirs.pop() as string);
});

const lastLine = (out: string): string => out.trimEnd().split('\n').pop() as string;

/** A repository holding widget.ts, two importers and a test of it, and a reply file outside it. */
function sandbox(): { repo: string; file: string } {
  const repo = makeEmptyRepo();
  dirs.push(repo);
  writeFiles(repo, {
    'accord/config.yml': CONFIG,
    'src/widget.ts': 'export function makeWidget() {}\n',
    'src/panel.ts': "import { makeWidget } from './widget.js';\nmakeWidget();\n",
    'src/menu.ts': "import { makeWidget } from './widget.js';\nmakeWidget();\n",
    'test/widget.test.ts': "import { makeWidget } from '../src/widget.js';\nmakeWidget();\n",
  });
  commitMsg(repo, 'base');
  const folder = mkdtempSync(join(tmpdir(), 'accord-scout-'));
  dirs.push(folder);
  return { repo, file: join(folder, 'reply.md') };
}

const FIRST = '## Files\n- `src/widget.ts`\n\n## Facts\n- the export sits at src/widget.ts:1\n';
const ANSWERED =
  '## Files\n- `src/widget.ts`\n- `src/panel.ts`\n\n## Facts\n- the export sits at src/widget.ts:1\n\n' +
  '## Wiring\n' +
  '- `src/panel.ts` - touched - it calls makeWidget, `src/panel.ts:2`\n' +
  '- `src/menu.ts` - untouched - its use needs no change, `src/menu.ts:1`\n' +
  '- `test/widget.test.ts` - untouched - the signature is unchanged, `test/widget.test.ts:1`\n';

it('risk:complex-branching an importer and a test of the reply file are listed, and the answered reply passes with only the confirmed one in the lane (9-ac-3, D-05, D-06, D-07)', async () => {
  const { repo, file } = sandbox();
  writeFileSync(file, FIRST);
  const first = await run(['scout', 'check', file], repo);
  expect(first.code, first.out + first.err).toBe(1);
  const fails = first.out.split('\n').filter((l) => l.startsWith('fail: candidate '));
  expect(fails).toEqual([
    'fail: candidate test/widget.test.ts has no answer under ## Wiring (a test that imports src/widget.ts)',
    'fail: candidate src/menu.ts has no answer under ## Wiring (imports src/widget.ts)',
    'fail: candidate src/panel.ts has no answer under ## Wiring (imports src/widget.ts)',
  ]);
  expect(lastLine(first.out).startsWith('candidates: 3 to answer: dispatch accord-scout model=haiku effort=low')).toBe(true);

  writeFileSync(file, ANSWERED);
  const second = await run(['scout', 'check', file], repo);
  expect(second.code, second.out + second.err).toBe(0);
  expect(second.out).toContain('expected files: 2 (src/panel.ts, src/widget.ts)');
  expect(second.out.endsWith('scout check passed\n')).toBe(true);
}, 120_000);
