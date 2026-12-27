// The one pattern for a full commit id that git printed. git's ids are 40 (SHA-1) or 64 (SHA-256) hex digits, and this wide form takes the whole range between,
// which is enough for text git itself printed. A place that takes exactly 40, or 40 or 64, or upper case too, keeps its own rule under its own name.
export const FULL_SHA_SOURCE = '[0-9a-f]{40,64}';
export const FULL_SHA = new RegExp(`^${FULL_SHA_SOURCE}$`);
