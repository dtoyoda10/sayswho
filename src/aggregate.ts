import type { ReportCard, SessionReport } from './types.js';

/** Totals across sessions. `unreadable` lists files that failed to parse and are counted as scanned. */
export function aggregate(reports: SessionReport[], unreadable: { path: string; message: string }[] = []): ReportCard {
  void reports;
  void unreadable;
  throw new Error('not implemented');
}
