import api, { type Route, type APIResponse, type RequestInit } from '@forge/api';
import { REQUEST_TIMEOUT_MS } from '../../config';
import { ApiError, NotVisibleError, TransientApiError, rethrowIfNeedsAuthentication } from '../../ports/errors';

const RETRY_DELAY_MS = 500;

export interface RequestOptions extends RequestInit {
  /** Statuses returned to the caller as they are instead of being mapped to an error. */
  passStatuses?: readonly number[];
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function attempt(path: Route, init: RequestInit): Promise<APIResponse> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TransientApiError('timeout')), REQUEST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([api.asUser().requestJira(path, init), timeout]);
  } catch (error) {
    rethrowIfNeedsAuthentication(error);
    if (error instanceof TransientApiError) throw error;
    throw new TransientApiError('network failure');
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The single door to Jira and JSM REST: every call runs as the current user.
 * Errors carry fixed text only; the response body is never read into a message.
 */
export async function request(path: Route, options: RequestOptions = {}): Promise<APIResponse> {
  const { passStatuses = [], ...init } = options;
  let response = await attempt(path, init);
  if (response.status === 429 && !passStatuses.includes(429)) {
    await sleep(RETRY_DELAY_MS);
    response = await attempt(path, init);
  }
  const { status } = response;
  if (response.ok || passStatuses.includes(status)) return response;
  if (status === 403 || status === 404) throw new NotVisibleError();
  if (status === 429 || status >= 500) throw new TransientApiError(`status ${status}`);
  throw new ApiError(status);
}
