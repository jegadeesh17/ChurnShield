import type { ErrorCode } from './log';

/** One fixed string per error code. Jira bodies and exception texts never reach users, Rovo or logs. */
export const MESSAGES: Record<ErrorCode, string> = {
  'jsm-missing': 'ChurnShield needs Jira Service Management on this site.',
  'not-engineering': 'ChurnShield analyses engineering work items.',
  'not-visible': 'You cannot view this work item.',
  transient: 'Could not load customer requests. Try again.',
  'api-error': 'Could not load customer requests.',
  'invalid-input': 'The request was not valid. Check the issue keys and try again.',
  'not-admin': 'Only Jira administrators can manage demo data.',
  blocked: 'This action is not available on this site.',
  unexpected: 'Something went wrong. Try again.',
};

/** Text shown in panel and admin page when JSM is missing (information, not an error). */
export const REQUIRES_JSM = 'Requires Jira Service Management';

export function messageFor(code: ErrorCode): string {
  return MESSAGES[code];
}
