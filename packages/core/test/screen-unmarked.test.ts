// GitHub #549: gate.screen-unmarked warns, at gate ready and gate done, when a scenario's outcome says what a user sees but the scenario carries no `@ui` tag (on a marked or an unmarked ticket), and when a ticket
// tags a scenario `@ui` but sets neither `ui: true` nor `ui_repo`. A warning by default; a team raises it with strictness.levels. Real loader, real gate, in-memory files.
import { describe, expect, it } from 'vitest';
import { gateDone, gateReady, lintSnapshot, loadSnapshot } from '../src/index.js';
import { UI_WORDING_FROM } from '../src/round/pin.js';
import type { GateResult, RepoSnapshot } from '../src/index.js';
import { approved } from './helpers/approve.js';
import { discussFor, LANE_BODY, laneTicket } from '../../../test/helpers/lane.js';
import { ISSUE_549_CONFIG, issue549 } from './helpers/issue-549.js';

const RULE = 'gate.screen-unmarked';
const FILE = 'accord/tickets/T-1.md';

interface Opts {
  ticket?: string;
  config?: string;
  claim?: { pin: string } | { error: string } | null;
  slice?: string[];
  mutate?: (snapshot: RepoSnapshot) => void;
}
const build = ({ ticket = issue549({ marked: false }), config = ISSUE_549_CONFIG, claim = { pin: UI_WORDING_FROM }, slice, mutate }: Opts = {}): RepoSnapshot => {
  const files: Record<string, string> = approved({ 'accord/config.yml': config, [FILE]: ticket, 'accord/tickets/T-1/discuss.md': discussFor('T-1') }, 'T-1');
  const snapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
  mutate?.(snapshot);
  return { ...snapshot, ...(claim === null ? {} : { claimPins: { 'T-1': claim } }), ...(slice === undefined ? {} : { doneSlice: { 'T-1': slice } }) };
};
const ready = (o: Opts = {}): GateResult => gateReady(build(o), 'T-1');
const done = (o: Opts = {}): GateResult => gateDone(build(o), 'T-1');
const screen = (r: GateResult) => r.findings.filter((f) => f.rule === RULE);
/** The Markdown line, in the approved ticket file the gate reads (approval adds a frontmatter line), of the first line of `ticket` that holds `needle`. */
const lineOf = (ticket: string, needle: string): number =>
  approved({ 'accord/config.yml': ISSUE_549_CONFIG, [FILE]: ticket }, 'T-1')[FILE].split('\n').findIndex((l) => l.includes(needle)) + 1;
/** The #549 ticket marked `ui_repo: web` with that line removed: every screen scenario tagged `@ui`, neither marker (the D-15 shape). */
const unmarked549 = (): string => {
  const marked = issue549({ marked: true });
  const text = marked.replace('ui_repo: web\n', '');
  expect(text).not.toBe(marked);
  return text;
};
const level = (v: string): string => ISSUE_549_CONFIG + `strictness:\n  levels:\n    ${RULE}: ${v}\n`;

describe('the screen-unmarked warning at gate ready (GitHub #549, UIX-01)', () => {
  it('risk:regression an unmarked #549 ticket gets two warnings, for ac-2 (leaves only) and ac-3 (shows), and none for ac-4 (GitHub #549, UIX-01)', () => {
    const ticket = issue549({ marked: false });
    const f = screen(ready({ ticket }));
    expect(f).toHaveLength(2);
    expect(f.every((x) => x.level === 'warning' && x.file === FILE)).toBe(true);
    const ac2 = lineOf(ticket, 'Scenario: the chat leaves only');
    const ac3 = lineOf(ticket, 'Scenario: the chat shows that');
    const at2 = f.find((x) => x.line === ac2)!;
    const at3 = f.find((x) => x.line === ac3)!;
    expect(at2.reason).toContain('leaves only');
    expect(at2.reason).toContain(JSON.stringify("the chat leaves only the agent's reply"));
    expect(at3.reason).toContain('shows');
    for (const x of f) for (const word of ['@ui', 'ui: true', 'ui_repo']) expect(x.reason, word).toContain(word);
    expect(f.some((x) => x.line === lineOf(ticket, 'Scenario: the agent is reported as running'))).toBe(false);
  });

  it('risk:regression the same ticket with the rule off gives no finding and the same verdict as the default (GitHub #549, UIX-01)', () => {
    const off = ready({ config: level('off') });
    expect(screen(off)).toEqual([]);
    expect(ready().verdict).toBe(off.verdict);
  });

  it('risk:regression a marked #549 ticket with every screen scenario tagged @ui gives no finding (GitHub #549, UIX-01)', () => {
    expect(screen(ready({ ticket: issue549({ marked: true }) }))).toEqual([]);
  });

  it('risk:regression a marked ticket with ac-3 left untagged gets one warning at ac-3 that names @ui and the ui_repo it already sets, and asks for no marker (GitHub #549, UIX-01)', () => {
    const ticket = issue549({ marked: true, untagged: ['ac-3'] });
    const f = screen(ready({ ticket }));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: 'warning', file: FILE, line: lineOf(ticket, 'Scenario: the chat shows that') });
    expect(f[0].reason).toContain('shows');
    expect(f[0].reason).toContain('@ui');
    expect(f[0].reason).toContain('"web"');
    expect(f[0].reason).not.toContain('ui: true');
  });

  it('risk:regression no finding names ac-4, whose outcome holds no screen word (GitHub #549, UIX-01)', () => {
    const ticket = issue549({ marked: false });
    expect(screen(ready({ ticket })).map((x) => x.line)).not.toContain(lineOf(ticket, 'Scenario: the agent is reported as running'));
  });

  it('risk:regression a ticket with every screen scenario tagged @ui but no marker gets one marker warning at the ticket and the first @ui scenario (GitHub #549, UIX-01)', () => {
    const ticket = unmarked549();
    const f = screen(ready({ ticket }));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: 'warning', file: FILE, line: lineOf(ticket, 'Scenario: the chat leaves only') });
    expect(f[0].reason).toContain(JSON.stringify("the chat leaves only the agent's reply"));
    expect(f[0].reason).toContain('3 tagged @ui');
    expect(f[0].reason).toContain('ui_repo: ');
    expect(f[0].reason).toContain('ui: true');
  });
});


const ESC = '\u001b';
const pinCfg = (v: string): string => ISSUE_549_CONFIG.replace(/accord: "[^"]*"/, `accord: "${v}"`);
/** LANE_BODY with only its gherkin fence replaced. */
const withGherkin = (lines: string[]): string => LANE_BODY.replace(/```gherkin[\s\S]*?```/, ['```gherkin', 'Feature: Screens', '', ...lines, '```'].join('\n'));
/** One scenario: `@ac-n` plus `tag`, its name and its steps. A scenario not tagged `@ui` keeps a `@test:` tag. */
const scenario = (n: number, name: string, steps: string[], tag = '@test:screens#case-' + n): string[] => [`  @ac-${n} ${tag}`, `  Scenario: ${name}`, ...steps.map((x) => '    ' + x), ''];
/** The findings of an unmarked lane ticket holding one scenario with these steps. */
const wording = (...steps: string[]): number => screen(ready({ ticket: laneTicket('T-1', { body: withGherkin(scenario(1, 'a case', steps)) }) })).length;

describe('the screen-unmarked warning at gate done, under the team switch and the cut-off (GitHub #549, UIX-01)', () => {
  it('risk:regression gate done gives the same two warnings, and with --slice ac-3 only the ac-3 finding remains (GitHub #549, UIX-01)', () => {
    const ticket = issue549({ marked: false });
    expect(screen(done({ ticket })).map((f) => f.line)).toEqual(screen(ready({ ticket })).map((f) => f.line));
    expect(screen(done({ ticket })).map((f) => f.level)).toEqual(['warning', 'warning']);
    const sliced = screen(done({ ticket, slice: ['ac-3'] }));
    expect(sliced).toHaveLength(1);
    expect(sliced[0].line).toBe(lineOf(ticket, 'Scenario: the chat shows that'));
  });

  it('risk:regression strictness.levels error makes both findings errors and fails gate ready, warning keeps them, and lint reports no config-floor problem for error or off (GitHub #549, UIX-01)', () => {
    const raised = ready({ config: level('error') });
    expect(screen(raised).map((f) => f.level)).toEqual(['error', 'error']);
    expect(raised.verdict).toBe('fail');
    expect(screen(done({ config: level('error') })).map((f) => f.level)).toEqual(['error', 'error']);
    expect(screen(ready({ config: level('warning') })).map((f) => f.level)).toEqual(['warning', 'warning']);
    for (const v of ['off', 'error']) {
      const problems = lintSnapshot(build({ config: level(v) })).findings.filter((f) => f.rule === 'lint.config-floor');
      expect(problems, v).toEqual([]);
    }
  });

  it('risk:regression a claim pin 0.35.0 gives no finding, the working-tree pin decides with no claim fact, and a failed claim read applies the rule (GitHub #549, UIX-01)', () => {
    expect(screen(ready({ claim: { pin: '0.35.0' } }))).toEqual([]);
    expect(screen(ready({ claim: null, config: pinCfg('0.35.0') }))).toEqual([]);
    expect(screen(ready({ claim: null, config: pinCfg(UI_WORDING_FROM) }))).toHaveLength(2);
    expect(screen(ready({ claim: { error: 'git failed' } }))).toHaveLength(2);
  });

  it('risk:regression lanes L and P get the warning; lane S, lane R and no lane line get none, also for a @ui scenario with no marker (GitHub #549, UIX-01)', () => {
    const plain = issue549({ marked: false });
    for (const lane of ['L', 'P']) expect(screen(ready({ ticket: plain.replace('lane: M', 'lane: ' + lane) })), lane).toHaveLength(2);
    const tagged = unmarked549();
    for (const t of [plain, tagged]) {
      for (const lane of ['S', 'R']) expect(screen(ready({ ticket: t.replace('lane: M', 'lane: ' + lane) })), lane).toEqual([]);
      expect(screen(ready({ ticket: t.replace('lane: M\n', '') })), 'no lane').toEqual([]);
    }
  });

  it('risk:regression on an unmarked ticket a @ui screen scenario beside an untagged one gives the marker finding at the @ui scenario and the wording finding at the untagged one (GitHub #549, UIX-01)', () => {
    const ticket = issue549({ marked: false }).replace('@ac-2 @test:notice#leaves-reply', '@ac-2 @ui');
    const f = screen(ready({ ticket }));
    expect(f).toHaveLength(2);
    const marker = f.find((x) => x.line === lineOf(ticket, 'Scenario: the chat leaves only'))!;
    const wordingFinding = f.find((x) => x.line === lineOf(ticket, 'Scenario: the chat shows that'))!;
    expect(marker.reason).toContain('ui_repo: ');
    expect(marker.reason).toContain('ui: true');
    expect(marker.reason).toContain('1 tagged @ui');
    expect(wordingFinding.reason).toContain('carries no @ui tag');
  });

  it('risk:regression the marker case is one finding at gate done, an error under strictness error, gone under off or a 0.35.0 claim, and gone when the slice holds no @ui scenario (GitHub #549, UIX-01)', () => {
    const ticket = unmarked549();
    const line = lineOf(ticket, 'Scenario: the chat leaves only');
    expect(screen(done({ ticket })).map((f) => [f.level, f.line])).toEqual([['warning', line]]);
    const raised = ready({ ticket, config: level('error') });
    expect(screen(raised).map((f) => f.level)).toEqual(['error']);
    expect(raised.verdict).toBe('fail');
    expect(screen(done({ ticket, config: level('error') })).map((f) => f.level)).toEqual(['error']);
    expect(screen(ready({ ticket, config: level('off') }))).toEqual([]);
    expect(screen(ready({ ticket, claim: { pin: '0.35.0' } }))).toEqual([]);
    expect(screen(done({ ticket, claim: { pin: '0.35.0' } }))).toEqual([]);
    expect(screen(done({ ticket, slice: ['ac-1'] }))).toEqual([]);
    expect(screen(done({ ticket, slice: ['ac-3'] }))).toHaveLength(1);
  });

  it('risk:regression the marker case is silent when ui: true or ui_repo is set, and when the ticket has no @ui scenario and no screen word (GitHub #549, UIX-01)', () => {
    expect(screen(ready({ ticket: unmarked549().replace('ui: false', 'ui: true') }))).toEqual([]);
    expect(screen(ready({ ticket: issue549({ marked: true }) }))).toEqual([]);
    expect(screen(ready({ ticket: laneTicket('T-1') }))).toEqual([]);
  });

  it('risk:regression a marked ticket (ui: true, or ui_repo web) with an untagged screen scenario gets one finding naming @ui and the marker it sets; tagged or with no screen word it gets none (GitHub #549, UIX-01)', () => {
    const untagged = withGherkin(scenario(1, 'rows', ['Given rows', 'When it loads', 'Then the list shows three rows']));
    const tagged = withGherkin(scenario(1, 'rows', ['Given rows', 'When it loads', 'Then the list shows three rows'], '@ui'));
    const cases: { name: string; make: (body: string) => string; set: string }[] = [
      { name: 'ui: true', make: (body) => laneTicket('T-1', { body }).replace('ui: false', 'ui: true'), set: 'ui: true' },
      { name: 'ui_repo', make: (body) => laneTicket('T-1', { body, frontmatter: ['ui_repo: web'] }), set: 'ui_repo: "web"' },
    ];
    for (const c of cases) {
      const f = screen(ready({ ticket: c.make(untagged) }));
      expect(f, c.name).toHaveLength(1);
      expect(f[0].reason, c.name).toContain('@ui');
      expect(f[0].reason, c.name).toContain(c.set);
      expect(screen(ready({ ticket: c.make(tagged) })), c.name).toEqual([]);
      expect(screen(ready({ ticket: c.make(LANE_BODY) })), c.name).toEqual([]);
    }
  });

  it('risk:security a ui_repo value holding an ESC character is printed escaped in the marked-ticket reason (GitHub #549, UIX-01)', () => {
    const hostile = 'we' + ESC + '[31mb';
    const f = screen(ready({ ticket: issue549({ marked: true, untagged: ['ac-3'] }), mutate: (snapshot) => void (snapshot.tickets['T-1'].frontmatter!.ui_repo = hostile) }));
    expect(f).toHaveLength(1);
    expect(f[0].reason).not.toContain(ESC);
    expect(f[0].reason).toContain('\\u001b');
  });

  it('risk:parsing a word counts only between non-letters: showcase, disappears, displayer and an accented letter before shows do not match; Shows, appears. and two spaces in leaves only do (GitHub #549, UIX-01)', () => {
    for (const step of ['Then the showcase opens', 'Then the error disappears', 'Then the displayer is set', 'Then the éshows field is set']) expect(wording(step), step).toBe(0);
    for (const step of ['Then the list Shows three rows', 'Then the badge appears.', 'Then the chat leaves  only the reply']) expect(wording(step), step).toBe(1);
  });

  it('risk:parsing no scenario, no Then step, words in Given, When, Background, the Examples step and quotes or backticks give no finding (GitHub #549, UIX-01)', () => {
    expect(screen(ready({ ticket: laneTicket('T-1', { body: withGherkin([]) }) }))).toEqual([]);
    expect(wording('Given the page shows a list', 'When it appears')).toBe(0);
    const background = withGherkin(['  Background:', '    Given the dashboard shows totals', '', ...scenario(1, 'totals', ['When it loads', 'Then a total is stored'])]);
    expect(screen(ready({ ticket: laneTicket('T-1', { body: background }) }))).toEqual([]);
    const outline = withGherkin([
      '  @ac-1 @test:screens#outline',
      '  Scenario Outline: totals',
      '    Given a row',
      '    Then a total is stored',
      '',
      '    Examples:',
      '      | note |',
      '      | shows |',
      '',
    ]);
    expect(screen(ready({ ticket: laneTicket('T-1', { body: outline }) }))).toEqual([]);
    expect(wording('Then the body is "shows"')).toBe(0);
    expect(wording('Then the log holds `displayed`')).toBe(0);
  });

  it('risk:parsing an And after Then is an outcome step and an And after When is not, the first word in step order is named, and findings come in ticket order (GitHub #549, UIX-01)', () => {
    expect(wording('Then a row is stored', 'And the list shows it')).toBe(1);
    expect(wording('Then a row is stored', 'When the page reloads', 'And the list shows it')).toBe(0);
    const ticket = laneTicket('T-1', {
      body: withGherkin([
        ...scenario(1, 'first', ['Then the badge appears', 'And the list shows it']),
        ...scenario(2, 'second', ['Then the panel is displayed']),
        ...scenario(3, 'third', ['Then a row is stored', 'But the chat leaves only the reply']),
      ]),
    });
    const f = screen(ready({ ticket }));
    expect(f).toHaveLength(3);
    expect(f.map((x) => x.line)).toEqual([...f.map((x) => x.line)].sort((a, b) => (a ?? 0) - (b ?? 0)));
    expect(f[0].reason).toContain('"first"');
    expect(f[0].reason).toContain('"appears"');
    expect(f[0].reason).not.toContain('"shows"');
    expect(f[1].reason).toContain('"second"');
    expect(f[2].reason).toContain('"third"');
    expect(f[2].reason).toContain('"leaves only"');
  });

  it('risk:security a step holding an ESC character gives a reason with no ESC and no step text, and a scenario name holding an ESC is printed escaped in the wording and the marker reason (GitHub #549, UIX-01)', () => {
    const step = `Then the list shows ${ESC}[31msecret${ESC}[0m rows`;
    const f = screen(ready({ ticket: laneTicket('T-1', { body: withGherkin(scenario(1, 'a case', [step])) }) }));
    expect(f).toHaveLength(1);
    expect(f[0].reason).not.toContain(ESC);
    expect(f[0].reason).not.toContain('secret');

    const named = laneTicket('T-1', { body: withGherkin([...scenario(1, `bad ${ESC}[31mname`, ['Then the list shows rows']), ...scenario(2, `tagged ${ESC}[32mname`, ['Then a row is stored'], '@ui')]) });
    const both = screen(ready({ ticket: named }));
    expect(both).toHaveLength(2);
    for (const x of both) {
      expect(x.reason).not.toContain(ESC);
      expect(x.reason).toContain('\\u001b');
    }
  });
});

it('ac-1 data in an outcome step raises no screen warning at ready or done while plain prose still does', () => {
  const scenarios = [
    scenario(1, 'identifier display_name', ['Then the response holds display_name']),
    scenario(2, 'identifier show_archived', ['Then the filter show_archived is off']),
    scenario(3, 'dotted identifier', ['Then the field user.display is set']),
    scenario(4, 'quoted value', ['Then the reply is "shown"']),
    scenario(5, 'doc string', ['Then the body is', '  """', '  the list shows rows', '  """']),
    scenario(6, 'data table', ['Then the rows are', '  | state |', '  | shown |']),
    [
      '  @ac-7 @test:screens#case-7',
      '  Scenario Outline: placeholder',
      '    Given a record',
      '    Then the field <display> is set',
      '',
      '    Examples:',
      '      | display |',
      '      | name |',
      '',
    ],
    scenario(8, 'plain prose', ['Then the list shows three rows']),
  ];
  const ticket = laneTicket('T-1', { body: withGherkin(scenarios.flat()) });
  const line = lineOf(ticket, 'Scenario: plain prose');
  expect(line, 'the plain scenario is in the ticket').toBeGreaterThan(0);
  for (const [name, r] of [['ready', ready({ ticket })], ['done', done({ ticket })]] as const) {
    expect(screen(r).map((f) => f.line), name).toEqual([line]);
  }
});

/** The findings of an unmarked lane ticket holding the given gherkin lines, opened with a four-backtick fence so a three-backtick doc string fits inside. */
const wordingFenced = (lines: string[]): number => {
  const body = LANE_BODY.replace(/```gherkin[\s\S]*?```/, ['````gherkin', 'Feature: Screens', '', ...lines, '````'].join('\n'));
  return screen(ready({ ticket: laneTicket('T-1', { body }) })).length;
};
/** One outline scenario: the given steps, then an Examples table. */
const outline = (steps: string[]): string[] => [
  '  @ac-1 @test:screens#case-1',
  '  Scenario Outline: a case',
  ...steps.map((x) => '    ' + x),
  '',
  '    Examples:',
  '      | field |',
  '      | name  |',
  '',
];

it('risk:parsing doc strings table rows identifiers and outline parameters are values while hyphens slashes single quotes and a final dot stay prose', () => {
  const docStrings: string[][] = [
    ['Then the body is', '  """', '  the list shows rows', '  """'],
    ['Then the body is', '  """json', '  {"label": "shown"}', '  """'],
    ['Then the body is', '  """', '  say "hi" and it shows', '  """'],
    ['Then the body is', '  """', '  first line', '  the list shows rows', '  and it appears', '  """'],
    ['Then the body is', '  """', '  the list shows a |', '  """'],
    ['Then the body is', '  """', '  """'],
  ];
  for (const steps of docStrings) expect(wording(...steps), steps.join(' / ')).toBe(0);
  const backtickDoc = ['Then the body is', '  ```', '  the list shows rows', '  ```'];
  expect(wordingFenced(scenario(1, 'a case', backtickDoc)), 'three-backtick delimiter').toBe(0);
  const tripleInside = ['Then the body is', '  ```', '  a """ list shows rows', '  ```'];
  expect(wordingFenced(scenario(1, 'a case', tripleInside)), 'content holding three quotes').toBe(0);

  const tables: string[][] = [
    ['Then the rows are', '  | state |', '  | shown |'],
    ['Then the rows are', '  | state | note |', '  | a | displayed |', '  | b | appears |'],
    ['Then the rows are', '  | shown | note |', '  | a | b |'],
    ['Then the rows are', '  | state | note |', '  | shown | |'],
    ['Then the rows are', '  | state |', '  | a\\|shows |'],
  ];
  for (const steps of tables) expect(wording(...steps), steps.join(' / ')).toBe(0);

  for (const id of ['display_name', 'show_archived', 'is_shown', '_displayed', 'user.display', 'display.name', 'item2.shows', 'shows.2', 'display2', 'show2fa', 'show2', '2display']) {
    expect(wording(`Then the field ${id} is set`), id).toBe(0);
  }

  for (const steps of [['Then the field <display> is set'], ['Then the value <shown value> is kept']]) {
    expect(screen(ready({ ticket: laneTicket('T-1', { body: withGherkin(outline(steps)) }) })), steps[0]).toEqual([]);
  }
  expect(screen(ready({ ticket: laneTicket('T-1', { body: withGherkin(outline(['Then the <field> is shown'])) }) }))).toHaveLength(1);

  for (const step of ['Then the list has show-more', 'Then the list has show/hide', "Then the list holds 'shows'", 'Then the badge appears.', 'Then the list Shows rows', 'Then the list shows a | b']) {
    expect(wording(step), step).toBe(1);
  }
});

it('risk:parsing comparison signs in prose do not hide a screen word while name-shaped outline parameters are still values', () => {
  const swallowed = ['Then items with qty <10 appear in red, those with qty >= 10 do not', 'Then rows with qty <10 are shown, others >= 10 are hidden'];
  for (const step of swallowed) expect(wording(step), step).toBe(1);
  for (const step of ['Then the field <display> is set', 'Then the value <shown value> is kept', 'Then the field <_display2> is set']) {
    expect(screen(ready({ ticket: laneTicket('T-1', { body: withGherkin(outline([step])) }) })), step).toEqual([]);
  }
});
