// Two exports of one head share one folder, so a second export that starts while the first runs must be refused and must leave the first export's files alone; a lock
// left by a run that is gone is cleared. The lock is held from a real second process (its pid written into the lock file), which keeps the test deterministic.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { exportHead } from '../src/load/export-head.js';
import { UsageError } from '../src/load/fs.js';
import { makeExportRepo } from './helpers/export-repo.js';
import { cleanup } from './helpers/repo.js';

/** The folder of the head's export and the lock file beside it. */
const placesOf = (repo: string, head: string): { folder: string; tar: string; lock: string } => {
  const folder = join(repo, '.accord-reports', '_diff', `head-${head.slice(0, 12)}`);
  return { folder, tar: folder + '.tar', lock: folder + '.accord-export.lock' };
};

it('risk:data-loss a second export of a head refuses while a live run holds its lock and leaves the first export untouched (IN-08 d)', async () => {
  const { repo, base: _base, head } = makeExportRepo();
  const holder = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { stdio: ['pipe', 'ignore', 'ignore'] });
  try {
    expect(holder.pid).toBeDefined();
    const { folder, tar, lock } = placesOf(repo, head);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'half.txt'), 'the first export, half written\n');
    writeFileSync(tar, 'a tar being read\n');
    writeFileSync(lock, String(holder.pid));
    let said = '';
    try {
      exportHead(repo, head);
    } catch (e) {
      expect(e).toBeInstanceOf(UsageError);
      said = (e as Error).message;
    }
    expect(said).toContain(`.accord-reports/_diff/head-${head.slice(0, 12)}.accord-export.lock`);
    expect(said).toContain(`pid ${holder.pid}`);
    expect(said).not.toContain('\\');
    expect(readFileSync(join(folder, 'half.txt'), 'utf8')).toBe('the first export, half written\n');
    expect(readFileSync(tar, 'utf8')).toBe('a tar being read\n');
    expect(readFileSync(lock, 'utf8')).toBe(String(holder.pid));
  } finally {
    holder.kill();
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a lock holding the pid of a run that is gone is cleared, the export completes and no lock is left (IN-08 d)', async () => {
  const { repo, head } = makeExportRepo();
  try {
    const { folder, lock } = placesOf(repo, head);
    const gone = spawnSync(process.execPath, ['-e', '']).pid;
    expect(gone).toBeDefined();
    mkdirSync(join(repo, '.accord-reports', '_diff'), { recursive: true });
    writeFileSync(lock, String(gone));
    const done = exportHead(repo, head);
    expect(done.reused).toBe(false);
    expect(existsSync(join(folder, '.accord-export'))).toBe(true);
    expect(existsSync(lock)).toBe(false);
    // a reuse takes and releases the lock too
    expect(exportHead(repo, head).reused).toBe(true);
    expect(existsSync(lock)).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);
