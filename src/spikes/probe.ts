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
      if (name.startsWith('seedWrite ')) return probeSeedWrite(name.slice(10));
      if (name.startsWith('seedDeleteCheck ')) return probeSeedDeleteCheck(name.slice(16));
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
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,9}$/;
const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };
const SPIKE_PREFIX = 'ChurnShield spike';
const SPIKE_ORG = 'Spike Org [demo]';
type Json = Record<string, unknown>;
interface Step {
  status: number | string;
  body: Json | null;
}
/** Reads an optional JSON body without ever throwing (204 and empty bodies give null). */
async function readJson(response: { text(): Promise<string> }): Promise<Json | null> {
  try {
    const text = await response.text();
    return text ? (JSON.parse(text) as Json) : null;
  } catch {
    return null;
  }
}
function adf(text: string): Json {
  return {
    type: 'doc',
    version: 1,
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  };
}
/**
 * Writes the dev site's own spike data as the signed-in admin: one bug and two
 * requests named 'ChurnShield spike ...', labels, a seed issue property, one
 * organization, a Relates link, a public comment and a 'Waiting for customer'
 * transition. Argument: "<serviceProjectKey> <engineeringProjectKey>".
 * Reports each step's HTTP status and the created keys (no customer text).
 */
async function probeSeedWrite(argument: string): Promise<string> {
  const [serviceKey, engKey] = argument.trim().split(/\s+/);
  if (!serviceKey || !engKey || !PROJECT_KEY.test(serviceKey) || !PROJECT_KEY.test(engKey)) {
    return 'invalid project keys';
  }
  const out: string[] = [];
  const call = async (label: string, path: ReturnType<typeof route>, init?: { method: string; body?: unknown }) => {
    const response = await api.asUser().requestJira(path, {
      method: init?.method ?? 'GET',
      headers: JSON_HEADERS,
      ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    const step: Step = { status: response.status, body: await readJson(response) };
    out.push(`${label} ${step.status}`);
    return step;
  };
  const ok = (s: Step) => typeof s.status === 'number' && s.status >= 200 && s.status < 300;

  const desks = await call('desks', route`/rest/servicedeskapi/servicedesk?limit=50`);
  const desk = ((desks.body?.values as Json[] | undefined) ?? []).find((d) => d.projectKey === serviceKey);
  if (!desk) return `${out.join(' | ')} | service desk ${serviceKey} not found`;
  const deskId = String(desk.id);
  const types = await call('requesttypes', route`/rest/servicedeskapi/servicedesk/${deskId}/requesttype?limit=50`);
  let requestTypeId: string | null = null;
  for (const type of (types.body?.values as Json[] | undefined) ?? []) {
    const typeId = String(type.id);
    const fieldsStep = await call(`fields ${typeId}`, route`/rest/servicedeskapi/servicedesk/${deskId}/requesttype/${typeId}/field`);
    const required = ((fieldsStep.body?.requestTypeFields as Json[] | undefined) ?? [])
      .filter((f) => f.required === true)
      .map((f) => String(f.fieldId));
    if (ok(fieldsStep) && required.length > 0 && required.every((f) => f === 'summary' || f === 'description')) {
      requestTypeId = typeId;
      out.push(`requestType ${typeId} required [${required.join(',')}]`);
      break;
    }
  }
  if (!requestTypeId) return `${out.join(' | ')} | no request type with only summary/description required`;

  const metaStep = await call('issuetypes', route`/rest/api/3/issue/createmeta/${engKey}/issuetypes`);
  const issueTypes = ((metaStep.body?.issueTypes as Json[] | undefined) ?? []).filter((t) => t.subtask !== true);
  const bugType = issueTypes.find((t) => t.name === 'Bug') ?? issueTypes[0];
  if (!bugType) return `${out.join(' | ')} | no issue type in ${engKey}`;
  out.push(`bugType ${String(bugType.name)}`);

  const bugFields = {
    project: { key: engKey },
    issuetype: { id: String(bugType.id) },
    summary: `${SPIKE_PREFIX} bug`,
    description: adf('Spike item created by ChurnShield. Safe to delete.'),
  };
  let bug = await call('createBug+Low', route`/rest/api/3/issue`, {
    method: 'POST',
    body: { fields: { ...bugFields, priority: { name: 'Low' } } },
  });
  if (!ok(bug)) {
    bug = await call('createBug', route`/rest/api/3/issue`, { method: 'POST', body: { fields: bugFields } });
  }
  const bugKey = bug.body?.key ? String(bug.body.key) : null;

  const requestKeys: string[] = [];
  const requestIds: string[] = [];
  for (const n of [1, 2]) {
    const created = await call(`createRequest${n}`, route`/rest/servicedeskapi/request`, {
      method: 'POST',
      body: {
        serviceDeskId: deskId,
        requestTypeId,
        requestFieldValues: {
          summary: `${SPIKE_PREFIX} request ${n}`,
          description: 'Spike item created by ChurnShield. Safe to delete.',
        },
      },
    });
    if (created.body?.issueKey) {
      requestKeys.push(String(created.body.issueKey));
      requestIds.push(String(created.body.issueId));
    }
    if (n === 1 && created.body) out.push(`requestCreateBodyKeys [${Object.keys(created.body).join(',')}]`);
  }
  const all = [bugKey, ...requestKeys].filter((k): k is string => k !== null);

  const orgFieldId = await findOrganizationsFieldId();
  out.push(`orgField ${orgFieldId ?? 'not found'}`);
  for (const key of all) {
    await call(`labels ${key}`, route`/rest/api/3/issue/${key}`, {
      method: 'PUT',
      body: { update: { labels: [{ add: 'churnshield-demo' }, { add: 'churnshield-demo-spike' }] } },
    });
    await call(`property ${key}`, route`/rest/api/3/issue/${key}/properties/churnshield-seed`, {
      method: 'PUT',
      body: { seedId: 'spike', itemId: key },
    });
  }
  if (all[0]) {
    const prop = await call(`readProperty ${all[0]}`, route`/rest/api/3/issue/${all[0]}/properties/churnshield-seed`);
    out.push(`propertyBody ${JSON.stringify(prop.body).slice(0, 300)}`);
  }

  const org = await call('createOrganization', route`/rest/servicedeskapi/organization`, {
    method: 'POST',
    body: { name: SPIKE_ORG },
  });
  const orgId = org.body?.id ? String(org.body.id) : null;
  out.push(`organizationBody ${JSON.stringify(org.body).slice(0, 300)}`);
  if (orgId) {
    await call('addOrgToDesk', route`/rest/servicedeskapi/servicedesk/${deskId}/organization`, {
      method: 'POST',
      body: { organizationId: Number(orgId) },
    });
    if (orgFieldId && requestKeys[0]) {
      const variants: [string, unknown][] = [
        ['numberArray', [Number(orgId)]],
        ['stringArray', [orgId]],
        ['idObjectArray', [{ id: orgId }]],
      ];
      for (const [name, value] of variants) {
        const set = await call(`setOrgField ${name}`, route`/rest/api/3/issue/${requestKeys[0]}`, {
          method: 'PUT',
          body: { fields: { [orgFieldId]: value } },
        });
        if (ok(set)) {
          const check = await call('readOrgField', route`/rest/api/3/issue/${requestKeys[0]}?fields=${orgFieldId}`);
          const value2 = (check.body?.fields as Json | undefined)?.[orgFieldId];
          out.push(`orgFieldValue count ${Array.isArray(value2) ? value2.length : 'n/a'}`);
          break;
        }
      }
    }
  }
  if (bugKey && requestKeys[0]) {
    await call('relatesLink', route`/rest/api/3/issueLink`, {
      method: 'POST',
      body: {
        type: { name: 'Relates' },
        inwardIssue: { key: bugKey },
        outwardIssue: { key: requestKeys[0] },
      },
    });
  }
  const shaped = requestKeys[1];
  if (shaped) {
    await call(`publicComment ${shaped}`, route`/rest/servicedeskapi/request/${shaped}/comment`, {
      method: 'POST',
      body: { body: 'Thanks, we are investigating.', public: true },
    });
  }
  const waiting = requestKeys[0];
  if (waiting) {
    const transitions = await call(`transitions ${waiting}`, route`/rest/servicedeskapi/request/${waiting}/transition`);
    const names = ((transitions.body?.values as Json[] | undefined) ?? []).map((t) => String(t.name));
    out.push(`transitionNames [${names.join(', ')}]`);
    const wait = ((transitions.body?.values as Json[] | undefined) ?? []).find((t) =>
      /waiting for customer/i.test(String(t.name)),
    );
    if (wait) {
      await call('waitingForCustomer', route`/rest/servicedeskapi/request/${waiting}/transition`, {
        method: 'POST',
        body: { id: String(wait.id) },
      });
    } else {
      out.push('waitingForCustomer transition not available');
    }
  }
  return `${out.join(' | ')} | keys bug=${bugKey ?? 'none'} requests=${requestKeys.join(',')} requestIds=${requestIds.join(',')} org=${orgId ?? 'none'} deskId=${deskId}`;
}
/**
 * Deletes only the items created by 'seedWrite'. Argument:
 * "<KEY,KEY,KEY> <organizationId>". An issue is deleted only if its summary
 * starts with 'ChurnShield spike' and it carries the 'churnshield-seed'
 * property; the organization only if its name is 'Spike Org [demo]'.
 */
async function probeSeedDeleteCheck(argument: string): Promise<string> {
  const [csv, orgId] = argument.trim().split(/\s+/);
  const keys = (csv ?? '').split(',').filter((k) => k.length > 0);
  if (keys.length === 0 || keys.length > 5 || !keys.every((k) => ISSUE_KEY.test(k))) return 'invalid keys';
  const out: string[] = [];
  for (const key of keys) {
    const issue = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary`, { headers: JSON_HEADERS });
    const body = issue.ok ? await readJson(issue) : null;
    const summary = String(((body?.fields as Json | undefined) ?? {}).summary ?? '');
    const prop = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/properties/churnshield-seed`, { headers: JSON_HEADERS });
    if (!summary.startsWith(SPIKE_PREFIX) || !prop.ok) {
      out.push(`${key} skipped (not a spike item; get ${issue.status}, property ${prop.status})`);
      continue;
    }
    const del = await api.asUser().requestJira(route`/rest/api/3/issue/${key}`, { method: 'DELETE' });
    out.push(`delete ${key} ${del.status}`);
  }
  if (orgId && /^\d{1,12}$/.test(orgId)) {
    const org = await api.asUser().requestJira(route`/rest/servicedeskapi/organization/${orgId}`, { headers: JSON_HEADERS });
    const orgBody = org.ok ? await readJson(org) : null;
    if (orgBody?.name === SPIKE_ORG) {
      const del = await api.asUser().requestJira(route`/rest/servicedeskapi/organization/${orgId}`, { method: 'DELETE', headers: JSON_HEADERS });
      out.push(`delete organization ${orgId} ${del.status}`);
    } else {
      out.push(`organization ${orgId} skipped (get ${org.status})`);
    }
  }
  return out.join(' | ');
}