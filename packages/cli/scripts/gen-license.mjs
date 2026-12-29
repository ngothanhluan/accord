// Emits packages/cli/LICENSE from the repository root LICENSE. npm `files` cannot reach a file outside the
// package folder, so the licence is copied into it and the published package ships its text. No banner and
// no rewriting: a licence text is copied as it is, which is why the copy names no generator. Lives outside
// src/, so Node built-ins are allowed here.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
// Strip BOM, normalise to LF: the drift test compares byte-for-byte and CI runs on windows-latest.
const BOM = new RegExp('^' + String.fromCharCode(0xfeff));
const text = readFileSync(`${root}../../LICENSE`, 'utf8').replace(BOM, '').replace(/\r\n/g, '\n');

// An explicit destination lets the drift test run this generator rather than re-implement it.
const out = process.argv[2] ?? `${root}LICENSE`;
writeFileSync(out, text, 'utf8');
console.log(`generated LICENSE from the root LICENSE (${text.length} chars)`);
