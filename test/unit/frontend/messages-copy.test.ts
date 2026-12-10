import { describe, expect, it } from 'vitest';
import { SEED_OTHER_ADMIN, candidatesFoundMessage, linkResultMessage } from '../../../src/shared/messages';

describe('user-facing counts and refusals', () => {
  it('uses the singular and the plural for linked requests and skipped keys', () => {
    expect(linkResultMessage(1, 0)).toContain('Linked 1 request to the bug.');
    expect(linkResultMessage(3, 0)).toContain('Linked 3 requests to the bug.');
    expect(linkResultMessage(2, 1)).toContain('1 key was not linked;');
    expect(linkResultMessage(2, 3)).toContain('3 keys were not linked;');
  });

  it('never mentions a "rejected" field or a "(s)" suffix', () => {
    for (const text of [linkResultMessage(0, 2), linkResultMessage(1, 1), candidatesFoundMessage(1), candidatesFoundMessage(4)]) {
      expect(text).not.toMatch(/rejected|\(s\)/);
    }
  });

  it('keeps the message for no keys given', () => {
    expect(linkResultMessage(0, 0)).toBe('No request keys were given. Nothing was linked.');
  });

  it('counts found candidates in the singular and the plural', () => {
    expect(candidatesFoundMessage(1)).toContain('Found 1 open customer request not linked');
    expect(candidatesFoundMessage(2)).toContain('Found 2 open customer requests not linked');
  });

  it('tells another administrator that Remove demo data still works for them', () => {
    expect(SEED_OTHER_ADMIN).toContain('Only that administrator can finish it.');
    expect(SEED_OTHER_ADMIN).toContain('Remove demo data works for any Jira administrator.');
  });
});
