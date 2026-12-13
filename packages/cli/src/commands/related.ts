// ST-LN-22 D-09 `accord related <id>`: the Vetoes and Decisions of the tickets related to <id>, then the Rejected lines of
// accord/product/conventions.md (ST-LN-84 D-10), for the scout at intent and the critic at approach. The skills paste what this prints into the dispatch, so no agent is told to open other tickets' files.
// Phase 8.5 D-15, D-20, D-30, R-2: `--for <scout|planner|critic|judge>` writes the file that agent is given, built by core's `productBlocks` from what this command reads: the ruleset, the
// related tickets, the Rejected lines, the epic block of a story and, by role, the conventions (the planner's: the working copy; the judge's: the default branch's, D-05) and, for the judge, the
// branch's own change to them (`productChange`, the one git diff the review package uses too). `--out <file>` writes it into the report folder. This command spawns nothing itself.
// A ticket claimed at or after PRODUCT_RULES_FROM is also given the glossary and the business rules by the planner, scout, critic and judge files and by the bare text, the scout the glossary alone; the Rejected lines of business-rules.md join those of conventions.md,
// and the judge's change block covers the glossary and the business rules as well, with the rules the ticket adds named.
import { BUSINESS_RULES_FILE, claimPinBefore, CONVENTIONS_FILE, deliveredLines, deliveredRules, epicBlock, GLOSSARY_FILE, PRODUCT_RULES_FROM, productBlocks, relatedParts, relatedText, requestWords, ticketRequest } from '@accord-dev/accord-core';
import { archiveMatches, withArchivedTickets } from '../load/archive-facts.js';
import { withClaimPins } from '../load/claim-facts.js';
import { defaultRefOf, UsageError } from '../load/fs.js';
import { cliRuleset, productChange, readProductText, resolveCommit } from '../load/product.js';
import { DELIVERED_FILE, writeAgentFile, writeDeliveredFile } from '../load/report.js';
import type { CommandContext } from '../run.js';
import { epicSnapshot } from './anchor.js';
import { requireTicketOrArchived } from './lane-args.js';
import { withDefaultBranch } from './ticket-shared.js';

/** The agents `--for` writes a file for (D-20, R-2). */
export const RELATED_ROLES = ['scout', 'planner', 'critic', 'judge'] as const;
export type RelatedRole = (typeof RELATED_ROLES)[number];

export function related(ctx: CommandContext, id: string, options: { for?: string; out?: string } = {}): number {
  const role = RELATED_ROLES.find((r) => r === options.for);
  if (options.for !== undefined && role === undefined) throw new UsageError(`--for takes one of ${RELATED_ROLES.join(', ')}`);
  if (role === undefined && options.out !== undefined) throw new UsageError(`--out goes with --for <${RELATED_ROLES.join('|')}>: it writes the file that agent is given`);
  // A finished ticket moved to accord/archive/ is accepted by id as well.
  const found = requireTicketOrArchived(ctx, id);
  // The default branch's tickets count as well as the working tree's (a finished ticket may not be in a clone's checkout yet); the
  // whole ref is read, not only the ids the working tree holds, so a similar ticket that exists only there is found.
  const base = ctx.snapshot.defaultRef === undefined ? withDefaultBranch(ctx) : ctx.snapshot;
  // The archived tickets that share a word with this ticket's title and Intent are found with one search and only those files are read, so their Vetoes and Decisions still reach the scout and the critic;
  // an archived ticket named by id is mounted too, as the ticket the suggestions start from.
  const asked = found.archived ? [id] : [];
  const hits = archiveMatches(ctx.root, requestWords(ticketRequest(found.ticket)));
  const view = withArchivedTickets(base, ctx.root, [...new Set([...asked, ...hits])]);
  // A ticket claimed at or after PRODUCT_RULES_FROM is given the glossary, the business rules and the Rejected lines of both files; an older claim keeps the text it always had. The claim pin decides, never the working-tree pin.
  const withRules = !claimPinBefore(withClaimPins(ctx.root, ctx.snapshot, id), id, PRODUCT_RULES_FROM);
  if (role === undefined) {
    // ST-LN-84 D-10: the team's recorded refusals, read as `accord brief` reads them (a BOM or CRLF reaches core as written); Phase 8.5 D-08: a link is no longer followed, and each line is checked.
    const working = { from: 'working' } as const;
    const product = withRules ? { glossary: readProductText(ctx.root, working, GLOSSARY_FILE), rules: readProductText(ctx.root, working, BUSINESS_RULES_FILE) } : {};
    ctx.stdout.write(relatedText(view, id, readProductText(ctx.root, working), product) ?? '');
    return 0;
  }
  // D-05, D-06 and Discretion (b): the planner writes against its own working copy; the scout, critic and judge read the default branch's, so a refusal or rule a branch added is not theirs yet.
  // The default ref is read once and shared by the conventions read and the judge's change.
  const def = role === 'planner' ? undefined : defaultRefOf(ctx.root);
  // The copy a role reads: the planner's is the working copy, every other role's the default branch's.
  const copy = (file: string) => (role === 'planner' ? readProductText(ctx.root, { from: 'working' }, file) : readProductText(ctx.root, { from: 'default', ref: def }, file));
  const rules = withRules ? copy(BUSINESS_RULES_FILE) : undefined;
  const blocks = productBlocks(
    role,
    {
      ruleset: cliRuleset(),
      // R-12 (D-32): the related tickets and the epic block are ticket text, delivered as the ticket gates leave them; no line check is added to them.
      related: role === 'judge' ? undefined : relatedParts(view, id),
      epic: epicBlock(epicSnapshot(found.archived ? { ...ctx, snapshot: found.snapshot } : ctx, id), id),
      conventions: copy(CONVENTIONS_FILE),
      ...(withRules ? { glossary: copy(GLOSSARY_FILE), rules } : {}),
      // D-30: the judge's `## Product files changed` is the same loader call, with the same arguments, as the review package's
      changed: role === 'judge' ? productChange(ctx.root, def, 'HEAD', withRules ? [CONVENTIONS_FILE, GLOSSARY_FILE, BUSINESS_RULES_FILE] : CONVENTIONS_FILE) : undefined,
    },
    { layout: withRules ? 'rules' : 'shared' },
  );
  const text = blocks.join('\n\n') + '\n';
  ctx.stdout.write(options.out === undefined ? text : 'file: ' + writeAgentFile(ctx.root, id, options.out, text) + '\n');
  // The critic's rule index is what a plan or approach round may rest a finding on: the rules it was given and the commit it was built at go to the files `accord record round --plan` and `--approach` copy from.
  // The file is written for both records, because the same call serves either stage and each round checks the head it is recorded at.
  const built = role === 'critic' && options.out !== undefined && withRules ? resolveCommit(ctx.root, 'HEAD') : undefined;
  if (built !== undefined) {
    const delivered = deliveredRules(rules);
    for (const name of [DELIVERED_FILE.plan, DELIVERED_FILE.approach]) writeDeliveredFile(ctx.root, id, name, built, deliveredLines(delivered.index));
  }
  return 0;
}
