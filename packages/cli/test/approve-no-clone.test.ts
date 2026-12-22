// `accord approve` on a lane M ticket whose scout report names another repository: the approval needs no file of that repository, so a clone that is not on this machine no longer stops it.
// The approval is written and the repository is listed as not checked; a clone that is there keeps every check, and `accord scout check` itself still stops on a missing clone. Real git in two sibling clones.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cleanup, commitAll, run, writeFiles } from './helpers/repo.js';
import { reposCopy, REPOS_CONFIG, TOOLS_URL, useRepoSandboxes, type Repos } from './helpers/repos.js';

useRepoSandboxes();

const TICKET = join('accord', 'tickets', 'ST-9.md');

/** Two more repositories declared beside tools, so a report can name a second missing clone: `api` and `web`, both with a remote and no clone anywhere. */
const MORE = ['  api:', '    remote: https://github.com/acme/api.git', '  web:', '    remote: https://github.com/acme/web.git', ''].join('\n');

/** The svc checkout holding `src/svc.ts`, its tools sibling holding `src/Tools.cs` at the tip of origin/main, and ST-9's committed scout report `lines`. */
function ready(lines: string[], config = REPOS_CONFIG): Repos {
  const r = reposCopy();
  writeFiles(r.tools, { 'src/Tools.cs': 'class Tools {\n  int one;\n}\n' });
  commitAll(r.tools, 'tools source');
  r.git(r.tools, 'push', '-q', 'origin', 'main');
  writeFiles(r.svc, { 'src/svc.ts': 'export const a = 1;\n', 'accord/config.yml': config, 'accord/tickets/ST-9/scout.md': lines.join('\n') + '\n' });
  commitAll(r.svc, 'scout report');
  return r;
}

const approved = (r: Repos): boolean => readFileSync(join(r.svc, TICKET), 'utf8').includes('approved_hash');

it("risk:regression approve records the approval when a sibling's clone is missing and prints that the repository was not checked", async () => {
  const r = ready(['## Files', '- `src/svc.ts`', '- `tools:src/Tools.cs`', '', '## Facts', '- the other side is at tools:src/Tools.cs:2']);
  cleanup(r.tools);
  const res = await run(['approve', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  expect(res.out).toContain('approved accord/tickets/ST-9.md at ');
  expect(res.out).toContain('`tools`: not checked, no clone\n');
  expect(approved(r)).toBe(true);
}, 120_000);

it('risk:regression approve with every named sibling clone missing prints one not checked line for each, in name order', async () => {
  const r = ready(['## Files', '- `src/svc.ts`', '- `web:src/Web.ts`', '- `api:src/Api.ts`', '', '## Facts', '- the pair is at web:src/Web.ts:1 and api:src/Api.ts:1'], REPOS_CONFIG + MORE);
  const res = await run(['approve', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(0);
  const noted = res.out.split('\n').filter((l) => l.includes('not checked'));
  expect(noted).toEqual(['`api`: not checked, no clone', '`web`: not checked, no clone']);
  expect(res.out.indexOf('approved ')).toBeLessThan(res.out.indexOf('`api`'));
  expect(approved(r)).toBe(true);
}, 120_000);

it('risk:regression approve still refuses when the clone is there and the report holds a stale fact about it, and writes nothing', async () => {
  const r = ready(['## Files', '- `src/svc.ts`', '- `tools:src/Missing.cs`', '']);
  const res = await run(['approve', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(1);
  expect(res.out).toContain('fail: ## Files lists tools:src/Missing.cs, which git does not track in repository tools\n');
  expect(res.out).not.toContain('not checked');
  expect(approved(r)).toBe(false);
  // the clone that is found keeps its check when a second repository is the missing one: the stale fact still refuses
  const both = ready(['## Files', '- `src/svc.ts`', '- `tools:src/Missing.cs`', '- `web:src/Web.ts`', ''], REPOS_CONFIG + MORE);
  const mixed = await run(['approve', 'ST-9'], both.svc);
  expect(mixed.code, mixed.out + mixed.err).toBe(1);
  expect(mixed.out).toContain('fail: ## Files lists tools:src/Missing.cs, which git does not track in repository tools\n');
  expect(approved(both)).toBe(false);
}, 240_000);

it('risk:regression accord scout check itself still stops on a missing clone (only approve changes)', async () => {
  const r = ready(['## Files', '- `src/svc.ts`', '- `tools:src/Tools.cs`', '']);
  cleanup(r.tools);
  const res = await run(['scout', 'check', 'accord/tickets/ST-9/scout.md', '--ticket', 'ST-9'], r.svc);
  expect(res.code, res.out + res.err).toBe(2);
  expect(res.out + res.err).toContain(`git clone '${TOOLS_URL}'`);
  expect(res.out + res.err).toContain('tools: not found');
}, 120_000);
