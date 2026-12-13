import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('noUnionGetContext: ensure no direct .getContext("2d" calls exist in lib/musicRender/*.ts outside canvasUtil.ts', () => {
  const dir = path.join(process.cwd(), 'lib', 'musicRender');
  if (!fs.existsSync(dir)) {
    return;
  }
  const files = fs.readdirNames ? fs.readdirSync(dir) : fs.readdirSync(dir);
  for (const file of files) {
    if (!file.endsWith('.ts')) continue;
    if (file === 'canvasUtil.ts') continue;
    const filePath = path.join(dir, file);
    const content = fs.readFileSync(filePath, 'utf8');
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.includes('.getContext(\'2d\'') || line.includes('.getContext("2d"')) {
        assert.fail(
          `Direct .getContext('2d') found in lib/musicRender/${file} line ${i + 1}: "${line.trim()}". Use get2dContext from canvasUtil.ts instead.`
        );
      }
    }
  }
});
