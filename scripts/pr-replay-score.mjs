// Pure logic of the pull request review replay (Phase 10.1.1 plan 12, D-21): the grammar of a reviewer's reply, the review records of the original pull requests, the description every dispatched row carries,
// the path-unchanged proxy and the report text. Imports only pure modules, reads no file, spawns nothing, calls no model (the house pattern of round.mjs).

// ---- the original review records ------------------------------------------------------------------------------------------
const ROUND = /^## Round (\d+)[ \t]*$/;
const FINDING = /^(?:[-*]\s+)?(Must|Should|Nice)\s+(\d+)(?:\s+\[([^\]]+)\])?\s*:\s*(.+)$/;

// `<text> — <path> <where>` (v1) or `<text> — <path>:<line> — fixed in <sha> | deferred` (v2), the text may hold ` — ` itself: a trailing status part comes off first, then the last part when its first word is a file.
function splitFinding(body) {
  const parts = body.split(' — ').map((s) => s.trim());
  let status;
  if (parts.length > 1 && /^(fixed in\b|deferred\b)/i.test(parts[parts.length - 1])) {
    status = /^deferred/i.test(parts[parts.length - 1]) ? 'deferred' : 'fixed';
    parts.pop();
  }
  let path, line;
  if (parts.length > 1) {
    const token = parts[parts.length - 1].split(/\s+/)[0].replace(/`/g, '').replace(/[,;.]+$/, '');
    const m = /^([^\s:]+?)(?::(\d+)(?:-\d+)?)?$/.exec(token);
    if (m && (m[1].includes('/') || /\.[A-Za-z0-9]+$/.test(m[1]))) {
      path = m[1].replace(/^\.\//, '');
      line = m[2] === undefined ? undefined : Number(m[2]);
      parts.pop();
    }
  }
  return { text: parts.join(' — '), ...(path === undefined ? {} : { path }), ...(line === undefined ? {} : { line }), ...(status === undefined ? {} : { status }) };
}

/**
 * The rounds of a ticket's review.md, both record forms: `[{ k, findings: [{ n, severity, kind?, text, path?, line?, status? }], none }]` in file order. `none` is true for a round that says `No findings`.
 * A finding with no file in its last part has no `path`; the verdict line and any other line are ignored.
 */
export function parseOriginal(text) {
  const rounds = [];
  let cur;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    const heading = ROUND.exec(line);
    if (heading) { cur = { k: Number(heading[1]), findings: [], none: false }; rounds.push(cur); continue; }
    if (!cur) continue;
    if (/^No findings\b/i.test(line)) { cur.none = true; continue; }
    const m = FINDING.exec(line);
    if (m) cur.findings.push({ n: Number(m[2]), severity: m[1], ...(m[3] === undefined ? {} : { kind: m[3] }), ...splitFinding(m[4]) });
  }
  return rounds;
}

// ---- what a diff package prints ---------------------------------------------------------------------------------------------
// Text between the first line `## <title>` and the next `## ` heading (a fenced diff cannot start a line with `## ` here: the package's own sections come first).
function section(text, title) {
  const lines = String(text ?? '').split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === `## ${title}`);
  if (at < 0) return undefined;
  const end = lines.findIndex((l, i) => i > at && /^## /.test(l));
  return lines.slice(at + 1, end < 0 ? lines.length : end);
}

/** The `### Lens <name> (core|team)` blocks of the package's `## Lenses`, in printed order: `[{ name, kind }]`. */
export function packageLenses(text) {
  return (section(text, 'Lenses') ?? []).flatMap((l) => {
    const m = /^### Lens (\S+) \((core|team)\)\s*$/.exec(l);
    return m ? [{ name: m[1], kind: m[2] }] : [];
  });
}

/** The paths the package's first `## Coverage` block requires, in printed order. */
export function packageCoverage(text) {
  return (section(text, 'Coverage') ?? []).flatMap((l) => {
    const m = /^- (.+?)\s*$/.exec(l);
    return m ? [m[1]] : [];
  });
}

/** Does the security package list a match: anything under `## Security triggers` but the one `(none: no pattern matched)` line, a `(cannot tell: ...)` line included. No such section cannot say it is clean. */
export function securityTriggered(text) {
  const body = section(text, 'Security triggers');
  if (body === undefined) return true;
  const lines = body.map((l) => l.trim()).filter((l) => l !== '');
  return !(lines.length === 1 && lines[0] === '(none: no pattern matched)');
}

/** The areas of a change over about 1500 lines: each top-level folder, each `packages/<name>/` as its own; a root file, or a file directly in `packages/`, is its own area. Sorted. */
export function areasOf(paths) {
  const out = new Set();
  for (const p of paths) {
    const seg = p.split('/');
    if (seg.length === 1) out.add(p);
    else if (seg[0] === 'packages') out.add(seg.length >= 3 ? `packages/${seg[1]}/` : p);
    else out.add(`${seg[0]}/`);
  }
  return [...out].sort();
}

// ---- the description of a replayed pull request ----------------------------------------------------------------------------------
/**
 * What the change is for, from the ticket file at the merged branch's tip: its `title:` and the text of its `## Intent` (else `## Understood`) section, comment lines left out; `{ title, text }`, each possibly empty.
 * A merged ticket pull request's own body is a list of the branch's commit subjects, fix commits included, so it would tell a reviewer what later rounds found: the replay describes the change by its purpose instead.
 */
export function purposeOf(ticketText) {
  const lines = String(ticketText ?? '').split(/\r?\n/);
  const title = /^title:[ \t]*"((?:[^"\\]|\\.)*)"/m.exec(lines.join('\n'))?.[1]?.replace(/\\(.)/g, '$1') ?? '';
  for (const name of ['Intent', 'Understood']) {
    const at = lines.findIndex((l) => l.trim() === `## ${name}`);
    if (at < 0) continue;
    const end = lines.findIndex((l, i) => i > at && /^## /.test(l));
    const body = lines.slice(at + 1, end < 0 ? lines.length : end).filter((l) => !/^\s*<!--.*-->\s*$/.test(l)).join('\n').trim();
    if (body) return { title, text: body };
  }
  return { title, text: '' };
}

/** Is a pull request body a list of commit subjects (three lines or more of `- **<kind>: ...**`)? Such a body is left out of the description. */
export const isCommitList = (body) => String(body ?? '').split(/\r?\n/).filter((l) => /^- \*\*[a-z-]+: /.test(l)).length >= 3;
