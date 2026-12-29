import { describe, expect, it } from 'vitest';
import { backupReminder } from '../../../src/popup/components/exportSection.ts';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

describe('backupReminder', () => {
  it('is due when never exported', () => {
    expect(backupReminder(undefined, NOW)).toEqual({ message: 'Last backup: Never', due: true });
  });

  it.each([
    [0, 'Last backup: today', false],
    [6, 'Last backup: 6 days ago', false],
    [7, 'Last backup: 7 days ago', true],
    [30, 'Last backup: 30 days ago', true],
  ])('%i days ago', (days, message, due) => {
    expect(backupReminder(NOW - days * DAY, NOW)).toEqual({ message, due });
  });
});
