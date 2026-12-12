// `accord find <text>`: one fixed-string, case-insensitive text search over the live tickets and their records, the archive, the cycles, the product text an agent may see and the research records.
// No model, no embeddings and no index file: one `git grep` over four folders, plus an in-process search of the product text. A hit comes from a file any teammate wrote, so core's format decides each
// printed line (length, hidden characters, secrets) and a refused line is replaced by a fixed sentence. The search text reaches git as one argument after `-e`, with literal pathspecs and no shell.
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ARCHIVE_DIR,
  BUSINESS_RULES_FILE,
  CONVENTIONS_FILE,
  GLOSSARY_FILE,
  SAFE_ID,
  capHits,
  checkProductText,
  cyclesOf,
  findFacts,
  glossaryEntries,
  hitLine,
  orderHits,
  printable,
  ruleIndex,
} from '@accord-dev/accord-core';
import type { FindFacts, FindHit, FindSource } from '@accord-dev/accord-core';
import { UsageError } from '../load/fs.js';
import { runGitSync } from '../load/git-spawn.js';
import { readProductText } from '../load/product.js';
import type { CommandContext } from '../run.js';

const TICKETS_DIR = 'accord/tickets/';
const CYCLES_DIR = 'accord/cycles/';

/** The text a hit is searched for must be one non-empty line: a line break could never match a line, and an empty text matches every line. */
function checkText(text: string): void {
  if (text === '') throw new UsageError('accord find needs text to search for');
  if (/[\r\n]/.test(text)) throw new UsageError('accord find searches for one line of text: the text holds a line break');
}

/** Where a file of the four searched folders belongs, and the ticket id when it is a ticket's file or folder. */
function classify(path: string): { source: FindSource; id?: string } {
  for (const [dir, source] of [[TICKETS_DIR, 'ticket'], [ARCHIVE_DIR, 'archive']] as const) {
    if (!path.startsWith(dir)) continue;
    const rest = path.slice(dir.length);
    const slash = rest.indexOf('/');
    const id = slash >= 0 ? rest.slice(0, slash) : rest.endsWith('.md') ? rest.slice(0, -3) : '';
    return { source, ...(SAFE_ID.test(id) ? { id } : {}) };
  }
  return { source: path.startsWith(CYCLES_DIR) ? 'cycle' : 'research' };
}

interface Found {
  path: string;
  line: number;
  text: string;
}

/** The records of `git grep -n -z`: `<path> NUL <line> NUL <text> LF`. */
function parseGrep(out: string): Found[] {
  const found: Found[] = [];
  let at = 0;
  while (at < out.length) {
    const first = out.indexOf('\0', at);
    const second = first < 0 ? -1 : out.indexOf('\0', first + 1);
    if (second < 0) break;
    const lf = out.indexOf('\n', second + 1);
    const end = lf < 0 ? out.length : lf;
    found.push({ path: out.slice(at, first), line: Number(out.slice(first + 1, second)), text: out.slice(second + 1, end).replace(/\r$/, '') });
    at = end + 1;
  }
  return found;
}

/** The hits of one `git grep` over the ticket, archive, research and cycle folders of the working tree (files git does not track yet included, ignored files not). */
function grepHits(root: string, text: string): FindHit[] {
  let out: string;
  try {
    out = runGitSync(['--literal-pathspecs', 'grep', '-n', '-z', '-i', '-F', '-I', '--untracked', '--no-color', '--full-name', '-e', text, '--', 'accord/tickets', 'accord/archive', 'accord/research', 'accord/cycles'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (err) {
    // git grep exits 1 when nothing matched; any other failure is named by git's first line
    if ((err as { status?: number }).status === 1) return [];
    const first = String((err as { stderr?: unknown }).stderr ?? '').split('\n').find((l) => l.trim() !== '');
    throw new UsageError('git could not search: ' + (first === undefined ? String((err as Error).message).split('\n')[0] : first.trim()));
  }
  return parseGrep(out).map((f) => ({ ...classify(f.path), ...f }) as FindHit);
}

/** The text of a regular file of the working tree, or undefined for a missing file, a link or anything else. */
function regularText(root: string, path: string): string | undefined {
  const stat = lstatSync(join(root, ...path.split('/')), { throwIfNoEntry: false });
  return stat?.isFile() === true ? readFileSync(join(root, ...path.split('/')), 'utf8') : undefined;
}

/** The product text an agent may see, searched in process: the visible lines of the conventions, the live entries of the glossary and the live rules of the business rules. Nothing else under accord/product/. */
function productHits(root: string, needle: string): FindHit[] {
  const hits: FindHit[] = [];
  const read = (file: string): string | undefined => {
    const r = readProductText(root, { from: 'working' }, file);
    return r.kind === 'text' ? r.text : undefined;
  };
  const add = (path: string, line: number, text: string): void => {
    if (text.toLowerCase().includes(needle)) hits.push({ source: 'product', path, line, text });
  };
  const conventions = read(CONVENTIONS_FILE);
  if (conventions !== undefined) for (const l of checkProductText(conventions).lines) if (!l.withheld) add(CONVENTIONS_FILE, l.line, l.text);
  const glossary = read(GLOSSARY_FILE);
  if (glossary !== undefined) {
    for (const e of glossaryEntries(glossary)) {
      if (e.section !== 'live') continue;
      const parts = [`- **${e.term}** — ${e.meaning}`, ...(e.code.length === 0 ? [] : [`Code: ${e.code.join(', ')}`]), ...(e.not.length === 0 ? [] : [`Not: ${e.not.join(', ')}`])];
      add(GLOSSARY_FILE, e.line, parts.join(' — '));
    }
  }
  const rules = read(BUSINESS_RULES_FILE);
  if (rules !== undefined) for (const r of ruleIndex(rules)) add(BUSINESS_RULES_FILE, r.line, `- ${r.id} ${r.domain}: ${r.text}`);
  return hits;
}

export function find(ctx: CommandContext, text: string, options: { goal?: string } = {}): number {
  checkText(text);
  const goal = options.goal;
  if (goal !== undefined) {
    if (!SAFE_ID.test(goal)) throw new UsageError(`--goal takes an epic id, not ${JSON.stringify(goal)}`);
    if (regularText(ctx.root, `${TICKETS_DIR}${goal}.md`) === undefined && regularText(ctx.root, `${ARCHIVE_DIR}${goal}.md`) === undefined) {
      throw new UsageError(`--goal ${goal}: no ticket ${goal} in accord/tickets/ or accord/archive/`);
    }
  }
  const hits = [...grepHits(ctx.root, text), ...productHits(ctx.root, text.toLowerCase())];
  // each ticket's file is read once, for the status, title and parent its hit lines show
  const facts = new Map<string, FindFacts | undefined>();
  const factsOf = (hit: FindHit): FindFacts | undefined => {
    if (hit.id === undefined) return undefined;
    const path = `${hit.source === 'archive' ? ARCHIVE_DIR : TICKETS_DIR}${hit.id}.md`;
    if (!facts.has(path)) {
      const file = regularText(ctx.root, path);
      facts.set(path, file === undefined ? undefined : findFacts(path, file));
    }
    return facts.get(path);
  };
  const goals = new Set(cyclesOf(ctx.snapshot).flatMap((c) => c.goals));
  const kept = goal === undefined ? hits : hits.filter((h) => h.id !== undefined && (h.id === goal || factsOf(h)?.parent === goal));
  const lines = orderHits(kept).map((hit) => {
    const f = factsOf(hit);
    return hitLine(hit, f === undefined ? undefined : { ...f, ...(f.parent !== undefined && goals.has(f.parent) ? { goal: f.parent } : {}) });
  });
  ctx.stdout.write((lines.length === 0 ? [`nothing found for "${printable(text)}"`] : capHits(lines)).join('\n') + '\n');
  return 0;
}
