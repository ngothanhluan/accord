// How long a fetch may take. It lives here so a test can mock it.
export function fetchLimitMs(): number {
  return 30_000;
}

// The dashboard and the panel wait for this one fetch, so it is bounded tighter than a ticket command's, and mockable apart from it.
export function dashboardFetchLimitMs(): number {
  return 10_000;
}

// A session start waits for the one read of the pull requests that wait for the person, so the limit is short and covers the whole read, the git reads before the call of gh included: a read that takes longer says nothing
// and the session starts. It stays under 5 s, since stopping gh and starting each process come on top. The read usually takes about a second.
export function prReadLimitMs(): number {
  return 4_500;
}

// The dashboard is asked for, and shows the same read, so it may wait longer for it.
export function dashboardPrReadLimitMs(): number {
  return 10_000;
}

// The hook clean starts no new branch, entry or folder after 300 s, well below the hook's 600 s timeout, so the one it started still finishes in time.
export function cleanBudgetMs(): number {
  return 300_000;
}

// The audit's read of the whole tracked tree stops after this long, so a large repository cannot make `accord audit` slow; mockable like cleanBudgetMs, and a cut scan says so in its own fact.
export function slopScanBudgetMs(): number {
  return 10_000;
}
