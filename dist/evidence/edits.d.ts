/**
 * False for documentation, logs and scratch paths: editing them never makes a claim stale.
 * `cwd` is the session's working directory. A file inside it is judged by its place in the project, so a
 * project that itself lives under `/tmp`, or below a folder named `docs`, keeps its edits.
 */
export declare function isRelevantEdit(path: string, cwd?: string | null): boolean;
