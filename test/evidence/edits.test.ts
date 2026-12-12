import { describe, expect, it } from 'vitest';
import { isRelevantEdit } from '../../src/evidence/edits.js';

describe('isRelevantEdit', () => {
  it.each([
    '/home/dev/acme-api/src/price.ts',
    'src/cart.py',
    '/home/dev/acme-api/package.json',
    '/home/dev/acme-api/Makefile',
    '/home/dev/acme-api/src/readme_loader.ts',
    '/home/dev/acme-api/documents/a.ts',
    '',
  ])('%j is relevant', (path) => {
    expect(isRelevantEdit(path)).toBe(true);
  });

  it.each([
    '/home/dev/acme-api/README.md',
    '/home/dev/acme-api/notes.mdx',
    'guide.markdown',
    'todo.txt',
    'index.rst',
    'manual.adoc',
    'build.log',
    'run.out',
    'logo.png',
    'a.jpg',
    'a.JPEG',
    'a.gif',
    'icon.svg',
    'spec.pdf',
    '/home/dev/acme-api/LICENSE',
    'license.txt',
    'CHANGELOG',
    'Readme',
    'NOTICE',
    'AUTHORS',
    '/home/dev/acme-api/.gitignore',
    '/tmp/scratch.ts',
    '/var/tmp/x.py',
    '/private/tmp/x.py',
    '/dev/null',
    '/home/dev/acme-api/.claude/settings.json',
    '/home/dev/acme-api/.git/config',
    '/home/dev/acme-api/node_modules/x/index.js',
    '/home/dev/acme-api/docs/api.ts',
    'doc/usage.py',
  ])('%j is not relevant', (path) => {
    expect(isRelevantEdit(path)).toBe(false);
  });
});

describe('isRelevantEdit with the session working directory', () => {
  it.each([
    ['/tmp/work/app/src/cart.py', '/tmp/work/app'],
    ['/private/tmp/app/src/cart.py', '/private/tmp/app'],
    ['/var/tmp/ci/checkout/main.go', '/var/tmp/ci/checkout/'],
    ['/home/dev/docs/site/src/nav.ts', '/home/dev/docs/site'],
    ['/tmp/work/app', '/tmp/work/app'],
    ['src/cart.py', '/tmp/work/app'],
  ])('%j inside %j is relevant', (path, cwd) => {
    expect(isRelevantEdit(path, cwd)).toBe(true);
  });

  it.each([
    ['/tmp/scratch/notes.py', '/home/dev/app'],
    ['/tmp/work/app-notes/x.py', '/tmp/work/app'],
    ['/tmp/work/app/README.md', '/tmp/work/app'],
    ['/tmp/work/app/node_modules/x/index.js', '/tmp/work/app'],
    ['/tmp/work/app/docs/guide.html', '/tmp/work/app'],
    ['/tmp/work/app/.git/config', '/tmp/work/app'],
  ])('%j with cwd %j is not', (path, cwd) => {
    expect(isRelevantEdit(path, cwd)).toBe(false);
  });
});
