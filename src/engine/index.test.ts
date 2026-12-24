import { describe, expect, it } from 'vitest';
import * as engine from './index';

describe('engine public API barrel (§2.1)', () => {
  it('exports all documented functions', () => {
    const expectedFns = [
      'recalculate',
      'syncScheduleFields',
      'isScheduleConsistent',
      'buildTree',
      'validateHierarchyMove',
      'validateDependencySet',
      'parsePredecessorText',
      'formatPredecessorText',
      'computeCriticalPath',
      'computeLagAdjustment',
      'shiftSchedule',
      'isWorkingDay',
      'addWorkingDays',
      'countWorkingDays',
      'endFromStartDuration',
      'startFromEndDuration',
      'workingDayDiff',
      'snapForward',
      'snapBackward',
      'toDayNum',
      'fromDayNum',
      'isValidIsoDate',
      'addDays',
    ] as const;

    for (const name of expectedFns) {
      expect(typeof engine[name]).toBe('function');
    }
  });
});
