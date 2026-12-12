import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

// sayswho reads private session logs, so it must be unable to send them anywhere. This is a hard rule:
// no network module and no network global may appear in the sources or in the shipped bundle.
const root = fileURLToPath(new URL('../..', import.meta.url));
const NETWORK_MODULES = ['http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns', 'child_process', 'worker_threads', 'cluster'];
const moduleImport = new RegExp(`from\\s*['"](?:node:)?(?:${NETWORK_MODULES.join('|')})(?:/[^'"]*)?['"]`);
const dynamicImport = new RegExp(`(?:import|require)\\(\\s*['"](?:node:)?(?:${NETWORK_MODULES.join('|')})(?:/[^'"]*)?['"]`);
const networkGlobal = /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(|\bnew\s+(?:WebSocket|EventSource|XMLHttpRequest)\b|navigator\.sendBeacon/;

function violations(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  return [moduleImport, dynamicImport, networkGlobal].filter((pattern) => pattern.test(text)).map((pattern) => `${file}: ${pattern.source}`);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:ts|js)$/.test(entry.name) && !entry.name.endsWith('.d.ts'))
    .map((entry) => join(entry.parentPath, entry.name));
}

test('no source file imports a network or process-spawning module', () => {
  expect(sourceFiles(join(root, 'src')).flatMap(violations)).toEqual([]);
});

test('the shipped bundle contains no network or process-spawning import', () => {
  expect(sourceFiles(join(root, 'dist')).flatMap(violations)).toEqual([]);
});
