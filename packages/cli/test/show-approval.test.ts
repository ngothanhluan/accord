// ST-LN-19 `accord show <id> --approval`: the compact approval view, in-process through runCli.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { fileURLToPath } from 'node:url';
import { APPROACH_CAP_FROM, approvalView, loadSnapshot } from '@accord-dev/accord-core';
import { approvedHash } from '@accord-dev/accord-core';
import { expect, it, vi } from 'vitest';
import { cleanup, makeEmptyRepo, makeLaneRepo, run, writeFiles } from './helpers/repo.js';
import { commitMsg, gitRun } from './helpers/repo.js';
import { isUnsafe } from '../src/render/dashboard.js';
import { CONFIG, laneTicket } from '../../../test/helpers/lane.js';

// The release PR runs the CLI at 0.34.0, which these tests predate: they judge a ticket claimed before the Phase 17 cut-offs, so the running release is pinned to the one before.
vi.mock('../package.json', async (orig) => {
  const m = await orig<{ default: Record<string, unknown> }>();
  return { default: { ...m.default, version: '0.33.1' } };
});

// The unsafe-character map `accord show` applies (show.ts:10).
const clean = (s: string): string => [...s].map((ch) => (isUnsafe(ch.codePointAt(0) ?? 0) ? ' ' : ch)).join('');
const ESC = String.fromCharCode(27);
const GIVEN = 'Given a report of the month with three hundred rows';
const FOUR = [
  '## Intent',
  'Why: owners export reports by hand.',
  'For whom: every owner.',
  '',
  '## Acceptance criteria',
  '```gherkin',
  'Feature: Export',
  '',
  '  @ac-1 @test:export#case-1',
  '  Scenario: one',
  `    ${GIVEN}`,
  '    When the owner exports it as csv',
  '    Then the first file is written',
  '',
  '  @ac-2 @test:export#case-2',
  '  Scenario: two',
  `    ${GIVEN}`,
  '    When the owner exports it as csv',
  '    Then the second file is written',
  '    And it has a header',
  '',
  '  @ac-3 @test:export#case-3',
  '  Scenario: three',
  `    ${GIVEN}`,
  '    When the owner exports it as csv',
  '    Then the file is named `report.csv`',
  '',
  '  @ac-4 @test:export#case-4',
  '  Scenario: four',
  `    ${GIVEN}`,
  '    When the owner prints it',
  '    Then a page is printed',
  '```',
  '',
  '## Vetoes',
  '(none)',
  '',
  '## Decisions',
  '- D-01 first',
  '- D-02 second',
  '',
  '## Corrections',
  '- a correction',
  '',
  '## Open questions',
  '- [x] Delimiter? Comma.',
  '',
  '## Approach',
  'Chosen: a.',
  'Rejected: b.',
  '',
].join('\n');

it('ac-2 a step several scenarios repeat is printed once naming them', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body: FOUR }) });
  try {
    const { code, out } = await run(['show', 'T-1', '--approval'], repo);
    expect(code).toBe(0);
    const lines = out.split('\n');
    const from = lines.indexOf('## Acceptance criteria') + 2;
    const block = lines.slice(from, lines.indexOf('## Vetoes'));
    expect(block).toEqual([
      `- ${GIVEN} (ac-1, ac-2, ac-3, ac-4)`,
      '- When the owner exports it as csv (ac-1, ac-2, ac-3)',
      '',
      '**ac-1 one**',
      '- Then the first file is written',
      '',
      '**ac-2 two**',
      '- Then the second file is written',
      '- And it has a header',
      '',
      '**ac-3 three**',
      '- Then the file is named `report.csv`',
      '',
      '**ac-4 four**',
      '- When the owner prints it',
      '- Then a page is printed',
      '',
    ]);
    expect(out.split(GIVEN).length).toBe(2);
    expect(out).not.toContain('@test:');
  } finally {
    cleanup(repo);
  }
});

interface Rebuilt { acTag: string; name: string; steps: string[]; shared: number }

// Reads the criteria part back into scenarios: the shared lines first, then each bold line with its own steps.
function rebuild(out: string): Rebuilt[] {
  const lines = out.split('\n');
  const from = lines.indexOf('## Acceptance criteria') + 1;
  let to = lines.findIndex((l, i) => i > from && l.startsWith('## '));
  if (to < 0) to = lines.length;
  const shared: { step: string; ids: string[] }[] = [];
  const res: { acTag: string; name: string; own: string[] }[] = [];
  for (const l of lines.slice(from, to)) {
    const head = /^\*\*(ac-\d+) (.*)\*\*$/.exec(l);
    if (head) res.push({ acTag: head[1], name: head[2], own: [] });
    else if (l.startsWith('- ') && res.length === 0) {
      const m = /^- (.*) \((ac-\d+(?:, ac-\d+)*)\)$/.exec(l);
      if (m) shared.push({ step: m[1], ids: m[2].split(', ') });
    } else if (l.startsWith('- ') && res.length > 0) res[res.length - 1].own.push(l.slice(2));
  }
  return res.map((r) => {
    const mine = shared.filter((x) => x.ids.includes(r.acTag)).map((x) => x.step);
    return { acTag: r.acTag, name: r.name, steps: [...mine, ...r.own], shared: mine.length };
  });
}

it('ac-1 every scenario of every real ticket is rebuilt exactly from the approval view', async () => {
  const dir = fileURLToPath(new URL('../../../accord/tickets/', import.meta.url));
  const files: Record<string, string> = { 'accord/config.yml': CONFIG };
  for (const f of readdirSync(dir)) if (f.endsWith('.md')) files[`accord/tickets/${f}`] = readFileSync(dir + f, 'utf8');
  const snap = loadSnapshot({ files, tree: [] });
  const ids = Object.keys(snap.tickets).filter((id) =>
    snap.tickets[id].sections.some((x) => x.heading.toLowerCase().includes('acceptance criteria') && x.lines.some((l) => l.text.startsWith('```gherkin'))),
  );
  expect(ids.length).toBeGreaterThanOrEqual(10);
  const bad: string[] = [];
  for (const id of ids) {
    const out = approvalView(snap.tickets[id]).split('\n').map(clean).join('\n');
    const want = snap.tickets[id].scenarios.map((s) => ({ acTag: s.acTag, name: s.name, steps: s.steps }));
    const got = rebuild(out);
    if (JSON.stringify(got.map(({ acTag, name, steps }) => ({ acTag, name, steps }))) !== JSON.stringify(want)) bad.push(`${id} rebuild differs`);
    snap.tickets[id].scenarios.forEach((s, i) => {
      const then = s.steps.findIndex((t) => t.startsWith('Then '));
      if (got[i] !== undefined && got[i].shared > (then < 0 ? s.steps.length : then)) bad.push(`${id} ${s.acTag} shares past its first Then`);
    });
    // The condition show.ts exits 1 on.
    if (snap.errors.some((f) => f.file === snap.tickets[id].file)) bad.push(`${id} load finding`);
  }
  // The command path, once: a sandbox that holds only the config and ST-LN-19.
  const repo = makeEmptyRepo();
  try {
    writeFiles(repo, { 'accord/config.yml': CONFIG, 'accord/tickets/ST-LN-19.md': files['accord/tickets/ST-LN-19.md'] });
    const { code, out } = await run(['show', 'ST-LN-19', '--approval'], repo);
    expect(code).toBe(0);
    const want = snap.tickets['ST-LN-19'].scenarios.map((s) => ({ acTag: s.acTag, name: s.name, steps: s.steps }));
    expect(JSON.stringify(rebuild(out).map(({ acTag, name, steps }) => ({ acTag, name, steps })))).toBe(JSON.stringify(want));
  } finally {
    cleanup(repo);
  }
  expect(bad).toEqual([]);
}, 300_000);

async function viewOf(fence: string[]): Promise<string[]> {
  const body = ['## Acceptance criteria', '```gherkin', ...fence, '```', ''].join('\n');
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body }) });
  try {
    const { code, out } = await run(['show', 'T-1', '--approval'], repo);
    expect(code).toBe(0);
    const lines = out.split('\n');
    return lines.slice(lines.indexOf('## Acceptance criteria') + 2, lines.indexOf('## Vetoes'));
  } finally {
    cleanup(repo);
  }
}

it('risk:parsing approval shares only steps before the first then in a language fr fence', async () => {
  const sc = (n: number, last: string): string[] => [
    '', `  @ac-${n}`, '  Scénario: t' + n, '    Soit un rapport', '    Quand le responsable exporte', '    Et choisit csv', '    Alors le fichier est écrit', '    Et le fichier est enregistré', `    Et ${last}`,
  ];
  const block = await viewOf(['# language: fr', 'Fonctionnalité: X', ...sc(1, 'a'), ...sc(2, 'b')]);
  expect(block).toEqual([
    '- Soit un rapport (ac-1, ac-2)',
    '- Quand le responsable exporte (ac-1, ac-2)',
    '- Et choisit csv (ac-1, ac-2)',
    '',
    '**ac-1 t1**',
    '- Alors le fichier est écrit',
    '- Et le fichier est enregistré',
    '- Et a',
    '',
    '**ac-2 t2**',
    '- Alors le fichier est écrit',
    '- Et le fichier est enregistré',
    '- Et b',
    '',
  ]);
});

it('risk:parsing approval prints identical steps after the first then under each scenario in English', async () => {
  const sc = (n: number, last: string): string[] => [
    '', `  @ac-${n}`, '  Scenario: s' + n, '    Given A', '    Then B', '    And C', `    And ${last}`,
  ];
  const block = await viewOf(['Feature: X', ...sc(1, 'D'), ...sc(2, 'E')]);
  expect(block).toEqual([
    '- Given A (ac-1, ac-2)',
    '',
    '**ac-1 s1**',
    '- Then B',
    '- And C',
    '- And D',
    '',
    '**ac-2 s2**',
    '- Then B',
    '- And C',
    '- And E',
    '',
  ]);
});

it('risk:parsing approval gives a star step the phase of the step before it', async () => {
  const sc = (n: number, last: string): string[] => [
    '', `  @ac-${n}`, '  Scenario: s' + n, '    * a report', '    When the owner exports it', '    * the owner confirms', '    Then it is written', '    * the file is kept', `    * ${last}`,
  ];
  const block = await viewOf(['Feature: X', ...sc(1, 'a'), ...sc(2, 'b')]);
  expect(block).toEqual([
    '- * a report (ac-1, ac-2)',
    '- When the owner exports it (ac-1, ac-2)',
    '- * the owner confirms (ac-1, ac-2)',
    '',
    '**ac-1 s1**',
    '- Then it is written',
    '- * the file is kept',
    '- * a',
    '',
    '**ac-2 s2**',
    '- Then it is written',
    '- * the file is kept',
    '- * b',
    '',
  ]);
});

const PROSE = (b: string[]): string =>
  ['## Intent', 'Why: a.', 'For whom: b.', '', '## Acceptance criteria', '```gherkin', ...b, '```', '', '## Vetoes', '- No new dependency.', '', '## Decisions', '- D-01 one', '- D-02 two', '', '## Corrections', '<!-- Every correction the owner makes, verbatim, appended and never edited. -->', '', '## Open questions', '- [ ] Secret open question', '', '## Approach', '<!-- About fifteen lines: the chosen option and why. -->', ''].join('\n');
const SCEN = ['Feature: X', '', '  @ac-1 @test:x#one', '  Scenario: one', '    Given a', '    Then b', '', '  @ac-2 @test:x#two', '  Scenario: two', '    Given a', '    Then c'];

it('ac-3 the approval view prints the six approved sections and nothing else', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body: PROSE(SCEN) }) });
  try {
    const { code, out } = await run(['show', 'T-1', '--approval'], repo);
    expect(code).toBe(0);
    const lines = out.split('\n');
    const heads = ['## Intent', '## Acceptance criteria', '## Vetoes', '## Decisions', '## Corrections', '## Approach'];
    expect(lines.filter((l) => l.startsWith('## '))).toEqual(heads);
    const at = (h: string): string[] => {
      const from = lines.indexOf(h) + 1;
      const next = lines.findIndex((l, i) => i >= from && l.startsWith('## '));
      return lines.slice(from, next === -1 ? undefined : next).filter((l) => l !== '');
    };
    expect(at('## Intent')).toEqual(['Why: a.', 'For whom: b.']);
    expect(at('## Vetoes')).toEqual(['- No new dependency.']);
    expect(at('## Decisions')).toEqual(['- D-01 one', '- D-02 two']);
    expect(at('## Corrections')).toEqual(['none']);
    expect(at('## Approach')).toEqual(['none']);
    expect(lines.some((l) => /^\s*(Stage|Lane|Tasks|Branch|Holder|Blocked by|State|Test|Test result|Ticked|Verification):/.test(l))).toBe(false);
    expect(out).not.toContain('@test:');
    expect(out).not.toContain('Secret open question');
  } finally {
    cleanup(repo);
  }
});

it('risk:data-loss approval refuses a ticket whose gherkin does not parse', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body: PROSE(['Feature: X', '  Scenario: s', '    Given a', '    stray words', '    Then b']) }) });
  try {
    const { code, out, err } = await run(['show', 'T-1', '--approval'], repo);
    expect(code).toBe(1);
    expect(out).toBe('');
    expect(err).toContain('load.gherkin-parse');
    expect(err).toContain('accord/tickets/T-1.md');
  } finally {
    cleanup(repo);
  }
});

it('risk:complex-branching approval needs a ticket but no lane and refuses json', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-2.md': laneTicket('T-2', { lane: '' }) });
  try {
    const ok = await run(['show', 'T-2', '--approval'], repo);
    expect(ok.code).toBe(0);
    expect(ok.out).toContain('## Acceptance criteria');
    const nope = await run(['show', 'NOPE', '--approval'], repo);
    expect(nope.code).toBe(2);
    expect(nope.err).toContain('no ticket NOPE in accord/tickets/');
    const both = await run(['show', 'T-1', '--approval', '--json'], repo);
    expect(both.code).toBe(2);
    expect(both.out).toBe('');
  } finally {
    cleanup(repo);
  }
});

it('risk:security approval turns control characters into spaces on each line', async () => {
  const bad = '\u001b[31m';
  const body = PROSE(['Feature: X', '', '  @ac-1 @test:x#one', `  Scenario: ti${bad}tle\u202e`, '    Given a', '    Then b']).replace('Why: a.', `Why: a${bad}b\u202ec.`);
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body }) });
  try {
    const { code, out } = await run(['show', 'T-1', '--approval'], repo);
    expect(code).toBe(0);
    expect(out).not.toContain('\u001b');
    expect(out).not.toContain('\u202e');
    expect(out.split('\n')).toContain('Why: a [31mb c.');
    expect(out.split('\n').length).toBeGreaterThan(10);
  } finally {
    cleanup(repo);
  }
});

it('ac-5 the approval view is laid out for a person and coloured in a terminal', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body: FOUR }) });
  const NAMES = ['Intent', 'Acceptance criteria', 'Vetoes', 'Decisions', 'Corrections', 'Approach'];
  const part = (lines: string[], name: string): string[] => {
    const from = lines.indexOf('## ' + name) + 1;
    const next = lines.findIndex((l, i) => i >= from && l.startsWith('## '));
    return lines.slice(from, next === -1 ? undefined : next);
  };
  try {
    vi.stubEnv('FORCE_COLOR', undefined);
    vi.stubEnv('NO_COLOR', '1');
    const off = (await run(['show', 'T-1', '--approval'], repo)).out;
    expect(off).not.toContain('\u001b');
    const offLines = off.split('\n');
    const crit = part(offLines, 'Acceptance criteria');
    crit.forEach((l, i) => {
      if (l.startsWith('**')) expect(crit[i - 1]).toBe('');
      else if (l !== '') expect(l.startsWith('- ')).toBe(true);
    });
    expect(crit.filter((l) => /^\*\*ac-\d+ \S/.test(l))).toHaveLength(4);
    for (const n of NAMES.filter((x) => x !== 'Acceptance criteria')) {
      const lines = part(offLines, n);
      lines.forEach((l, i) => {
        if (l !== '' && !/^\s*(?:[-*+]|\d+\.)\s+/.test(l)) expect(lines[i + 1]).toBe('');
      });
    }
    vi.stubEnv('NO_COLOR', undefined);
    vi.stubEnv('FORCE_COLOR', '1');
    const on = (await run(['show', 'T-1', '--approval'], repo)).out;
    for (const n of NAMES) expect(on).toContain('\u001b[36m## ' + n + '\u001b[39m');
    const onCrit = part(on.split('\n'), 'Acceptance criteria').join('\n');
    expect(onCrit.match(new RegExp(ESC + '\\[33mac-\\d+' + ESC + '\\[39m', 'g'))).toHaveLength(crit.join('\n').match(/\bac-\d+\b/g)?.length ?? -1);
    for (const l of crit.filter((x) => /^- (Given|When|Then|And|But) /.test(x))) {
      const kw = /^- (\w+)/.exec(l)?.[1] ?? '';
      expect(onCrit).toContain('- \u001b[32m' + kw + '\u001b[39m');
    }
    expect(stripVTControlCharacters(on)).toBe(off);
  } finally {
    vi.unstubAllEnvs();
    cleanup(repo);
  }
});

it('risk:parsing approval prints a fenced block in a prose section byte for byte', async () => {
  const fenced = ['```', 'x', '', 'y', '```'];
  const body = PROSE(SCEN).replace('- D-02 two', ['- D-02 two', ...fenced].join('\n'));
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body }) });
  try {
    const { out } = await run(['show', 'T-1', '--approval'], repo);
    expect(out).toContain('\n' + fenced.join('\n') + '\n\n## Corrections');
  } finally {
    cleanup(repo);
  }
});

const APPROACH_T1 = join('accord', 'tickets', 'T-1', 'approach-review.md');

it('risk:complex-branching accord show --approval --short prints the short view with the open approach findings (ST-LN-91 91d-ac-3)', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body: PROSE(SCEN) }) });
  try {
    writeFiles(repo, {
      [APPROACH_T1]: 'Round record: 1\n\n## Round 1 (whole)\n\n1. Must — the option drops the header — fixed\n2. Should — the cache can go stale — open\n\n',
    });
    const { code, out, err } = await run(['show', 'T-1', '--approval', '--short'], repo);
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out.split('\n')).toEqual([
      '## Intent', '', 'Why: a.', 'For whom: b.', '',
      '## Criteria', '', '- ac-1 one', '- ac-2 two', '',
      '## Decisions', '', '- D-01 one', '- D-02 two', '',
      '## Risks', '', '- round 1: 2. Should — the cache can go stale — open', '',
      'Full ticket: accord/tickets/T-1.md', '',
    ]);
    expect(out).not.toContain('the option drops the header');
    expect(out).not.toContain('Secret open question');
  } finally {
    cleanup(repo);
  }
});

it('risk:security accord show --approval --short lists an open data-loss or security finding under Blocking findings (ST-LN-91 D-22)', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body: PROSE(SCEN) }) });
  try {
    // Claimed at the cut-off pin, HEAD back on the running version's pin, so the capped rules are the ticket's.
    writeFiles(repo, { 'accord/config.yml': CONFIG.replace(/accord: "[^"]*"/, 'accord: "' + APPROACH_CAP_FROM + '"') });
    commitMsg(repo, 'claim: T-1');
    const LOSS = '1. Must — the export overwrites the old file — open — risk: data-loss';
    const WITHDRAWN = '2. Must — a token leak — withdrawn — risk: security';
    const OPEN = '1. Should — the cache can go stale — open';
    const DROPPED = '3. Should — a wording the owner dropped — owner: "drop it"';
    const record = ['Round record: 1', '', '## Round 1 (whole)', '', LOSS, WITHDRAWN, DROPPED, '', '## Round 2 (diff)', '', OPEN, ''].join('\n');
    writeFiles(repo, { 'accord/config.yml': CONFIG, [APPROACH_T1]: record, 'notes.txt': 'work after the claim\n' });
    commitMsg(repo, 'rounds');
    const { code, out, err } = await run(['show', 'T-1', '--approval', '--short'], repo);
    expect(err).toBe('');
    expect(code).toBe(0);
    expect(out.split('\n')).toEqual([
      '## Intent', '', 'Why: a.', 'For whom: b.', '',
      '## Criteria', '', '- ac-1 one', '- ac-2 two', '',
      '## Decisions', '', '- D-01 one', '- D-02 two', '',
      '## Risks', '', '- round 2: ' + OPEN, '',
      '## Blocking findings', '', 'accord approve refuses while one is open; the owner may only say no.', '- round 1: ' + LOSS, '',
      'Full ticket: accord/tickets/T-1.md', '',
    ]);
  } finally {
    cleanup(repo);
  }
}, 120_000);

it('risk:data-loss printing the short view leaves the ticket and its approved_hash unchanged (ST-LN-91 91d-ac-3)', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body: PROSE(SCEN) }) });
  try {
    expect((await run(['approve', 'T-1'], repo)).code).toBe(0);
    writeFiles(repo, { [APPROACH_T1]: 'Round record: 1\n\n## Round 1 (whole)\n\n1. Should — the cache can go stale — open\n\n' });
    commitMsg(repo, 'approved');
    const file = join(repo, 'accord', 'tickets', 'T-1.md');
    const hashOf = (): string => approvedHash(loadSnapshot({ files: { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': readFileSync(file, 'utf8') }, tree: [] }).tickets['T-1']);
    const before = { bytes: readFileSync(file), hash: hashOf() };
    expect(before.bytes.toString('utf8')).toContain('approved_hash: "' + before.hash + '"');
    const { code, out } = await run(['show', 'T-1', '--approval', '--short'], repo);
    expect(code).toBe(0);
    expect(out).toContain('- round 1: 1. Should — the cache can go stale — open');
    expect(readFileSync(file).equals(before.bytes)).toBe(true);
    expect(hashOf()).toBe(before.hash);
    expect(gitRun(repo, 'status', '--porcelain')).toBe('');
  } finally {
    cleanup(repo);
  }
});

it('risk:regression accord show --approval prints the full approved sections as before (ST-LN-91 91d-ac-3)', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body: PROSE(SCEN) }) });
  try {
    const ticket = loadSnapshot({ files: { 'accord/config.yml': CONFIG, 'accord/tickets/T-1.md': laneTicket('T-1', { body: PROSE(SCEN) }) }, tree: [] }).tickets['T-1'];
    vi.stubEnv('FORCE_COLOR', undefined);
    vi.stubEnv('NO_COLOR', '1');
    const { code, out } = await run(['show', 'T-1', '--approval'], repo);
    expect(code).toBe(0);
    expect(out).toBe(approvalView(ticket).split('\n').map(clean).join('\n'));
    expect(out).not.toContain('Full ticket:');
    expect(out).not.toContain('## Risks');
  } finally {
    vi.unstubAllEnvs();
    cleanup(repo);
  }
});

it('risk:complex-branching --short alone or with --json is refused (ST-LN-91 91d-ac-3)', async () => {
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body: PROSE(SCEN) }), 'accord/tickets/T-2.md': laneTicket('T-2', { body: PROSE(['Feature: X', '  Scenario: s', '    Given a', '    stray words', '    Then b']) }) });
  try {
    const alone = await run(['show', 'T-1', '--short'], repo);
    expect(alone.code).toBe(2);
    expect(alone.out).toBe('');
    expect(alone.err).toContain('--approval');
    const json = await run(['show', 'T-1', '--approval', '--short', '--json'], repo);
    expect(json.code).toBe(2);
    expect(json.out).toBe('');
    const broken = await run(['show', 'T-2', '--approval', '--short'], repo);
    expect(broken.code).toBe(1);
    expect(broken.out).toBe('');
    expect(broken.err).toContain('load.gherkin-parse');
    expect(broken.err).toContain('accord/tickets/T-2.md has load findings; run accord lint');
  } finally {
    cleanup(repo);
  }
});

it('risk:security unsafe characters in the short view print as spaces (ST-LN-91 91d-ac-3)', async () => {
  const body = PROSE(SCEN).replace('- D-01 one', '- D-01 on\u202ee\u0007x').replace('Why: a.', 'Why: a\u001b[31mb.');
  const repo = makeLaneRepo({ 'accord/tickets/T-1.md': laneTicket('T-1', { body }) });
  try {
    const { code, out } = await run(['show', 'T-1', '--approval', '--short'], repo);
    expect(code).toBe(0);
    expect([...out].filter((ch) => ch !== '\n' && isUnsafe(ch.codePointAt(0) ?? 0))).toEqual([]);
    expect(out).not.toContain('\u202e');
    expect(out.split('\n')).toContain('- D-01 on e x');
    expect(out.split('\n')).toContain('Why: a [31mb.');
  } finally {
    cleanup(repo);
  }
});
