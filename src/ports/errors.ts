import { NEEDS_AUTHENTICATION_ERR } from '@forge/api/out/api/errors';

/**
 * True for the platform error that asks the user to grant consent.
 * Forge shows its own prompt only when this error leaves the handler untouched.
 */
export function isNeedsAuthentication(err: unknown): boolean {
  return (err as { name?: unknown } | null | undefined)?.name === NEEDS_AUTHENTICATION_ERR;
}

/** Call first in every catch block: throws the consent error unchanged, returns for anything else. */
export function rethrowIfNeedsAuthentication(err: unknown): void {
  if (isNeedsAuthentication(err)) throw err;
}

/** 403 or 404: the user cannot view the thing, or it does not exist. */
export class NotVisibleError extends Error {
  constructor(message = 'not visible') {
    super(message);
    this.name = 'NotVisibleError';
  }
}

/** 5xx, 429 after one retry, network failure, or 10 s timeout. */
export class TransientApiError extends Error {
  constructor(message = 'transient api error') {
    super(message);
    this.name = 'TransientApiError';
  }
}

/** Any other non-2xx response. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message = 'api error') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/**
 * The project's screens reject labels or the Organizations field (a 400). The seed property was already set before
 * the rejected write, so the issue can still be proven as ours and removed.
 */
export class MarkersRejectedError extends Error {
  constructor(message = 'markers rejected') {
    super(message);
    this.name = 'MarkersRejectedError';
  }
}
