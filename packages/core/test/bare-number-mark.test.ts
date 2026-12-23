// Phase 08.9.1 D-03: the audit's fix text for an undecided deferred item names the `#<n>` mark for an id that is only digits.
import { expect, it } from 'vitest';
import { deferredGaps, skillTargets } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const config = (runtime: AccordConfig['runtimes'][number]): AccordConfig => ({
  accord: '0.1.0',
  profile: 'build',
  tracker: { adapter: 'none' },
  design: { tokens: '' },
  roles: ['ba', 'dev'],
  runtimes: [runtime],
});

it('risk:regression the audit fix names the #<n> mark for a bare-number id (08.9.1 D-03)', () => {
  const [gap] = deferredGaps([{ id: 'D-1', items: [{ rating: 'Must', text: 'x (Must)' }] }]);
  expect(gap.fix).toContain(' → #<new id>');
  expect(gap.fix).toContain(' → <new id>');
  expect(gap.fix).toContain(' → declined');
});

// An old ` → 42` line on a done ticket counts as the mark when ticket 42 exists; the ledger of a done ticket takes a new mark on an undecided item and no other edit (gate.done-ticket-edited).
it('risk:regression the audit fix and the audit skill say an old bare mark on a done ticket counts, and an unmarked item takes a mark (RVT-07, amended)', () => {
  const [gap] = deferredGaps([{ id: 'D-1', items: [{ rating: 'Must', text: 'x (Must)' }] }]);
  for (const p of ['counts as the mark', 'gate.done-ticket-edited lets a done ticket take this mark and no other edit']) expect(gap.fix).toContain(p);
  expect(gap.fix).not.toContain('listed again');
  for (const runtime of ['claude', 'codex'] as const) {
    const audit = skillTargets(config(runtime)).find((f) => f.path.endsWith('/accord-audit/SKILL.md'));
    const text = (audit?.text ?? '').replace(/\s+/g, ' ');
    // The skill never names a rule id (SKILL-04), so the id appears in the fix text only.
    for (const p of ['counts as a mark', 'A done ticket takes this mark and no other edit'])
      expect(text, runtime + ' audit skill lacks: ' + p).toContain(p);
    expect(text, runtime + ' audit skill still says listed again').not.toContain('listed again');
  }
});

it('risk:regression the verify and audit skills name the #<n> mark for a bare-number id (08.9.1 D-03)', () => {
  const bad: string[] = [];
  for (const runtime of ['claude', 'codex'] as const) {
    const files = skillTargets(config(runtime));
    const verify = files.find((f) => f.path.endsWith('/accord/verify-deferred.md'));
    const audit = files.find((f) => f.path.endsWith('/accord-audit/SKILL.md'));
    if (verify === undefined) bad.push(runtime + ': verify-deferred.md is not rendered');
    else {
      const text = verify.text.replace(/\s+/g, ' ');
      if (!text.includes('` → #<new id>`')) bad.push(runtime + ': verify-deferred.md lacks the # mark');
      if (!text.includes("append ` → <new id>` to the end of that item's line in `accord/tickets/<id>/ledger.md`")) bad.push(runtime + ': verify-deferred.md lost its pinned phrase');
    }
    if (audit === undefined) bad.push(runtime + ': accord-audit/SKILL.md is not rendered');
    else {
      const text = audit.text.replace(/\s+/g, ' ');
      const at = text.indexOf('`deferred-undecided`: ');
      const step = text.slice(at, at + 1100);
      if (at < 0) bad.push(runtime + ': no deferred-undecided step');
      for (const p of ['` → #<new id>`', '` → <new id>`', '` → declined`'])
        if (at >= 0 && !step.includes(p)) bad.push(runtime + ' deferred step lacks: ' + p);
    }
  }
  expect(bad).toEqual([]);
});

// The audit skill's `deferred-undecided` step says a bare number after the arrow is prose, and the next sentence says an old ` → 42` counts on a done ticket; the first names its condition so the two do not read as a contradiction.
it('risk:regression the audit skill says a bare number after the arrow is prose only on an open ticket (20 IN-04)', () => {
  for (const runtime of ['claude', 'codex'] as const) {
    const audit = skillTargets(config(runtime)).find((f) => f.path.endsWith('/accord-audit/SKILL.md'));
    const text = (audit?.text ?? '').replace(/\s+/g, ' ');
    const at = text.indexOf('`deferred-undecided`: ');
    expect(at, runtime + ' audit skill has no deferred-undecided step').toBeGreaterThan(-1);
    expect(text.slice(at, at + 1400), runtime + ' deferred-undecided step lacks the open-ticket condition').toContain('on an open ticket a bare number after the arrow is prose');
  }
});

// The rendered audit skill sits under its 6000-byte cap. 5915 is its size after the open-ticket condition was added to the bare-number sentence, so any later growth fails here.
it('risk:regression the rendered audit skill does not grow (RVT-07)', () => {
  const audit = skillTargets(config('claude')).find((f) => f.path.endsWith('/accord-audit/SKILL.md'));
  expect(Buffer.byteLength(audit?.text ?? '', 'utf8')).toBeLessThanOrEqual(5915);
});
