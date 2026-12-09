import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ROOT } from './source-scan';

interface Manifest {
  modules: Record<string, Array<Record<string, unknown>>>;
  permissions: { scopes: string[]; external?: unknown };
  app: { runtime: { name: string } };
}

const manifest = parse(readFileSync(join(ROOT, 'manifest.yml'), 'utf8')) as Manifest;

const EXPECTED_SCOPES = [
  'read:jira-work',
  'write:jira-work',
  'read:servicedesk-request',
  'write:servicedesk-request',
  'manage:servicedesk-customer',
  'storage:app',
];

describe('manifest', () => {
  it('AC-50: requests exactly the six scopes listed in the architecture', () => {
    expect([...manifest.permissions.scopes].sort()).toEqual([...EXPECTED_SCOPES].sort());
  });

  it('AC-48: declares no external fetch permissions', () => {
    expect(manifest.permissions).not.toHaveProperty('external');
  });

  it('AC-48: declares no Forge LLM module and no rovo:skill', () => {
    const moduleKeys = Object.keys(manifest.modules);
    expect(moduleKeys.filter((key) => /llm/i.test(key))).toEqual([]);
    expect(moduleKeys).not.toContain('rovo:skill');
  });

  it('AC-18: link-requests is a CREATE action and the two read actions are GET', () => {
    const verbs = Object.fromEntries(
      manifest.modules.action.map((action) => [action.key as string, action.actionVerb as string]),
    );
    expect(verbs).toEqual({
      'find-candidate-requests': 'GET',
      'link-requests': 'CREATE',
      'get-draft-context': 'GET',
    });
  });

  it('runs on nodejs24.x', () => {
    expect(manifest.app.runtime.name).toBe('nodejs24.x');
  });
});
