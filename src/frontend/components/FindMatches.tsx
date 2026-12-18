import React, { useEffect, useState } from 'react';
import { Button, CodeBlock, Inline, Spinner, Stack, Text } from '@forge/react';
import { rovo, view } from '@forge/bridge';
import { FIND_MATCHES_LABEL, findMatchesPrompt, toFindMatchesViewModel, type RovoState } from '../view-model';

export interface FindMatchesState {
  bugKey: string | null;
  rovoState: RovoState;
  setRovoState: (state: RovoState) => void;
}

/**
 * The work item key and Rovo availability, read once. The panel holds this state so the control and the empty
 * state's pointer to it are decided from the same answer.
 */
export function useFindMatchesState(): FindMatchesState {
  const [bugKey, setBugKey] = useState<string | null>(null);
  const [rovoState, setRovoState] = useState<RovoState>('checking');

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
      // A failed check is not proof that Rovo is missing, so keep the button and the manual route.
      .catch(() => setRovoState('rejected'));
  }, []);

  return { bugKey, rovoState, setRovoState };
}

export const FindMatches = ({ state }: { state: FindMatchesState }) => {
  const { bugKey, rovoState, setRovoState } = state;
  const [opening, setOpening] = useState(false);

  if (bugKey === null) return null;
  const vm = toFindMatchesViewModel(bugKey, rovoState);

  const open = async () => {
    setOpening(true);
    try {
      await rovo.open({
        type: 'forge',
        agentKey: 'churnshield-agent',
        agentName: 'ChurnShield',
        prompt: findMatchesPrompt(bugKey),
      });
    } catch {
      setRovoState('rejected');
    } finally {
      setOpening(false);
    }
  };

  return (
    <Stack space="space.100">
      {vm.showButton ? (
        <Inline space="space.100" alignBlock="center">
          <Button appearance="primary" isDisabled={opening} onClick={() => void open()}>
            {FIND_MATCHES_LABEL}
          </Button>
          {opening ? <Spinner label="Opening Rovo chat" /> : null}
        </Inline>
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
