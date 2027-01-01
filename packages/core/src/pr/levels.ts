// What accord may post, resolve and start without the owner's yes. The one place that decides it: a command reads the facts, asks here and decides nothing itself. Pure: no Node built-in module.

import type { AccordConfig } from '../model/snapshot.js';

/** How far `review.post` lets accord post without a yes. */
export type PostLevel = 'draft' | 'post' | 'auto';

/** The three keys that say what goes out in the owner's name. */
export interface Posting {
  post: PostLevel;
  resolve: 'on' | 'off';
  attribution: 'on' | 'off';
}

/** The three values with their defaults, and the only reader of the keys. A value the schema would refuse reads as the careful side: draft, no resolving, the attribution line on. */
export function postingOf(config: AccordConfig | undefined): Posting {
  const review = config?.review;
  return {
    post: review?.post === 'post' || review?.post === 'auto' ? review.post : 'draft',
    resolve: review?.resolve === 'on' ? 'on' : 'off',
    attribution: review?.attribution === 'off' ? 'off' : 'on',
  };
}
