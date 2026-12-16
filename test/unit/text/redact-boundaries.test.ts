import { describe, expect, it } from 'vitest';
import { redact } from '../../../src/domain/text';

describe('AC-90: a date or version number keeps its value when it sits next to other digits', () => {
  it.each(['2026-12-16', '16/12/2026', 'v10.2.3.4567'])('leaves %s unchanged on its own', (value) => {
    expect(redact(value, [])).toBe(value);
  });

  it('leaves a date that is followed by a time unchanged', () => {
    expect(redact('Started 2026-12-16 10:30 UTC', [])).toBe('Started 2026-12-16 10:30 UTC');
  });

  it('leaves two dates separated by a space unchanged', () => {
    expect(redact('2026-12-16 2026-12-17', [])).toBe('2026-12-16 2026-12-17');
  });

  it('still redacts a phone number with a country code and separators', () => {
    expect(redact('+1 (555) 123-4567', [])).toBe('[redacted]');
  });
});
