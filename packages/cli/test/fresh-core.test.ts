import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import setup, { staleCore } from '../../../test/fresh-core.js';

const BUILD = 'packages/core/dist/index.js';
const SOURCES = [
  'packages/core/src/index.ts',
  'packages/core/src/gate/ready.ts',
  // the sources import the schemas, so the build holds a copy of them
  'packages/core/schemas/config.schema.json',
  'packages/core/tsdown.config.ts',
  'packages/core/package.json',
];
const FOLDERS = ['packages/core/src', 'packages/core/src/gate', 'packages/core/schemas'];
const OLD = new Date('2020-01-01T00:00:00Z');
const BUILT = new Date('2020-01-02T00:00:00Z');
const NEW = new Date('2020-01-03T00:00:00Z');

let root: string;
const at = (path: string, time: Date) => utimesSync(join(root, path), time, time);

/** A core whose sources and folders are older than its build. */
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'accord-fresh-core-'));
  for (const path of [...SOURCES, BUILD]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), '');
  }
  // Files first: creating one moves its folder's time.
  for (const path of [...SOURCES, ...FOLDERS]) at(path, OLD);
  at(BUILD, BUILT);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('the age of the core build', () => {
  it('risk:regression a build newer than every source and folder is fresh', () => {
    expect(staleCore(root)).toBeUndefined();
  });

  it('risk:regression a folder with no built index.js is stale, and the reason says the build is missing', () => {
    rmSync(join(root, BUILD));
    expect(staleCore(root)).toBe(`${BUILD} is missing`);
  });

  it.each(SOURCES)('risk:regression %s newer than the build is stale, and the reason names it with forward slashes', (path) => {
    at(path, NEW);
    expect(staleCore(root)).toBe(`${path} is not older than the core build`);
  });

  it('risk:regression a deleted source is stale, because the time of its folder moved', () => {
    rmSync(join(root, 'packages/core/src/gate/ready.ts'));
    expect(staleCore(root)).toBe('packages/core/src/gate is not older than the core build');
  });

  it('risk:regression an equal time is stale, and a build one millisecond newer than all of them is fresh', () => {
    for (const path of [...SOURCES, ...FOLDERS]) at(path, BUILT);
    expect(staleCore(root)).toMatch(/is not older than the core build$/);
    at(BUILD, new Date(BUILT.getTime() + 1));
    expect(staleCore(root)).toBeUndefined();
  });
});

describe('the setup of a test run', () => {
  const run = async (build: () => void) => {
    const log = vi.fn<(line: string) => void>();
    await setup(undefined, { root, build, log });
    return log;
  };

  it('risk:regression builds a stale core once and says so in one line', async () => {
    at('packages/core/src/index.ts', NEW);
    const build = vi.fn();
    const log = await run(build);
    expect(build).toHaveBeenCalledTimes(1);
    expect(log.mock.calls).toEqual([['accord: packages/core/src/index.ts is not older than the core build; building core before the tests']]);
  });

  it('risk:regression builds nothing and says nothing when the core is fresh', async () => {
    const build = vi.fn();
    const log = await run(build);
    expect(build).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('risk:regression a source saved while core builds is newer than the build', async () => {
    rmSync(join(root, BUILD));
    await run(() => {
      at('packages/core/src/index.ts', new Date());
      // the output is written when the build ends, after that save
      writeFileSync(join(root, BUILD), '');
      at(BUILD, new Date(Date.now() + 60_000));
    });
    expect(staleCore(root)).toBe('packages/core/src/index.ts is not older than the core build');
  });

  it('risk:regression a build during which nothing was saved leaves the core fresh', async () => {
    at('packages/core/src/index.ts', NEW);
    await run(() => writeFileSync(join(root, BUILD), ''));
    const build = vi.fn();
    await run(build);
    expect(build).not.toHaveBeenCalled();
  });

  it('risk:regression a build that fails stops the run', async () => {
    rmSync(join(root, BUILD));
    await expect(run(() => { throw new Error('build broke'); })).rejects.toThrow('build broke');
  });
});
