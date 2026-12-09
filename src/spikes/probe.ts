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
    case 'bug':
      return probeBug(issueKey);
    default:
      if (name.startsWith('sla ')) return probeSla(name.slice(4).trim());
      if (name.startsWith('bulk ')) return probeBulk(name.slice(5));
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

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{0,9}-[1-9]\d{0,8}$/;
const ORGANIZATIONS_SCHEMA = 'com.atlassian.servicedesk:sd-customer-organizations';

/** Finds the Organizations custom field id through GET /rest/api/3/field. */
async function findOrganizationsFieldId(): Promise<string | null> {
  const response = await api.asUser().requestJira(route`/rest/api/3/field`);
  if (!response.ok) return null;
  const fields = (await response.json()) as { id: string; schema?: { custom?: string } }[];
  return fields.find((f) => f.schema?.custom === ORGANIZATIONS_SCHEMA)?.id ?? null;
}

/**
 * POST /rest/api/3/issue/bulkfetch as the user for a comma-separated key list.
 * Reports the HTTP status, how many issues came back, which keys are in
 * issueErrors and the Organizations field id.
 */
async function probeBulk(csv: string): Promise<string> {
  const keys = csv
    .split(',')
    .map((k) => k.trim())
    .filter((k) => k.length > 0);
  if (keys.length === 0 || keys.length > 10 || !keys.every((k) => ISSUE_KEY.test(k))) {
    return 'invalid keys';
  }
  const orgFieldId = await findOrganizationsFieldId();
  const fields = ['status', 'project', 'reporter'];
  if (orgFieldId) fields.push(orgFieldId);
  const response = await api.asUser().requestJira(route`/rest/api/3/issue/bulkfetch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ issueIdsOrKeys: keys, fields }),
  });
  if (!response.ok) return `status ${response.status}`;
  const body = (await response.json()) as {
    issues?: { key: string }[];
    issueErrors?: unknown;
  };
  return (
    `status ${response.status}; orgFieldId ${orgFieldId ?? 'not found'}; ` +
    `issues ${body.issues?.length ?? 0} [${(body.issues ?? []).map((i) => i.key).join(', ')}]; ` +
    `body keys [${Object.keys(body).join(', ')}]; issueErrors ${JSON.stringify(body.issueErrors ?? null).slice(0, 400)}`
  );
}

/**
 * GET /rest/api/3/issue/{key} with the fields the bug view needs. Reports the
 * status, the field names returned, the priority name, the project type and
 * the number of issue links.
 */
async function probeBug(issueKey: string): Promise<string> {
  if (!ISSUE_KEY.test(issueKey)) return 'invalid key';
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,priority,project,issuelinks`);
  if (!response.ok) return `status ${response.status}`;
  const body = (await response.json()) as {
    fields?: {
      priority?: { name?: string } | null;
      project?: { projectTypeKey?: string };
      issuelinks?: unknown[];
    };
  };
  const fields = body.fields ?? {};
  return (
    `status ${response.status}; fields ${Object.keys(fields).join(', ')}; ` +
    `priority ${fields.priority?.name ?? 'none'}; projectType ${fields.project?.projectTypeKey ?? '?'}; ` +
    `links ${fields.issuelinks?.length ?? 0}`
  );
}
