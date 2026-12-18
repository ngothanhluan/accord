// GitHub #549: a backend ticket whose criteria describe a screen that lives in a sibling repository. The ticket changes no UI code, so `ui` stays false; `repos:` declares the sibling `web`.
// ac-4 ("the agent is reported as running") is the screen step that the wording check of the screen-unmarked rule does not catch: it names no word of the list, so only the marker and the `@ui` tag carry it.
import { CONFIG, LANE_BODY, laneTicket } from '../../../../test/helpers/lane.js';

/** The lane CONFIG plus a `repos:` block that declares the sibling repository `web` (no `ui.screenshots`). */
export const ISSUE_549_CONFIG = CONFIG + ['repos:', '  web:', '    remote: https://github.com/acme/web.git', ''].join('\n');

const SCREEN_TAGS = ['ac-2', 'ac-3', 'ac-4'] as const;
const TEST_TAG: Record<(typeof SCREEN_TAGS)[number], string> = { 'ac-2': '@test:notice#leaves-reply', 'ac-3': '@test:notice#no-reply-yet', 'ac-4': '@test:notice#running' };

const fence = (marked: boolean, untagged: readonly string[]): string => {
  const tag = (ac: (typeof SCREEN_TAGS)[number]): string => `@${ac} ${marked && !untagged.includes(ac) ? '@ui' : TEST_TAG[ac]}`;
  return [
    '```gherkin',
    'Feature: Chat notices',
    '',
    '  @ac-1 @test:notice#not-saved',
    '  Scenario: no system notice is saved while the agent works',
    '    Given an agent at work in a chat',
    '    When it sends a progress event',
    '    Then no system notice is stored',
    '',
    `  ${tag('ac-2')}`,
    "  Scenario: the chat leaves only the agent's reply",
    '    Given an agent at work in a chat',
    '    When the agent finishes',
    "    Then the chat leaves only the agent's reply",
    '',
    `  ${tag('ac-3')}`,
    '  Scenario: the chat shows that no reply has arrived yet',
    '    Given an agent at work in a chat',
    '    When no reply has arrived',
    '    Then the chat shows that no reply has arrived yet',
    '',
    `  ${tag('ac-4')}`,
    '  Scenario: the agent is reported as running',
    '    Given an agent at work in a chat',
    '    When it runs',
    '    Then the agent is reported as running while it runs',
    '```',
  ].join('\n');
};

/**
 * The #549 ticket as a file. `marked: true` adds `ui_repo: web` after `ui: false` and tags ac-2 to ac-4 `@ui`; `marked: false` is the ticket as it was written
 * (the same scenarios proved by tests, no marker). `untagged` names screen scenarios that keep their `@test:` tag even on a marked ticket: the ticket is marked,
 * but that scenario forgot `@ui`.
 */
export function issue549(opts: { marked: boolean; untagged?: readonly string[]; id?: string; frontmatter?: string[] }): string {
  const body = LANE_BODY.replace(/```gherkin[\s\S]*?```/, fence(opts.marked, opts.untagged ?? []));
  return laneTicket(opts.id ?? 'T-1', { frontmatter: [...(opts.marked ? ['ui_repo: web'] : []), ...(opts.frontmatter ?? [])], body });
}
