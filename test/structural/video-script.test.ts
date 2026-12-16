import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = readFileSync(resolve(__dirname, '../../docs/DEMO_VIDEO_SCRIPT.md'), 'utf8');
const scenes = script.slice(script.indexOf('## Scenes'), script.indexOf('## Narration'));
const sceneRows = scenes.split(/\r?\n/).filter((line) => /^\| \d \|/.test(line));
const sceneRow = (n: number): string => sceneRows.find((line) => line.startsWith(`| ${n} |`)) ?? '';

describe('demo video script opens on the agent (AC-55)', () => {
  it('has a scene table with the scenes in order', () => {
    expect(sceneRows.map((line) => line.split('|')[1]?.trim())).toEqual(['1', '2', '3', '4', '5', '6']);
  });

  it('opens on the sample bug with priority Low and an empty panel', () => {
    const opening = sceneRow(1);
    expect(opening).toContain('priority Low');
    expect(opening).toContain('No linked customer requests');
  });

  it('shows the agent finding the hidden requests in the first scene', () => {
    expect(sceneRow(1)).toContain('Find hidden matches');
    expect(sceneRow(1)).toContain('ChurnShield agent');
  });

  it('shows no other feature before the agent: no draft, load, removal or app-page step comes first', () => {
    const firstAgentRow = sceneRows.findIndex((line) => line.includes('ChurnShield agent'));
    expect(firstAgentRow).toBe(0);
    for (const other of ['draft', 'Load demo data', 'Remove demo data', 'Get Started', 'Reload the panel']) {
      const firstScene = sceneRows.findIndex((line) => line.includes(other));
      expect(firstScene === -1 || firstScene > firstAgentRow).toBe(true);
    }
  });
});
