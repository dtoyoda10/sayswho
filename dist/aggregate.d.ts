import type { ReportCard, SessionReport } from './types.js';
/** Totals across sessions. `unreadable` lists files that failed to parse and are counted as scanned. */
export declare function aggregate(reports: SessionReport[], unreadable?: {
    path: string;
    message: string;
}[]): ReportCard;
