// Spec §9 `accord tests baseline`: lists the untraced cases that exist when a project adopts the test
// policy, once. It refuses when the file exists — by hand the baseline only shrinks, so it can never become a
// way past gate.test-untraced. It refuses a report older than HEAD, as `accord task-done` does.
//
// #466: `--from-default-branch` adds the untraced cases that came with the default branch (R5-R7, R15, R16, R21). It prints three groups first and writes nothing
// without `--yes`; the ticket's own cases (the files the branch changes) are never appended, and the cases that map to no file need `--include-unmapped`.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { baselineMarker, normaliseKey, splitUntraced, untracedTests } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { branchTouched } from '../load/untraced-facts.js';
import type { CommandContext } from '../run.js';
import { staleReport } from './task-done.js';

const REL = 'accord/tests-baseline.txt';
const HEADER =
  '# Test cases that existed before the test policy applied. One report case id per line.\n' +
  '# By hand this file only shrinks: a case removed from the suite or traced to a criterion comes off. Only accord tests baseline --from-default-branch adds lines, under a "# from the default branch at <commit>" line; under tests.baseline: strict they are added on a branch of the default branch and count at accord gate done only once they are on it.\n';

export interface BaselineOptions {
  fromDefaultBranch?: boolean;
  includeUnmapped?: boolean;
  yes?: boolean;
}

export function testsBaseline(ctx: CommandContext, o: BaselineOptions = {}): number {
  if (o.fromDefaultBranch !== true && (o.yes === true || o.includeUnmapped === true)) {
    throw new UsageError('--yes and --include-unmapped go with --from-default-branch');
  }
  const report = ctx.snapshot.config?.tests?.report;
  if (report === undefined) throw new UsageError('no tests.report in accord/config.yml; the baseline is read from the report');
  if (ctx.snapshot.tests === undefined) {
    throw new UsageError(`tests.report "${normaliseKey(report)}" was not found; run the tests first`);
  }
  if (ctx.snapshot.git?.commit !== undefined) {
    const stale = staleReport(ctx);
    if (stale !== undefined) throw new UsageError(stale);
  }
  if (o.fromDefaultBranch === true) return fromDefaultBranch(ctx, o);
  const file = join(ctx.root, 'accord', 'tests-baseline.txt');
  const all = untracedTests(ctx.snapshot);
  const ids = all.filter((i) => i !== ''); // an empty id would be a blank line, which parseBaseline skips
  if (ids.length < all.length) ctx.stderr.write(`skipped ${all.length - ids.length} case(s) with an empty name\n`);
  try {
    // 'wx' makes the existence check and the write one step, so a racing run cannot overwrite the file.
    writeFileSync(file, HEADER + ids.map((i) => i + '\n').join(''), { flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new UsageError(REL + ' already exists - by hand the baseline only shrinks; remove lines by hand, or add the cases that came with the default branch with accord tests baseline --from-default-branch');
    }
    throw new UsageError(`cannot write ${REL}: ${(e as NodeJS.ErrnoException).code ?? 'write failed'}`);
  }
  ctx.stdout.write(`wrote ${ids.length} case id${ids.length === 1 ? '' : 's'} to ${REL}\n`);
  return 0;
}

/** #466 R5-R7, R15: the lists, then (Tasks 2 and 3) the write. */
function fromDefaultBranch(ctx: CommandContext, o: BaselineOptions): number {
  if (!existsSync(join(ctx.root, 'accord', 'tests-baseline.txt'))) {
    throw new UsageError(`${REL} does not exist; --from-default-branch only appends to it: the plan stage asks the owner to write it with accord tests baseline`);
  }
  const candidates = untracedTests(ctx.snapshot).filter((i) => i !== '');
  const { base, touched } = branchTouched(ctx.root);
  const split = splitUntraced(candidates, new Set(ctx.snapshot.tree), new Set(touched));
  const lines: string[] = [];
  const group = (heading: string, ids: readonly string[]): void => {
    lines.push(`${heading}: ${ids.length}`, ...ids.map((i) => '  ' + i));
  };
  group('came with the default branch, in test files this branch does not change', split.fromDefault);
  group('map to no file of this repository', split.unmapped);
  if (split.unmapped.length > 0) {
    const tests = touched.filter((p) => p.toLowerCase().includes('test'));
    lines.push(`files this branch changes whose path holds "test": ${tests.length === 0 ? 'none' : tests.join(', ')}`);
  }
  group('in test files this branch changes, never appended (trace each with @test: or risk:)', split.own);
  ctx.stdout.write(lines.map((l) => l + '\n').join(''));
  if (o.yes !== true) {
    ctx.stdout.write(
      "nothing written; show the owner these lists, and only on the owner's yes run accord tests baseline --from-default-branch --yes" +
        (split.unmapped.length > 0 ? ', adding --include-unmapped to also append the cases that map to no file once the owner has checked that none is a test this branch added' : '') +
        '\n',
    );
    return 0;
  }
  // R21: the marker names the merge base of the default ref and HEAD, where the cases came from. Own ids are never written; unmapped ones only with --include-unmapped.
  const ids = [...split.fromDefault, ...(o.includeUnmapped === true ? split.unmapped : [])];
  if (ids.length === 0) {
    ctx.stdout.write('nothing to append\n');
    return 0;
  }
  // R7, R16: flexible appends in the working tree, keeps the file's line ending, and leaves committing to the session as the plain command does.
  const file = join(ctx.root, 'accord', 'tests-baseline.txt');
  const old = readFileSync(file, 'utf8');
  const eol = /^[^\n]*\r\n/.test(old) ? '\r\n' : '\n';
  const lead = old === '' || old.endsWith('\n') ? '' : eol;
  writeFileSync(file, old + lead + baselineMarker(base) + eol + ids.map((i) => i + eol).join(''));
  ctx.stdout.write(`appended ${ids.length} case id${ids.length === 1 ? '' : 's'} to ${REL} under "# from the default branch at ${base}"; commit the file\n`);
  return 0;
}
