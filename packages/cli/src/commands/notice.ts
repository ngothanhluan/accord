// ST-LN-25: the new-release line for the session-start hook and the dashboard; asks the registry at most once in 24 hours.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { configPin } from '@accord-dev/accord-core';
import pkg from '../../package.json' with { type: 'json' };
import { gitDefaultRef, gitFilesAt } from '../load/fs.js';
import { cachePath, requestLatest } from './registry.js';

const PLAIN = /^\d+\.\d+\.\d+$/;
const DAY_MS = 86_400_000;

export function newer(a: string, b: string): boolean {
  if (!PLAIN.test(a) || !PLAIN.test(b)) return false;
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}

/** A file of the per-machine cache, written whole through a temporary file and a rename; a failure is not reported. */
function writeCache(file: string, value: unknown): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(value));
    renameSync(tmp, file);
  } catch {
    // the cache only saves a request or a repeated line
  }
}

/**
 * The newest release the registry names, from the 24-hour cache or one request (Phase 8.1 G3b: `accord audit` and the notice share it). `observed` is true only when a version came back:
 * an unreachable registry, a bad answer or a cached failed attempt leaves `latest` undefined and `observed` false, so a caller never reads "no answer" as "up to date". Never throws.
 */
export async function latestRelease(): Promise<{ latest?: string; observed: boolean }> {
  try {
    const file = cachePath();
    let latest: string | undefined;
    let fresh = false;
    try {
      const c = JSON.parse(readFileSync(file, 'utf8')) as { checked?: unknown; latest?: unknown };
      if (typeof c.checked === 'number' && Number.isFinite(c.checked)) {
        const age = Date.now() - c.checked;
        if (age >= 0 && age < DAY_MS) {
          fresh = true;
          latest = typeof c.latest === 'string' ? c.latest : undefined;
        }
      }
    } catch {
      // no cache, or an unreadable one: ask
    }
    if (!fresh) {
      latest = await requestLatest(pkg.name);
      // a write failure only means the next run asks again
      writeCache(file, { checked: Date.now(), ...(latest === undefined ? {} : { latest }) });
    }
    return latest === undefined ? { observed: false } : { latest, observed: true };
  } catch {
    return { observed: false };
  }
}

/** The pin of accord/config.yml on origin's default branch; undefined with no such branch or file, or when git cannot read it. */
export function defaultBranchPin(root: string): string | undefined {
  try {
    const ref = gitDefaultRef(root);
    return ref === undefined ? undefined : configPin(gitFilesAt(root, ref, ['accord/config.yml'])['accord/config.yml']);
  } catch {
    return undefined;
  }
}

/** The release a session start on this machine already said; a missing or broken file, or a value that is no version, reads as none. */
function toldRelease(file: string): string | undefined {
  try {
    const told = (JSON.parse(readFileSync(file, 'utf8')) as { release?: unknown }).release;
    return typeof told === 'string' && PLAIN.test(told) ? told : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The release line for a session start, or undefined when this machine already said this release or a later one, in this repository or another.
 * The pin compared is that of origin's default branch, so a branch cut before the upgrade does not ask for it again; the checkout's when there is none.
 * The caller prints `line` and only then calls `told`, so a line that reached nobody is said again. Never throws.
 */
export async function sessionNotice(root: string, checkoutPin: string | undefined): Promise<{ line: string; told: () => void } | undefined> {
  try {
    const { latest } = await latestRelease();
    if (latest === undefined || !PLAIN.test(latest)) return undefined;
    const file = join(dirname(cachePath()), 'told.json');
    const told = toldRelease(file);
    // asked before the pin is read, so a release already said starts no git process
    if (told !== undefined && !newer(latest, told)) return undefined;
    const line = releaseLine(latest, defaultBranchPin(root) ?? checkoutPin);
    return line === undefined ? undefined : { line, told: () => writeCache(file, { release: latest }) };
  } catch {
    return undefined;
  }
}

/** The line that names `latest`, when it is newer than the pin; both must be plain versions, since a session is asked to repeat the line. The command names the version twice, so an `npx` that starts another accord stops. */
function releaseLine(latest: string, pinned: string | undefined): string | undefined {
  if (pinned === undefined || !newer(latest, pinned)) return undefined;
  return `accord ${latest} is out, and this repository pins ${pinned}: type /accord-upgrade to run npx --yes ${pkg.name}@${latest} upgrade --expect ${latest}`;
}

export async function upgradeNotice(pinned: string | undefined): Promise<string | undefined> {
  try {
    if (pinned === undefined || !PLAIN.test(pinned)) return undefined;
    const { latest } = await latestRelease();
    return latest === undefined ? undefined : releaseLine(latest, pinned);
  } catch {
    return undefined;
  }
}
