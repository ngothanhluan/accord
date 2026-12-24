// This repository's committed hooks name a version beside the pin in accord/config.yml, and nothing held the two together: a hook left on another version would run another accord in every session.
import { readFileSync } from 'node:fs';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { parse } from 'yaml';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const committed = (file: string): string => readFileSync(join(root, file), 'utf8');
const pin = (parse(committed('accord/config.yml')) as { accord: string }).accord;

interface Hook {
  command?: string;
  args?: string[];
}

it('risk:regression every committed hook of this repository names the pinned version', () => {
  const settings = JSON.parse(committed('.claude/settings.json')) as { hooks: Record<string, { hooks: Hook[] }[]> };
  const ours = Object.values(settings.hooks)
    .flat()
    .flatMap((group) => group.hooks)
    .filter((hook) => [hook.command ?? '', ...(hook.args ?? [])].some((word) => word.includes('accord.mjs')));
  expect(ours.length).toBeGreaterThanOrEqual(8);
  for (const hook of ours) {
    const at = hook.args?.findIndex((word) => word.endsWith('/.claude/accord.mjs')) ?? -1;
    expect(at, JSON.stringify(hook)).toBeGreaterThanOrEqual(0);
    expect(hook.args?.[at + 1], JSON.stringify(hook)).toBe(pin);
  }
});

it('risk:regression the committed launcher given a command word runs the pinned version', async () => {
  const href = pathToFileURL(join(root, '.claude', 'accord.mjs')).href;
  const { launch } = (await import(/* @vite-ignore */ href)) as { launch: (io: Record<string, unknown>) => number };
  const cache = join(tmpdir(), 'accord-committed-pin-cache'); // never created: every file call below is a stub
  const bundle = join(cache, 'accord', 'versions', pin, 'node_modules', '@accord-dev', 'accord', 'dist', 'cli.js');
  const asked: string[] = [];
  const spawns: string[][] = [];
  const code = launch({
    argv: ['off'],
    env: { LOCALAPPDATA: cache, XDG_CACHE_HOME: cache },
    platform: platform(),
    homedir: cache,
    execPath: process.execPath,
    pid: process.pid,
    launcherPath: join(root, '.claude', 'accord.mjs'),
    readStdin: () => '',
    fs: {
      existsSync: (path: string) => (asked.push(path), path === bundle),
      readFileSync,
      utimesSync: () => undefined,
    },
    spawnSync: (_cmd: string, args: string[]) => {
      spawns.push(args);
      return { status: 0 };
    },
    now: Date.now,
    sleep: () => undefined,
    stdout: { write: () => undefined },
    stderr: { write: () => undefined },
  });
  expect(code).toBe(0);
  expect(asked).toEqual([bundle]);
  expect(spawns).toEqual([[bundle, 'off']]);
});
