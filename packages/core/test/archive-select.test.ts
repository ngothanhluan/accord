// selectArchive: which tickets of the default branch's snapshot move to accord/archive/. Location means finished, so a ticket is a candidate by a finished status or by its records.
import { describe, expect, it } from 'vitest';
import { loadSnapshot, selectArchive } from '../src/index.js';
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
