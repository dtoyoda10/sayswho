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
]);

const IRRELEVANT_BASE_NAMES = new Set(['license', 'changelog', 'readme', 'notice', 'authors', '.gitignore']);
const IRRELEVANT_PREFIXES = ['/tmp/', '/var/tmp/', '/private/tmp/', '/dev/'];
const IRRELEVANT_SEGMENTS = new Set(['.claude', '.git', 'node_modules', 'docs', 'doc']);

/** False for documentation, logs and scratch paths: editing them never makes a claim stale. */
export function isRelevantEdit(path: string): boolean {
  const normalised = String(path).replace(/\\/g, '/');
  if (IRRELEVANT_PREFIXES.some((prefix) => normalised.startsWith(prefix))) return false;
  const segments = normalised.split('/').filter((segment) => segment !== '');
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
