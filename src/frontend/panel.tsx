import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, { Button, Inline, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { PanelResult } from '../services/impact-service';
import { canFindMatches, emptyDetailText, toPanelViewModel, type PanelViewModel } from './view-model';
import { ImpactSummary } from './components/ImpactSummary';
import { RequestTable } from './components/RequestTable';
import { FindMatches, useFindMatchesState } from './components/FindMatches';

const REFRESH_THROTTLE_MS = 10_000;

const App = () => {
  const [vm, setVm] = useState<PanelViewModel | null>(null);
  const [loading, setLoading] = useState(true);
  const [cooling, setCooling] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const findMatches = useFindMatchesState();

  const load = useCallback(async () => {
    setLoading(true);
    setCooling(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCooling(false), REFRESH_THROTTLE_MS);
    try {
      const result = (await invoke('getImpact')) as PanelResult;
      setVm(toPanelViewModel(result));
    } catch {
      setVm(toPanelViewModel({ state: 'error', retryable: true, message: '' }));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  if (vm === null) return <Spinner label="Loading customer impact" />;

  // The empty state names the button only when the button is on the page, so both read the same Rovo state.
  const detail =
    vm.kind === 'ok' && vm.empty
      ? emptyDetailText(vm.empty, canFindMatches(findMatches.bugKey, findMatches.rovoState))
      : null;

  return (
    <Stack space="space.200">
      {vm.kind === 'info' ? (
        <SectionMessage appearance="information">
          <Text>{vm.message}</Text>
        </SectionMessage>
      ) : null}
      {vm.kind === 'error' ? (
        <SectionMessage appearance="error">
          <Text>{vm.message}</Text>
          <Button onClick={() => void load()} isDisabled={loading}>
            Try again
          </Button>
        </SectionMessage>
      ) : null}
      {vm.kind === 'ok' ? (
        vm.empty ? (
          <SectionMessage appearance="information" title={vm.empty.title}>
            {detail ? <Text>{detail}</Text> : null}
            {vm.truncatedNote ? <Text>{vm.truncatedNote}</Text> : null}
          </SectionMessage>
        ) : (
          <>
            <ImpactSummary vm={vm} />
            {vm.rows.length > 0 ? <RequestTable rows={vm.rows} /> : null}
          </>
        )
      ) : null}
      {vm.kind === 'ok' ? <FindMatches state={findMatches} /> : null}
      <Text>{vm.notice}</Text>
      {vm.kind === 'ok' ? <Text>{vm.evaluatedAtText}</Text> : null}
      <Inline space="space.100" alignBlock="center">
        <Button onClick={() => void load()} isDisabled={loading || cooling}>
          Refresh
        </Button>
        {loading ? <Spinner label="Refreshing" /> : null}
      </Inline>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
