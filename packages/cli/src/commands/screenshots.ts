// `accord screenshots <id>` prints the `ui.screenshots` command of accord/config.yml for the ticket's evidence folder, only when `accord trust` allowed exactly that command text,
// the way `accord worktree task merge` prints `regenerate:`. The verify stage runs what this prints and nothing else. The CLI prints the command and never runs it.
// With no `ui.screenshots` it prints `screenshots: none`. A ticket claimed before SCREENSHOTS_TRUST_FROM was verified under the config it read then, so its command is printed with no
// allow; the claim pin decides, never the working-tree pin. The allow is read in this checkout, where the person gave it.
import { claimPinBefore, SCREENSHOTS_TRUST_FROM } from '@accord-dev/accord-core';
import { withClaimPins } from '../load/claim-facts.js';
import { scriptRefusal, shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { requireTicket } from './lane-args.js';

/** The evidence folder of a ticket, which `{dir}` stands for in the command. */
const evidenceDir = (id: string): string => `accord/tickets/${id}/evidence`;

export function screenshots(ctx: CommandContext, id: string): number {
  requireTicket(ctx.snapshot, id);
  const command = ctx.snapshot.config?.ui?.screenshots;
  if (command === undefined) {
    ctx.stdout.write('screenshots: none\n');
    return 0;
  }
  const filled = command.replaceAll('{dir}', evidenceDir(id));
  const claimed = withClaimPins(ctx.root, ctx.snapshot, id);
  const earlier = claimPinBefore(claimed, id, SCREENSHOTS_TRUST_FROM);
  const refusal = earlier ? undefined : scriptRefusal(ctx.root, 'ui.screenshots', command);
  if (refusal !== undefined) {
    ctx.stdout.write(`screenshots refused: ${refusal}\n`);
    return 1;
  }
  ctx.stdout.write(`screenshots: ${shown(filled)}\n`);
  return 0;
}
