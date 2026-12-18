import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, { Button, Inline, Label, SectionMessage, Select, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { AdminResult } from '../resolvers/admin';
import type { SeedProgress, SeedStatusView } from '../services/seeder/seeder';
import {
  NOTICE_TITLES,
  STATUS_FAILED_TEXT,
  STILL_WORKING_TEXT,
  defaultSelection,
  selectNotices,
  toAdminViewModel,
  toStepNotice,
  type StepNotice,
  type StepOperation,
} from './admin-view-model';

/** Upper bound on steps per click; a full load takes about ten. */
const MAX_STEPS = 60;

const App = () => {
  const [status, setStatus] = useState<SeedStatusView | null>(null);
  const [busy, setBusy] = useState(true);
  const [serviceDeskId, setServiceDeskId] = useState<string | null>(null);
  const [engineeringProjectKey, setEngineeringProjectKey] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [notice, setNotice] = useState<StepNotice | null>(null);
  const [noticeOperation, setNoticeOperation] = useState<StepOperation | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  /** Reads the status; a failure is shown with a retry control. After a failed step it replaces the step notice. */
  const fetchStatus = useCallback(async () => {
    try {
      const result = (await invoke('getSeedStatus')) as AdminResult<SeedStatusView>;
      if (result.ok) {
        setStatus(result.data);
        const pre = defaultSelection(result.data);
        setServiceDeskId((current) => current ?? pre.serviceDeskId);
        setEngineeringProjectKey((current) => current ?? pre.engineeringProjectKey);
        setStatusError(null);
      } else {
        setStatusError(result.message);
      }
    } catch {
      setStatusError(STATUS_FAILED_TEXT);
    }
  }, []);

  const readStatus = useCallback(async () => {
    setBusy(true);
    try {
      await fetchStatus();
    } finally {
      setBusy(false);
    }
  }, [fetchStatus]);

  useEffect(() => {
    void readStatus();
  }, [readStatus]);

  /** Calls one step function until it reports done. A failed step stops the loop; the next click resumes. */
  const runLoop = useCallback(
    async (fn: 'seedStep' | 'removeStep', failureText: string, sendPicks: boolean) => {
      setBusy(true);
      setNotice(null);
      setNoticeOperation(fn === 'seedStep' ? 'load' : 'remove');
      let failed = false;
      try {
        for (let i = 0; i < MAX_STEPS; i += 1) {
          // A recorded load supplies its own projects, so a step for it carries no picks.
          const payload = fn === 'seedStep' && sendPicks ? { serviceDeskId, engineeringProjectKey } : {};
          const result = (await invoke(fn, payload)) as AdminResult<SeedProgress>;
          if (!result.ok) {
            failed = true;
            setNotice(toStepNotice(result));
            return;
          }
          setStatus(result.data.status);
          setProgress(result.data.message);
          if (result.data.done) {
            setNotice(toStepNotice(result));
            return;
          }
        }
        setNotice({ appearance: 'information', title: NOTICE_TITLES.working, text: STILL_WORKING_TEXT });
      } catch {
        failed = true;
        setNotice({ appearance: 'error', title: NOTICE_TITLES.error, text: failureText });
      } finally {
        // The page may be out of date after a failed step, so read the status again.
        if (failed) await fetchStatus();
        setProgress(null);
        setBusy(false);
      }
    },
    [serviceDeskId, engineeringProjectKey, fetchStatus],
  );

  const vm = toAdminViewModel({ status, busy, serviceDeskId, engineeringProjectKey });
  // Jira shows the page title as the one page heading, so the body adds none (AC-84).
  const shown = selectNotices({
    step: notice,
    statusError,
    blockedText: vm.blockedText,
    priorityWarningText: vm.priorityWarningText,
    operation: noticeOperation,
  });

  return (
    <Stack space="space.200">
      <Text>Load a sample bug and customer requests that describe the same problem, then remove them when you are done.</Text>
      {shown.step ? (
        <SectionMessage appearance={shown.step.appearance} title={shown.step.title}>
          <Text>{shown.step.text}</Text>
        </SectionMessage>
      ) : null}
      {shown.statusError ? (
        <SectionMessage appearance="error" title={NOTICE_TITLES.error}>
          <Text>{shown.statusError}</Text>
          <Button isDisabled={busy} onClick={() => void readStatus()}>
            Try again
          </Button>
        </SectionMessage>
      ) : null}
      {shown.blockedText ? (
        <SectionMessage appearance="warning" title={NOTICE_TITLES.blocked}>
          <Text>{shown.blockedText}</Text>
        </SectionMessage>
      ) : null}
      {status === null && busy ? <Spinner label="Reading demo data status" /> : null}
      {status !== null ? (
        <>
          {vm.stateText ? <Text>{vm.stateText}</Text> : null}
          {vm.targetText ? <Text>{vm.targetText}</Text> : null}
          {vm.showPickers ? (
            <>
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
            </>
          ) : null}
          {vm.selectionHint ? <Text>{vm.selectionHint}</Text> : null}
          <Inline space="space.100" alignBlock="center">
            <Button
              appearance="primary"
              isDisabled={!vm.loadEnabled}
              onClick={() =>
                void runLoop('seedStep', 'Loading demo data failed. Something went wrong. Try again.', vm.sendPicks)
              }
            >
              Load demo data
            </Button>
            <Button
              isDisabled={!vm.removeEnabled}
              onClick={() =>
                void runLoop('removeStep', 'Removing demo data failed. Something went wrong. Try again.', false)
              }
            >
              Remove demo data
            </Button>
            {busy ? <Spinner label={progress ?? 'Working'} /> : null}
          </Inline>
          {progress ? <Text>{progress}</Text> : null}
          {vm.createdLines.map((line) => (
            <Text key={line}>{line}</Text>
          ))}
          {shown.priorityWarningText ? (
            <SectionMessage appearance="warning" title={NOTICE_TITLES.priorityWarning}>
              <Text>{shown.priorityWarningText}</Text>
            </SectionMessage>
          ) : null}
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
