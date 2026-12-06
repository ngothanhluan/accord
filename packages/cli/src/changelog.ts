import { readFileSync } from 'node:fs';

/**
 * The text of the CHANGELOG.md this package ships beside its package.json, read at run time, or undefined when it cannot be read (a build older than the file, a
 * folder the file was removed from). `../CHANGELOG.md` resolves the same from `src/` and from `dist/`.
 */
export function ownChangelog(): string | undefined {
  try {
    return readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  } catch {
    return undefined;
  }
}
