import api, { route } from '@forge/api';

/**
 * Temporary developer probes for platform spikes. Returns only status codes,
 * field names and counts, never raw customer text. Removed before M1 ends.
 */
export async function runProbe(name: string, issueKey: string): Promise<string> {
  switch (name) {
    case 'ping':
      return 'ok';
    case 'jsmInfo':
      return probeJsmInfo();
    default:
      if (name.startsWith('sla ')) return probeSla(name.slice(4).trim());
      return `unknown probe (issue ${issueKey})`;
  }
}

/**
 * GET /rest/servicedeskapi/info as the user. Reports the status and each
 * top-level field with its type. The info body is site version data, not
 * customer data, so its scalar values (except `_links`) are included to build
 * a fixture.
 */
async function probeJsmInfo(): Promise<string> {
  const response = await api.asUser().requestJira(route`/rest/servicedeskapi/info`);
  if (!response.ok) return `status ${response.status}`;
  const body = (await response.json()) as Record<string, unknown>;
  const fields = Object.entries(body).map(([key, value]) =>
    key === '_links' || typeof value === 'object'
      ? `${key}:${typeof value}`
      : `${key}=${String(value)}`,
  );
  return `status ${response.status}; fields ${fields.join(', ')}`;
}

interface SlaCycle {
  breached?: boolean;
  paused?: boolean;
  breachTime?: { epochMillis?: number };
  remainingTime?: { millis?: number };
}
interface SlaMetric {
  name?: string;
  ongoingCycle?: SlaCycle;
  completedCycles?: unknown[];
}

/**
 * GET /rest/servicedeskapi/request/{key}/sla as the user. Reports, per metric,
 * whether an ongoing cycle exists and its breached, paused, breach time and
 * remaining time. Metric names come from project configuration, not customers.
 */
async function probeSla(requestKey: string): Promise<string> {
  if (!/^[A-Z][A-Z0-9_]{0,9}-[1-9]\d{0,8}$/.test(requestKey)) return 'invalid key';
  const response = await api
    .asUser()
    .requestJira(route`/rest/servicedeskapi/request/${requestKey}/sla`);
  if (!response.ok) return `status ${response.status}`;
  const body = (await response.json()) as { values?: SlaMetric[] };
  const metrics = body.values ?? [];
  const parts = metrics.map((metric) => {
    const cycle = metric.ongoingCycle;
    const completed = metric.completedCycles?.length ?? 0;
    if (!cycle) return `${metric.name ?? '?'}: no ongoing cycle, completed ${completed}`;
    return (
      `${metric.name ?? '?'}: ongoing breached=${String(cycle.breached)} ` +
      `paused=${String(cycle.paused)} breachAt=${String(cycle.breachTime?.epochMillis)} ` +
      `remainingMs=${String(cycle.remainingTime?.millis)}, completed ${completed}`
    );
  });
  return `status ${response.status}; metrics ${metrics.length}; ${parts.join(' | ')}`;
}
