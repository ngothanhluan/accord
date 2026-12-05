// Phase 10.1.1 D-05: the pure tar reader that the head export writes from. The tracer case reads the bytes of a real
// `git archive`; the test may spawn git and read the file (it is a test, not core source).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tarEntries } from '../src/index.js';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 5 });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

describe('tarEntries', () => {
  it('risk:parsing git archive output reads back as its entries (D-05)', () => {
    const t = mkdtempSync(join(tmpdir(), 'accord-tar-'));
    roots.push(t);
    const repo = join(t, 'repo');
    mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'core.autocrlf', 'false'); // a Windows autocrlf would give a.txt CRLF bytes in the archive
    const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    const deep = `deep/${'d'.repeat(60)}/${'f'.repeat(80)}.txt`;
    expect(deep.length).toBeGreaterThanOrEqual(145);
    writeFileSync(join(repo, 'a.txt'), 'hello\n');
    mkdirSync(join(repo, 'dir'));
    writeFileSync(join(repo, 'dir', 'b.bin'), bytes);
    mkdirSync(join(repo, 'deep', 'd'.repeat(60)), { recursive: true });
    writeFileSync(join(repo, deep), 'deep\n');
    git(repo, 'add', '.');
    // A symlink entry without a symlink on disk: a blob holding the target, indexed with mode 120000.
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: repo, input: 'a.txt', encoding: 'utf8' }).trim();
    git(repo, 'update-index', '--add', '--cacheinfo', `120000,${blob},link`);
    git(repo, 'commit', '-q', '-m', 'base');
    const tarFile = join(t, 'x.tar');
    git(repo, 'archive', '--format=tar', '-o', tarFile, 'HEAD');

    const result = tarEntries(new Uint8Array(readFileSync(tarFile)));
    expect(result.problem).toBeUndefined();
    const byPath = new Map(result.entries.map((e) => [e.path, e]));
    expect([...byPath.keys()].sort()).toEqual(
      ['a.txt', 'deep', `deep/${'d'.repeat(60)}`, deep, 'dir', 'dir/b.bin', 'link'].sort(),
    );
    expect(byPath.get('a.txt')?.type).toBe('file');
    expect(byPath.get('dir/b.bin')?.type).toBe('file');
    expect(byPath.get(deep)?.type).toBe('file');
    expect(byPath.get('link')?.type).toBe('symlink');
    expect(byPath.get('dir')?.type).toBe('dir');
    expect(byPath.get('deep')?.type).toBe('dir');
    expect(byPath.get(`deep/${'d'.repeat(60)}`)?.type).toBe('dir');
    expect(Buffer.from(byPath.get('dir/b.bin')?.data ?? new Uint8Array()).equals(bytes)).toBe(true);
    expect(new TextDecoder().decode(byPath.get('a.txt')?.data)).toBe('hello\n');
  });
});
