import { describe, expect, it } from 'vitest';
import {
  callArguments,
  importersOf,
  isUnder,
  listSourceFiles,
  resolveSpecifier,
} from './source-scan';

const files = listSourceFiles();

/** Per ADR-0019 this may only ever contain src/adapters/live/jira-jsm-app-checked.ts. */
const ASAPP_ALLOWLIST: string[] = [];
const APP_CHECKED_ADAPTER = 'src/adapters/live/jira-jsm-app-checked.ts';
const PUT_ALLOWLIST = ['src/adapters/live/demo-data-live.ts'];

const fileNamed = (path: string) => files.find((file) => file.path === path);

describe('source layout', () => {
  it('finds the source files it is meant to guard', () => {
    expect(files.length).toBeGreaterThan(20);
    expect(fileNamed('src/domain/impact/score.ts')).toBeDefined();
  });

  it('AC-23/AC-51: no source file calls asApp( outside the allowlist', () => {
    const offenders = files
      .filter((file) => /\basApp\s*\(/.test(file.code))
      .map((file) => file.path)
      .filter((path) => !ASAPP_ALLOWLIST.includes(path));
    expect(offenders).toEqual([]);
  });

  it('ADR-0019: the asApp allowlist can only hold the app-checked adapter', () => {
    expect(ASAPP_ALLOWLIST.filter((path) => path !== APP_CHECKED_ADAPTER)).toEqual([]);
  });

  it('ADR-0019: only src/actions/** may import the app-checked adapter', () => {
    const importers = importersOf(files, APP_CHECKED_ADAPTER);
    expect(importers.filter((path) => !path.startsWith('src/actions/'))).toEqual([]);
  });

  it('only the seeder, the admin resolver and the adapters may import the demo data port', () => {
    const importers = importersOf(files, 'src/ports/demo-data.ts');
    expect(importers.length).toBeGreaterThan(0);
    const allowed = (path: string) =>
      path.startsWith('src/services/seeder/') ||
      path === 'src/resolvers/admin.ts' ||
      path.startsWith('src/adapters/');
    expect(importers.filter((path) => !allowed(path))).toEqual([]);
  });

  it('AC-9: src/domain imports nothing outside src/domain and no package', () => {
    const domain = files.filter((file) => file.path.startsWith('src/domain/'));
    expect(domain.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of domain) {
      for (const spec of file.specifiers) {
        const resolved = resolveSpecifier(file.path, spec);
        if (resolved === null || !isUnder(resolved, 'src/domain')) offenders.push(`${file.path} -> ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('no priority edits', () => {
  it('AC-32: JiraJsmPort has createRelatesLink as its only writing method', () => {
    const port = fileNamed('src/ports/jira-jsm.ts');
    expect(port).toBeDefined();
    const body = /interface JiraJsmPort\s*\{([\s\S]*?)\n\}/.exec(port!.code)?.[1] ?? '';
    const methods = [...body.matchAll(/^\s*(\w+)\s*\(/gm)].map((match) => match[1]);
    expect(methods.sort()).toEqual(
      [
        'createRelatesLink',
        'getBug',
        'getDraftFields',
        'getJsmStatus',
        'getRequests',
        'getSla',
        'listServiceDesks',
        'searchRequests',
      ].sort(),
    );
    const writing = methods.filter((name) => /^(create|set|update|edit|delete|add|link|move|put|post|transition|assign|remove)/i.test(name));
    expect(writing).toEqual(['createRelatesLink']);
  });

  it('AC-32: only the demo data adapter sends a PUT', () => {
    const offenders = files
      .filter((file) => /['"]PUT['"]/.test(file.code))
      .map((file) => file.path)
      .filter((path) => !PUT_ALLOWLIST.includes(path));
    expect(offenders).toEqual([]);
  });

  it('AC-32: no PUT body in the demo data adapter mentions priority', () => {
    const adapter = fileNamed('src/adapters/live/demo-data-live.ts');
    expect(adapter).toBeDefined();
    const bodies = callArguments(adapter!.code, 'put');
    expect(bodies.length).toBeGreaterThan(0);
    // Only setPriority may edit a priority: one PUT, to the work item itself, with the id as its only field.
    const mentioning = bodies.filter((body) => /priority/i.test(body));
    expect(mentioning).toHaveLength(1);
    expect(mentioning[0].replace(/\s+/g, '')).toBe('{fields:{priority:{id:priorityId}}}');
  });

  it('AC-32: no source outside the demo data adapter sets a priority field', () => {
    const setsPriority = /\bpriority\s*:\s*[{'"]|['"]priority['"]\s*:|\.priority\s*=[^=]/;
    const offenders = files
      .filter((file) => file.path !== 'src/adapters/live/demo-data-live.ts')
      .filter((file) => setsPriority.test(file.code))
      .map((file) => file.path);
    expect(offenders).toEqual([]);
  });

  it('AC-32: the demo data adapter sets priority only when creating the seeded bug and in setPriority', () => {
    const adapter = fileNamed('src/adapters/live/demo-data-live.ts');
    const lines = adapter!.code.split('\n').filter((line) => /\bpriority\s*:\s*\{/.test(line));
    expect(lines).toHaveLength(2);
    expect(adapter!.code).toMatch(/route`\/rest\/api\/3\/issue`,\s*post\(\{ fields: \{ \.\.\.fields, priority/);
    expect(adapter!.code).toMatch(/async setPriority\(key: string, priorityId: string\)[\s\S]*?put\(\{ fields: \{ priority: \{ id: priorityId \} \} \}\)/);
  });
});
