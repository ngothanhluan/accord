// `accord pr` prints the command that opens a pull request, so that no skill text builds it by hand. Nothing here runs anything: the session runs the line.

export interface CreateLineParts {
  title: string;
  bodyFile: string;
  draft: boolean;
  head?: string;
  base?: string;
  /** `<owner>/<repo>`, for a pull request in another repository. */
  repo?: string;
}

/**
 * The line `create: gh pr create ...`, as it can be run. The title stands between double quotes, since `prTitleProblem` refuses every character that would end them or expand inside them; every other value
 * goes through `quote`, the caller's shell quoting, so that there is one quoting rule.
 */
export function createLine(parts: CreateLineParts, quote: (value: string) => string): string {
  const named: [string, string | undefined][] = [['--repo', parts.repo], ['--head', parts.head], ['--base', parts.base]];
  const flags = named.flatMap(([flag, value]) => (value === undefined ? [] : [`${flag} ${quote(value)}`]));
  return ['create: gh pr create', ...flags, ...(parts.draft ? ['--draft'] : []), `--title "${parts.title}"`, `--body-file ${quote(parts.bodyFile)}`].join(' ');
}
