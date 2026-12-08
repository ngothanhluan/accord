// The secret check of a product line: the credentialed URL shapes it must refuse (a user and a password, an empty user, a password with a slash) and the ordinary URLs and lines it must leave alone.
// Every sample with a password is built from fragments, so no credentialed URL stands in this file as one literal.
import { expect, it } from 'vitest';
import { secretProblem } from '../src/product/secret.js';

const SEP = '://';
const AT = '@';
const url = (scheme: string, user: string, password: string, host: string): string => `${scheme}${SEP}${user}:${password}${AT}${host}`;
const rule = (target: string): string => `- Cache lives at ${target} — enforced by: prose`;

it('risk:security a credentialed URL is refused whatever the user is and whether or not the password holds a slash (WR-01)', () => {
  const refused = [
    url('https', 'admin', 'hunter2', 'host.example'),
    url('postgres', 'admin', 'p' + AT + 'ss', 'host.example'),
    url('redis', '', 'hunter2', 'cache.internal'),
    url('amqp', '', 'x'.repeat(12), 'broker.internal:5672'),
    url('https', 'user', 'pa/ss', 'host.example'),
    url('https', '', 'pa/ss/word', 'host.example'),
    url('ftp', 'user', 'a' + '/' + '1', 'host.example'),
    url('https', 'user', 'pa:ss/word', 'host.example'),
    url('https', 'user', 'deadbeef/1', 'host.example'),
  ];
  for (const sample of refused) {
    expect(secretProblem(sample)?.reason, sample.replace(/:[^:@]*@/, ':***@')).toContain('credentialed URL');
    expect(secretProblem(rule(sample))?.reason).toContain('credentialed URL');
  }
  // a second URL later on the line is found after an ordinary one with a port
  expect(secretProblem(`see https${SEP}example.com:8080/@me and ${url('redis', '', 'hunter2', 'cache.internal')}`)?.reason).toContain('credentialed URL');
});

it('risk:security an ordinary URL or a line with no password is not a secret (WR-01)', () => {
  const clean = [
    'https://example.com/@user',
    'https://example.com:8080/@me',
    'https://registry.example.com:443/@scope/pkg',
    'http://[::1]:8080/@x',
    'http://[2001:db8::1]:8080/@scope/pkg',
    'http://[::ffff:10.0.0.1]:80/@x',
    'http://host:$PORT/x@y',
    'http://host:${PORT}/x@y',
    'https://host:<port>/@me',
    'https://host:{port}/@me',
    'redis://cache.internal:6379',
    'ssh://git@github.com/org/repo',
    'git@github.com:org/repo',
    'https://example.com/a:b/c@d',
    'https://example.com/redirect?to=https://other.example:80/@x',
    '- A refund keeps the rounding of the sale — enforced by: prose',
    'the host:port pair is written host:8080 and the mail is name@example.com',
  ];
  for (const sample of clean) expect(secretProblem(sample), sample).toBeUndefined();
});

it('risk:resource a long line of repeated URL openings is read in bounded time (WR-01)', () => {
  const started = Date.now();
  expect(secretProblem(`${SEP}:`.repeat(60_000))).toBeUndefined();
  expect(secretProblem(`${SEP}:` + '/'.repeat(120_000))).toBeUndefined();
  expect(secretProblem(`${SEP}[:`.repeat(30_000))).toBeUndefined();
  expect(secretProblem(`${SEP}a:`.repeat(30_000) + 'p/'.repeat(60_000))).toBeUndefined();
  expect(Date.now() - started).toBeLessThan(2000);
});
