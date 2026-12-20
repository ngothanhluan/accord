// The host fact behind gate.owner-answers-inside: which `Answers:` paths of a ticket's owner-check blocks lie inside this checkout, and the operating system's temporary folder to write them under instead.
// Inside is decided by the path alone: nothing here opens, stats or reads the answers file, so the owner's words are never loaded or printed. A leading ~ or environment variable is expanded with this machine's
// home folder and environment, and the result is judged; an alias this machine cannot expand (a variable that is not set, a drive-letter path read on a machine without drives) is never judged inside.
import { existsSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { ANSWERS_PATH_FROM, claimPinBefore, uiRuleApplies, uiTags } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';

const slashed = (p: string): string => p.replace(/\\/g, '/');
const fold = (p: string): string => (process.platform === 'win32' ? slashed(p).toLowerCase() : slashed(p));
const trimmed = (p: string): string => (p.length > 1 ? p.replace(/\/+$/, '') : p);

/** The spellings of the repository root a path may have been written against: as given, resolved through links, and (on Windows) with long names. */
function rootSpellings(root: string): string[] {
  const names = [resolve(root)];
  for (const real of [realpathSync, realpathSync.native]) {
    try {
      names.push(real(root));
    } catch {
      // a root that cannot be resolved is judged by its given spelling alone
    }
  }
  return [...new Set(names.map((n) => trimmed(fold(n))))];
}

/** `path` with its nearest existing folder resolved through links and, on Windows, to long names; the rest is kept as written. The file itself is never opened: only the folders above it are looked up. */
function canonical(path: string): string {
  const rest: string[] = [];
  let at = path;
  while (!existsSync(at) && dirname(at) !== at) {
    rest.unshift(basename(at));
    at = dirname(at);
  }
  try {
    return join(realpathSync.native(at), ...rest);
  } catch {
    return path;
  }
}

const ALIAS_TILDE = /^~(?=$|[\\/])/;
const ALIAS_VARIABLE = /^(?:\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)|%([A-Za-z_][\w ()-]*)%)(?=$|[\\/])/;

/** `value` with a leading `~`, `$VAR`, `${VAR}` or `%VAR%` replaced by what it is on this machine, or undefined when it names a variable that is not set. A name that merely starts with one of these characters is no alias. */
function expandAlias(value: string): string | undefined {
  if (ALIAS_TILDE.test(value)) return homedir() + value.slice(1);
  const variable = ALIAS_VARIABLE.exec(value);
  if (variable === null) return value;
  const set = process.env[variable[1] ?? variable[2] ?? (variable[3] as string)];
  return set === undefined || set === '' ? undefined : set + value.slice(variable[0].length);
}

/** True when `value` names a place under `root`: a relative path always does (it is read from the root), an absolute one only when it resolves under it. */
export function answersPathInside(root: string, requested: string): boolean {
  const value = expandAlias(requested);
  if (value === undefined || (value !== requested && !isAbsolute(value))) return false;
  if (process.platform !== 'win32' && (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\'))) return false;
  const written = isAbsolute(value) ? resolve(value) : resolve(root, value);
  const targets = [...new Set([written, canonical(written)].map((t) => trimmed(fold(t))))];
  return rootSpellings(root).some((base) => targets.some((target) => target === base || target.startsWith(base + '/')));
}

/**
 * `snapshot` with answersFacts[id] set, for gate.owner-answers-inside: `snapshot` itself when the screenshot rule does not judge the ticket, or the ticket was claimed before ANSWERS_PATH_FROM
 * (a failed claim read is false in claimPinBefore, so the facts are read and the rule applies). Only the owner-check blocks of the ticket's `@ui` scenarios that record an `Answers:` path are looked at.
 */
export function withAnswersFacts(root: string, snapshot: RepoSnapshot, id: string): RepoSnapshot {
  if (!uiRuleApplies(snapshot, id) || claimPinBefore(snapshot, id, ANSWERS_PATH_FROM)) return snapshot;
  const verification = Object.hasOwn(snapshot.verifications, id) ? snapshot.verifications[id] : undefined;
  if (verification === undefined) return snapshot;
  const tags = uiTags(snapshot, id);
  const inside = verification.blocks
    .filter((b) => b.tier === 'owner check' && b.answers !== undefined && tags.has(b.acTag) && answersPathInside(root, b.answers.path))
    .map((b) => ({ acTag: b.acTag, line: (b.answers as { line: number }).line, path: (b.answers as { path: string }).path }));
  return { ...snapshot, answersFacts: { ...snapshot.answersFacts, [id]: { tmp: slashed(tmpdir()), inside } } };
}
