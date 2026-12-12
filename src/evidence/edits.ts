const IRRELEVANT_EXTENSIONS = new Set([
  '.md',
  '.mdx',
  '.markdown',
  '.txt',
  '.rst',
  '.adoc',
  '.log',
  '.out',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.pdf',
  '.webp',
  '.ico',
  '.db',
  '.db-wal',
  '.db-shm',
  '.sqlite',
  '.sqlite3',
  '.egg-info',
]);

const IRRELEVANT_BASE_NAMES = new Set(['license', 'changelog', 'readme', 'notice', 'authors', '.gitignore']);
const IRRELEVANT_PREFIXES = ['/tmp/', '/var/tmp/', '/private/tmp/', '/dev/'];
/** Tool state, dependencies, documentation, and build or coverage output: rebuilt or regenerated, never what a check reads as source. */
const IRRELEVANT_SEGMENTS = new Set([
  '.claude',
  '.git',
  'node_modules',
  'docs',
  'doc',
  'dist',
  'build',
  'out',
  '.output',
  '.next',
  'coverage',
  '__pycache__',
  '.cache',
]);

function normalise(path: string): string {
  return String(path).replace(/\\/g, '/');
}

/**
 * False for documentation, logs and scratch paths: editing them never makes a claim stale.
 * `cwd` is the session's working directory. A file inside it is judged by its place in the project, so a
 * project that itself lives under `/tmp`, or below a folder named `docs`, keeps its edits.
 */
export function isRelevantEdit(path: string, cwd: string | null = null): boolean {
  const normalised = normalise(path);
  const root = cwd === null ? '' : normalise(cwd).replace(/\/+$/, '');
  const inside = root !== '' && (normalised === root || normalised.startsWith(`${root}/`));
  const local = inside ? normalised.slice(root.length + 1) : normalised;
  if (!inside && IRRELEVANT_PREFIXES.some((prefix) => normalised.startsWith(prefix))) return false;
  const segments = local.split('/').filter((segment) => segment !== '');
  if (segments.some((segment) => IRRELEVANT_SEGMENTS.has(segment))) return false;
  const base = (segments[segments.length - 1] ?? '').toLowerCase();
  if (IRRELEVANT_BASE_NAMES.has(base)) return false;
  const dot = base.lastIndexOf('.');
  if (dot > 0) {
    if (IRRELEVANT_EXTENSIONS.has(base.slice(dot))) return false;
    if (IRRELEVANT_BASE_NAMES.has(base.slice(0, dot))) return false;
  }
  return true;
}
