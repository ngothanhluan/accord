// The secret check of a product line: a proposed line (a reviewer's or the verifier's), and every line the product writer is asked to write. A line is refused when it holds a key shape or a
// URL with credentials in it, because a line like that becomes text every agent reads and every pull request shows. The list is fixed shapes in this file and no list of names: it is
// deterministic, it commits no customer name to a public repository, and a shape it does not know passes (the list grows by release). The reason never quotes the line. Pure: no I/O and no `node:` import.

export interface SecretProblem {
  reason: string;
}

// Each pattern opens with literal text or a bounded class, so a long line is read in linear time.
const SHAPES: readonly { name: string; pattern: RegExp }[] = [
  { name: 'cloud access key id', pattern: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA|AIPA)[A-Z0-9]{16}\b/ },
  { name: 'cloud storage account key', pattern: /\bAccountKey=[A-Za-z0-9+/]{40,}={0,2}/ },
  { name: 'google api key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'code host token', pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { name: 'code host fine-grained token', pattern: /\bgithub_pat_[A-Za-z0-9_]{22,}/ },
  { name: 'code host access token', pattern: /\bglpat-[A-Za-z0-9_-]{20,}/ },
  { name: 'package registry token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { name: 'chat service token', pattern: /\bxox[abeprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'payment service key', pattern: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/ },
  { name: 'mail service key', pattern: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/ },
  { name: 'model provider key', pattern: /\bsk-[A-Za-z0-9_-]{32,}/ },
  { name: 'private key header', pattern: /-----BEGIN (?:[A-Z0-9]{2,10} ){0,3}PRIVATE KEY(?: BLOCK)?-----/ },
  { name: 'JSON web token', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/ },
];

// `scheme://user:secret@host`: the part after `://` is a user, a colon, a password and an at sign, none of them holding a slash, a space or another at sign.
const CREDENTIALED_URL = /:\/\/[^\s/@:]+:[^\s/@]+@/;

/**
 * Why `text` may not be recorded or written as product text, or undefined when it may. `text` is one line or several; the first shape found decides. The reason names the kind of shape and
 * never repeats what was found.
 */
export function secretProblem(text: string): SecretProblem | undefined {
  for (const shape of SHAPES) {
    if (shape.pattern.test(text)) return { reason: `holds a key shape (${shape.name})` };
  }
  if (CREDENTIALED_URL.test(text)) return { reason: 'holds a credentialed URL (a user and a password before the host)' };
  return undefined;
}

/** The fix every refusal of a secret names. */
export const SECRET_FIX = 'remove the secret; evidence names a path and a symbol only';
