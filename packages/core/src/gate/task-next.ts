// What `accord task-done` says to do after the reasons it refuses a task for. Each reason gets its class where it is made; this file turns the classes that occurred into `next:`
// lines. Pure, and built from the class, the ticket id, the task number and the repository's name only: the words of a reason, which can hold a commit's text, are never read here.

/** What kind of reason a refusal is. `plan` is a reason that says itself what to do, and gets no line. */
export type ReasonClass = 'report' | 'executor-report' | 'case' | 'typed-case' | 'pair' | 'tag-left' | 'tag' | 'typed-tag' | 'commit' | 'commit-rule' | 'plan';

/**
 * One `next:` line for each class that occurred, in a fixed order. At most one line sends an executor: a missing executor report takes the place of a failed case, and so does a
 * typed test that is not in the report, which is compared with the executor's report first. `repo` names the other repository a task is built in.
 */
export function nextLines(classes: readonly ReasonClass[], at: { id: string; n: number; repo?: string }): string[] {
  const has = (cls: ReasonClass): boolean => classes.includes(cls);
  const again = `accord task-done ${at.id} ${at.n}`;
  const rerun = `run the tests the brief names${at.repo === undefined ? '' : ` in repository ${at.repo}`}, then run the same ${again} command again`;
  const fresh = 'dispatch one fresh executor with the same brief and the reasons above';
  const compare = `compare the --test pairs with the executor's report: correct a pair typed wrong and run ${again} again; when the two agree, `;
  const sends = has('executor-report') || has('typed-case') || has('case');
  const lines: (string | false)[] = [
    has('report') && rerun,
    has('executor-report') && `build the brief again with accord brief ${at.id} ${at.n} --out brief-${at.n}.md, then dispatch one fresh executor with it and the reasons above`,
    !has('executor-report') && has('typed-case') && compare + fresh,
    !has('executor-report') && !has('typed-case') && has('case') && fresh,
    has('pair') && `take the pairs again from the executor's report, one --test for each scenario that is not @ui, and run ${again} again`,
    has('tag-left') && `${rerun}: it writes the missing tag`,
    has('tag') && 'ask the owner which test the scenario keeps',
    has('typed-tag') && compare + 'ask the owner which test the scenario keeps',
    has('commit') && `reword the commit as its reason says if you made it; if an executor made it, ${sends ? 'the executor of a line above does that too' : fresh}`,
    has('commit-rule') && 'run accord lint',
  ];
  return lines.flatMap((line) => (line === false ? [] : ['next: ' + line]));
}
