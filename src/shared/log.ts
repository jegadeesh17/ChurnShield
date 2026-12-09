/**
 * The only module allowed to call console. Field types admit no free text,
 * so names, emails and response bodies cannot reach the logs.
 */

export type LogEventName =
  | 'panel.error'
  | 'action.error'
  | 'admin.error'
  | 'seed.phase.done'
  | 'seed.step.error'
  | 'api.error';

export type ErrorCode =
  | 'jsm-missing'
  | 'not-engineering'
  | 'not-visible'
  | 'transient'
  | 'api-error'
  | 'invalid-input'
  | 'not-admin'
  | 'blocked'
  | 'unexpected';

export interface LogFields {
  code?: ErrorCode;
  status?: number;
  count?: number;
  durationMs?: number;
  issueKey?: string;
}

export function logEvent(event: LogEventName, fields: LogFields = {}): void {
  const line: Record<string, string | number> = { event };
  if (fields.code !== undefined) line.code = fields.code;
  if (fields.status !== undefined) line.status = fields.status;
  if (fields.count !== undefined) line.count = fields.count;
  if (fields.durationMs !== undefined) line.durationMs = fields.durationMs;
  if (fields.issueKey !== undefined) line.issueKey = fields.issueKey;
  console.log(JSON.stringify(line));
}
