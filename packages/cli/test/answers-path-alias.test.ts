// answersPathInside judges a home-folder or environment-variable path by what it resolves to on this machine, and treats a name that only starts with ~, $ or % as the folder it is.
// Only a prefix that cannot be expanded here is left outside. Nothing is opened: the repository folders below need not exist.
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { answersPathInside } from '../src/load/answers-facts.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

const slashed = (p: string): string => p.replace(/\\/g, '/');
/** A repository folder under the home folder, so a `~/` path can reach it. */
const underHome = (): { repo: string; rel: string } => {
  const rel = `.accord-answers-alias-${process.pid}`;
  return { repo: join(homedir(), rel), rel };
};

it('risk:data-loss a ~/ path that resolves into the repository on this machine is inside (WR-05)', () => {
  const { repo, rel } = underHome();
  expect(answersPathInside(repo, `~/${rel}/answers.md`)).toBe(true);
  expect(answersPathInside(repo, `~/${rel}`)).toBe(true);
});

it.runIf(process.platform === 'win32')('risk:data-loss a ~\\ path with backslashes that resolves into the repository is inside on Windows (WR-05)', () => {
  const { repo, rel } = underHome();
  expect(answersPathInside(repo, `~\\${rel}\\answers.md`)).toBe(true);
});

it('risk:regression a ~/ path that resolves elsewhere stays outside, and so does one that climbs out of the repository (WR-05)', () => {
  const { repo, rel } = underHome();
  expect(answersPathInside(repo, '~/other-place/answers.md')).toBe(false);
  expect(answersPathInside(repo, `~/${rel}/../answers.md`)).toBe(false);
  expect(answersPathInside(join(tmpdir(), 'accord-answers-alias-repo'), '~/answers.md')).toBe(false);
});

it('risk:data-loss a name that only starts with ~, $ or % is a folder of the repository, judged as a relative path (WR-05)', () => {
  const repo = join(tmpdir(), 'accord-answers-alias-repo');
  for (const path of ['~backup/answers.md', '~x/f', '$archive-old/a.md', '%tmp/a.md', '%a%b']) expect(answersPathInside(repo, path), path).toBe(true);
  expect(answersPathInside(repo, '~backup/../../answers.md')).toBe(false);
});

it('risk:data-loss an environment-variable path is judged by the value it has here, and stays outside when the variable is not set (WR-05)', () => {
  const repo = join(tmpdir(), 'accord-answers-alias-repo');
  vi.stubEnv('ACCORD_ANSWERS_ALIAS_DIR', slashed(repo));
  for (const path of ['$ACCORD_ANSWERS_ALIAS_DIR/answers.md', '${ACCORD_ANSWERS_ALIAS_DIR}/answers.md', '%ACCORD_ANSWERS_ALIAS_DIR%/answers.md']) expect(answersPathInside(repo, path), path).toBe(true);
  vi.stubEnv('ACCORD_ANSWERS_ALIAS_ELSEWHERE', slashed(tmpdir()));
  expect(answersPathInside(repo, '$ACCORD_ANSWERS_ALIAS_ELSEWHERE/answers.md')).toBe(false);
  for (const path of ['$ACCORD_ANSWERS_ALIAS_UNSET/answers.md', '%ACCORD_ANSWERS_ALIAS_UNSET%/answers.md', '${ACCORD_ANSWERS_ALIAS_UNSET}/answers.md']) expect(answersPathInside(repo, path), path).toBe(false);
});
