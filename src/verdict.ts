import type { Session, SessionReport } from './types.js';

/** Extracts the claims of every closing message and joins each to the runs and edits that precede it. */
export function judgeSession(session: Session): SessionReport {
  void session;
  throw new Error('not implemented');
}
