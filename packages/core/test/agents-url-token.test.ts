// The record of which url path segments an inline MCP server refuses: a segment of 32 or more letters, digits, `-` and `_` that holds both a letter and a digit. Nothing else about a path is judged.
// The table is the false-positive record the review asked for: what passes is as much a part of the rule as what is refused.
import { describe, expect, it } from 'vitest';
import { agentsProblems } from '../src/index.js';
import type { AccordConfig } from '../src/index.js';

const withUrl = (url: string): AccordConfig =>
  ({
    accord: '0.1.0', profile: 'build', tracker: { adapter: 'none' }, design: { tokens: '' }, roles: ['ba', 'dev'], runtimes: ['claude'],
    agents: { executor: { mcp: [{ docs: { type: 'http', url } }] } },
  }) as AccordConfig;
const reasons = (url: string): string[] => agentsProblems(withUrl(url)).map((p) => p.reason);

const letterDigit = (n: number): string => 'a1'.repeat(n).slice(0, n);

describe('a token-shaped url path segment (D-15)', () => {
  it.each([
    ['a 32-character letter-digit segment', 'https://mcp.example.com/v1/a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6', true],
    ['a 31-character letter-digit segment', `https://mcp.example.com/v1/${letterDigit(31)}`, false],
    ['a 40-hex commit hash segment', 'https://mcp.example.com/' + 'a94a8fe5ccb19ba61c4c0873d391e987982fbbd3', true],
    ['a UUID segment', 'https://mcp.example.com/550e8400-e29b-41d4-a716-446655440000', true],
    ['a long slug with no digit', 'https://mcp.example.com/model-context-protocol-server-endpoint', false],
    ['32 digits and no letter', 'https://mcp.example.com/' + '1'.repeat(32), false],
    ['a short version segment', 'https://mcp.example.com/v1', false],
    ['an underscore token in a later segment', 'https://mcp.example.com/api/v2/' + 'Ab_' + '9'.repeat(29), true],
    ['a plain host with no path', 'https://mcp.example.com', false],
  ])('risk:parsing %s', (_name, url, refusedUrl) => {
    const found = reasons(url);
    expect(found.length).toBe(refusedUrl ? 1 : 0);
    if (refusedUrl) {
      const segment = new URL(url).pathname.split('/').find((s) => s.length >= 32 && /[A-Za-z]/.test(s) && /[0-9]/.test(s)) as string;
      expect(found[0]).toContain(`"${segment}"`);
      expect(found[0]).toContain('keep the token out of the url');
    }
  });

  it('risk:regression a query string, a fragment and userinfo are still refused, and the message names all four checks (D-15)', () => {
    for (const url of ['https://mcp.example.com/mcp?token=x', 'https://mcp.example.com/mcp#frag', 'https://user:pass@mcp.example.com/mcp']) {
      const found = reasons(url);
      expect(found, url).toHaveLength(1);
      expect(found[0]).toContain('a query string, a fragment or userinfo');
      expect(found[0]).toContain('32 or more');
    }
  });
});
