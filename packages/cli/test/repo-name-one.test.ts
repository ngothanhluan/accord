// A repository name has one definition. The pattern lives in core; the loader's repos module re-exports that very object, so a change to the pattern reaches every reader at once.
import { REPO_NAME as CORE } from '@accord-dev/accord-core';
import { expect, it } from 'vitest';
import { REPO_NAME } from '../src/load/repos.js';

it('risk:regression the loader exports the same pattern object as core', () => {
  expect(REPO_NAME).toBe(CORE);
});

it('risk:regression the pattern takes web and a1 and refuses w, Web, 1a and we_b', () => {
  for (const ok of ['web', 'a1', 'api-gateway']) expect(REPO_NAME.test(ok)).toBe(true);
  for (const bad of ['w', 'Web', '1a', 'we_b', '', '-web']) expect(REPO_NAME.test(bad)).toBe(false);
});
