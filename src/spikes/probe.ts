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
