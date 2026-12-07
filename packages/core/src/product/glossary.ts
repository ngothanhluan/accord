// The glossary file of a repository: where its path is named and which two sample entries the template shipped before glossary entries had a grammar. Pure: no I/O and no `node:` import.
export const GLOSSARY_FILE = 'accord/product/glossary.md';

/** The two sample entries the template shipped before 0.32.0, copied as they stood; a file that still holds one is not asked to be anything else and the sample counts for nothing. */
export const LEGACY_GLOSSARY_SAMPLES: readonly string[] = [
  '- **Sample term** — what the term means to the business, in one sentence',
  '- **Another sample term** — replace both entries with the words your team actually uses',
];
