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
