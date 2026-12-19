// The host fact behind gate.ui-evidence-bytes: the first bytes of each evidence screenshot of a ticket the screenshot rule judges, judged ok (PNG, JPEG or WebP signature), empty, or unknown-type. At most 12 bytes
// of a file are read, only for a name the evidence rule already accepts (png, jpg, jpeg, webp: a GIF is never read), and never through a link. A file that cannot be read records nothing, so a read error is
// never taken for a bad image. Nothing here writes.
import { closeSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { isEvidenceFile, uiRuleApplies, uiTags } from '@accord-dev/accord-core';
import type { RepoSnapshot } from '@accord-dev/accord-core';
import { assertNoLink } from '../guard.js';

const HEAD_BYTES = 12;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];

/** What the first bytes of an image file say: empty, a PNG, JPEG or WebP signature (any of the three passes for any of the four extensions), or something else. */
export function judgeHead(head: Buffer): 'ok' | 'empty' | 'unknown-type' {
  if (head.length === 0) return 'empty';
  const starts = (sig: number[]): boolean => head.length >= sig.length && sig.every((b, i) => head[i] === b);
  const webp = head.length >= HEAD_BYTES && head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP';
  return starts(PNG) || starts(JPEG) || webp ? 'ok' : 'unknown-type';
}

function firstBytes(root: string, path: string): Buffer | undefined {
  try {
    assertNoLink(root, path);
    const fd = openSync(join(root, ...path.split('/')), 'r');
    try {
      const buf = Buffer.alloc(HEAD_BYTES);
      return buf.subarray(0, readSync(fd, buf, 0, HEAD_BYTES, 0));
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

/**
 * `snapshot` with evidenceBytes set, for gate.ui-evidence-bytes: `snapshot` itself when the screenshot rule does not judge the ticket. Otherwise each tree path that is an evidence file of one of the ticket's `@ui` scenarios
 * is judged from its first bytes; a path whose bytes could not be read is left out.
 */
export function withEvidenceBytes(root: string, snapshot: RepoSnapshot, id: string): RepoSnapshot {
  if (!uiRuleApplies(snapshot, id)) return snapshot;
  const tags = [...uiTags(snapshot, id)];
  const found: Record<string, 'ok' | 'empty' | 'unknown-type'> = {};
  for (const path of snapshot.tree) {
    if (!tags.some((tag) => isEvidenceFile(path, id, tag))) continue;
    const head = firstBytes(root, path);
    if (head !== undefined) found[path] = judgeHead(head);
  }
  return { ...snapshot, evidenceBytes: { ...snapshot.evidenceBytes, ...found } };
}
