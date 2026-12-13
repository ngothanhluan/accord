// archiveDueGaps: the one line `accord audit` prints when finished tickets have waited in accord/tickets/ past archive_after_days. It only reminds.
import { describe, expect, it } from 'vitest';
import { archiveDueGaps, loadSnapshot, selectArchive } from '../src/index.js';
import { CONFIG, done } from '../../../test/helpers/lane.js';
import type { Files } from '../../../test/helpers/lane.js';

const FIX = "run accord archive --dry-run, then accord archive on the owner's yes";

describe('archiveDueGaps', () => {
  it('risk:complex-branching three finished tickets aged 31, 45 and 10 days with limit 30 give one gap naming the two past it', () => {
    const gaps = archiveDueGaps(
      [
        { id: 'A-2', days: 45 },
        { id: 'A-1', days: 31 },
        { id: 'A-3', days: 10 },
      ],
      '30',
    );
    expect(gaps).toEqual([{ id: 'archive-due', text: '2 finished tickets have stayed in accord/tickets/ over 30 days (archive_after_days 30): A-1, A-2', fix: FIX }]);
  });

  it('risk:complex-branching one ticket past the limit is named in the singular', () => {
    const gaps = archiveDueGaps([{ id: 'A-1', days: 31 }], '30');
    expect(gaps).toEqual([{ id: 'archive-due', text: '1 finished ticket has stayed in accord/tickets/ over 30 days (archive_after_days 30): A-1', fix: FIX }]);
  });

  it('risk:complex-branching seven past the limit list the first five by ticket number and say and 2 more', () => {
    const due = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].slice(0, 7).map((n) => ({ id: `T-${n}`, days: 40 }));
    const [gap] = archiveDueGaps(due, '30');
    expect(gap.text).toBe('7 finished tickets have stayed in accord/tickets/ over 30 days (archive_after_days 30): T-4, T-5, T-6, T-7, T-8 and 2 more');
  });

  it('risk:complex-branching none past the limit, a larger limit, or an age of exactly the limit gives no gap', () => {
    expect(archiveDueGaps([], '30')).toEqual([]);
    expect(archiveDueGaps([{ id: 'A-1', days: 30 }], '30')).toEqual([]);
    expect(archiveDueGaps([{ id: 'A-1', days: 31 }, { id: 'A-2', days: 45 }], '60')).toEqual([]);
  });

  it('risk:security an id a command line would read is counted and never printed', () => {
    const [gap] = archiveDueGaps(
      [
        { id: 'A-1', days: 40 },
        { id: 'x;rm -rf', days: 40 },
        { id: '$(evil)', days: 40 },
      ],
      '30',
    );
    expect(gap.text).toBe('3 finished tickets have stayed in accord/tickets/ over 30 days (archive_after_days 30): A-1 and 2 more');
    expect(gap.text).not.toMatch(/rm -rf|evil/);
    expect(gap.fix).toBe(FIX);
  });

  it('risk:security when every id is unsafe the line prints no id and still counts them', () => {
    const [gap] = archiveDueGaps([{ id: 'a b', days: 40 }], '30');
    expect(gap.text).toBe('1 finished ticket has stayed in accord/tickets/ over 30 days (archive_after_days 30): 1 with an id that is not printed');
    expect(gap.text).not.toContain('a b');
  });
});

describe('archiveDueGaps over what selectArchive moves', () => {
  const snap = (files: Files) => loadSnapshot({ files: { 'accord/config.yml': CONFIG, ...files }, tree: Object.keys(files) });

  it('risk:regression a ticket selectArchive holds because its proposal is unanswered is not counted', () => {
    const files: Files = {};
    done(files, 'A-1');
    done(files, 'A-2');
    files['accord/tickets/A-2/verification.md'] = ['---', 'ticket: A-2', 'commit: abc1234', 'reviewed_on: 2026-12-08', '---', '', '## Proposed', '', 'Proposed: rules add: money: a refund keeps the rounding of the sale', ''].join('\n');
    const picked = selectArchive(snap(files));
    const held = picked.held.map((h) => h.id);
    const gaps = archiveDueGaps(picked.move.map((m) => ({ id: m.id, days: 90 })), '30');
    expect(held).toContain('A-2');
    expect(gaps).toHaveLength(1);
    expect(gaps[0].text).toContain('1 finished ticket has');
    expect(gaps[0].text).toContain('A-1');
    expect(gaps[0].text).not.toContain('A-2');
  });
});
