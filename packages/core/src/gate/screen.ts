// GitHub #549: a ticket whose criteria describe a screen can pass verify on tests alone, because the evidence rule judges only the `@ui` blocks of a ticket that sets `ui: true` or `ui_repo`.
// This check names a screen that is not fully marked, in two cases. First, a scenario whose outcome says in prose what a user sees (a value in a step, such as a doc string, a table row, a quoted span or an identifier, does not count) but carries no `@ui` tag, on a marked or an unmarked ticket alike: on a
// marked ticket that scenario is the one the evidence rule cannot see. Second, a `@ui` scenario on a ticket that sets neither marker, whose evidence the evidence rule skips. It reads the ticket only.
import type { RepoSnapshot } from '../model/snapshot.js';
import { claimPinBefore, UI_WORDING_FROM } from '../round/pin.js';
import { inSlice, stageLaneTicket } from './done.js';
import type { GateRule } from './rules.js';

const ticketFile = (id: string) => 'accord/tickets/' + id + '.md';

// Words that say what a user sees. English only, which favours precision; a word counts only between non-letters, so `showcase`, `disappears` and `displayer` do not match. A word that touches an underscore
// or a digit, or is joined by a dot to a letter or a digit, is part of an identifier such as `display_name`, `display2` or `user.display`, so it does not count; a hyphen, a slash and single quotes stay prose.
const SCREEN_WORDS =
  /(?<![\p{L}\p{N}_])(?<![\p{L}\p{N}]\.)(show(?:s|n|ing)?|display(?:s|ed|ing)?|appear(?:s|ed|ing)?|leaves\s+only)(?![\p{L}\p{N}_])(?!\.[\p{L}\p{N}])/iu;
// Text inside double quotes or backticks is a value, not a claim about the screen; so is an outline parameter such as `<display>`, a name-shaped span only, so a comparison such as `qty <10 appear >= 10` stays prose.
const QUOTED = /"[^"]*"|`[^`]*`|<[\p{L}_][\p{L}\p{N}_ ]*>/gu;

/**
 * The prose of a flattened outcome step. A step that ends in `"""` carries a doc string, which is a value from its first `"""` on; one that ends in ` |` carries a data table, a value from its first `|` on.
 * The quoted spans, backtick spans and outline parameters of what is left are values too.
 */
const prose = (step: string): string => {
  let text = step;
  if (text.endsWith('"""')) text = text.slice(0, text.indexOf('"""'));
  else if (text.endsWith(' |')) text = text.slice(0, text.indexOf('|'));
  return text.replace(QUOTED, ' ');
};

/** The outcome steps of a scenario: the first `Then` step and each `And`, `But` or `*` step after it, until a `Given` or `When` step. The `Examples:` pseudo-step of an outline is never one. */
const outcomeSteps = (steps: readonly string[]): string[] => {
  const kept: string[] = [];
  let outcome = false;
  for (const step of steps) {
    if (step.startsWith('Examples:')) continue;
    if (step.startsWith('Then ')) outcome = true;
    else if (!(outcome && (step.startsWith('And ') || step.startsWith('But ') || step.startsWith('* ')))) outcome = false;
    if (outcome) kept.push(step);
  }
  return kept;
};

/** The first screen word in the outcome steps of a scenario, lower-cased with whitespace collapsed; undefined when there is none. */
const screenWord = (steps: readonly string[]): string | undefined => {
  for (const step of outcomeSteps(steps)) {
    const m = SCREEN_WORDS.exec(prose(step));
    if (m !== null) return m[1].toLowerCase().replace(/\s+/g, ' ');
  }
  return undefined;
};

/**
 * GitHub #549: on a lane M, L or P ticket claimed at UI_WORDING_FROM or later, a warning for each scenario not tagged `@ui` whose outcome says what a user sees, and one warning for the ticket when it tags
 * a scenario `@ui` and sets neither `ui: true` nor `ui_repo`. A marker never ends the check: a marked ticket's untagged screen scenario is the case the evidence rule cannot see. The reasons hold a scenario
 * name and a word of a fixed list, never step text. At gate done with `--slice`, only the scenarios of the slice are judged.
 */
export const screenUnmarked: GateRule['check'] = (snapshot: RepoSnapshot, id) => {
  const ticket = stageLaneTicket(snapshot, id);
  if (ticket === undefined || claimPinBefore(snapshot, id, UI_WORDING_FROM)) return [];
  const fm = ticket.frontmatter;
  const uiRepo = typeof fm?.ui_repo === 'string' ? fm.ui_repo : undefined;
  const judged = ticket.scenarios.filter((s) => inSlice(snapshot, id, s.acTag));
  const drafts: { file: string; line: number; reason: string }[] = [];

  if (fm?.ui !== true && uiRepo === undefined) {
    const tagged = judged.filter((s) => s.tags.includes('@ui'));
    if (tagged.length > 0) {
      drafts.push({
        file: ticketFile(id),
        line: tagged[0].line,
        reason: `scenario ${JSON.stringify(tagged[0].name)} is tagged @ui (${tagged.length} tagged @ui in all), but the ticket sets neither ui: true nor ui_repo, so verify takes no screen evidence for its @ui scenarios: set ui_repo: <a repos: name> for a screen in another repository, or ui: true for a screen in this repository (GitHub #549)`,
      });
    }
  }

  const markers = [...(fm?.ui === true ? ['ui: true'] : []), ...(uiRepo === undefined ? [] : ['ui_repo: ' + JSON.stringify(uiRepo)])];
  for (const s of judged) {
    if (s.tags.includes('@ui')) continue;
    const word = screenWord(s.steps);
    if (word === undefined) continue;
    const fix =
      markers.length === 0
        ? 'the ticket names no screen: tag the scenario @ui and drop its @test: tag, and set ui: true for a screen in this repository or ui_repo: <a repos: name> for a screen in another repository'
        : `tag the scenario @ui and drop its @test: tag so verify takes its evidence; the ticket already sets ${markers.join(' and ')}`;
    drafts.push({ file: ticketFile(id), line: s.line, reason: `scenario ${JSON.stringify(s.name)} says what a user sees (${JSON.stringify(word)}) but carries no @ui tag: ${fix} (GitHub #549)` });
  }
  return drafts;
};
