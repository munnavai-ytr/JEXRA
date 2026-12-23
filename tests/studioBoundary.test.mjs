import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function extractImports(code) {
  const specs = [];
  const staticRe = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const dynamicRe = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = staticRe.exec(code)) !== null) specs.push(m[1]);
  while ((m = dynamicRe.exec(code)) !== null) specs.push(m[1]);
  return specs;
}

const FORBIDDEN_LAB_IMPORT = /^(?:@\/|\.\.?\/)+(?:app|store)\/|^(?:@\/|\.\.?\/)+lib\/(?:ai|film|story)\//;

// Pre-existing Lab imports outside E7a scope (do not touch; any new violation fails).
const KNOWN_PREEXISTING_LAB_VIOLATIONS = new Set([
  'components/lab/CameraLibrary.tsx -> "@/lib/story/sceneConfig"',
  'components/lab/LabOwnerGate.tsx -> "@/store/useAppStore"',
]);

describe('studioBoundary', () => {
  test('lib/lab/** and components/lab/** never import app/, store/, lib/ai/, lib/film/, or lib/story/', () => {
    const roots = [
      path.resolve(process.cwd(), 'lib/lab'),
      path.resolve(process.cwd(), 'components/lab'),
    ];
    const violations = [];
    for (const root of roots) {
      for (const file of walkFiles(root)) {
        const rel = path.relative(process.cwd(), file);
        const code = fs.readFileSync(file, 'utf8');
        for (const spec of extractImports(code)) {
          let entry = null;
          if (FORBIDDEN_LAB_IMPORT.test(spec)) {
            entry = `${rel} -> "${spec}"`;
          }
          if (spec.startsWith('.')) {
            const resolved = path.relative(process.cwd(), path.resolve(path.dirname(file), spec));
            if (/^(app|store|lib\/(ai|film|story))\b/.test(resolved)) {
              entry = `${rel} -> "${spec}" (resolves to ${resolved})`;
            }
          }
          if (entry && !KNOWN_PREEXISTING_LAB_VIOLATIONS.has(entry)) {
            violations.push(entry);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test('lib/shortkit/studio/** has zero three imports, Math.random, or Date usage', () => {
    const studioDir = path.resolve(process.cwd(), 'lib/shortkit/studio');
    const files = walkFiles(studioDir);
    expect(files.length).toBeGreaterThan(0);

    const violations = [];
    for (const file of files) {
      const rel = path.relative(process.cwd(), file);
      const code = fs.readFileSync(file, 'utf8');
      for (const spec of extractImports(code)) {
        if (spec === 'three' || spec.startsWith('three/')) {
          violations.push(`${rel} imports "${spec}"`);
        }
      }
      if (/\bMath\.random\s*\(/.test(code)) violations.push(`${rel} uses Math.random`);
      if (/\bnew\s+Date\s*\(|\bDate\.now\s*\(/.test(code)) violations.push(`${rel} uses Date`);
    }
    expect(violations).toEqual([]);
  });
});
