import React, { useEffect, useState } from 'react';
import { Button, CodeBlock, Stack, Text } from '@forge/react';
import { rovo, view } from '@forge/bridge';
import { FIND_MATCHES_LABEL, findMatchesPrompt, toFindMatchesViewModel, type RovoState } from '../view-model';

export const FindMatches = () => {
  const [bugKey, setBugKey] = useState<string | null>(null);
  const [rovoState, setRovoState] = useState<RovoState>('available');

  useEffect(() => {
    void view
      .getContext()
      .then((ctx) => {
        const key = (ctx as { extension?: { issue?: { key?: unknown } } }).extension?.issue?.key;
        setBugKey(typeof key === 'string' ? key : null);
      })
      .catch(() => setBugKey(null));
    void rovo
      .isEnabled()
      .then((enabled) => setRovoState(enabled ? 'available' : 'unavailable'))
      .catch(() => setRovoState('unavailable'));
  }, []);

  if (bugKey === null) return null;
  const vm = toFindMatchesViewModel(bugKey, rovoState);

  const open = async () => {
    try {
      await rovo.open({
        type: 'forge',
        agentKey: 'churnshield-agent',
        agentName: 'ChurnShield',
        prompt: findMatchesPrompt(bugKey),
      });
    } catch {
      setRovoState('rejected');
    }
  };

  return (
    <Stack space="space.100">
      {vm.showButton ? (
        <Button appearance="primary" onClick={() => void open()}>
          {FIND_MATCHES_LABEL}
        </Button>
      ) : null}
      <Text>{vm.helperText}</Text>
      {vm.manualInstruction !== null ? (
        <Stack space="space.050">
          <Text>{vm.manualInstruction}</Text>
          <CodeBlock text={vm.manualPrompt ?? findMatchesPrompt(bugKey)} language="text" showLineNumbers={false} />
        </Stack>
      ) : null}
    </Stack>
  );
};
