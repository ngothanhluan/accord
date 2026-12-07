// `accord rules write <file>`: the one writer of accord/product/business-rules.md (add, change, retire, reject, not a rule, promote), in the two ways a rule gets corrected. With no ticket the
// lines go on a new branch rules/<YYYYMMDD>-<INITIALS> cut from origin's default branch, as `accord conventions write` does (branch-write.ts), and each new rule takes the ticketless id
// <YYYYMMDD>-<INITIALS>.r<n>; the pull request that carries it is the owner's to merge. The core applies the actions to the text (core's product/write.ts); this file reads the input, the git
// identity and the default branch, and writes the result.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { applyProductActions, BUSINESS_RULES_FILE, initialsOnRefs, parseProductActions, templates } from '@accord-dev/accord-core';
import type { ProductAction, ProductKind } from '@accord-dev/accord-core';
import { gitPeopleOnRefs, gitUserEmail, UsageError } from '../load/fs.js';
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
  candidates: { file: CANDIDATES, empty: '# Candidates\n', directory: 'candidates', committed: 'the candidates are' },
};

export interface ProductWriteOptions {
  /** The ticket the lines belong to; absent for a separate pull request. */
  ticket?: string;
}

/** The initials of the people entry for the git email, from this checkout's people, else from the default branch and the fetched branches; a person with none is refused with the fix. */
function writerInitials(ctx: CommandContext): string {
  const email = gitUserEmail(ctx.root);
  if (email === '') {
    throw new UsageError('git user.email is not set - set it with git config user.email <you@example.com>, then register it under people in accord/config.yml' + NOTHING);
  }
  const people = ctx.snapshot.config?.people;
  const own = people === undefined ? undefined : Object.keys(people).find((k) => k.toLowerCase() === email.toLowerCase());
  let initials: string | undefined = people !== undefined && own !== undefined ? people[own] : undefined;
  if (initials === undefined) {
    const { byRef, defaultRef } = gitPeopleOnRefs(ctx.root);
    const hit = initialsOnRefs(email, byRef, defaultRef);
    if (hit !== undefined && !('conflict' in hit)) initials = hit.initials;
  }
  if (initials === undefined || !/^[A-Z]{2,4}$/.test(initials)) {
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

/** `accord rules write`, `accord glossary write` and `accord candidates write`: one code path, the kind choosing the file. */
export function productWrite(ctx: CommandContext, kind: ProductKind, file: string, cwd: string, options: ProductWriteOptions = {}): number {
  const actions = readActions(kind, file, cwd);
  if (options.ticket !== undefined) throw new UsageError(`--ticket is not available yet${NOTHING}`);

  const plan = PLANS[kind];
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
