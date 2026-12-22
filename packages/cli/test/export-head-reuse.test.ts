// A complete export of a head is read without taking its lock, so the plain package and the --security package of one head, asked for at the same time, both get the export.
// A run that finds the lock held and no complete export waits for the holder, then reuses what it wrote. The holder is a real second process, so the tests are deterministic.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { exportHead } from '../src/load/export-head.js';
import { makeExportRepo } from './helpers/export-repo.js';
import { cleanup } from './helpers/repo.js';

const placesOf = (repo: string, head: string): { folder: string; lock: string; marker: string } => {
  const folder = join(repo, '.accord-reports', '_diff', `head-${head.slice(0, 12)}`);
  return { folder, lock: folder + '.accord-export.lock', marker: join(folder, '.accord-export') };
};

it('risk:concurrency a complete export is reused while another run holds the head\'s lock, and nothing is touched (WR-02)', async () => {
  const { repo, head } = makeExportRepo();
  const holder = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { stdio: ['pipe', 'ignore', 'ignore'] });
  try {
    const { lock, marker } = placesOf(repo, head);
    expect(exportHead(repo, head).reused).toBe(false);
    const before = readFileSync(marker, 'utf8');
    writeFileSync(lock, String(holder.pid));
    const again = exportHead(repo, head);
    expect(again.reused).toBe(true);
    expect(readFileSync(marker, 'utf8')).toBe(before);
    expect(readFileSync(lock, 'utf8')).toBe(String(holder.pid));
  } finally {
    holder.kill();
    cleanup(repo);
  }
}, 120_000);

it('risk:concurrency a run that finds the lock held waits for the holder to finish and reuses its export instead of refusing (WR-02)', async () => {
  const { repo, head } = makeExportRepo();
  try {
    const { lock, marker } = placesOf(repo, head);
    expect(exportHead(repo, head).reused).toBe(false);
    const done = readFileSync(marker, 'utf8');
    // the first export is still running: no marker yet, its lock held by a live process that finishes after a moment
    const script = `const fs = require('node:fs'); setTimeout(() => { fs.writeFileSync(${JSON.stringify(marker)}, ${JSON.stringify(done)}); fs.rmSync(${JSON.stringify(lock)}, { force: true }); }, 700);`;
    const holder = spawn(process.execPath, ['-e', script], { stdio: 'ignore' });
    const exited = once(holder, 'exit');
    writeFileSync(lock, String(holder.pid));
    rmSync(marker);
    const second = exportHead(repo, head);
    expect(second.reused).toBe(true);
    // the marker alone lets the second run finish, so the holder may not have removed its lock yet: read the lock once the holder is gone
    await exited;
    expect(existsSync(lock)).toBe(false);
  } finally {
    cleanup(repo);
  }
}, 120_000);
