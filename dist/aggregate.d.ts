import type { ReportCard, SessionReport } from './types.js';
/** Sort order for session lists: newest start first, sessions without a start time last, then by id. */
export declare function compareNewestFirst(a: {
    id: string;
    startedAt: string | null;
}, b: {
    id: string;
    startedAt: string | null;
}): number;
/** Totals across sessions. `unreadable` lists files that failed to parse and are counted as scanned. */
export declare function aggregate(reports: SessionReport[], unreadable?: {
    path: string;
    message: string;
}[]): ReportCard;
