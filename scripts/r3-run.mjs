// Runner of round r3 (Phase 10.1): `node scripts/benchmark.mjs --round r3 ...`. Exit codes: 0 done, 1 a check failed (printed), 2 usage or environment (stderr).
// `--estimate [--size B]` is the dry run: it reads scripts/benchmark-rounds.json and packages/core/dist and nothing else.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkR3, estimateR3, estimateText } from './r3-round.mjs';

const USAGE = 'usage: node scripts/benchmark.mjs --round r3 --estimate [--size A|B]\n';

export async function r3Main(args, { repo }) {
  const err = (m) => { process.stderr.write(m.endsWith('\n') ? m : m + '\n'); return 2; };
  if (args[0] !== '--estimate') return err(USAGE);
  let size = 'A';
  const rest = args.slice(1);
  if (rest.length) {
    if (rest.length !== 2 || rest[0] !== '--size' || !['A', 'B'].includes(rest[1])) return err(USAGE);
    size = rest[1];
  }
  const roundsFile = path.join(repo, 'scripts', 'benchmark-rounds.json');
  let rounds = {};
  if (fs.existsSync(roundsFile)) {
    try { rounds = JSON.parse(fs.readFileSync(roundsFile, 'utf8')).rounds ?? {}; } catch (e) { return err(`scripts/benchmark-rounds.json does not parse: ${e.message}`); }
  }
  if (!Object.hasOwn(rounds, 'r3')) return err('no round r3 in scripts/benchmark-rounds.json');
  const def = rounds.r3;
  const coreFile = fileURLToPath(new URL('../packages/core/dist/index.js', import.meta.url));
  if (!fs.existsSync(coreFile)) return err('run npm run build first');
  const { AGENT_DEFAULTS } = await import(pathToFileURL(coreFile).href);
  const problems = checkR3(def, AGENT_DEFAULTS);
  if (problems.length) return err(problems.join('\n'));
  process.stdout.write(estimateText(estimateR3(def, { size })));
  return 0;
}
