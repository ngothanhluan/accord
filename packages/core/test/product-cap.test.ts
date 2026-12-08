// The combined size of the delivered product text and the `product.max_bytes` key that sets its cap (14-02, D-13).
import { expect, it } from 'vitest';
import {
  BUSINESS_RULES_FILE,
  CANDIDATES_FILE,
  CONFIG_KEYS,
  CONVENTIONS_FILE,
  GLOSSARY_FILE,
  LEGACY_GLOSSARY_SAMPLES,
  LEGACY_RULE_SAMPLES,
  PRODUCT_CAP_DEFAULT,
  capOf,
  lintSnapshot,
  loadConfig,
  loadSnapshot,
  productBytes,
} from '../src/index.js';
import type { RepoSnapshot } from '../src/index.js';
import { CONFIG } from '../../../test/helpers/lane.js';

const BOM = String.fromCharCode(0xfeff);
const line = (n: number, fill = 'x'): string => `- convention ${String(n).padStart(4, '0')} ${fill.repeat(81)}`; // 99 characters and a newline

it('risk:parsing productBytes counts the deliverable lines of the three files only (D-13)', () => {
  const files = {
    [CONVENTIONS_FILE]: ['# Conventions', '', '<!-- a comment', 'over two lines -->', '- one rule', '   ', ''].join('\n'),
    [GLOSSARY_FILE]: ['# Glossary', ...LEGACY_GLOSSARY_SAMPLES, '- **Invoice** — a bill'].join('\n'),
    [BUSINESS_RULES_FILE]: ['# Business rules', ...LEGACY_RULE_SAMPLES, '- ST-LN-1.r1 money: round half up', '', '## Retired', '- ST-LN-1.r2 retired by ST-LN-2.r1: a long reason that is not counted'].join('\n'),
    [CANDIDATES_FILE]: '- observed — evidence: a.ts — seen: 2026-12-01\n'.repeat(500),
    'accord/product/rules/money.md': 'rationale '.repeat(5000),
  };
  const expected = ['# Conventions', '- one rule', '# Glossary', '- **Invoice** — a bill', '# Business rules', '- ST-LN-1.r1 money: round half up'];
  expect(productBytes(files)).toBe(expected.reduce((n, l) => n + new TextEncoder().encode(l).length + 1, 0));
});

it('risk:parsing the unit is UTF-8 bytes after a BOM and CRLF are read away, not characters (D-13)', () => {
  const lf = productBytes({ [CONVENTIONS_FILE]: '# Conventions\n- règle économique — 日本語\n' });
  const crlf = productBytes({ [CONVENTIONS_FILE]: BOM + '# Conventions\r\n- règle économique — 日本語\r\n' });
  expect(crlf).toBe(lf);
  expect(lf).toBe(new TextEncoder().encode('# Conventions').length + 1 + new TextEncoder().encode('- règle économique — 日本語').length + 1);
  expect(lf).toBeGreaterThan('# Conventions\n- règle économique — 日本語\n'.length);
});

it('risk:regression product.max_bytes changes the cap and a config with none keeps the default (D-13)', () => {
  const files = { 'accord/config.yml': CONFIG + 'product:\n  max_bytes: 1024\n', [CONVENTIONS_FILE]: ['# Conventions', ...Array.from({ length: 21 }, (_, i) => line(i))].join('\n') + '\n' };
  const snapshot: RepoSnapshot = loadSnapshot({ files, tree: Object.keys(files).sort() });
  expect(snapshot.config?.product?.max_bytes).toBe('1024');
  expect(capOf(snapshot.config)).toBe(1024);
  expect(capOf(undefined)).toBe(PRODUCT_CAP_DEFAULT);
  const found = lintSnapshot(snapshot).findings.filter((f) => f.rule === 'lint.product-cap');
  expect(found.map((f) => [f.level, f.file])).toEqual([['warning', CONVENTIONS_FILE]]);
  expect(found[0].reason).toContain('1024');
  // the same text under the default cap is fine
  const roomy = loadSnapshot({ files: { ...files, 'accord/config.yml': CONFIG }, tree: Object.keys(files).sort() });
  expect(capOf(roomy.config)).toBe(24576);
  expect(lintSnapshot(roomy).findings.filter((f) => f.rule === 'lint.product-cap')).toEqual([]);
});

it('risk:parsing the schema takes a whole number of bytes from 1024 to 1048576 and refuses anything else (D-13)', () => {
  const refused = (value: string): string[] => loadConfig('accord/config.yml', CONFIG + `product:\n  max_bytes: ${value}\n`).findings.map((f) => f.pointer ?? '');
  for (const ok of ['1024', '1025', '4096', '24576', '99999', '100000', '999999', '1000000', '1048575', '1048576']) expect(refused(ok), ok).toEqual([]);
  for (const bad of ['0', '1023', '1048577', '2000000', '10485760', '-5', '"1.5"', 'lots', '"4 096"', '0x400']) expect(refused(bad).length, bad).toBeGreaterThan(0);
  expect(loadConfig('accord/config.yml', CONFIG + 'product:\n  other: 1\n').findings.length).toBeGreaterThan(0);
});

it('risk:regression the key is listed with its release and default (D-13)', () => {
  const key = CONFIG_KEYS.find((k) => k.key === 'product.max_bytes');
  expect(key?.since).toBe('0.32.0');
  expect(key?.default).toContain('24576');
});
