import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { evaluateRuns, formatReport, parseRun, runsForDataset, type EvalCases } from './score';

const here = dirname(fileURLToPath(import.meta.url));
const runsDir = join(here, 'runs');
const cases = JSON.parse(readFileSync(join(here, 'cases.json'), 'utf8')) as EvalCases;
if (!Number.isInteger(cases.datasetVersion)) throw new Error('eval/cases.json needs an integer datasetVersion');
const runs = runsForDataset(
  cases,
  readdirSync(runsDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => parseRun(JSON.parse(readFileSync(join(runsDir, f), 'utf8')))),
);

describe('agent evaluation (AC-33, ADR-0020)', () => {
  if (runs.length === 0) {
    process.stdout.write(
      `Agent evaluation skipped: no recorded runs in eval/runs/ for dataset version ${cases.datasetVersion}.\n`,
    );
  }

  it.skipIf(runs.length === 0)('meets recall, precision and injection thresholds over the recorded runs', () => {
    const report = evaluateRuns(cases, runs);
    process.stdout.write(formatReport(report));
    expect(report.failures).toEqual([]);
  });
});
