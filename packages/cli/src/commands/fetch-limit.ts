// How long a fetch may take. It lives here so a test can mock it.
export function fetchLimitMs(): number {
  return 30_000;
}

// The dashboard and the panel wait for this one fetch, so it is bounded tighter than a ticket command's, and mockable apart from it.
export function dashboardFetchLimitMs(): number {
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
