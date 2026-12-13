// The ticket statuses that mean "finished, not live work". `closed` is what a finished ticket says; the older `archived` is still accepted and read as closed.

/** The two values a finished ticket may carry. Only `closed` is ever written; `archived` stays readable for tickets that already say it. */
export const CLOSED_STATUSES = ['closed', 'archived'] as const;

/** True for `closed` and for the legacy `archived`, which is read as closed and never written. */
export function isClosedStatus(status: string | undefined): boolean {
  return status !== undefined && (CLOSED_STATUSES as readonly string[]).includes(status);
}

/**
 * True for closed, the legacy archived and dropped: for a reader where the status alone decides whether a ticket is still live work.
 * A reader that also reads the ticket's records (the after-merge rule audit, the done count) does not use it, because a closed ticket still has records to read.
 */
export function isTerminalStatus(status: string | undefined): boolean {
  return isClosedStatus(status) || status === 'dropped';
}
