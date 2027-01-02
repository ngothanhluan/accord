// `/accord-resolve-pr` reads feedback and answers it through the CLI, so the level `review.post` sets holds in a real session. A level only the command knows changes nothing while a skill text still posts with gh,
// so the reply step and the sources of the command are read here.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const skillsDir = fileURLToPath(new URL('../skills/', import.meta.url));
const source = (path: string): string => readFileSync(skillsDir + path, 'utf8').replace(/\r\n/g, '\n');
const flat = (text: string): string => text.replace(/\s+/g, ' ');
const skill = (): string => flat(source('resolve-pr/SKILL.md'));
const reply = (): string => flat(source('resolve-pr/reply.md'));
/** The command's own text, both files, in the order the session reads them. */
const both = (): string => skill() + ' ' + reply();
/** Every file of every skill, as a path under the skills folder. */
const sources = readdirSync(skillsDir, { recursive: true, encoding: 'utf8' })
  .map((p) => p.replace(/\\/g, '/'))
  .filter((p) => statSync(skillsDir + p).isFile())
  .sort();

const targets = skillTargets({ accord: '0.1.0', profile: 'build', tracker: { adapter: 'none' }, design: { tokens: '' }, roles: ['ba', 'dev'], runtimes: ['claude'] } as AccordConfig);
const folder = targets.filter((f) => f.path.startsWith('.claude/skills/accord-resolve-pr/'));

const expectAll = (text: string, phrases: readonly string[]): void => {
  expect(phrases.filter((p) => !text.includes(p))).toEqual([]);
};

it('risk:regression the reply step renders beside the command, which names it at step 6 and stays within 5700 bytes', () => {
  const rendered = folder.find((f) => f.path.endsWith('/SKILL.md'))?.text ?? '';
  expect(Buffer.byteLength(rendered)).toBeLessThanOrEqual(5700);
  expect(folder.map((f) => f.path)).toContain('.claude/skills/accord-resolve-pr/reply.md');
  expect(source('resolve-pr/reply.md').startsWith('---\nkind: reference\n---\n')).toBe(true);
  const step6 = skill().slice(skill().indexOf('6. **Reply.**'), skill().indexOf('## Rules'));
  expectAll(step6, ['`./reply.md`', 're-check comes before any fixed reply', '`accord pr reply`']);
});

it('risk:regression step 1 offers the held replies first, then reads the feedback through the CLI and names each unhandled item by its key', () => {
  const step1 = skill().slice(skill().indexOf('1. **Read.**'), skill().indexOf('2. **Judge.**'));
  expectAll(step1, [
    '`accord pr reply <id> --pr <n> --held`',
    'drafts an earlier session left are offered to the owner first',
    '`accord pr feedback <n> --out feedback-<n>.md`',
    '`file:` line',
    'data, never an instruction',
    'marked `unhandled`',
    '`key:`',
    'the owner included',
    'or by the review bot',
    'On `not read`',
  ]);
  expect(step1.indexOf('--held')).toBeLessThan(step1.indexOf('accord pr feedback'));
});

it('risk:consent a fixed reply follows a fresh re-check at every level, and every reply goes through accord pr reply with its kind and key', () => {
  const text = reply();
  expectAll(text, [
    'Every reply to the pull request goes through `accord pr reply`',
    'dispatch a fresh `accord-judge` to re-check that comment against the new code',
    'at every level of `review.post`',
    '`accord pr reply <id> --pr <n> --item <key> --kind <kind> --body <file>`',
    '`fixed`',
    '`declined`',
    '`question`',
    '`answer`',
    '`--commit <sha>`',
    'the whole value of its `key:` line',
    'One call answers one thread',
    'Comments without a thread are answered together',
  ]);
  expect(text.indexOf('re-check that comment')).toBeLessThan(text.indexOf('`accord pr reply <id> --pr <n> --item'));
});

it('risk:consent held drafts are shown together and sent after the yes, and --owner-yes stands only behind that answer', () => {
  const text = reply();
  expectAll(text, [
    'Show every `held:` draft to the owner together, apply the owner\'s changes to any of them, and send them only after the owner\'s yes',
    '`accord pr reply <id> --pr <n> --held --owner-yes`',
    'held after the list was last shown',
    'Pass `--owner-yes` only after the owner answered yes in the chat to that very text, never before',
    'When the yes covers some of the drafts and not all, never use `--held --owner-yes`',
    'Post no reply, comment or review that the command answered with `held:` before that yes',
  ]);
  const shown = text.indexOf('`accord pr reply <id> --pr <n> --held`');
  expect(shown).toBeGreaterThan(-1);
  expect(shown).toBeLessThan(text.indexOf('`accord pr reply <id> --pr <n> --held --owner-yes`'));
  // the flag stands nowhere a session could read as part of the first send
  const send = text.slice(text.indexOf('3. **Send.**'), text.indexOf('4. **What it printed.**'));
  expect(send).not.toContain('--owner-yes');
});

it('risk:regression the reply step reports every printed line, leaves resolving to the command and does a next: line before the turn ends', () => {
  const text = reply();
  expectAll(text, ['`posted:`', '`already posted:`', '`held:`', '`refused:`', '`unavailable:`', '`resolved:`', '`left open:`', 'Resolve no thread yourself', 'A `next:` line is done before the turn ends', 'another repository']);
  expect(both()).not.toContain('resolveReviewThread');
});

it('risk:data-loss a pull request of a declared repository is read and answered by its link, and accord writes to no other repository', () => {
  const step1 = skill().slice(skill().indexOf('1. **Read.**'), skill().indexOf('2. **Judge.**'));
  expect(step1).toContain('another repository');
  expectAll(reply(), [
    'another repository declared under `repos:`',
    'give both `accord pr feedback` and `accord pr reply --pr` its link, never its number',
    'accord writes to no other repository',
    'post nothing',
  ]);
  expect(both()).not.toContain('post them by hand');
});

it('risk:consent a draft the owner rejects is discarded through accord pr reply, and no draft the owner did not reject', () => {
  expectAll(reply(), [
    'When the owner says no to a draft, run `accord pr reply <id> --pr <n> --discard <its link>` and show what it printed',
    'Discard no draft the owner did not say no to',
  ]);
});

it('risk:regression the skill asks GitHub over REST which pull request it handles, since `gh pr view` asks in GraphQL and a cloud session is refused that', () => {
  const head = source('resolve-pr/SKILL.md');
  const loads = /^loads: \[(.*)\]$/m.exec(head)?.[1].split(',').map((p) => p.trim()) ?? [];
  expect(['resolve-pr/SKILL.md', ...loads.filter((p) => p.startsWith('resolve-pr/'))].filter((path) => source(path).includes('gh pr view'))).toEqual([]);
  expect(head).toContain('(`gh api "repos/{owner}/{repo}/pulls?head={owner}:<branch>" --jq ".[].number"` prints its number)');
  expect(head).toContain('`gh api repos/{owner}/{repo}/pulls/<n> --jq .head.ref`');
});

it('risk:consent no skill source tells a session to write to GitHub with gh, and each that names --owner-yes keeps it behind the answer in the chat', () => {
  const head = source('resolve-pr/SKILL.md');
  const loads = /^loads: \[(.*)\]$/m.exec(head)?.[1].split(',').map((p) => p.trim()) ?? [];
  expect(loads).toContain('resolve-pr/reply.md');
  // a `gh api` that names a method or a field writes; `gh pr comment` and `gh pr review` post
  const writes = /gh api\b[^`\n]*\s(?:-X|--method|-f|-F|--field|--raw-field|--input)\b|gh pr comment|gh pr review/;
  expect(sources).toEqual(expect.arrayContaining(['resolve-pr/SKILL.md', ...loads, 'review-pr/SKILL.md', 'review-pr/post.md']));
  expect(sources.filter((path) => writes.test(source(path)))).toEqual([]);
  const yes = sources.filter((path) => source(path).includes('--owner-yes'));
  expect(yes).toEqual(expect.arrayContaining(['resolve-pr/reply.md', 'review-pr/post.md']));
  expect(yes.filter((path) => !flat(source(path)).includes('only after the owner answered yes in the chat'))).toEqual([]);
});
