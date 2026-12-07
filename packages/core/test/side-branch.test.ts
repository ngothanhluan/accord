// The branches accord pushes besides a claim (a queued draft, a drop) follow the team's claim template only when `branch:` names new claims,
// and a reader tells them from a claim by the subject of their tip commit. Pure: no repository here.
import { describe, expect, it } from 'vitest';
import { isSideBranchTip, sideBranchName, sideBranchSubject } from '../src/index.js';

const DATE = '2026-12-06';
const TYPED = '{type}/{id}-{slug}';

describe('sideBranchName', () => {
  it('risk:regression a queued draft under {type}/{id}-{slug} is named chore/<id>-<slug> with the id case kept (D-18, D-19)', () => {
    expect(sideBranchName('queue', { id: 'Q-1', title: 'Fix login', date: DATE }, TYPED, {})).toEqual({ name: 'chore/Q-1-fix-login' });
    expect(sideBranchName('queue', { id: 'ABC-123', title: 'Fix login', date: DATE }, TYPED, {})).toEqual({ name: 'chore/ABC-123-fix-login' });
  });

  it('risk:regression with no claim template the old names stay byte for byte (D-19)', () => {
    expect(sideBranchName('queue', { id: 'Q-1', title: 'Fix login', date: DATE }, undefined, {})).toEqual({ name: 'backlog/q-1-2026-12-06' });
    expect(sideBranchName('drop', { id: 'ST-9', date: DATE }, undefined, {})).toEqual({ name: 'drop/ST-9' });
  });

  it('risk:regression a drop is chore/<id>-drop under a slug template and drop/<id> under one with no slug (D-18)', () => {
    expect(sideBranchName('drop', { id: 'ST-9', date: DATE }, TYPED, {})).toEqual({ name: 'chore/ST-9-drop' });
    expect(sideBranchName('drop', { id: 'ST-9', date: DATE }, '{type}/{id}', {})).toEqual({ name: 'drop/ST-9' });
  });

  it('risk:regression a template with no {type} keeps its own prefix and gets no warning (D-18)', () => {
    expect(sideBranchName('queue', { id: 'Q-1', title: 'Fix login', date: DATE }, 'feature/{id}-{slug}', { branch_types: ['feat'] })).toEqual({ name: 'feature/Q-1-fix-login' });
  });

  it('risk:regression a {type} template with no chore in branch_types keeps the old name and says why (D-18)', () => {
    const config = { branch_types: ['feat', 'fix'] };
    const queue = sideBranchName('queue', { id: 'Q-3', title: 'Fix login', date: DATE }, TYPED, config);
    expect(queue.name).toBe('backlog/q-3-2026-12-06');
    expect(queue.warning).toContain('branch_types');
    expect(queue.warning).toContain('chore');
    expect(queue.warning).toMatch(/^[\x20-\x7e]*$/);
    const drop = sideBranchName('drop', { id: 'ST-9', date: DATE }, TYPED, config);
    expect(drop.name).toBe('drop/ST-9');
    expect(drop.warning).toContain('branch_types');
    expect(drop.warning).toContain('chore');
  });

  it('risk:security a hostile title reaches the name only as lower case ASCII letters, digits and hyphens (D-18)', () => {
    const { name } = sideBranchName('queue', { id: 'Q-1', title: '../x; rm -rf ~ \n$(evil) é', date: DATE }, TYPED, {});
    expect(name).toMatch(/^chore\/Q-1-[a-z0-9-]+$/);
  });

  it('risk:regression a drop keeps its whole drop slug whatever branch_slug_length cuts a title to', () => {
    for (const branch_slug_length of ['1', '3', '6']) {
      expect(sideBranchName('drop', { id: 'ST-9', date: DATE }, TYPED, { branch_slug_length })).toEqual({ name: 'chore/ST-9-drop' });
    }
  });

  it('risk:regression the slug is cut at branch_slug_length (D-18)', () => {
    const { name } = sideBranchName('queue', { id: 'Q-1', title: 'a very long title for a queued draft', date: DATE }, TYPED, { branch_slug_length: '6' });
    expect(name).toBe('chore/Q-1-a-very');
  });
});

describe('isSideBranchTip', () => {
  it('risk:regression the queue and drop subjects of the id are a tip, any other subject is not (D-20)', () => {
    expect(isSideBranchTip('backlog: queue Q-1', 'Q-1', {})).toBe(true);
    expect(isSideBranchTip('drop: Q-1', 'Q-1', {})).toBe(true);
    expect(isSideBranchTip('claim: Q-1', 'Q-1', {})).toBe(false);
    expect(isSideBranchTip('backlog: queue Q-2', 'Q-1', {})).toBe(false);
    expect(isSideBranchTip('backlog: queue Q-1 and more', 'Q-1', {})).toBe(false);
  });

  it('risk:regression the team subject templates are read, and a kind can be asked for alone (D-20)', () => {
    const config = { commits: { subjects: { queue: 'chore(accord): queue {id}' } } };
    expect(isSideBranchTip('chore(accord): queue Q-1', 'Q-1', config)).toBe(true);
    expect(isSideBranchTip('backlog: queue Q-1', 'Q-1', config)).toBe(false);
    expect(isSideBranchTip('drop: Q-1', 'Q-1', {}, 'queue')).toBe(false);
    expect(isSideBranchTip('drop: Q-1', 'Q-1', {}, 'drop')).toBe(true);
    expect(sideBranchSubject('queue', 'Q-1', config)).toBe('chore(accord): queue Q-1');
  });
});
