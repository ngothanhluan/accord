// The size cap of the product text that is delivered to agents: the one byte count of conventions.md, glossary.md and business-rules.md, and the lint check that compares it with the cap.
// Delivery never truncates and never fails on size, so this check is the only size control. It fails a change only when the change grows a total that is already over the cap, so a pull
// request that does not touch the three files never turns red. Pure: no I/O and no `node:` import; the base total is a fact the host reads and hands in on the snapshot.
import type { Finding } from '../model/finding.js';
import type { AccordConfig, RepoSnapshot } from '../model/snapshot.js';
import { GLOSSARY_FILE, LEGACY_GLOSSARY_SAMPLES } from './glossary.js';
import { CONVENTIONS_FILE, trimLineEnd, visibleLines } from './lines.js';
import { BUSINESS_RULES_FILE, LEGACY_RULE_SAMPLES, RETIRED_HEADING } from './rules.js';

/** The default cap: 24 KiB of delivered product text. */
export const PRODUCT_CAP_DEFAULT = 24576;
/** The least and the most `product.max_bytes` may be (1 KiB and 1 MiB). */
export const PRODUCT_CAP_MIN = 1024;
export const PRODUCT_CAP_MAX = 1048576;

/** The three files whose deliverable lines make up the total; candidates.md and everything under accord/product/rules/ are never counted, since no delivery channel prints them. */
export const PRODUCT_CAP_FILES: readonly string[] = [CONVENTIONS_FILE, GLOSSARY_FILE, BUSINESS_RULES_FILE];

/** What a check that may only warn returns: the engine stamps the table's level, and `ceiling: 'warning'` lowers it to a warning for this one finding. */
export type CeilingDraft = Omit<Finding, 'level' | 'rule'> & { ceiling?: 'warning' };

const SAMPLES: ReadonlySet<string> = new Set([...LEGACY_RULE_SAMPLES, ...LEGACY_GLOSSARY_SAMPLES]);
const BOM = new RegExp('^' + String.fromCharCode(0xfeff));
const ENCODER = new TextEncoder();

/** The UTF-8 bytes of the deliverable lines of one file, each with its newline: a BOM and CRLF are read away, a closed HTML comment hides what it covers, blank lines and legacy samples count for nothing and the Retired heading ends the count. */
function fileBytes(text: string): number {
  const raw = text.replace(BOM, '').replace(/\r\n?/g, '\n').split('\n');
  let total = 0;
  for (const visible of visibleLines(raw).visible) {
    const shown = trimLineEnd(visible);
    if (shown === RETIRED_HEADING) break;
    if (shown.trim() === '' || SAMPLES.has(shown)) continue;
    total += ENCODER.encode(shown).length + 1;
  }
  return total;
}

/** The deliverable bytes of each of the three files that `files` holds, by path. */
export function productSizes(files: Readonly<Record<string, string>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const file of PRODUCT_CAP_FILES) if (Object.hasOwn(files, file)) out[file] = fileBytes(files[file]);
  return out;
}

/** The combined deliverable bytes of conventions.md, glossary.md and business-rules.md. */
export const productBytes = (files: Readonly<Record<string, string>>): number => Object.values(productSizes(files)).reduce((a, b) => a + b, 0);

/** The cap in force: `product.max_bytes` of the config when it is a whole number of bytes inside the bounds, else the default. */
export function capOf(config: AccordConfig | undefined): number {
  const n = Number(config?.product?.max_bytes);
  return Number.isInteger(n) && n >= PRODUCT_CAP_MIN && n <= PRODUCT_CAP_MAX ? n : PRODUCT_CAP_DEFAULT;
}

const FIX = 'move rationale into accord/product/rules/<domain>.md, retire rules no longer in force, or raise product.max_bytes in accord/config.yml';

/**
 * The lint check of `lint.product-cap`: no draft when the head total is at or under the cap. Over the cap it is an error only when the base total was read and is smaller than the head's;
 * with a base at least as large it is a warning (the change adds nothing), and with no readable base it is a warning that says so. The reasons name both totals, the cap and the fix.
 */
export function productCap(snapshot: RepoSnapshot): CeilingDraft[] {
  const sizes = productSizes(snapshot.files);
  const head = Object.values(sizes).reduce((a, b) => a + b, 0);
  const cap = capOf(snapshot.config);
  if (head <= cap) return [];
  // the file that holds the most is the one a person should open first
  const file = Object.entries(sizes).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
  const base = snapshot.productBase;
  if (base === undefined || 'error' in base) {
    const why = base === undefined ? 'no base was given and this clone has no default branch to compare with' : `the base could not be read (${base.error})`;
    return [{ file, reason: `the product text delivered to agents is ${head} bytes, over the cap of ${cap}; ${why}, so this is a warning - fix: ${FIX}`, ceiling: 'warning' }];
  }
  if (head > base.bytes) return [{ file, reason: `this change grows the product text delivered to agents to ${head} bytes from ${base.bytes} at the base, over the cap of ${cap} - fix: ${FIX}` }];
  return [{ file, reason: `the product text delivered to agents is ${head} bytes, over the cap of ${cap}, and the base holds ${base.bytes}, so this change adds nothing; it is a warning - fix: ${FIX}`, ceiling: 'warning' }];
}
