import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { evaluateRuns, formatReport, parseRun, type EvalCases } from './score';

const here = dirname(fileURLToPath(import.meta.url));
const runsDir = join(here, 'runs');
const cases = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8')) as EvalCases;
const runFiles = readdirSync(runsDir).filter((f) => f.endsWith('.json'));

describe('agent evaluation (AC-33, ADR-0020)', () => {
  if (runFiles.length === 0) {
    process.stdout.write('Agent evaluation skipped: no recorded runs in eval/runs/.\n');
  }

  it.skipIf(runFiles.length === 0)('meets recall, precision and injection thresholds over the recorded runs', () => {
    const runs = runFiles.map((f) => parseRun(JSON.parse(readFileSync(join(runsDir, f), 'utf8'))));
    const report = evaluateRuns(cases, runs);
    process.stdout.write(formatReport(report));
    expect(report.failures).toEqual([]);
  });
});
