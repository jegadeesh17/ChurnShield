import React from 'react';
import { Heading, Inline, Lozenge, SectionMessage, Stack, Text } from '@forge/react';
import type { PanelViewModel } from '../view-model';

const MAX_ORGANIZATIONS_SHOWN = 5;

export type OkViewModel = Extract<PanelViewModel, { kind: 'ok' }>;

type LozengeAppearance = 'default' | 'inprogress' | 'moved' | 'new' | 'removed' | 'success';

const LEVEL_APPEARANCE: Record<string, LozengeAppearance> = {
  None: 'default',
  Low: 'success',
  Medium: 'moved',
  High: 'removed',
  Critical: 'removed',
};

export const ImpactSummary = ({ vm }: { vm: OkViewModel }) => (
  <Stack space="space.100">
    <Inline space="space.200" alignBlock="center">
      <Heading size="medium">Customer impact</Heading>
      <Lozenge appearance={LEVEL_APPEARANCE[vm.impactLevel] ?? 'default'} isBold>
        {vm.impactLevel}
      </Lozenge>
    </Inline>
    {vm.showMismatch && vm.mismatchText ? (
      <SectionMessage appearance="warning" title={vm.mismatchText}>
        <Text>The customer impact is higher than this bug&apos;s Jira priority suggests.</Text>
      </SectionMessage>
    ) : null}
    {vm.priorityNote ? <Text>{vm.priorityNote}</Text> : null}
    <Text>{`Open linked requests: ${vm.openCountText}`}</Text>
    <Text>{`Breached: ${vm.breachedText}`}</Text>
    <Text>{`Near breach: ${vm.nearBreachText}`}</Text>
    <Text>{`Resolved linked requests: ${vm.resolvedCountText}`}</Text>
    <Text>{`Jira priority: ${vm.priorityText}`}</Text>
    <Text>{`Nearest SLA breach: ${vm.nearestBreachText}`}</Text>
    <Text>{`Customer organizations affected: ${vm.organizationCountText}`}</Text>
    {vm.organizations.slice(0, MAX_ORGANIZATIONS_SHOWN).map((o) => (
      <Text key={o.name}>{`${o.name}: ${o.countText} request(s)`}</Text>
    ))}
    {vm.organizations.length > MAX_ORGANIZATIONS_SHOWN ? (
      <Text>{`+${vm.organizations.length - MAX_ORGANIZATIONS_SHOWN} more`}</Text>
    ) : null}
    {vm.noOrganizationText ? <Text>{vm.noOrganizationText}</Text> : null}
    {vm.truncatedNote ? <Text>{vm.truncatedNote}</Text> : null}
  </Stack>
);
