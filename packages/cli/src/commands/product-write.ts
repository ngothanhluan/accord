// `accord rules write <file>`: the one writer of accord/product/business-rules.md (add, change, retire, reject, not a rule, promote), in the two ways a rule gets corrected. With no ticket the
// lines go on a new branch rules/<YYYYMMDD>-<INITIALS> cut from origin's default branch, as `accord conventions write` does (branch-write.ts), and each new rule takes the ticketless id
// <YYYYMMDD>-<INITIALS>.r<n>; the pull request that carries it is the owner's to merge. The core applies the actions to the text (core's product/write.ts); this file reads the input, the git
// identity and the default branch, and writes the result.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { applyProductActions, BUSINESS_RULES_FILE, initialsOnRefs, parseProductActions, templates } from '@accord-dev/accord-core';
import type { ProductAction, ProductKind } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';
import { gitDefaultRef, gitFilesAt, gitPeopleOnRefs, gitUserEmail, UsageError } from '../load/fs.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { NOTHING, writeOnNewBranch } from './branch-write.js';
import { utcDate } from './queue.js';

const CANDIDATES = 'accord/product/candidates.md';

interface Plan {
  file: string;
  /** The text of a file that the default branch does not have yet. */
  empty: string;
  directory: string;
  committed: string;
}

const PLANS: Readonly<Record<ProductKind, Plan>> = {
  rules: { file: BUSINESS_RULES_FILE, empty: templates['business-rules.md'], directory: 'rules', committed: 'the rules are' },
  glossary: { file: 'accord/product/glossary.md', empty: templates['glossary.md'], directory: 'glossary', committed: 'the glossary entries are' },
  candidates: { file: CANDIDATES, empty: templates['candidates.md'], directory: 'candidates', committed: 'the candidates are' },
};

export interface ProductWriteOptions {
  /** The ticket the lines belong to; absent for a separate pull request. */
  ticket?: string;
}

/**
 * The git email of this checkout and the initials of its people entry, from `people` of the config the caller holds, else from the default branch and the fetched branches (as
 * `accord new ticket` finds them). `initials` is undefined when there is none, or when the entry is not 2 to 4 capital letters; `email` is empty when git has none set.
 */
export function initialsOfWriter(root: string, people: Readonly<Record<string, string>> | undefined): { email: string; initials?: string } {
  const email = gitUserEmail(root);
  if (email === '') return { email };
  const own = people === undefined ? undefined : Object.keys(people).find((k) => k.toLowerCase() === email.toLowerCase());
  let initials: string | undefined = people !== undefined && own !== undefined ? people[own] : undefined;
  if (initials === undefined) {
    const { byRef, defaultRef } = gitPeopleOnRefs(root);
    const hit = initialsOnRefs(email, byRef, defaultRef);
    if (hit !== undefined && !('conflict' in hit)) initials = hit.initials;
  }
  return initials !== undefined && /^[A-Z]{2,4}$/.test(initials) ? { email, initials } : { email };
}

/** The initials of the people entry for the git email, from this checkout's people; a person with none is refused with the fix. */
function writerInitials(ctx: CommandContext): string {
  const { email, initials } = initialsOfWriter(ctx.root, ctx.snapshot.config?.people);
  if (email === '') {
    throw new UsageError('git user.email is not set - set it with git config user.email <you@example.com>, then register it under people in accord/config.yml' + NOTHING);
  }
  if (initials === undefined) {
    throw new UsageError(
      `${shown(email)} has no people entry, so a rule with no ticket has no id to be written under - fix: add "${shown(email)}": <INITIALS> (2 to 4 capital letters) under people in accord/config.yml, then try again${NOTHING}`,
    );
  }
  return initials;
}

/** The actions of the input file, or a refusal naming the line of that file. */
function readActions(kind: ProductKind, file: string, cwd: string): ProductAction[] {
  let text: string;
  try {
    text = readFileSync(resolve(cwd, file), 'utf8');
  } catch {
    throw new UsageError(`cannot read ${shown(file)} - fix: write the actions to a file outside the repository and give accord ${kind} write its path${NOTHING}`);
  }
  const parsed = parseProductActions(kind, text);
  if (!parsed.ok) throw new UsageError(`line ${parsed.line} of ${shown(file)} ${shown(parsed.reason)}${NOTHING}`);
  if (parsed.actions.length === 0) throw new UsageError(`${shown(file)} holds no action - fix: write one action per line, such as add: <domain>: <rule text>${NOTHING}`);
  return parsed.actions;
}

/**
 * The in-ticket mode: the actions are applied to this checkout's own file and nothing is committed, so the calling skill commits the file with the ticket's records. The ticket must be one
 * of this checkout that is approved. New rule ids are `<ticket>.r<n>`, above the highest n that the working copy and the default branch hold; a refused action writes nothing of the run.
 */
function writeInTicket(ctx: CommandContext, kind: ProductKind, plan: Plan, file: string, actions: ProductAction[], ticket: string): number {
  if (actions.some((a) => a.type === 'promote')) {
    throw new UsageError(`promote is a separate pull request - fix: run accord rules write without --ticket, where origin has accord/product/candidates.md${NOTHING}`);
  }
  const known = Object.hasOwn(ctx.snapshot.tickets, ticket) ? ctx.snapshot.tickets[ticket] : undefined;
  if (known === undefined) {
    throw new UsageError(`--ticket names ${shown(ticket)}, which is no ticket of this checkout - fix: pass the id of the ticket you are working, or run without --ticket for a separate pull request${NOTHING}`);
  }
  if (known.frontmatter?.approved_hash === undefined) {
    throw new UsageError(`ticket ${shown(ticket)} is not approved - fix: product lines are written into a ticket that accord approve has recorded the owner's yes for${NOTHING}`);
  }
  const path = join(ctx.root, ...plan.file.split('/'));
  // every component of the path, the folder as well as the file: lstat of the file alone follows a linked folder, and a dangling linked file reads as absent
  assertNoLink(ctx.root, plan.file);
  const current = existsSync(path) ? readFileSync(path, 'utf8') : plan.empty;
  const ref = gitDefaultRef(ctx.root);
  const onDefault = ref === undefined ? undefined : gitFilesAt(ctx.root, ref, [plan.file])[plan.file];
  const result = applyProductActions(kind, current, actions, { ticket }, onDefault === undefined ? {} : { alsoSeen: [onDefault] });
  if (!result.ok) throw new UsageError(`line ${result.line} of ${shown(file)} ${shown(result.reason)}${NOTHING}`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, result.text);
  for (const w of result.written) ctx.stdout.write(`wrote: ${plan.file}:${w.line}: ${shown(w.text)}
`);
  return 0;
}

/** `accord rules write`, `accord glossary write` and `accord candidates write`: one code path, the kind choosing the file. */
export function productWrite(ctx: CommandContext, kind: ProductKind, file: string, cwd: string, options: ProductWriteOptions = {}): number {
  const actions = readActions(kind, file, cwd);
  const plan = PLANS[kind];
  if (options.ticket !== undefined) return writeInTicket(ctx, kind, plan, file, actions, options.ticket);
  const who = `${utcDate().replaceAll('-', '')}-${writerInitials(ctx)}`;
  const branch = `${plan.directory}/${who}`;
  const promoting = actions.some((a) => a.type === 'promote');
  let wrote = '';
  return writeOnNewBranch(ctx, {
    command: `${kind} write`,
    kind: 'product',
    id: branch,
    branch,
    folder: 'accord-product-',
    committed: plan.committed,
    paths: promoting ? [plan.file, CANDIDATES] : [plan.file],
    files: (onDefault) => {
      const result = applyProductActions(kind, onDefault[plan.file] ?? plan.empty, actions, { ticketless: who }, promoting ? { candidates: onDefault[CANDIDATES] } : {});
      if (!result.ok) throw new UsageError(`line ${result.line} of ${shown(file)} ${shown(result.reason)}${NOTHING}`);
      wrote = result.written.map((w) => `wrote: ${plan.file}:${w.line}: ${shown(w.text)}\n`).join('');
      return { [plan.file]: result.text, ...(result.candidates === undefined ? {} : { [CANDIDATES]: result.candidates }) };
    },
    afterPush: () => wrote,
  });
}

export const rulesWrite = (ctx: CommandContext, file: string, cwd: string, options: ProductWriteOptions = {}): number => productWrite(ctx, 'rules', file, cwd, options);
export const glossaryWrite = (ctx: CommandContext, file: string, cwd: string, options: ProductWriteOptions = {}): number => productWrite(ctx, 'glossary', file, cwd, options);
export const candidatesWrite = (ctx: CommandContext, file: string, cwd: string, options: ProductWriteOptions = {}): number => productWrite(ctx, 'candidates', file, cwd, options);
