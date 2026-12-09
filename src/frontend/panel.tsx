import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Button, Heading, Select, Stack, Text, Textfield } from '@forge/react';
import { invoke } from '@forge/bridge';

const PROBES = [
  { label: 'ping', value: 'ping' },
  { label: 'jsmInfo', value: 'jsmInfo' },
  { label: 'sla', value: 'sla' },
  { label: 'bulk', value: 'bulk' },
  { label: 'bug', value: 'bug' },
  { label: 'seedWrite', value: 'seedWrite' },
  { label: 'seedDeleteCheck', value: 'seedDeleteCheck' },
];

const App = () => {
  const [issueKey, setIssueKey] = useState<string | null>(null);
  const [probe, setProbe] = useState<string>('ping');
  const [argument, setArgument] = useState<string>('');
  const [result, setResult] = useState<string>('');

  useEffect(() => {
    invoke('getImpact').then((r) => setIssueKey((r as { issueKey: string | null }).issueKey));
  }, []);

  const run = async () => {
    setResult('running');
    setResult((await invoke('spikeProbe', { probe: argument ? `${probe} ${argument}` : probe })) as string);
  };

  return (
    <Stack space="space.100">
      <Text>ChurnShield</Text>
      <Text>{`Work item: ${issueKey ?? 'loading'}`}</Text>
      <Heading size="small">Developer probe</Heading>
      <Select
        options={PROBES}
        defaultValue={PROBES[0]}
        onChange={(o: { value: string }) => setProbe(o.value)}
      />
      <Textfield
        placeholder="Probe argument (for example a request key)"
        onChange={(e) => setArgument(String((e.target as { value?: string }).value ?? ''))}
      />
      <Button onClick={run}>Run</Button>
      <Text>{`Result: ${result}`}</Text>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
