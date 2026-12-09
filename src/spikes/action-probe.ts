import api, { route } from '@forge/api';

interface ProbePayload {
  bugKey?: unknown;
  inputs?: Record<string, unknown>;
  context?: { jira?: { issueKey?: unknown } };
}

const KEY = /^[A-Z][A-Z0-9_]{0,9}-[1-9]\d{0,8}$/;

/** Temporary probe: reports payload key names and an asUser status, never values. */
async function probe(payload: unknown, secondArg: unknown): Promise<Record<string, unknown>> {
  const p = (payload ?? {}) as ProbePayload;
  const topLevelKeys = Object.keys(p).sort();
  const inputKeys = p.inputs && typeof p.inputs === 'object' ? Object.keys(p.inputs).sort() : null;
  const contextKeys = p.context && typeof p.context === 'object' ? Object.keys(p.context).sort() : null;
  const jiraKeys = p.context?.jira && typeof p.context.jira === 'object' ? Object.keys(p.context.jira).sort() : null;
  const second = secondArg && typeof secondArg === 'object' ? Object.keys(secondArg as object).sort() : null;
  const bugKey = [p.bugKey, p.inputs?.bugKey, p.context?.jira?.issueKey].find(
    (v): v is string => typeof v === 'string' && KEY.test(v),
  );
  let asUserStatus: number | string = 'no bug key';
  if (bugKey) {
    try {
      const response = await api.asUser().requestJira(route`/rest/api/3/issue/${bugKey}?fields=summary`);
      asUserStatus = response.status;
    } catch {
      asUserStatus = 'threw';
    }
  }
  return {
    topLevelKeys,
    bugKeyAtTopLevel: typeof p.bugKey === 'string',
    bugKeyUnderInputs: typeof p.inputs?.bugKey === 'string',
    inputKeys,
    contextKeys,
    jiraContextKeys: jiraKeys,
    issueKeyInContext: typeof p.context?.jira?.issueKey === 'string',
    secondArgKeys: second,
    asUserStatus,
  };
}

export const findCandidatesProbe = (payload: unknown, second?: unknown) => probe(payload, second);
/** Temporary S9 probe: returns only summary and status of the bug, nothing else. */
export const getDraftContextProbe = async (payload: unknown) => {
  const p = (payload ?? {}) as { bugKey?: unknown };
  const bugKey = typeof p.bugKey === 'string' && KEY.test(p.bugKey) ? p.bugKey : null;
  if (!bugKey) return { error: 'A bug key is required.' };
  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${bugKey}?fields=summary,status`);
    if (!response.ok) return { error: 'Could not read the bug.' };
    const body = (await response.json()) as { fields?: { summary?: string; status?: { name?: string } } };
    return { summary: body.fields?.summary ?? '', status: body.fields?.status?.name ?? '' };
  } catch {
    return { error: 'Could not read the bug.' };
  }
};

/** Temporary probe for the link-requests confirmation check: echoes the received keys, creates no link. */
export const linkRequestsProbe = async (payload: unknown) => {
  const p = (payload ?? {}) as { bugKey?: unknown; requestKeys?: unknown };
  const bugKey = typeof p.bugKey === 'string' && KEY.test(p.bugKey) ? p.bugKey : null;
  const requestKeys = typeof p.requestKeys === 'string' ? p.requestKeys.split(',').map((s) => s.trim()).filter((s) => KEY.test(s)) : [];
  return { status: 'ok', message: 'Probe only: no link was created.', received: { bugKey, requestKeys }, linked: [] as string[] };
};
