import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

type Mod = {
  repoOfRemote: (url: string) => string | undefined;
  prListOf: (arg: unknown) => number[];
  main: (argv: string[]) => number;
};
const script = new URL('../../../scripts/pr-replay.mjs', import.meta.url);
const mod = async () => (await import(script.href)) as Mod;

/** What `main` wrote to stderr and stdout, and its exit code. */
async function runMain(argv: string[]): Promise<{ code: number; err: string; out: string }> {
  const { main } = await mod();
  const realErr = process.stderr.write;
  const realOut = process.stdout.write;
  let err = '';
  let out = '';
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    err += String(chunk);
    return true;
  }) as typeof process.stderr.write;
  process.stdout.write = ((chunk: string | Uint8Array): boolean => {
    out += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  try {
    return { code: main(argv), err, out };
  } finally {
    process.stderr.write = realErr;
    process.stdout.write = realOut;
  }
}

it('risk:parsing repoOfRemote reads owner/name from a GitHub remote in each of its spellings and nothing else (IN-06)', async () => {
  const { repoOfRemote } = await mod();
  for (const url of ['https://github.com/a/b.git', 'https://github.com/a/b', 'git@github.com:a/b.git', 'ssh://git@github.com/a/b.git', 'https://github.com/a/b.git\n']) {
    expect(repoOfRemote(url), url).toBe('a/b');
  }
  expect(repoOfRemote('https://gitlab.com/a/b')).toBeUndefined();
  expect(repoOfRemote('')).toBeUndefined();
});

it('risk:regression --estimate needs --prs, a list of numbers, and prListOf keeps order and drops repeats (IN-06)', async () => {
  const bare = await runMain(['--estimate']);
  expect(bare.code).toBe(2);
  expect(bare.err).toContain('--prs');
  expect(bare.out).toBe('');
  const bad = await runMain(['--estimate', '--prs', 'x']);
  expect(bad.code).toBe(2);
  expect(bad.err).toContain('--prs');
  const { prListOf } = await mod();
  expect(prListOf('3,1,3')).toEqual([3, 1]);
  expect(prListOf(' 3 , 1 ')).toEqual([3, 1]);
  for (const worse of ['', ',', '3,x', '3;4', '-1', undefined]) expect(() => prListOf(worse), String(worse)).toThrow();
});

it('risk:regression the script holds no path of the author\'s machine and no repository name (IN-06)', () => {
  const text = readFileSync(script, 'utf8');
  expect(text).not.toContain('C:/Work');
  expect(text).not.toContain('ngothanhluan/accord');
});
