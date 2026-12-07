// A queued draft's branch is `backlog/<id>-<date>` or, when `branch:` names new claims, the name that template gives it, so the skills that mark a deferred item with the new ticket's id read it from the
// `id:` line the queue prints and never from the branch name, and the route skill and this repository's backlog rule name both branch shapes. Read from the source files: the rendered copies are checked equal to them by the sync test.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8').replace(/\r\n/g, '\n').replace(/\s+/g, ' ');

const VERIFY_DEFERRED = read('../skills/accord/verify-deferred.md');
const AUDIT = read('../skills/audit/SKILL.md');

/** The sentence of `text` that holds `from`, up to the end of that numbered step or bullet. */
const around = (text: string, from: string, length: number): string => {
  const at = text.indexOf(from);
  return at < 0 ? '' : text.slice(at, at + length);
};

describe('the id of a queued deferred item', () => {
  it('risk:regression verify-deferred.md step 3 reads the new id from the queue\'s `id:` line and not from the branch name (D-18, R46)', () => {
    const step = around(VERIFY_DEFERRED, '3. For each item the owner says yes to', 1800);
    expect(step).toContain("Read the new id from the `id:` line the queue prints");
    expect(step).not.toContain('between `backlog/`');
    expect(step).not.toContain('`branch:` line');
    expect(step).toContain('when the similar check ended on an existing ticket the owner chose instead, it is the id of the existing ticket the owner chose');
    expect(step).toContain("append ` → <new id>` to the end of that item's line in `accord/tickets/<id>/ledger.md`");
  });

  it('risk:regression the audit\'s deferred-undecided bullet reads the new id from the queue\'s `id:` line and not from the branch name (D-18, R46)', () => {
    const bullet = around(AUDIT, '`deferred-undecided`: ', 1100);
    expect(bullet).toContain('the id being what the queue prints on its `id:` line');
    expect(bullet).not.toContain('between `backlog/`');
    expect(bullet).not.toContain('`branch:` line');
    expect(bullet).toContain('show the mark ` → <new id>`');
    expect(bullet).toContain('` → #<new id>`');
  });
});

describe('the two branch shapes of a queued draft', () => {
  it('risk:regression route.md\'s queue sentence names backlog/<id>-<date> and the branch: template name with chore as its type, not backlog/<topic>-<date> (D-18)', () => {
    const route = read('../skills/accord/route.md');
    const sentence = around(route, 'Follow `./queue.md` with the idea.', 600);
    expect(sentence).toContain('`backlog/<id>-<date>`');
    expect(sentence).toContain('the `branch:` template gives it with `chore` as its type');
    expect(sentence).toContain('when `branch:` names new claims with a template other than `t/{id}`');
    expect(sentence).not.toContain('when config.yml sets one');
    expect(sentence).toContain("cut from origin's default branch and never touches this session's ticket, so it runs in a ticket session too");
    expect(route).not.toContain('backlog/<topic>-<date>');
  });

  it('risk:regression the backlog-PR rule of CLAUDE.md names both branch shapes, keeps the commit subject, the merge and the owner wait (D-18)', () => {
    const claude = read('../../../CLAUDE.md');
    const bullet = around(claude, '- A pull request whose commits all have the subject', 900);
    for (const part of ['`accord new ticket --queue`', 'off `origin/main`', '`backlog/<id>-<date>`', 'the `branch:` template gives it with `chore` as its type', 'whatever its branch is called']) expect(bullet, part).toContain(part);
    // the rule is the commit subject, so a draft pull request made by hand on any branch name is covered too
    expect(bullet).toContain('whose commits all have the subject `backlog: queue …`');
    expect(bullet).toContain('only adds or queues draft tickets');
    expect(bullet).toContain('is merged as soon as it is opened, with a merge commit, without asking the owner');
    expect(bullet).toContain('Pull requests for ticket work (claim, build, verify) still wait for the owner.');
    expect(claude).not.toContain('backlog/<topic>-<date>');
  });
});
