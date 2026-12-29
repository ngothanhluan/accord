// selectArchive: which tickets of the default branch's snapshot move to accord/archive/. Location means finished, so a ticket is a candidate by a finished status or by its records.
import { describe, expect, it } from 'vitest';
import { finishedWhy, loadSnapshot, selectArchive } from '../src/index.js';
import { CONFIG, done, laneTicket, P } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

const snap = (files: Files) => loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files }, tree: Object.keys(files) });
const epic = (id: string, status: string): string => laneTicket(id, { lane: '', frontmatter: [`status: ${status}`] }).replace('type: story', 'type: epic');
const plain = (id: string, status: string): string => laneTicket(id, { frontmatter: [`status: ${status}`] });

describe('selectArchive: the candidate rule', () => {
  it('risk:complex-branching a status of closed, dropped or the legacy archived is selected with that word as its why', () => {
    const picked = selectArchive(snap({ [P('A-1')]: plain('A-1', 'closed'), [P('A-2')]: plain('A-2', 'dropped'), [P('A-3')]: plain('A-3', 'archived') }));
    expect(picked.move).toEqual([
      { id: 'A-1', why: 'closed' },
      { id: 'A-2', why: 'dropped' },
      { id: 'A-3', why: 'archived' },
    ]);
    expect(picked.held).toEqual([]);
  });

  it('risk:complex-branching a draft or open ticket done by its records is selected with why done; one not done stays', () => {
    const files: Files = { [P('D-9')]: plain('D-9', 'draft'), [P('O-9')]: plain('O-9', 'open') };
    done(files, 'D-1', { frontmatter: ['status: draft'] });
    done(files, 'D-2', { frontmatter: ['status: open'] });
    expect(selectArchive(snap(files)).move).toEqual([
      { id: 'D-1', why: 'done' },
      { id: 'D-2', why: 'done' },
    ]);
  });

  it('risk:complex-branching a closed ticket says closed even when its records say done, and a dropped one is never done', () => {
    const files: Files = {};
    done(files, 'C-1', { frontmatter: ['status: closed'] });
    done(files, 'C-2', { frontmatter: ['status: dropped'] });
    expect(selectArchive(snap(files)).move).toEqual([
      { id: 'C-1', why: 'closed' },
      { id: 'C-2', why: 'dropped' },
    ]);
  });

  it('risk:complex-branching an epic is selected by its status alone: closed or dropped moves, an open or draft one stays', () => {
    const picked = selectArchive(snap({ [P('E-1')]: epic('E-1', 'closed'), [P('E-2')]: epic('E-2', 'open'), [P('E-3')]: epic('E-3', 'dropped'), [P('E-4')]: epic('E-4', 'draft') }));
    expect(picked.move).toEqual([
      { id: 'E-1', why: 'closed' },
      { id: 'E-3', why: 'dropped' },
    ]);
  });

  it('risk:complex-branching the moves are in ticket-number order, not text order', () => {
    const files: Files = { [P('T-10')]: plain('T-10', 'closed'), [P('T-9')]: plain('T-9', 'closed'), [P('T-2')]: plain('T-2', 'closed') };
    expect(selectArchive(snap(files)).move.map((m) => m.id)).toEqual(['T-2', 'T-9', 'T-10']);
  });

  it('risk:complex-branching a ticket whose frontmatter failed the schema is not selected', () => {
    expect(selectArchive(snap({ [P('B-1')]: '---\nid: "B-1"\nbogus: yes\n---\n\n## Intent\nx\n' })).move).toEqual([]);
  });
});

const RULE = 'Proposed: rules add: money: a refund keeps the rounding of the sale';
const RULE_2 = 'Proposed: rules add: money: a refund over the limit needs the owner';
const verification = (id: string, ...lines: string[]): string => ['---', `ticket: ${id}`, 'commit: abc1234', 'reviewed_on: 2026-12-08', '---', '', '## Proposed', '', ...lines, ''].join('\n');
const record = (id: string, file: string): string => `accord/tickets/${id}/${file}`;
const withTree = (files: Files, more: string[]) => loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files }, tree: [...Object.keys(files), ...more] });

describe('selectArchive: knowledge is answered first', () => {
  it('risk:complex-branching a done ticket with an unanswered Proposed line in verification.md is held, naming the file and the line', () => {
    const files: Files = {};
    done(files, 'A-1');
    files[record('A-1', 'verification.md')] = verification('A-1', RULE);
    const picked = selectArchive(snap(files));
    expect(picked.move).toEqual([]);
    expect(picked.held).toEqual([{ id: 'A-1', reason: `accord/tickets/A-1/verification.md: unanswered "${RULE}"` }]);
  });

  it('risk:complex-branching the first unanswered line is named while an answered one before it is not', () => {
    const files: Files = {};
    done(files, 'A-1');
    files[record('A-1', 'verification.md')] = verification('A-1', RULE, RULE_2);
    files[record('A-1', 'ledger.md')] = ['## Tasks', '- task 1 done abc1234', '- task 2 done abc1234', '', '## Product', '', `- yes: ${RULE}`, ''].join('\n');
    expect(selectArchive(snap(files)).held).toEqual([{ id: 'A-1', reason: `accord/tickets/A-1/verification.md: unanswered "${RULE_2}"` }]);
  });

  it('risk:complex-branching the same ticket moves once the line is answered yes or no in the ledger, and a ticket with no proposals moves', () => {
    for (const answer of [`- yes: ${RULE}`, `- no: ${RULE} — not our term`]) {
      const files: Files = {};
      done(files, 'A-1');
      files[record('A-1', 'verification.md')] = verification('A-1', RULE);
      files[record('A-1', 'ledger.md')] = ['## Tasks', '- task 1 done abc1234', '- task 2 done abc1234', '', '## Product', '', answer, ''].join('\n');
      const picked = selectArchive(snap(files));
      expect(picked.move).toEqual([{ id: 'A-1', why: 'done' }]);
      expect(picked.held).toEqual([]);
    }
    const plainDone: Files = {};
    done(plainDone, 'A-2');
    expect(selectArchive(snap(plainDone)).move).toEqual([{ id: 'A-2', why: 'done' }]);
  });
});

describe('selectArchive: an epic and its children', () => {
  it('risk:complex-branching a done child of a draft or open epic is held; of an epic that is neither closed nor dropped', () => {
    for (const status of ['draft', 'open']) {
      const files: Files = { [P('E-1')]: epic('E-1', status) };
      done(files, 'E-2', { frontmatter: ['parent: "E-1"'] });
      const picked = selectArchive(snap(files));
      expect(picked.move).toEqual([]);
      expect(picked.held).toEqual([{ id: 'E-2', reason: 'its epic E-1 is not closed or dropped' }]);
    }
  });

  it('risk:complex-branching a closed epic moves with its two done children; the unfinished third child stays and is not listed at all', () => {
    const files: Files = { [P('E-1')]: epic('E-1', 'closed'), [P('E-4')]: plain('E-4', 'open').replace('status: open', 'status: open\nparent: "E-1"') };
    done(files, 'E-2', { frontmatter: ['parent: "E-1"'] });
    done(files, 'E-3', { frontmatter: ['parent: "E-1"'] });
    const picked = selectArchive(snap(files));
    expect(picked.move).toEqual([
      { id: 'E-1', why: 'closed' },
      { id: 'E-2', why: 'done' },
      { id: 'E-3', why: 'done' },
    ]);
    expect(picked.held).toEqual([]);
  });

  it('risk:complex-branching a dropped epic moves with its done children, and an open epic is never selected', () => {
    const files: Files = { [P('E-1')]: epic('E-1', 'dropped'), [P('E-5')]: epic('E-5', 'open') };
    done(files, 'E-2', { frontmatter: ['parent: "E-1"'] });
    expect(selectArchive(snap(files)).move).toEqual([
      { id: 'E-1', why: 'dropped' },
      { id: 'E-2', why: 'done' },
    ]);
  });

  it('risk:complex-branching a done child whose epic is already archived (no live copy) moves', () => {
    const files: Files = {};
    done(files, 'E-2', { frontmatter: ['parent: "E-1"'] });
    expect(selectArchive(withTree(files, ['accord/archive/E-1.md'])).move).toEqual([{ id: 'E-2', why: 'done' }]);
  });
});

describe('selectArchive: a dropped dependency stays while live work depends on it', () => {
  it('risk:complex-branching a dropped ticket that an unfinished live ticket depends on is held with the re-plan reason', () => {
    const files: Files = { [P('D-1')]: plain('D-1', 'dropped'), [P('B-2')]: laneTicket('B-2', { frontmatter: ['depends_on: ["D-1"]'] }) };
    const picked = selectArchive(snap(files));
    expect(picked.move).toEqual([]);
    expect(picked.held).toEqual([{ id: 'D-1', reason: 'D-1: dropped, and B-2 still depends on it - re-plan B-2 first' }]);
  });

  it('risk:complex-branching a dropped ticket named only by finished tickets moves, and a closed one named by a live ticket moves', () => {
    const files: Files = { [P('D-1')]: plain('D-1', 'dropped'), [P('B-2')]: laneTicket('B-2', { frontmatter: ['depends_on: ["C-1"]'] }) };
    done(files, 'C-1', { frontmatter: ['status: closed'] });
    done(files, 'F-1', { frontmatter: ['depends_on: ["D-1"]'] });
    expect(selectArchive(snap(files)).move).toEqual([
      { id: 'C-1', why: 'closed' },
      { id: 'D-1', why: 'dropped' },
      { id: 'F-1', why: 'done' },
    ]);
  });

  it('risk:complex-branching a dropped ticket whose only dependant is itself finished-by-status (dropped) moves', () => {
    const files: Files = { [P('D-1')]: plain('D-1', 'dropped'), [P('D-2')]: laneTicket('D-2', { frontmatter: ['status: dropped', 'depends_on: ["D-1"]'] }) };
    expect(selectArchive(snap(files)).held).toEqual([]);
  });
});

describe('selectArchive: a closed ticket that is not done waits for its dependant', () => {
  const onC1 = (id: string, ...more: string[]): string => laneTicket(id, { frontmatter: ['depends_on: ["C-1"]', ...more] });

  it('risk:regression a closed story with no finished records that an open ticket depends on is held, and the line names the dependant and the way out', () => {
    const picked = selectArchive(snap({ [P('C-1')]: plain('C-1', 'closed'), [P('B-2')]: onC1('B-2') }));
    expect(picked.move).toEqual([]);
    expect(picked.held).toEqual([{ id: 'C-1', reason: 'closed, but its records do not say done, and B-2 still depends on it - finish its records, or reopen it' }]);
  });

  it('risk:regression the same story moves with finished records, with no dependant, or when its dependant is itself a candidate', () => {
    const finished: Files = { [P('B-2')]: onC1('B-2') };
    done(finished, 'C-1', { frontmatter: ['status: closed'] });
    const alone: Files = { [P('C-1')]: plain('C-1', 'closed') };
    const dependantLeaves: Files = { [P('C-1')]: plain('C-1', 'closed'), [P('B-2')]: onC1('B-2', 'status: dropped') };
    for (const files of [finished, alone, dependantLeaves]) {
      const picked = selectArchive(snap(files));
      expect(picked.move.map((m) => m.id)).toContain('C-1');
      expect(picked.held).toEqual([]);
    }
  });

  it('risk:regression a closed epic that an open ticket depends on moves', () => {
    const picked = selectArchive(snap({ [P('C-1')]: epic('C-1', 'closed'), [P('B-2')]: onC1('B-2') }));
    expect(picked.move).toEqual([{ id: 'C-1', why: 'closed' }]);
    expect(picked.held).toEqual([]);
  });
});

describe('selectArchive: the remaining holds', () => {
  it('risk:parsing a ticket whose frontmatter fails the schema is held with run accord lint', () => {
    const picked = selectArchive(snap({ [P('B-1')]: '---\nid: "B-1"\nbogus: yes\n---\n\n## Intent\nx\n', [P('A-1')]: plain('A-1', 'closed') }));
    expect(picked.move).toEqual([{ id: 'A-1', why: 'closed' }]);
    expect(picked.held).toEqual([{ id: 'B-1', reason: 'run accord lint' }]);
  });

  it('risk:data-loss an id already present under accord/archive/ is held and never overwritten', () => {
    const files: Files = { [P('A-1')]: plain('A-1', 'closed'), [P('A-2')]: plain('A-2', 'closed') };
    const picked = selectArchive(withTree(files, ['accord/archive/A-1.md']));
    expect(picked.move).toEqual([{ id: 'A-2', why: 'closed' }]);
    expect(picked.held).toEqual([{ id: 'A-1', reason: 'accord/archive/A-1.md already exists' }]);
  });

  it('risk:regression the move and held lists are in ticket-number order and the same input always gives the same output', () => {
    const files: Files = {};
    for (const id of ['T-10', 'T-9', 'T-2']) {
      done(files, id);
      files[record(id, 'verification.md')] = verification(id, RULE);
    }
    files[P('C-10')] = plain('C-10', 'closed');
    files[P('C-9')] = plain('C-9', 'closed');
    const def = snap(files);
    const first = selectArchive(def);
    expect(first.move.map((m) => m.id)).toEqual(['C-9', 'C-10']);
    expect(first.held.map((h) => h.id)).toEqual(['T-2', 'T-9', 'T-10']);
    expect(selectArchive(def)).toEqual(first);
    expect(selectArchive(snap(files))).toEqual(first);
  });
});

describe('finishedWhy and the stay map', () => {
  it('risk:security finishedWhy names a finished status or done records and says nothing for an approved open ticket, an unknown id or a ticket whose frontmatter failed', () => {
    const files: Files = {
      [P('O-1')]: laneTicket('O-1', { frontmatter: ['status: open', 'approved_hash: "fnv1a64:0000000000000000"', 'verified: []'] }),
      [P('B-1')]: '---\nid: "B-1"\nbogus: yes\n---\n\n## Intent\nx\n',
      [P('E-1')]: epic('E-1', 'open'),
    };
    done(files, 'D-1', { frontmatter: ['status: open'] });
    files[P('C-1')] = plain('C-1', 'closed');
    const def = snap(files);
    expect(finishedWhy(def, 'D-1')).toBe('done');
    expect(finishedWhy(def, 'C-1')).toBe('closed');
    for (const id of ['O-1', 'B-1', 'E-1', 'Z-9', '__proto__']) expect(finishedWhy(def, id), id).toBeUndefined();
  });

  it('risk:regression a finished ticket named in the stay map is held with the reason it was given, and its neighbours still move', () => {
    const def = snap({ [P('A-1')]: plain('A-1', 'closed'), [P('A-2')]: plain('A-2', 'closed') });
    const picked = selectArchive(def, new Map([['A-1', 'a file name in its folder holds a quote']]));
    expect(picked.move).toEqual([{ id: 'A-2', why: 'closed' }]);
    expect(picked.held).toEqual([{ id: 'A-1', reason: 'a file name in its folder holds a quote' }]);
  });
});

describe('selectArchive: the hold of a closed ticket follows the chain', () => {
  const on = (id: string, dep: string, status = 'closed'): string => laneTicket(id, { frontmatter: [`status: ${status}`, `depends_on: ["${dep}"]`] });
  const waits = (id: string, dep: string): string => laneTicket(id, { frontmatter: [`depends_on: ["${dep}"]`] });
  const unfinished = (id: string, by: string) => ({ id, reason: `closed, but its records do not say done, and ${by} still depends on it - finish its records, or reopen it` });

  it('risk:data-loss a chain of closed tickets that ends at an open one is held whole, each line naming the ticket that waits for it', () => {
    const three: Files = { [P('A-1')]: plain('A-1', 'closed'), [P('B-2')]: on('B-2', 'A-1'), [P('C-3')]: waits('C-3', 'B-2') };
    expect(selectArchive(snap(three))).toEqual({ move: [], held: [unfinished('A-1', 'B-2'), unfinished('B-2', 'C-3')] });
    const four: Files = { [P('A-1')]: plain('A-1', 'closed'), [P('B-2')]: on('B-2', 'A-1'), [P('C-3')]: on('C-3', 'B-2'), [P('D-4')]: waits('D-4', 'C-3') };
    expect(selectArchive(snap(four))).toEqual({ move: [], held: [unfinished('A-1', 'B-2'), unfinished('B-2', 'C-3'), unfinished('C-3', 'D-4')] });
  });

  it('risk:data-loss a dropped ticket at the end of a held chain is held with its re-plan reason', () => {
    const files: Files = { [P('A-1')]: plain('A-1', 'dropped'), [P('B-2')]: on('B-2', 'A-1'), [P('C-3')]: waits('C-3', 'B-2') };
    expect(selectArchive(snap(files))).toEqual({ move: [], held: [{ id: 'A-1', reason: 'A-1: dropped, and B-2 still depends on it - re-plan B-2 first' }, unfinished('B-2', 'C-3')] });
  });

  it('risk:data-loss two closed tickets that wait for each other are both held when an open ticket waits for one', () => {
    const files: Files = { [P('A-1')]: on('A-1', 'B-2'), [P('B-2')]: on('B-2', 'A-1'), [P('C-3')]: waits('C-3', 'A-1') };
    expect(selectArchive(snap(files))).toEqual({ move: [], held: [unfinished('A-1', 'C-3'), unfinished('B-2', 'A-1')] });
  });

  it('risk:regression the chain stops at a ticket between that is done by its records or is an epic', () => {
    const finished: Files = { [P('A-1')]: plain('A-1', 'closed'), [P('C-3')]: waits('C-3', 'B-2') };
    done(finished, 'B-2', { frontmatter: ['status: closed', 'depends_on: ["A-1"]'] });
    const epicBetween: Files = { [P('A-1')]: plain('A-1', 'closed'), [P('B-2')]: epic('B-2', 'closed').replace('type: epic', 'type: epic\ndepends_on: ["A-1"]'), [P('C-3')]: waits('C-3', 'B-2') };
    for (const files of [finished, epicBetween]) {
      expect(selectArchive(snap(files))).toEqual({ move: [{ id: 'A-1', why: 'closed' }, { id: 'B-2', why: 'closed' }], held: [] });
    }
  });

  it('risk:regression a ticket between that nobody waits for and that is held for another reason holds nothing', () => {
    const files: Files = { [P('A-1')]: plain('A-1', 'closed'), [P('B-2')]: on('B-2', 'A-1') };
    const proposed: Files = { ...files, [record('B-2', 'verification.md')]: verification('B-2', RULE) };
    for (const picked of [selectArchive(snap(proposed)), selectArchive(withTree(files, ['accord/archive/B-2.md']))]) {
      expect(picked.move).toEqual([{ id: 'A-1', why: 'closed' }]);
      expect(picked.held.map((h) => h.id)).toEqual(['B-2']);
    }
  });

  it('risk:regression two closed tickets that wait only for each other move', () => {
    const files: Files = { [P('A-1')]: on('A-1', 'B-2'), [P('B-2')]: on('B-2', 'A-1') };
    expect(selectArchive(snap(files))).toEqual({ move: [{ id: 'A-1', why: 'closed' }, { id: 'B-2', why: 'closed' }], held: [] });
  });
});
