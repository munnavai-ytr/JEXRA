import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOTS = ['app', 'components', 'lib', 'hooks', 'services'];
const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2B55}\u{FE0F}]/u;

function collectSourceFiles(dir, out) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
}

test('no emoji or decorative symbol characters in source files', () => {
  const files = [];
  for (const root of ROOTS) {
    collectSourceFiles(root, files);
  }
  assert.ok(files.length > 0, 'expected source files to scan');

  const hits = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (EMOJI_RE.test(lines[i])) {
        hits.push(`${file}:${i + 1}`);
      }
    }
  }

  assert.equal(
    hits.length,
    0,
    `Found disallowed emoji/symbol characters at:\n${hits.join('\n')}`
  );
});
