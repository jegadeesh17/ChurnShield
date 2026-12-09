import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, { Button, Heading, Inline, Label, SectionMessage, Select, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { AdminResult } from '../resolvers/admin';
import type { SeedProgress, SeedStatusView } from '../services/seeder/seeder';
import { defaultSelection, toAdminViewModel } from './admin-view-model';

/** Upper bound on steps per click; a full load takes about ten. */
const MAX_STEPS = 60;

interface Notice {
  appearance: 'information' | 'error' | 'success';
  text: string;
}

const App = () => {
  const [status, setStatus] = useState<SeedStatusView | null>(null);
  const [busy, setBusy] = useState(true);
  const [serviceDeskId, setServiceDeskId] = useState<string | null>(null);
  const [engineeringProjectKey, setEngineeringProjectKey] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const readStatus = useCallback(async () => {
    setBusy(true);
    try {
      const result = (await invoke('getSeedStatus')) as AdminResult<SeedStatusView>;
      if (result.ok) {
        setStatus(result.data);
        const pre = defaultSelection(result.data);
        setServiceDeskId((current) => current ?? pre.serviceDeskId);
        setEngineeringProjectKey((current) => current ?? pre.engineeringProjectKey);
        setNotice(null);
      } else {
        setNotice({ appearance: 'error', text: result.message });
      }
    } catch {
      setNotice({ appearance: 'error', text: 'Reading demo data status failed. Something went wrong. Try again.' });
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void readStatus();
  }, [readStatus]);

  /** Calls one step function until it reports done. A failed step stops the loop; the next click resumes. */
  const runLoop = useCallback(
    async (fn: 'seedStep' | 'removeStep', failureText: string) => {
      setBusy(true);
      setNotice(null);
      try {
        for (let i = 0; i < MAX_STEPS; i += 1) {
          const payload = fn === 'seedStep' ? { serviceDeskId, engineeringProjectKey } : {};
          const result = (await invoke(fn, payload)) as AdminResult<SeedProgress>;
          if (!result.ok) {
            setNotice({ appearance: 'error', text: result.message });
            return;
          }
          setStatus(result.data.status);
          setProgress(result.data.message);
          if (result.data.done) {
            setNotice({ appearance: 'success', text: result.data.message });
            return;
          }
        }
        setNotice({ appearance: 'information', text: 'Still working. Click the button again to continue.' });
      } catch {
        setNotice({ appearance: 'error', text: failureText });
      } finally {
        setProgress(null);
        setBusy(false);
      }
    },
    [serviceDeskId, engineeringProjectKey],
  );

  const vm = toAdminViewModel({ status, busy, serviceDeskId, engineeringProjectKey });

  return (
    <Stack space="space.200">
      <Heading size="large">ChurnShield demo data</Heading>
      <Text>Load a sample bug with linked and unlinked customer requests, then remove it when you are done.</Text>
      {notice ? (
        <SectionMessage appearance={notice.appearance}>
          <Text>{notice.text}</Text>
        </SectionMessage>
      ) : null}
      {vm.blockedText ? (
        <SectionMessage appearance="information">
          <Text>{vm.blockedText}</Text>
        </SectionMessage>
      ) : null}
      {status === null && busy ? <Spinner label="Reading demo data status" /> : null}
      {status !== null ? (
        <>
          {vm.stateText ? <Text>{vm.stateText}</Text> : null}
          <Stack space="space.050">
            <Label labelFor="service-project">Service project</Label>
            <Select
              inputId="service-project"
              options={vm.serviceOptions}
              value={vm.selectedService}
              isDisabled={!vm.pickersEnabled || vm.serviceOptions.length === 0}
              placeholder="Choose a service project"
              onChange={(option: { value: string } | null) => setServiceDeskId(option ? option.value : null)}
            />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="engineering-project">Engineering project</Label>
            <Select
              inputId="engineering-project"
              options={vm.engineeringOptions}
              value={vm.selectedEngineering}
              isDisabled={!vm.pickersEnabled || vm.engineeringOptions.length === 0}
              placeholder="Choose an engineering project"
              onChange={(option: { value: string } | null) => setEngineeringProjectKey(option ? option.value : null)}
            />
          </Stack>
          {vm.selectionHint ? <Text>{vm.selectionHint}</Text> : null}
          <Inline space="space.100" alignBlock="center">
            <Button
              appearance="primary"
              isDisabled={!vm.loadEnabled}
              onClick={() => void runLoop('seedStep', 'Loading demo data failed. Something went wrong. Try again.')}
            >
              Load demo data
            </Button>
            <Button
              isDisabled={!vm.removeEnabled}
              onClick={() => void runLoop('removeStep', 'Removing demo data failed. Something went wrong. Try again.')}
            >
              Remove demo data
            </Button>
            {busy ? <Spinner label={progress ?? 'Working'} /> : null}
          </Inline>
          {progress ? <Text>{progress}</Text> : null}
          {vm.createdLines.map((line) => (
            <Text key={line}>{line}</Text>
          ))}
          {vm.foundNotDeletedText ? <Text>{vm.foundNotDeletedText}</Text> : null}
        </>
      ) : null}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
