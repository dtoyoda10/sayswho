import type { ClaimKind, RunnerId, RunnerSpec } from '../types.js';
/** One entry per RunnerId, in RUNNER_IDS order. */
export declare const RUNNERS: readonly RunnerSpec[];
export declare function runnerKinds(id: RunnerId): readonly ClaimKind[];
export interface NameKinds {
    kinds: ClaimKind[];
    /** The name says "run the checks" without saying which: the output decides. */
    fromOutput: boolean;
}
/** Maps a package script or make target name to claim kinds; null when the name is not a check at all. */
export declare function kindsForName(name: string): NameKinds | null;
