import React from 'react';
import { DynamicTable, Lozenge } from '@forge/react';
import type { PanelRowView } from '../view-model';

type LozengeAppearance = 'default' | 'inprogress' | 'moved' | 'new' | 'removed' | 'success';

const SLA_APPEARANCE: Record<string, LozengeAppearance> = {
  breached: 'removed',
  'near breach': 'moved',
  'on track': 'success',
  paused: 'default',
  'no SLA': 'default',
  'SLA not visible to you': 'default',
};

const HEAD = {
  cells: [
    { key: 'key', content: 'Request', isSortable: false },
    { key: 'sla', content: 'SLA', isSortable: false },
    { key: 'remaining', content: 'Time remaining', isSortable: false },
    { key: 'orgs', content: 'Organization', isSortable: false },
  ],
};

export const RequestTable = ({ rows }: { rows: PanelRowView[] }) => (
  <DynamicTable
    head={HEAD}
    rows={rows.map((r) => ({
      key: r.key,
      cells: [
        { key: 'key', content: r.key },
        {
          key: 'sla',
          content: <Lozenge appearance={SLA_APPEARANCE[r.slaLabel] ?? 'default'}>{r.slaLabel}</Lozenge>,
        },
        { key: 'remaining', content: r.remainingText },
        { key: 'orgs', content: r.organizationsText },
      ],
    }))}
  />
);
