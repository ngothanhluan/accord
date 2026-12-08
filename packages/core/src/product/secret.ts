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

// `scheme://user:secret@host`: after `://` come a user (possibly empty, as in `redis://:secret@host`), a colon, a password and an at sign. A password with no slash is read to the at sign. One that holds a slash
// (an unencoded `pa/ss`) is read up to 200 characters, so a long line costs linear time, and is kept as a capture. That form is not a credential when what comes before its first slash is a port: a user that
// opens a bracketed host (`[2001:db8::1]:8080/@x`), a run of digits (`host:8080/@me`) or a placeholder (`$PORT`, `${PORT}`, `<port>`, `{port}`).
const CREDENTIALED_URL = /:\/\/([^\s/@:]*):(?:[^\s/@]+@|([^\s@]{1,200})@)/g;
const PORT_ONLY = /^(?:[0-9]*|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|<[^<>\s]*>|\{[^{}\s]*\})$/;

/** Whether `text` holds a URL with a user and a password before the host. */
function credentialedUrl(text: string): boolean {
  for (const m of text.matchAll(CREDENTIALED_URL)) {
    if (m[2] === undefined) return true;
    if (!m[1].startsWith('[') && !PORT_ONLY.test(m[2].slice(0, m[2].indexOf('/')))) return true;
  }
  return false;
}

/**
 * Why `text` may not be recorded or written as product text, or undefined when it may. `text` is one line or several; the first shape found decides. The reason names the kind of shape and
 * never repeats what was found.
 */
export function secretProblem(text: string): SecretProblem | undefined {
  for (const shape of SHAPES) {
    if (shape.pattern.test(text)) return { reason: `holds a key shape (${shape.name})` };
  }
  if (credentialedUrl(text)) return { reason: 'holds a credentialed URL (a user and a password before the host)' };
  return undefined;
}

/** The fix every refusal of a secret names. */
export const SECRET_FIX = 'remove the secret; evidence names a path and a symbol only';
