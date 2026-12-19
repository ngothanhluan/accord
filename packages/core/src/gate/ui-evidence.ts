// Phase 11 D-10, D-11, D-16 (11-ac-11): a `Result: pass` block of a `@ui` scenario names the tier its evidence came from and holds what that tier needs. command, verifier and manual are the screenshot
// tiers: at least one file `accord/tickets/<id>/evidence/ac-<n>-<state>.<png|jpg|jpeg|webp>` for the scenario, and `Evidence commit:` equal (by prefix) to verification.md's `commit:`. `owner check` needs the owner's
// words (`Owner: "<words>"`) and an Evidence that cites a repository path the check exercised. The rule reads `snapshot.tree` and the parsed blocks only: no file is opened, no file name is joined into a path, and
// it never asks which tool made a file or when (the gate checks that the files exist, by name). A `blocked` or `fail` block is gate.result-not-pass's. Levels live in rules.ts.
import { REPO_NAME } from '../load/work.js';
import { ANSWERS_PATH_FROM, claimPinBefore } from '../round/pin.js';
import { shaEqual, stageLaneTicket, verificationOf } from './done.js';
import { candidates, resolves } from './refs.js';
import type { GateDraft, GateRule } from './rules.js';
import { uiRuleApplies, uiTags } from './ui-scope.js';

/** The four tiers a `@ui` pass names, in the order of D-10 (a, b, c) and D-16. */
export const UI_TIERS = ['command', 'verifier', 'manual', 'owner check'] as const;
const SCREENSHOT_TIERS: readonly string[] = ['command', 'verifier', 'manual'];
const EXTENSIONS = 'png|jpg|jpeg|webp';
const verificationFile = (id: string) => 'accord/tickets/' + id + '/verification.md';
const ticketFile = (id: string) => 'accord/tickets/' + id + '.md';

/** True when a tree path is an evidence file of the scenario `tag` (`ac-2`) of ticket `id`: directly in the ticket's evidence folder, `<tag>-<state>.<ext>` with a lower-case state of letters, digits and hyphens. */
export const isEvidenceFile = (path: string, id: string, tag: string): boolean => {
  const folder = 'accord/tickets/' + id + '/evidence/';
  return path.startsWith(folder) && new RegExp(`^${tag}-[a-z0-9][a-z0-9-]*\\.(?:${EXTENSIONS})$`).test(path.slice(folder.length));
};

/**
 * GitHub #549: a `ui_repo` name that `repos:` in accord/config.yml does not declare. The one check behind gate ready's `gate.ui-repo-unknown` (every lane, no claim cut-off, since `ui_repo` exists only from 0.36.0)
 * and the undeclared-name refusal of gate done's `gate.ui-evidence-missing`. The reason prints every name through JSON.stringify, which only quotes it. What keeps a control character out is the schema: a `repos:` key and a ticket `ui_repo` must match `^[a-z][a-z0-9-]+$`, and a config or frontmatter that fails its schema loads as undefined, so this rule never sees such a name.
 */
export const uiRepoUnknown: GateRule['check'] = (snapshot, id) => {
  const uiRepo = Object.hasOwn(snapshot.tickets, id) ? snapshot.tickets[id].frontmatter?.ui_repo : undefined;
  // Silent when the config is unreadable: its own findings say so, and a declared name must not look undeclared.
  if (snapshot.config === undefined) return [];
  const repos = snapshot.config.repos ?? {};
  if (typeof uiRepo !== 'string' || Object.hasOwn(repos, uiRepo)) return [];
  const names = Object.keys(repos).sort();
  const declared = names.length === 0 ? 'repos: declares no repository' : `repos: declares ${names.map((n) => JSON.stringify(n)).join(', ')}`;
  return [
    {
      file: ticketFile(id),
      pointer: '/ui_repo',
      reason: `ui_repo ${JSON.stringify(uiRepo)} is not declared under repos: in accord/config.yml (${declared}); declare it there with its remote, or name a repository that is declared`,
    },
  ];
};

/**
 * Phase 11 D-10, D-11, D-16: on a `ui: true` lane M, L or P ticket claimed at or after UI_EVIDENCE_FROM (claimPinBefore: a failed claim read applies the rule), each `Result: pass` block of a `@ui` scenario in the run's
 * slice must name one of the four tiers; a screenshot tier needs a file in the ticket's evidence folder and `Evidence commit:` equal to the verified commit; `owner check` needs a quoted `Owner:` line and a cited
 * repository path. One finding per missing thing, each naming the scenario.
 * The rule also judges a ticket whose screen lives in another repository (`ui_repo`, GitHub #549): each such pass also records the `UI repository:` line.
 */
export const uiEvidenceMissing: GateRule['check'] = (snapshot, id) => {
  const v = verificationOf(snapshot, id);
  const fm = stageLaneTicket(snapshot, id)?.frontmatter;
  const uiRepo = typeof fm?.ui_repo === 'string' ? fm.ui_repo : undefined;
  if (v === undefined || !uiRuleApplies(snapshot, id)) return [];
  const tags = uiTags(snapshot, id);
  const verified = v.frontmatter?.commit;
  const folder = 'accord/tickets/' + id + '/evidence/';
  const out: GateDraft[] = [];
  out.push(...uiRepoUnknown(snapshot, id));
  for (const b of v.blocks) {
    if (b.result !== 'pass' || !tags.has(b.acTag)) continue;
    const here = `@ui scenario "@${b.acTag}" is recorded Result: pass`;
    const refuse = (reason: string): void => void out.push({ file: verificationFile(id), line: b.line, reason: `${here} ${reason}` });
    if (b.tier === undefined) {
      refuse(`with no Tier: line; name one of ${UI_TIERS.join(', ')}`);
    } else if (SCREENSHOT_TIERS.includes(b.tier)) {
      if (!snapshot.tree.some((p) => isEvidenceFile(p, id, b.acTag))) {
        refuse(`at Tier: ${b.tier}, but there is no file ${folder}${b.acTag}-<state>.png (or .jpg, .jpeg, .webp; <state> is lower-case letters, digits and hyphens)`);
      }
      if (b.evidenceCommit === undefined || verified === undefined || !shaEqual(b.evidenceCommit, verified)) {
        refuse(`at Tier: ${b.tier}, but its Evidence commit is ${b.evidenceCommit ?? 'not recorded'} and the verified commit is ${verified ?? 'not recorded'}; the screenshots must be taken at the verified commit`);
      }
    } else {
      const ownerNeeded =
        b.ownerLineUnread === undefined
          ? 'an Owner: "<the owner\'s words>" line with the words in quotes'
          : `an Owner: line whose words stand between two double quotes, with no double quote inside them (line ${b.ownerLineUnread} does not read that way; if the words hold a double quote, write it as a single quote)`;
      const missing = [
        ...(b.owner === undefined ? [ownerNeeded] : []),
        ...(candidates(b.evidence, snapshot).some((c) => resolves(c, snapshot) && !Object.hasOwn(snapshot.tests ?? {}, c)) ? [] : ['an Evidence that cites a repository path the check exercised']),
      ];
      if (missing.length > 0) refuse(`at Tier: owner check, which needs ${missing.join(' and ')}`);
    }
    if (uiRepo !== undefined && b.uiRepo !== undefined && b.uiRepo.name !== uiRepo) {
      refuse(`with a UI repository: line naming ${JSON.stringify(b.uiRepo.name)}, but the ticket's ui_repo is ${JSON.stringify(uiRepo)}; the line must name the ticket's own ui_repo`);
    }
    // an unreadable line is already the loader's load.ui-repository-invalid, so it is not also reported as missing
    if (uiRepo !== undefined && b.uiRepo === undefined && b.uiRepoUnread === undefined) {
      const name = REPO_NAME.test(uiRepo) ? uiRepo : JSON.stringify(uiRepo);
      refuse(`with no UI repository: line; the ticket's ui_repo is ${JSON.stringify(uiRepo)}, so record UI repository: ${name} <the commit of that repository the screen ran at>`);
    }
  }
  return out;
};

/**
 * The owner's answers stay out of the repository. For a ticket claimed at or after ANSWERS_PATH_FROM (claimPinBefore: a failed claim read applies the rule), each owner-check block whose `Answers:` path lies inside
 * the repository is an error naming the scenario, the path and the operating system's temporary folder to use instead. The host decides "inside" by the path alone and supplies it as `answersFacts`; this rule never
 * opens a file and never prints one.
 */
export const ownerAnswersInside: GateRule['check'] = (snapshot, id) => {
  if (claimPinBefore(snapshot, id, ANSWERS_PATH_FROM)) return [];
  const facts = snapshot.answersFacts !== undefined && Object.hasOwn(snapshot.answersFacts, id) ? snapshot.answersFacts[id] : undefined;
  if (facts === undefined) return [];
  return facts.inside.map((entry) => ({
    file: verificationFile(id),
    line: entry.line,
    reason: `@ui scenario "@${entry.acTag}" records Answers: ${entry.path}, which lies inside the repository; owner answers stay out of it, so write them under ${facts.tmp} and record that path`,
  }));
};

/**
 * A warning for each evidence screenshot of ticket `id` that the host found empty or not an image (PNG, JPEG or WebP), naming the file, so a zero-byte file or a text file named `.png` is not passed over in silence. Only
 * where the screenshot rule judges the ticket. It reads the host fact `evidenceBytes` alone, never refuses and takes no cut-off: it adds no error. The accepted file names are the ones isEvidenceFile accepts.
 */
export const uiEvidenceBytes: GateRule['check'] = (snapshot, id) => {
  if (snapshot.evidenceBytes === undefined || !uiRuleApplies(snapshot, id)) return [];
  const folder = 'accord/tickets/' + id + '/evidence/';
  return Object.keys(snapshot.evidenceBytes)
    .sort()
    .flatMap((path) => {
      const judged = snapshot.evidenceBytes?.[path];
      if (!path.startsWith(folder) || judged === undefined || judged === 'ok') return [];
      return [{ file: path, reason: `${path} is ${judged === 'empty' ? 'empty' : 'not a PNG, JPEG or WebP image'}; take the screenshot again` }];
    });
};
