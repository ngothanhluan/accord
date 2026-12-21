// A raw NUL byte in a source file makes grep, rg and editors treat the file as binary, so a search silently skips it, and a
// formatter that strips NULs would turn a `split('<NUL>')` into `split('')` with no type error. A NUL in code is written '\0'.
//
// The same holds, less loudly, for the other raw control characters (a SOH in a string, a tab, a C1 control, U+FFFE and U+FFFF):
// they are invisible in review and an editor or a formatter may strip or rewrite them without a type error. In code they are
// written as an escape. Test files are scanned for NUL only, because a raw escape character there is often the test's data;
// the done records under accord/ are outside this scan altogether.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));

const TEXT = /\.(?:ts|js|mjs|cjs|json|md|ya?ml)$/;
// Where code, prompts, templates and schemas live: a raw control character here ships to users.
const SOURCE_LIKE = /^packages\/(?:[^/]+\/src\/|core\/(?:panel|skills|agents|templates|schemas)\/)/;
// U+0001-U+0008, U+000B, U+000C, U+000E-U+001F, U+007F, a raw tab, U+0080-U+009F, U+FFFE and U+FFFF.
// eslint-disable-next-line no-control-regex -- matching control characters is the purpose
const CONTROL = /[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F\t\u0080-\u009F\uFFFE\uFFFF]/;

/** Every tracked text file under packages/, as a path relative to the repository root, with forward slashes. */
function tracked(): string[] {
  const listing = execFileSync('git', ['ls-files', '-z', 'packages'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return listing
    .split('\0')
    .filter((f) => TEXT.test(f))
    .filter((f) => existsSync(join(root, f)));
}

describe('no raw NUL byte or other raw control character in a source file', () => {
  it('risk:regression no tracked text file under packages/ holds a 0x00 byte', () => {
    const files = tracked();
    expect(files.length).toBeGreaterThan(500);
    const bad = files.filter((f) => readFileSync(join(root, f)).includes(0));
    expect(bad).toEqual([]);
  });

  it('risk:regression no source-like file holds a raw control character, a raw U+FFFE or a raw U+FFFF', () => {
    const files = tracked().filter((f) => SOURCE_LIKE.test(f));
    expect(files.length).toBeGreaterThan(300);
    const bad: string[] = [];
    for (const f of files) {
      const lines = readFileSync(join(root, f), 'utf8').split('\n');
      lines.forEach((line, index) => {
        const hit = CONTROL.exec(line);
        if (hit !== null) bad.push(`${f}:${index + 1} U+${hit[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
      });
    }
    expect(bad).toEqual([]);
  });
});
