// Phase 10 D-12 (as amended 2026-11-28), 10-ac-18, 10-ac-19, 10-ac-11: `accord gate ready` on real git reads the cut-off pin at the ticket's claim commit. From 0.24.0 a gray area of discuss.md
// may end ` — Ruling: <default> — <cost if wrong>` in place of a `D-nn`, and a discuss.md that lists no area is not refused; a ticket claimed under 0.23.1 answers as it did at b4477211.
import { expect, it } from 'vitest';
import { cleanup, claimedUnder, commitAll, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { LANE_S_BODY, laneTicket } from '../../../test/helpers/lane.js';

interface Found { rule: string; level: string; reason?: string; file?: string; line?: number }
const DISCUSS = 'accord/tickets/T-1/discuss.md';
const FORM = ' — Ruling: <default> — <cost if wrong>';
const discussFindings = async (repo: string): Promise<{ code: number; found: Found[] }> => {
  const r = await run(['gate', 'ready', 'T-1', '--json'], repo);
  return { code: r.code, found: (JSON.parse(r.out).findings as Found[]).filter((f) => f.rule.startsWith('gate.discuss-')) };
};

/** A lane M repository claimed under `pin`, holding `discuss` (no file when undefined) at HEAD. */
function claimed(pin: string, discuss?: string): string {
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1') });
  claimedUnder(repo, pin);
  if (discuss !== undefined) writeFiles(repo, { [DISCUSS]: discuss });
  commitAll(repo, 'discuss');
  return repo;
}

it('risk:regression a discuss.md whose areas name a Decision or carry their Ruling passes gate ready at 0.24.0 (10-ac-18, D-12)', async () => {
  const repo = claimed('0.24.0', ['## Gray areas', '- interface — the flag name — D-01', '- scope — empty input — Ruling: refuse with exit 2 — a caller expecting exit 0 breaks', ''].join('\n'));
  try {
    expect((await discussFindings(repo)).found).toEqual([]);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression gate ready forces no gray area at 0.24.0 and still refuses a missing discuss.md (10-ac-19, D-12)', async () => {
  const empty = claimed('0.24.0', '## Gray areas\n');
  const absent = claimed('0.24.0');
  try {
    expect((await discussFindings(empty)).found).toEqual([]);
    const got = await discussFindings(absent);
    expect(got.code).toBe(1);
    expect(got.found.map((f) => [f.rule, f.file])).toEqual([['gate.discuss-missing', DISCUSS]]);
    expect(got.found[0].reason).toContain('discuss.md is missing');
  } finally {
    cleanup(empty);
    cleanup(absent);
  }
}, 120_000);

it('risk:regression a Ruling with an empty default or no cost is refused on its line and names the form (10-ac-18, D-12, T-10-14)', async () => {
  const repo = claimed('0.24.0', ['## Gray areas', '- scope — x — Ruling:  — the cost', '- scope — y — Ruling: refuse', ''].join('\n'));
  try {
    const got = await discussFindings(repo);
    expect(got.code).toBe(1);
    expect(got.found.map((f) => [f.rule, f.line, f.file])).toEqual([
      ['gate.discuss-unmapped', 2, DISCUSS],
      ['gate.discuss-unmapped', 3, DISCUSS],
    ]);
    for (const f of got.found) expect(f.reason).toContain(FORM);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:regression a ticket claimed under 0.23.1 gets the old discuss answers byte for byte (10-ac-11)', async () => {
  // Captured from `node packages/cli/dist/cli.js gate ready T-1 --json` of the CLI built at b4477211 (0.23.1): the reasons of ready.ts:191 and ready.ts:162 at that commit.
  const ruling = claimed('0.23.1', '## Gray areas\n- scope — empty input — Ruling: refuse with exit 2 — a caller expecting exit 0 breaks\n');
  const empty = claimed('0.23.1', '## Gray areas\n');
  try {
    expect((await discussFindings(ruling)).found).toEqual([
      {
        rule: 'gate.discuss-unmapped',
        level: 'error',
        file: DISCUSS,
        line: 2,
        reason:
          'gray area "empty input — Ruling: refuse with exit 2 — a caller expecting exit 0 breaks" maps to no Decision; write the answer the owner gave as a D-nn line under ## Decisions and name it at the end of this line',
      },
    ]);
    expect((await discussFindings(empty)).found).toEqual([
      {
        rule: 'gate.discuss-missing',
        level: 'error',
        file: DISCUSS,
        reason: 'accord/tickets/T-1/discuss.md lists no gray area under ## Gray areas; the discuss stage writes one line per gray area the owner answered',
      },
    ]);
  } finally {
    cleanup(ruling);
    cleanup(empty);
  }
}, 120_000);

it('risk:regression a lane S ticket at 0.24.0 has no discuss rule (10-ac-11)', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { lane: 'S', body: LANE_S_BODY }) });
  try {
    claimedUnder(repo, '0.24.0');
    commitAll(repo, 'claimed');
    expect((await discussFindings(repo)).found).toEqual([]);
  } finally {
    cleanup(repo);
  }
}, 120_000);
