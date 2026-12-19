// A `>` inside a quoted attribute of a JUnit failure element must not cut the attributes short: the `type` that follows it still decides whether the case ended in an assertion or an error.
import { expect, it } from 'vitest';
import { scanJUnitFailures } from '../src/load/junit.js';

const report = (body: string): string => `<testsuite><testcase classname="a" name="c">${body}</testcase></testsuite>\n`;
const kindOf = (body: string): string => scanJUnitFailures(report(body))['a#c'];

it('risk:parsing a failure whose message holds a > still reads its type after the message (IN-02)', () => {
  expect(kindOf('<failure message="expected 2 > 1" type="TypeError"/>')).toBe('error');
  expect(kindOf('<failure message="expected 2 > 1" type="AssertionError"/>')).toBe('assertion');
});

it('risk:parsing a single-quoted message with a > and no type reads as an assertion (IN-02)', () => {
  expect(kindOf("<failure message='a > b'>stack</failure>")).toBe('assertion');
  expect(kindOf('<failure message="x > y">stack</failure>')).toBe('assertion');
});

it('risk:parsing an error element with a > in its message reads as an error (IN-02)', () => {
  expect(kindOf('<error message="x > y">stack</error>')).toBe('error');
});
