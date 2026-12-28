import { DAY_MS } from './constants.ts';

/** Whole days from `since` to `now`, never negative ("Last backup: N days ago"). */
export function daysSince(since: number, now: number): number {
  return Math.max(0, Math.floor((now - since) / DAY_MS));
}

/** Local calendar date as YYYY-MM-DD (export file names). */
export function localIsoDate(time: number): string {
  const date = new Date(time);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
