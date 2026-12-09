import React, { useEffect, useState } from 'react';
import { Button, CodeBlock, Stack, Text } from '@forge/react';
import { rovo, view } from '@forge/bridge';
import { FIND_MATCHES_LABEL, ROVO_HELPER_TEXT, ROVO_MANUAL_INSTRUCTION, findMatchesPrompt } from '../view-model';

export const FindMatches = () => {
  const [bugKey, setBugKey] = useState<string | null>(null);
  const [manual, setManual] = useState(false);

  useEffect(() => {
    void view
      .getContext()
      .then((ctx) => {
        const key = (ctx as { extension?: { issue?: { key?: unknown } } }).extension?.issue?.key;
        setBugKey(typeof key === 'string' ? key : null);
      })
      .catch(() => setBugKey(null));
  }, []);

  if (bugKey === null) return null;
  const prompt = findMatchesPrompt(bugKey);

  const open = async () => {
    try {
      await rovo.open({ type: 'forge', agentKey: 'churnshield-agent', agentName: 'ChurnShield', prompt });
    } catch {
      setManual(true);
    }
  };

  return (
    <Stack space="space.100">
      <Button appearance="primary" onClick={() => void open()}>
        {FIND_MATCHES_LABEL}
      </Button>
      <Text>{ROVO_HELPER_TEXT}</Text>
      {manual ? (
        <Stack space="space.050">
          <Text>{ROVO_MANUAL_INSTRUCTION}</Text>
          <CodeBlock text={prompt} language="text" showLineNumbers={false} />
        </Stack>
      ) : null}
    </Stack>
  );
};
