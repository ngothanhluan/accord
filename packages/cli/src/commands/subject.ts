// ST-LN-50 D-06 `accord subject <name> <id> [tail...]`: print the subject accord writes for one kind of commit, rendered from the team's template
// (`commits.subjects.<name>`, else today's text), so a skill never carries a literal subject. A tail (a round count) follows after one space.
// Phase 8.1 W2: for `people` the second argument is the email of the people entry, not a ticket id. For `product` it is the branch name of a product write, such as rules/<YYYYMMDD>-<INITIALS>; for `archive` the branch name of an archive move, for `cycle` the branch name of a cycle write (cycle/<name> or cycle/<name>-close).
import { renderSubject, SUBJECT_NAMES } from '@accord-dev/accord-core';
import type { SubjectName } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { shown } from '../load/script-trust.js';
import type { CommandContext } from '../run.js';
import { ID } from './worktree.js';

/** The schema's `people` key pattern (config.schema.json): one `@`, no space, and nothing before or after it that is one. */
const EMAIL = /^[^@\s]+@[^@\s]+$/;
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
/** The branch of a product write: the directory of its file and the `<YYYYMMDD>-<INITIALS>` of its run. */
const PRODUCT_BRANCH = /^(?:rules|glossary|candidates)\/[0-9]{8}-[A-Z]{2,4}$/;
/** The branch of an archive move: its UTC date, and the writer's initials when the writer has a people entry. */
const ARCHIVE_BRANCH = /^archive\/[0-9]{8}(?:-[A-Z]{2,4})?$/;
/** The branch of a cycle write: `cycle/` and a name by the cycle name rule, which may end in `-close`. */
const CYCLE_BRANCH = /^cycle\/[a-z0-9][a-z0-9-]*$/;

export function subject(ctx: CommandContext, name: string, id: string, tail: string[]): number {
  if (!(SUBJECT_NAMES as readonly string[]).includes(name)) throw new UsageError(`no subject ${name} - the names are ${SUBJECT_NAMES.join(', ')}`);
  if (name === 'people') {
    if (!EMAIL.test(id) || INVISIBLE.test(id)) throw new UsageError(`not an email: ${shown(id)}; accord subject people takes the email of the people entry`);
  } else if (name === 'product') {
    if (!PRODUCT_BRANCH.test(id)) throw new UsageError(`not a product branch name: ${shown(id)}; accord subject product takes rules/<YYYYMMDD>-<INITIALS>, glossary/<YYYYMMDD>-<INITIALS> or candidates/<YYYYMMDD>-<INITIALS>`);
  } else if (name === 'archive') {
    if (!ARCHIVE_BRANCH.test(id)) throw new UsageError(`not an archive branch name: ${shown(id)}; accord subject archive takes archive/<YYYYMMDD> or archive/<YYYYMMDD>-<INITIALS>`);
  } else if (name === 'cycle') {
    if (!CYCLE_BRANCH.test(id)) throw new UsageError(`not a cycle branch name: ${shown(id)}; accord subject cycle takes cycle/<name> or cycle/<name>-close, the name in lower-case letters, digits and dashes`);
  } else if (!ID.test(id)) throw new UsageError('not a valid ticket id: ' + id);
  const rest = tail.join(' ').trim();
  if (/[\r\n]/.test(rest)) throw new UsageError('the tail must be one line of text');
  ctx.stdout.write(renderSubject(ctx.snapshot.config, name as SubjectName, id, rest) + '\n');
  return 0;
}
