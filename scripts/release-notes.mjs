// Prints one version's release notes from the repository's CHANGELOG.md: the body of its `## <x.y.z> — <date>`
// section, or of `## Unreleased`. With `--tag` the text starts with the line `accord <x.y.z>` and a blank line, the
// shape of an annotated tag's message. One path serves the tag message and the GitHub Release body, so the two
// cannot differ, as long as the tag is made with `git tag -a v<x.y.z> --cleanup=verbatim -F <file>`: git's default
// cleanup drops every line that starts with `#` from a message, the `###` part headings among them. Usage: node scripts/release-notes.mjs <x.y.z | Unreleased> [--tag] [out-file]
// Lives outside src/, so Node built-ins are allowed here.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BOM = new RegExp('^' + String.fromCharCode(0xfeff));
const VERSION =/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** One line on stderr and exit 1: nothing is printed to stdout and no file is written. */
const refuse = (message) => {
  console.error(`release-notes: ${message}`);
  process.exit(1);
};

const args = process.argv.slice(2);
const tag = args.includes('--tag');
const rest = args.filter((arg) => arg !== '--tag');
if (rest.length < 1 || rest.length > 2) refuse('usage: release-notes.mjs <x.y.z | Unreleased> [--tag] [out-file]');
const [which, out] = rest;
if (which !== 'Unreleased' && !VERSION.test(which)) refuse('the argument is neither Unreleased nor a version x.y.z');
if (tag && which === 'Unreleased') refuse('--tag needs a version, not Unreleased');

const path = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url));
let text;
try {
  // Strip BOM, normalise to LF: the file is read the same on every platform.
  text = readFileSync(path, 'utf8').replace(BOM, '').replace(/\r\n/g, '\n');
} catch {
  refuse('CHANGELOG.md cannot be read');
}

const lines = text.split('\n');
const start = lines.findIndex((line) => line === `## ${which}` || line.startsWith(`## ${which} `));
if (start < 0) refuse(`CHANGELOG.md has no section for ${which}`);
let end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
if (end < 0) end = lines.length;
const body = lines.slice(start + 1, end);
while (body.length > 0 && body[0].trim() === '') body.shift();
while (body.length > 0 && body[body.length - 1].trim() === '') body.pop();
if (body.length === 0) refuse(`the section for ${which} is empty`);

const notes = `${tag ? `accord ${which}\n\n` : ''}${body.join('\n')}\n`;
if (out === undefined) process.stdout.write(notes);
else writeFileSync(out, notes, 'utf8');
