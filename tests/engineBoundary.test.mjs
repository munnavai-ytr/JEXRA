import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');
const ENGINE_DIR = path.join(ROOT, 'lib', 'engine');

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

const FORBIDDEN_ENGINE_IMPORTS = [
  /@\/app(?:\/|['"])/,
  /@\/components(?:\/|['"])/,
  /@\/store(?:\/|['"])/,
  /@\/lib\/ai(?:\/|['"])/,
  /@\/lib\/newProject(?:\/|['"])/,
  /@\/services(?:\/|['"])/,
  /@\/lib\/render3d(?:\/|['"])/,
  /from\s+['"]three(?:\/|['"])/,
  /require\(\s*['"]three/,
];

const FORBIDDEN_ENGINE_GLOBALS = [
  /\bfetch\s*\(/,
  /\blocalStorage\b/,
  /\bindexedDB\b/,
  /\bprocess\.env\b/,
  /\bwindow\./,
  /\bdocument\./,
  /\bMath\.random\b/,
  /\bnew\s+Date\b/,
  /\bDate\./,
];

test('lib/engine boundary has no forbidden imports or browser/network globals', () => {
  assert.equal(fs.existsSync(ENGINE_DIR), true, 'lib/engine directory must exist');
  const codeFiles = walkFiles(ENGINE_DIR).filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f));

  for (const file of codeFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);

    for (const pat of FORBIDDEN_ENGINE_IMPORTS) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden import ${pat}`);
    }
    for (const pat of FORBIDDEN_ENGINE_GLOBALS) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden global ${pat}`);
    }
  }
});

const DIRECTOR_DIR = path.join(ENGINE_DIR, 'director');

test('lib/engine/director imports only zod and relative engine siblings with no forbidden globals', () => {
  assert.equal(fs.existsSync(DIRECTOR_DIR), true, 'lib/engine/director directory must exist');
  const codeFiles = walkFiles(DIRECTOR_DIR).filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f));
  assert.ok(codeFiles.length >= 6, 'lib/engine/director must contain source files');

  const importSpecRegex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  for (const file of codeFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');

    let match;
    importSpecRegex.lastIndex = 0;
    while ((match = importSpecRegex.exec(content)) !== null) {
      const spec = match[1];
      const allowed = spec === 'zod' || spec.startsWith('./') || spec.startsWith('../');
      assert.equal(allowed, true, `${rel} imports disallowed module '${spec}'`);
    }

    for (const pat of FORBIDDEN_ENGINE_GLOBALS) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden global ${pat}`);
    }
  }
});

const VOICE_DIR = path.join(ENGINE_DIR, 'voice');

test('lib/engine/voice imports only zod and relative engine siblings with no forbidden globals', () => {
  assert.equal(fs.existsSync(VOICE_DIR), true, 'lib/engine/voice directory must exist');
  const codeFiles = walkFiles(VOICE_DIR).filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f));
  assert.ok(codeFiles.length >= 5, 'lib/engine/voice must contain source files');

  const importSpecRegex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  for (const file of codeFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');

    let match;
    importSpecRegex.lastIndex = 0;
    while ((match = importSpecRegex.exec(content)) !== null) {
      const spec = match[1];
      const allowed = spec === 'zod' || spec.startsWith('./') || spec.startsWith('../');
      assert.equal(allowed, true, `${rel} imports disallowed module '${spec}'`);
    }

    for (const pat of FORBIDDEN_ENGINE_GLOBALS) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden global ${pat}`);
    }
  }
});

const EXPORT_DIR = path.join(ROOT, 'lib', 'export');

test('lib/export pure modules (excluding browser/) have no DOM, Date, Math.random, or mp4-muxer imports', () => {
  assert.equal(fs.existsSync(EXPORT_DIR), true, 'lib/export directory must exist');
  const topFiles = fs
    .readdirSync(EXPORT_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name))
    .map((entry) => path.join(EXPORT_DIR, entry.name));

  assert.ok(topFiles.length >= 8, 'lib/export must contain pure source files');

  const forbiddenExportImports = [
    /mp4-muxer/,
    /\.\/browser(?:\/|['"])/,
    /from\s+['"]three(?:\/|['"])/,
    /@\/components(?:\/|['"])/,
    /@\/store(?:\/|['"])/,
    /@\/lib\/audio(?:\/|['"])/,
  ];

  for (const file of topFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');

    for (const pat of forbiddenExportImports) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden import ${pat}`);
    }
    for (const pat of FORBIDDEN_ENGINE_GLOBALS) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden global ${pat}`);
    }
  }
});

const CONNECTIONS_DIR = path.join(ROOT, 'lib', 'connections');

test('lib/connections pure modules (excluding browser/ and useConnectionsStore.ts) have no DOM, fetch, storage, Date, or Math.random', () => {
  assert.equal(fs.existsSync(CONNECTIONS_DIR), true, 'lib/connections directory must exist');
  const pureFiles = walkFiles(CONNECTIONS_DIR).filter((file) => {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(file)) return false;
    if (rel.includes('/browser/')) return false;
    if (rel === 'lib/connections/useConnectionsStore.ts') return false;
    if (rel === 'lib/connections/oauthStash.ts') return false;
    return true;
  });

  assert.ok(pureFiles.length >= 7, 'lib/connections must contain pure source files');

  const forbiddenConnImports = [
    /\/browser(?:\/|['"])/,
    /from\s+['"]three(?:\/|['"])/,
    /@\/components(?:\/|['"])/,
    /@\/store(?:\/|['"])/,
  ];

  for (const file of pureFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');

    for (const pat of forbiddenConnImports) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden import ${pat}`);
    }
    for (const pat of FORBIDDEN_ENGINE_GLOBALS) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden global ${pat}`);
    }
  }
});

const PACKS_DIR = path.join(ROOT, 'lib', 'packs');

test('lib/packs pure modules (excluding storage.ts and usePacksStore.ts) have no DOM, fetch, storage, Date, or Math.random', () => {
  assert.equal(fs.existsSync(PACKS_DIR), true, 'lib/packs directory must exist');
  const pureFiles = walkFiles(PACKS_DIR).filter((file) => {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(file)) return false;
    if (rel === 'lib/packs/storage.ts') return false;
    if (rel === 'lib/packs/usePacksStore.ts') return false;
    if (rel === 'lib/packs/index.ts') return false;
    return true;
  });

  assert.ok(pureFiles.length >= 6, 'lib/packs must contain pure source files');
  const trainFiles = pureFiles.filter((f) =>
    path.relative(ROOT, f).replace(/\\/g, '/').startsWith('lib/packs/train/')
  );
  assert.ok(trainFiles.length >= 6, 'lib/packs/train must contain pure source files');

  const importSpecRegex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  for (const file of pureFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');

    let match;
    importSpecRegex.lastIndex = 0;
    while ((match = importSpecRegex.exec(content)) !== null) {
      const spec = match[1];
      const allowed =
        spec === 'zod' ||
        spec.startsWith('./') ||
        spec.startsWith('../') ||
        spec.startsWith('@/lib/engine');
      assert.equal(allowed, true, `${rel} imports disallowed module '${spec}'`);
    }

    for (const pat of FORBIDDEN_ENGINE_GLOBALS) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden global ${pat}`);
    }
  }
});

const RENDER3D_DIR = path.join(ROOT, 'lib', 'render3d');

const FORBIDDEN_RENDER3D_IMPORTS = [
  /@\/app(?:\/|['"])/,
  /@\/components(?:\/|['"])/,
  /@\/store(?:\/|['"])/,
  /@\/services(?:\/|['"])/,
  /@\/lib\/ai(?:\/|['"])/,
  /@\/lib\/newProject(?:\/|['"])/,
];

const FORBIDDEN_RENDER3D_GLOBALS = [
  /\bfetch\s*\(/,
  /\blocalStorage\b/,
  /\bindexedDB\b/,
  /\bprocess\.env\b/,
  /\bMath\.random\b/,
  /\bnew\s+Date\b/,
  /\bDate\./,
  /\bperformance\.now\b/,
];

test('lib/render3d boundary allows only three, @/lib/engine, and relative imports with DOM isolation in env.ts', () => {
  assert.equal(fs.existsSync(RENDER3D_DIR), true, 'lib/render3d directory must exist');
  const codeFiles = walkFiles(RENDER3D_DIR).filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f));
  assert.ok(codeFiles.length > 0, 'lib/render3d must contain source files');

  const importSpecRegex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;

  for (const file of codeFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');

    for (const pat of FORBIDDEN_RENDER3D_IMPORTS) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden import ${pat}`);
    }

    // Enforce strict import allowlist: 'three', '@/lib/engine', pure font catalog/scripts, or relative './' / '../'
    let match;
    importSpecRegex.lastIndex = 0;
    while ((match = importSpecRegex.exec(content)) !== null) {
      const spec = match[1];
      const allowed =
        spec === 'three' ||
        spec === '@/lib/engine' ||
        spec === '@/lib/fonts/catalog' ||
        spec === '@/lib/fonts/scripts' ||
        spec.startsWith('./') ||
        spec.startsWith('../');
      assert.equal(allowed, true, `${rel} imports disallowed module '${spec}'`);
    }

    for (const pat of FORBIDDEN_RENDER3D_GLOBALS) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden global ${pat}`);
    }

    // DOM creation / document / window only inside lib/render3d/env.ts
    if (rel !== 'lib/render3d/env.ts') {
      assert.equal(/\bdocument\./.test(content), false, `${rel} must not access document.`);
      assert.equal(/\bwindow\./.test(content), false, `${rel} must not access window.`);
    }
  }
});

test('pure UI/flow policy modules have no DOM, storage, fetch, Date, or Math.random', () => {
  const purePaths = [
    'lib/gfx/previewSleep.ts',
    'lib/newProject/voiceChoice.ts',
    'lib/newProject/postBuildVoice.ts',
    'lib/newProject/previewMenu.ts',
    'lib/engine/plan/script.ts',
    'lib/diagnostics/featureHealth.ts',
  ];

  for (const rel of purePaths) {
    const file = path.join(ROOT, rel);
    assert.equal(fs.existsSync(file), true, `${rel} must exist`);
    const content = fs.readFileSync(file, 'utf8');

    for (const pat of FORBIDDEN_ENGINE_GLOBALS) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden global ${pat}`);
    }
    if (rel === 'lib/gfx/previewSleep.ts') {
      assert.equal(/\bimport\s+/.test(content), false, `${rel} must not import external modules`);
    }
  }
});

const EDIT_DIR = path.join(ROOT, 'lib', 'edit');

test('lib/edit pure modules have no DOM, fetch, storage, Date, Math.random, or UI/store/ai imports', () => {
  assert.equal(fs.existsSync(EDIT_DIR), true, 'lib/edit directory must exist');
  const codeFiles = walkFiles(EDIT_DIR).filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f));
  assert.ok(codeFiles.length >= 6, 'lib/edit must contain source files');

  const forbiddenEditImports = [
    /@\/app(?:\/|['"])/,
    /@\/components(?:\/|['"])/,
    /@\/store(?:\/|['"])/,
    /@\/lib\/ai(?:\/|['"])/,
    /@\/services(?:\/|['"])/,
    /\/browser(?:\/|['"])/,
  ];

  for (const file of codeFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');

    for (const pat of forbiddenEditImports) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden import ${pat}`);
    }
    for (const pat of FORBIDDEN_ENGINE_GLOBALS) {
      assert.equal(pat.test(content), false, `${rel} contains forbidden global ${pat}`);
    }
  }
});

test('source files contain no real-looking API keys', () => {
  const dirs = ['app', 'components', 'lib', 'hooks', 'services', 'store'];
  const keyPatterns = [
    /\bsk-[A-Za-z0-9_-]{12,}/,
    /\bAIza[0-9A-Za-z_-]{12,}/,
    /\bghp_[A-Za-z0-9]{12,}/,
  ];

  const violations = [];

  for (const d of dirs) {
    for (const file of walkFiles(path.join(ROOT, d))) {
      if (!/\.(ts|tsx|js|jsx|mjs|cjs|json)$/.test(file)) continue;
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (line.includes('FAKE_')) return;
        for (const pat of keyPatterns) {
          if (pat.test(line)) {
            violations.push(`${path.relative(ROOT, file)}:${idx + 1}`);
          }
        }
      });
    }
  }

  assert.deepEqual(violations, []);
});
