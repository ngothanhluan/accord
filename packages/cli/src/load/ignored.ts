// A ticket's stage is read from commits of accord/. When git ignores accord/, those commits never exist and the stage stays where it began, so the commands that record
// progress in git refuse at once and name the rule, instead of leaving a session to work around a record that cannot be kept.
import { runGitSync } from './git-spawn.js';
import { shown } from './script-trust.js';
import { UsageError } from './fs.js';

/** One `git check-ignore` run: its trimmed output on exit 0, undefined on any other outcome (a git failure never refuses work). */
function checkIgnore(root: string, flags: readonly string[], path: string): string | undefined {
  try {
    // `--no-index`: a rule matches while the file is still tracked, and `--` keeps the path from being read as an option.
    return runGitSync(['check-ignore', ...flags, '--no-index', '--', path], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    return undefined;
  }
}

/**
 * The ignore rule that matches `path` (posix, relative to `root`) as `<source>:<line>: <pattern>`, or undefined when git does not ignore it, a negation re-includes it,
 * or git cannot say. The rule may come from .gitignore, .git/info/exclude or the person's core.excludesFile.
 */
export function ignoredBy(root: string, path: string): { rule: string } | undefined {
  if (checkIgnore(root, ['-q'], path) === undefined) return undefined;
  const verbose = checkIgnore(root, ['-v'], path);
  if (verbose === undefined) return undefined;
  const line = verbose.split('\n').find((l) => l.includes('\t')) ?? '';
  const head = line.slice(0, line.indexOf('\t'));
  // `<source>:<line>:<pattern>`; a rule git cannot name still refuses, with the path in its place
  const m = /^(.*?):(\d+):(.*)$/s.exec(head);
  return { rule: m === null ? path : `${m[1]}:${m[2]}: ${m[3]}` };
}

/**
 * Refuse `command` (exit 2) when git ignores the first of `paths` that holds the record the command writes or reads. The message names the matching rule and the fix.
 */
export function refuseIgnoredAccord(root: string, paths: readonly string[], command: string): void {
  for (const path of paths) {
    const hit = ignoredBy(root, path);
    if (hit === undefined) continue;
    throw new UsageError(
      `accord/ is ignored by git here (${shown(hit.rule)}): accord reads a ticket's stage from commits of accord/, so ${command} cannot record it - fix: remove that rule and commit accord/; a local-only accord/ is a trial mode with no stage tracking`,
    );
  }
}
