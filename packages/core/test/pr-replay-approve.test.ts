// `--approve` stands for the owner's money, so it needs a person at a terminal who retypes the total estimated tokens, in millions, that `--estimate` printed.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

type Input = PassThrough & { isTTY?: boolean };
type Mod = {
  retypeMatches: (typed: string, mtok: number) => boolean;
  estimateTotalMtok: (prs: number[]) => number;
  prListOf: (arg: unknown) => number[];
  main: (argv: string[]) => number;
  approveMode: (words: string, prs: string, o: { bench: string; input: Input }) => Promise<number>;
};
const script = new URL('../../../scripts/pr-replay.mjs', import.meta.url);
const mod = async () => (await import(script.href)) as Mod;

/** A bench folder that holds nothing, removed after `body`. */
async function withBench<T>(body: (bench: string) => Promise<T> | T): Promise<T> {
  const bench = mkdtempSync(join(tmpdir(), 'pr-replay-approve-'));
  try {
    return await body(bench);
  } finally {
    rmSync(bench, { recursive: true, force: true });
  }
}

/** What a function wrote to stdout and stderr while it ran. */
async function captured<T>(body: () => Promise<T> | T): Promise<{ result: T; out: string; err: string }> {
  const realOut = process.stdout.write;
  const realErr = process.stderr.write;
  let out = '';
  let err = '';
  process.stdout.write = ((c: string | Uint8Array): boolean => ((out += String(c)), true)) as typeof process.stdout.write;
  process.stderr.write = ((c: string | Uint8Array): boolean => ((err += String(c)), true)) as typeof process.stderr.write;
  try {
    return { result: await body(), out, err };
  } finally {
    process.stdout.write = realOut;
    process.stderr.write = realErr;
  }
}

/** A stand-in for stdin: a terminal when `tty`, holding `typed`. */
const stdinOf = (tty: boolean, typed: string): Input => {
  const input: Input = new PassThrough();
  if (tty) input.isTTY = true;
  input.end(typed);
  return input;
};

it('risk:security --approve with no terminal on stdin exits 1, says a terminal is needed and writes no state (D-06)', async () => {
  await withBench((bench) => {
    const run = spawnSync(process.execPath, [fileURLToPath(script), '--approve', 'yes', '--prs', '132', '--bench', bench], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('needs a person at a terminal');
    expect(run.stdout).toBe('');
    expect(readdirSync(bench)).toEqual([]);
  });
});

it('risk:security on a terminal only the retyped total approves; a wrong or empty answer refuses and writes nothing (D-06, D-18)', async () => {
  const { approveMode } = await mod();
  await withBench(async (bench) => {
    for (const typed of ['4\n', '\n', 'yes\n', '']) {
      const wrong = await captured(() => approveMode('yes', '1,2,3', { bench, input: stdinOf(true, typed) }));
      expect(wrong.result, JSON.stringify(typed)).toBe(1);
      expect(wrong.out).toContain('total: 3 pull requests, about 3M tokens');
      expect(wrong.err).toContain('3');
      expect(existsSync(join(bench, 'state.json'))).toBe(false);
    }
    const right = await captured(() => approveMode('yes', '1,2,3', { bench, input: stdinOf(true, '3\n') }));
    expect(right.result).toBe(0);
    expect(right.out).toContain('approved: pull requests #1, #2, #3');
    expect(existsSync(join(bench, 'state.json'))).toBe(true);
  });
});

it('risk:parsing retypeMatches takes the number with a trailing M and nothing that is not that number (D-18)', async () => {
  const { retypeMatches } = await mod();
  for (const typed of ['3', ' 3 ', '3M', '3m']) expect(retypeMatches(typed, 3), typed).toBe(true);
  for (const typed of ['4', '3.5', '', 'three', '$3', '3MM', 'M', '-3', '3 M']) expect(retypeMatches(typed, 3), typed).toBe(false);
});

it('risk:regression the figure the estimate prints on its last line is the figure --approve checks (D-18)', async () => {
  const { estimateTotalMtok, prListOf, main } = await mod();
  const shown = await captured(() => main(['--estimate', '--prs', '1,2']));
  expect(shown.result).toBe(0);
  const last = shown.out.trimEnd().split('\n').pop()!;
  expect(last).toMatch(/^total: 2 pull requests, about 2M tokens; /);
  expect(Number(/about ([0-9.]+)M tokens/.exec(last)![1])).toBe(estimateTotalMtok(prListOf('1,2')));
});
