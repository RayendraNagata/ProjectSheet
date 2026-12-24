'use client';

import type { GridCellRenderProps } from './cell-types';
import { CheckboxCell } from './checkbox-cell';
import { DateCell } from './date-cell';
import { DurationCell } from './duration-cell';
import { MultiSelectCell } from './multi-select-cell';
import { NumberCell } from './number-cell';
import { PredecessorCell } from './predecessor-cell';
import { ProgressCell } from './progress-cell';
import { SingleSelectCell } from './single-select-cell';
import { TextCell } from './text-cell';
import { UrlCell } from './url-cell';

export function CellRenderer(props: GridCellRenderProps) {
  const { column } = props;
  switch (column.type) {
    case 'TEXT':
      return <TextCell {...props} column={column} />;
    case 'NUMBER':
      return <NumberCell {...props} column={column} />;
    case 'CHECKBOX':
      return <CheckboxCell {...props} column={column} />;
    case 'URL':
      return <UrlCell {...props} column={column} />;
    case 'SINGLE_SELECT':
      return <SingleSelectCell {...props} column={column} />;
    case 'MULTI_SELECT':
      return <MultiSelectCell {...props} column={column} />;
    case 'DATE':
      return <DateCell {...props} column={column} />;
    case 'DURATION':
      return <DurationCell {...props} column={column} />;
    case 'PROGRESS':
      return <ProgressCell {...props} column={column} />;
    case 'PREDECESSOR':
      return <PredecessorCell {...props} column={column} />;
    default: {
      const _exhaustive: never = column;
      return _exhaustive;
    }
  }
}
