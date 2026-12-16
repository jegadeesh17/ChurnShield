/** Limits and thresholds. No secrets live here. */

export { NEAR_BREACH_THRESHOLD_MS } from './domain/impact';
export const MAX_LINKED_REQUESTS = 50;
/** At most this many linked keys, taken in key order, are read for one bug. Jira limits a work item to 1,000 links from 2027-01-11. */
export const MAX_LINKED_KEYS = 200;
export const SLA_CONCURRENCY = 5;
/** Requests read at once when a bulk read of a chunk falls back to one call per key. */
export const REQUEST_READ_CONCURRENCY = 5;
export const CANDIDATE_LIMIT = 20;
export const CANDIDATE_WINDOW_DAYS = 90;
export const MAX_SERVICE_PROJECTS = 25;
export const MAX_LINK_KEYS = 10;
export const EXCERPT_CHARS = 300;
/** Only this much of a description is redacted; the excerpt shown is far shorter, so the rest is never read. */
export const DESCRIPTION_SCAN_CHARS = 4 * EXCERPT_CHARS;
export const STEP_BUDGET_MS = 12_000;
/** No new per-project candidate search starts once an action has run this long. */
export const ACTION_BUDGET_MS = 15_000;
export const SEED_CONCURRENCY = 3;
/** A holder deletes the demo data lock only when at least this long remains before it expires. */
export const LOCK_RELEASE_MARGIN_MS = 20_000;
/** Platform expiry of the demo data lock key: twice the lock's own expiry time, so the key outlives the in-code check by one lock period. */
export const LOCK_PLATFORM_TTL_SECONDS = 120;
/** Platform expiry of a claim key made to take over an expired demo data lock. */
export const LOCK_CLAIM_TTL_SECONDS = 3600;
/** Desks whose eligibility is probed at once when the page reads its status. */
export const PROBE_CONCURRENCY = 3;
/** How long a probed desk eligibility is reused. */
export const ELIGIBILITY_CACHE_MS = 600_000;
export const REQUEST_TIMEOUT_MS = 10_000;
