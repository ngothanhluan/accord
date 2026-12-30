// Phase 10.1.1 D-05: the pure tar reader that the head export writes from. The tracer case reads the bytes of a real
// `git archive`; the test may spawn git and read the file (it is a test, not core source).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tarEntries, unsafeEntryReason } from '../src/index.js';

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

// A ustar header block with a correct checksum, and the helpers that build crafted archives out of them.
const enc = new TextEncoder();
function header(name: string, o: { size?: number; flag?: string; prefix?: string } = {}): Uint8Array {
  const b = new Uint8Array(512);
  b.set(enc.encode(name).subarray(0, 100), 0);
  b.set(enc.encode('0000644\0'), 100);
  b.set(enc.encode(`${(o.size ?? 0).toString(8).padStart(11, '0')}\0`), 124);
  b.set(enc.encode('0'.padStart(11, '0') + '\0'), 136);
  b.set(enc.encode(o.flag ?? '0'), 156);
  b.set(enc.encode('ustar\0' + '00'), 257);
  if (o.prefix !== undefined) b.set(enc.encode(o.prefix), 345);
  b.fill(0x20, 148, 156);
  let sum = 0;
  for (const x of b) sum += x;
  b.set(enc.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148);
  return b;
}
function padded(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(data.length / 512) * 512);
  out.set(data);
  return out;
}
function paxRecord(key: string, value: string): string {
  const rest = ` ${key}=${value}\n`;
  let len = rest.length + 1;
  while (String(len).length + rest.length !== len) len = String(len).length + rest.length;
  return `${len}${rest}`;
}
function archive(...parts: Uint8Array[]): Uint8Array {
  const all = [...parts, new Uint8Array(1024)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const file = (name: string, text: string): Uint8Array[] => [header(name, { size: text.length }), padded(enc.encode(text))];
const pax = (flag: 'x' | 'g', ...records: string[]): Uint8Array[] => {
  const body = enc.encode(records.join(''));
  return [header('PaxHeader', { size: body.length, flag }), padded(body)];
};

describe('tarEntries on crafted and broken archives', () => {
  it('risk:parsing a pax path record applies to the next entry only, a g header is skipped (D-05)', () => {
    const r = tarEntries(archive(...pax('g', paxRecord('comment', 'abc')), ...pax('x', paxRecord('path', '../../evil')), ...file('a', 'one'), ...file('b', 'two')));
    expect(r.problem).toBeUndefined();
    expect(r.entries.map((e) => [e.path, e.type, e.size])).toEqual([
      ['../../evil', 'file', 3],
      ['b', 'file', 3],
    ]);
    expect(new TextDecoder().decode(r.entries[1]!.data)).toBe('two');
  });

  it('risk:parsing a path over 255 characters reads whole through pax and a ustar prefix joins prefix and name (D-05)', () => {
    const long = `${'p'.repeat(120)}/${'q'.repeat(120)}/${'r'.repeat(90)}.txt`;
    expect(long.length).toBeGreaterThan(255);
    const r = tarEntries(archive(...pax('x', paxRecord('path', long)), ...file('short', 'x'), header('name.txt', { prefix: 'some/prefix' })));
    expect(r.problem).toBeUndefined();
    expect(r.entries.map((e) => e.path)).toEqual([long, 'some/prefix/name.txt']);
  });

  it('risk:parsing a changed checksum byte gives the checksum problem and the entries before it (D-05)', () => {
    const good = file('ok.txt', 'fine');
    const bad = header('bad.txt');
    bad[10] = 0x41; // a name byte changes, the stored checksum no longer matches
    const r = tarEntries(archive(...good, bad));
    expect(r.entries.map((e) => e.path)).toEqual(['ok.txt']);
    expect(r.problem).toBe('tar header checksum mismatch at offset 1024');
  });

  it('risk:parsing a size past the end, a cut block and a missing end are truncated, never a throw (D-05)', () => {
    expect(tarEntries(archive(header('big.txt', { size: 100000 }))).problem).toBe('truncated tar at offset 0');
    expect(tarEntries(new Uint8Array(0)).problem).toBe('truncated tar at offset 0');
    const cut = archive(...file('a.txt', 'a'.repeat(600))).subarray(0, 700); // inside the data
    expect(tarEntries(cut).problem).toBe('truncated tar at offset 0');
    const noEnd = tarEntries(new Uint8Array([...header('a.txt', { size: 3 }), ...padded(enc.encode('abc'))]));
    expect(noEnd.problem).toBe('truncated tar at offset 1024');
    expect(noEnd.entries.map((e) => e.path)).toEqual(['a.txt']);
    const unreadable = header('a.txt');
    unreadable.fill(0x61, 124, 135); // letters in the size field; the checksum is recomputed below
    let sum = 0;
    unreadable.fill(0x20, 148, 156);
    for (const x of unreadable) sum += x;
    unreadable.set(enc.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148);
    expect(tarEntries(archive(unreadable)).problem).toBe('truncated tar at offset 0');
  });

  it('risk:parsing a malformed pax record is a problem and an all-zero archive is no entries (D-05)', () => {
    expect(tarEntries(archive(...pax('x', '999999999 path=x\n'), ...file('a', 'x'))).problem).toBe('bad pax record at offset 0');
    expect(tarEntries(archive(...pax('x', 'garbage'))).problem).toBe('bad pax record at offset 0');
    expect(tarEntries(new Uint8Array(1024))).toEqual({ entries: [] });
  });

  it('risk:parsing types: folder slash dropped, symlink, hardlink and other typeflags (D-05)', () => {
    const r = tarEntries(archive(header('d/', { flag: '5' }), header('l', { flag: '2' }), header('h', { flag: '1' }), header('c', { flag: '3' })));
    expect(r.problem).toBeUndefined();
    expect(r.entries.map((e) => [e.path, e.type])).toEqual([
      ['d', 'dir'],
      ['l', 'symlink'],
      ['h', 'hardlink'],
      ['c', 'other'],
    ]);
  });
});

describe('unsafeEntryReason', () => {
  it('risk:security names why a path may not be written on any system (D-05)', () => {
    for (const p of ['.git/config', 'a/.GIT/x', '.Git']) expect(unsafeEntryReason(p, false), p).toBe('has a .git segment');
    for (const p of ['/etc/x', 'C:/x', 'C:']) expect(unsafeEntryReason(p, false), p).toBe('is absolute');
    expect(unsafeEntryReason('a/../b', false)).toBe('has a .. segment');
    expect(unsafeEntryReason('..', false)).toBe('has a .. segment');
    expect(unsafeEntryReason('a\\b', false)).toBe('holds a backslash');
    expect(unsafeEntryReason('a\u0001b', false)).toBe('holds a control character');
    expect(unsafeEntryReason('a\u007fb', false)).toBe('holds a control character');
    expect(unsafeEntryReason('', false)).toBe('is empty');
    for (const p of ['src/a.ts', 'a b.txt', 'x..y', '.github/x.yml', '.gitignore', 'a:b.txt', 'CON', 'name.', 'c:x']) {
      expect(unsafeEntryReason(p, false), p).toBeUndefined();
    }
  });

  it('risk:security a .git folder spelled with an invisible character is refused on every system', () => {
    // zero-width non-joiner, zero-width space, soft hyphen, byte order mark
    for (const code of [0x200c, 0x200b, 0x00ad, 0xfeff]) {
      const c = String.fromCharCode(code);
      for (const p of [`.g${c}it/config`, `${c}.git/config`, `a/.git${c}/x`, `.G${c}IT`]) {
        for (const windows of [false, true]) expect(unsafeEntryReason(p, windows), `U+${code.toString(16)} ${windows}`).toBe('has a .git segment');
      }
      expect(unsafeEntryReason(`git${c}~1/config`, true)).toBe('has a .git segment');
    }
  });

  it('risk:regression a name that only looks like .git, and an emoji joined by a joiner, stay allowed', () => {
    const family = String.fromCodePoint(0x1f468, 0x200d, 0x1f469);
    for (const p of ['.gitignore', 'my.git', `docs/${family}.md`, `.git${family}`]) {
      for (const windows of [false, true]) expect(unsafeEntryReason(p, windows), p).toBeUndefined();
    }
  });

  it('risk:security names what only Windows refuses, on windows only (D-05)', () => {
    for (const p of ['a:b.txt', 'c:x', 'a?.txt', 'a*b', 'a<b', 'a>b', 'a"b', 'a|b']) {
      expect(unsafeEntryReason(p, true), p).toBe('holds a character Windows forbids');
    }
    for (const p of ['CON', 'aux.txt', 'Com1.log', 'lpt9', 'dir/NUL', 'dir/prn.tar.gz']) {
      expect(unsafeEntryReason(p, true), p).toBe('is a Windows device name');
    }
    for (const p of ['dir/name.', 'dir/name ', 'dir./name']) expect(unsafeEntryReason(p, true), p).toBe('ends in a dot or space');
    expect(unsafeEntryReason('GIT~1/config', true)).toBe('has a .git segment');
    for (const p of ['console.ts', 'auxiliary.md', 'com10.txt', 'src/a.ts', 'a b.txt', 'x..y']) {
      expect(unsafeEntryReason(p, true), p).toBeUndefined();
    }
  });

  it('risk:security CONIN$, CONOUT$, the superscript COM and LPT forms and a space before the dot are Windows device names (review IN-01)', () => {
    for (const p of ['CONIN$', 'conout$.txt', 'dir/COM¹', 'com².log', 'LPT³', 'con .txt', 'dir/nul  .tar.gz']) {
      expect(unsafeEntryReason(p, true), p).toBe('is a Windows device name');
    }
    for (const p of ['conin$x', 'com⁴.txt']) expect(unsafeEntryReason(p, true), p).toBeUndefined();
    for (const p of ['CONIN$', 'con .txt']) expect(unsafeEntryReason(p, false), p).toBeUndefined();
  });
});
