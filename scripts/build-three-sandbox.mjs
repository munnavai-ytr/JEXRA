import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const TARGET_FILE = path.join(ROOT, 'lib/three/threeSandboxBundle.ts');
const THREE_PKG_PATH = path.join(ROOT, 'node_modules/three/package.json');

function readInstalledThreeVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(THREE_PKG_PATH, 'utf8'));
    return String(pkg.version || '0.0.0');
  } catch {
    return '0.0.0';
  }
}

function isUpToDate(version) {
  if (process.argv.includes('--force')) return false;
  if (!fs.existsSync(TARGET_FILE)) return false;
  try {
    const existing = fs.readFileSync(TARGET_FILE, 'utf8');
    return existing.includes(`THREE_SANDBOX_THREE_VERSION = '${version}'`) &&
      existing.includes('THREE_SANDBOX_BUNDLE_JS =');
  } catch {
    return false;
  }
}

async function main() {
  const version = readInstalledThreeVersion();
  if (isUpToDate(version)) {
    const stat = fs.statSync(TARGET_FILE);
    console.log(`[build-three-sandbox] Up-to-date for three@${version} (${stat.size} bytes).`);
    return;
  }

  const webpackLoader = require('next/dist/compiled/webpack/webpack');
  webpackLoader.init();
  const webpack = webpackLoader.webpack;
  const swc = require('next/dist/build/swc');

  const tmpDir = path.join(ROOT, '.tmp-three-bundle');
  fs.mkdirSync(tmpDir, { recursive: true });
  const entryPath = path.join(tmpDir, 'entry.mjs');
  const outName = 'three-sandbox.iife.js';
  const outPath = path.join(tmpDir, outName);

  const entrySource = `
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

var apiThree = {};
var keys = Object.keys(THREE);
for (var i = 0; i < keys.length; i++) {
  apiThree[keys[i]] = THREE[keys[i]];
}
apiThree.RoomEnvironment = RoomEnvironment;
apiThree.RoundedBoxGeometry = RoundedBoxGeometry;

if (typeof globalThis !== 'undefined') {
  globalThis.__JEXRA_THREE__ = apiThree;
} else if (typeof window !== 'undefined') {
  window.__JEXRA_THREE__ = apiThree;
}
`;

  fs.writeFileSync(entryPath, entrySource, 'utf8');

  try {
    await new Promise((resolve, reject) => {
      const compiler = webpack({
        mode: 'production',
        entry: entryPath,
        output: {
          path: tmpDir,
          filename: outName,
          iife: true,
        },
        optimization: {
          minimize: false,
          concatenateModules: true,
        },
        performance: {
          hints: false,
        },
        resolve: {
          extensions: ['.mjs', '.js'],
        },
      });

      compiler.run((err, stats) => {
        if (err) {
          compiler.close(() => reject(err));
          return;
        }
        if (stats && stats.hasErrors()) {
          const info = stats.toJson({ errors: true });
          compiler.close(() => reject(new Error(JSON.stringify(info.errors, null, 2))));
          return;
        }
        compiler.close((closeErr) => {
          if (closeErr) reject(closeErr);
          else resolve();
        });
      });
    });

    const rawBundle = fs.readFileSync(outPath, 'utf8');
    const minified = await swc.minify(rawBundle, {
      compress: {
        passes: 2,
        dead_code: true,
        unused: true,
      },
      mangle: true,
    });

    const safeJs = minified.code.replace(/<\/script/gi, '<\\/script');
    const rawBytes = Buffer.byteLength(safeJs, 'utf8');
    const gzipBytes = zlib.gzipSync(safeJs, { level: 9 }).length;

    const tsContent = `// Auto-generated at build time by scripts/build-three-sandbox.mjs
// Source package: three@${version} (MIT)

export const THREE_SANDBOX_THREE_VERSION = '${version}';
export const THREE_SANDBOX_BUNDLE_BYTES = ${rawBytes};
export const THREE_SANDBOX_BUNDLE_GZIP_BYTES = ${gzipBytes};
export const THREE_SANDBOX_BUNDLE_JS = ${JSON.stringify(safeJs)};
`;

    fs.mkdirSync(path.dirname(TARGET_FILE), { recursive: true });
    fs.writeFileSync(TARGET_FILE, tsContent, 'utf8');
    console.log(
      `[build-three-sandbox] Generated three@${version} sandbox bundle: ${rawBytes} bytes raw (${(
        rawBytes / 1024
      ).toFixed(1)} KB), ${gzipBytes} bytes gzip (${(gzipBytes / 1024).toFixed(1)} KB).`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[build-three-sandbox] Failed:', err);
  process.exit(1);
});
