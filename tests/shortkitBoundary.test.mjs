import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

const SHORTKIT_ROOT = path.resolve(process.cwd(), 'lib/shortkit');

const FORBIDDEN_PATTERNS = [
  /^(?:@\/|\.\.?\/)+(?:app|components|store)\//,
  /^(?:@\/|\.\.?\/)+lib\/(?:ai|film|story|lab)\//,
  /^(?:@\/|\.\.?\/)+services\/supabase/,
  /@supabase\//,
  /supabase/i,
];

function walkTsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(full, out);
    } else if (/\.(ts|tsx|mjs|js)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function extractImportSpecifiers(code) {
  const specs = [];
  const staticRe = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const dynamicRe = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = staticRe.exec(code)) !== null) specs.push(m[1]);
  while ((m = dynamicRe.exec(code)) !== null) specs.push(m[1]);
  return specs;
}

// Pre-existing type-only violation outside E1 scope (tracked in docs/ENGINE_LAB.md for E8 split).
// Any new violation (including any runtime import or anything in lib/shortkit/library/**) fails.
const KNOWN_PREEXISTING_VIOLATIONS = new Set([
  'lib/shortkit/llm/generate.ts -> "../../ai/types" (resolves to lib/ai/types)',
]);

describe('shortkitBoundary', () => {
  test('lib/shortkit/** never imports app, components, store, ai, film, story, lab, or supabase', () => {
    const files = walkTsFiles(SHORTKIT_ROOT);
    expect(files.length).toBeGreaterThan(0);

    const violations = [];
    for (const file of files) {
      const code = fs.readFileSync(file, 'utf8');
      const rel = path.relative(process.cwd(), file);
      for (const spec of extractImportSpecifiers(code)) {
        let entry = null;
        if (FORBIDDEN_PATTERNS.some((re) => re.test(spec))) {
          entry = `${rel} -> "${spec}"`;
        }
        // Check resolved relative path in case it escapes lib/shortkit into forbidden folders
        if (spec.startsWith('.')) {
          const resolved = path.relative(
            process.cwd(),
            path.resolve(path.dirname(file), spec)
          );
          if (/^(app|components|store|lib\/(ai|film|story|lab)|services\/supabase)\b/.test(resolved)) {
            entry = `${rel} -> "${spec}" (resolves to ${resolved})`;
          }
        }
        if (entry && !KNOWN_PREEXISTING_VIOLATIONS.has(entry)) {
          violations.push(entry);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  test('lib/shortkit/studio/** has no fetch, localStorage, indexedDB, process.env, or window usage', () => {
    const studioRoot = path.join(SHORTKIT_ROOT, 'studio');
    if (!fs.existsSync(studioRoot)) return;
    const files = walkTsFiles(studioRoot);
    expect(files.length).toBeGreaterThan(0);

    const forbiddenRuntime = [
      /\bfetch\s*\(/,
      /\blocalStorage\b/,
      /\bindexedDB\b/,
      /\bprocess\.env\b/,
      /\bwindow\./,
    ];
    const violations = [];
    for (const file of files) {
      const code = fs.readFileSync(file, 'utf8');
      const rel = path.relative(process.cwd(), file);
      for (const re of forbiddenRuntime) {
        if (re.test(code)) {
          violations.push(`${rel} matched ${re}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
