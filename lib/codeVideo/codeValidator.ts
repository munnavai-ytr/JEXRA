export type VideoCodeRenderMode = '2d' | '3d';

export interface CodeValidationResult {
  ok: boolean;
  mode: VideoCodeRenderMode;
  sanitizedCode: string;
  errors: string[];
  policyErrors?: string[];
  warnings: string[];
}

export interface ValidateCodeOptions {
  screenTextPolicy?: 'none' | 'titles';
  softRepairWarnings?: boolean;
}

export const MAX_GENERATED_CODE_BYTES = 140_000;
export const MIN_GENERATED_CODE_CHARS = 40;

const FORBIDDEN_IDENTIFIERS = new Set<string>([
  'window',
  'document',
  'globalThis',
  'self',
  'opener',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'navigator',
  'location',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
  'cookieStore',
  'importScripts',
  'eval',
  'Function',
  'AsyncFunction',
  'GeneratorFunction',
  'Worker',
  'SharedWorker',
  'ServiceWorker',
  'BroadcastChannel',
  'MessageChannel',
  'MessagePort',
  'postMessage',
  'Reflect',
  'Proxy',
  'WeakRef',
  'FinalizationRegistry',
  'process',
  'require',
  'module',
  'exports',
  '__dirname',
  '__filename',
  'Buffer',
  'Deno',
  'Bun',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'queueMicrotask',
  'alert',
  'confirm',
  'prompt',
  'crypto',
  'Atomics',
  'SharedArrayBuffer',
  'WebAssembly',
  'WebGLRenderingContext',
  'WebGL2RenderingContext',
  'HTMLCanvasElement',
  'OffscreenCanvas',
  '__proto__',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

const FORBIDDEN_PROPERTY_NAMES = new Set<string>([
  'constructor',
  '__proto__',
  'prototype',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

/**
 * Strips fenced markdown wrappers if Gemini wraps JS code in ```javascript ... ```.
 */
export function stripCodeMarkdownFences(raw: string): string {
  let text = (raw || '').trim();
  const fenceMatch = text.match(/^```(?:javascript|js|ts|typescript)?\s*\n([\s\S]*?)\n?```$/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  } else {
    text = text
      .replace(/^```(?:javascript|js|ts|typescript)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
  }
  return text;
}

/**
 * Scans JS code, separating string literals & comments from executable token stream.
 * Preserves line numbers for accurate reporting while replacing strings/comments with spaces
 * in `executableOnly` so captions containing words like "window" or "document" don't false-positive.
 */
function scanJsCode(code: string): {
  executableOnly: string;
  noComments: string;
  stringLiterals: string[];
  unterminatedString: boolean;
} {
  let out = '';
  let noComments = '';
  const stringLiterals: string[] = [];
  let i = 0;
  const n = code.length;
  let unterminatedString = false;

  while (i < n) {
    const ch = code[i];
    const next = i + 1 < n ? code[i + 1] : '';

    // Line comment //
    if (ch === '/' && next === '/') {
      out += '  ';
      noComments += '  ';
      i += 2;
      while (i < n && code[i] !== '\n') {
        out += ' ';
        noComments += ' ';
        i++;
      }
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      out += '  ';
      noComments += '  ';
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        const rep = code[i] === '\n' ? '\n' : ' ';
        out += rep;
        noComments += rep;
        i++;
      }
      if (i < n) {
        out += '  ';
        noComments += '  ';
        i += 2;
      }
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let lit = '';
      out += ' ';
      noComments += ch;
      i++;
      let closed = false;
      while (i < n) {
        const c = code[i];
        if (c === '\\') {
          const esc = code.slice(i, i + 2);
          lit += esc;
          noComments += esc;
          out += '  ';
          i += 2;
          continue;
        }
        if (c === quote) {
          out += ' ';
          noComments += quote;
          i++;
          closed = true;
          break;
        }
        if (c === '\n') {
          out += '\n';
          noComments += '\n';
        } else {
          out += ' ';
          noComments += c;
        }
        lit += c;
        i++;
      }
      if (!closed) {
        unterminatedString = true;
      }
      stringLiterals.push(lit);
      continue;
    }

    // Template literal `...` (keep ${...} expressions in executable stream!)
    if (ch === '`') {
      let lit = '';
      out += ' ';
      noComments += '`';
      i++;
      let closed = false;
      while (i < n) {
        const c = code[i];
        if (c === '\\') {
          const esc = code.slice(i, i + 2);
          lit += esc;
          noComments += esc;
          out += '  ';
          i += 2;
          continue;
        }
        if (c === '`') {
          out += ' ';
          noComments += '`';
          i++;
          closed = true;
          break;
        }
        if (c === '$' && code[i + 1] === '{') {
          out += ' ( ';
          noComments += '${';
          i += 2;
          let depth = 1;
          while (i < n && depth > 0) {
            const ic = code[i];
            if (ic === '{') depth++;
            else if (ic === '}') {
              depth--;
              if (depth === 0) {
                out += ' ) ';
                noComments += '}';
                i++;
                break;
              }
            }
            out += ic;
            noComments += ic;
            i++;
          }
          continue;
        }
        out += c === '\n' ? '\n' : ' ';
        noComments += c;
        lit += c;
        i++;
      }
      if (!closed) {
        unterminatedString = true;
      }
      stringLiterals.push(lit);
      continue;
    }

    out += ch;
    noComments += ch;
    i++;
  }

  return { executableOnly: out, noComments, stringLiterals, unterminatedString };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractFunctionBody(executableOnly: string, fnName: string): string | null {
  const escaped = escapeRegExp(fnName);
  const patterns = [
    new RegExp(`\\bfunction\\s+${escaped}\\s*\\([^)]*\\)\\s*\\{`),
    new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*(?:async\\s*)?function\\s*(?:[A-Za-z_$][A-Za-z0-9_$]*)?\\s*\\([^)]*\\)\\s*\\{`),
    new RegExp(`\\b(?:const|let|var)\\s+${escaped}\\s*=\\s*(?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z_$][A-Za-z0-9_$]*)\\s*=>\\s*\\{`),
  ];

  for (const re of patterns) {
    const m = re.exec(executableOnly);
    if (!m) continue;
    const openBraceIdx = m.index + m[0].length - 1;
    let depth = 1;
    let i = openBraceIdx + 1;
    while (i < executableOnly.length && depth > 0) {
      const ch = executableOnly[i];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      i++;
    }
    if (depth === 0) {
      return executableOnly.slice(openBraceIdx + 1, i - 1);
    }
  }
  return null;
}

const HELPER_SKIP_NAMES = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'function',
  'return',
  'new',
  'typeof',
  'void',
  'delete',
  'throw',
  'Math',
  'Number',
  'String',
  'Boolean',
  'Array',
  'Object',
  'JSON',
  'api',
  'THREE',
  'scene',
  'camera',
  'setup3D',
  'update3D',
  'update',
]);

function collectUpdateScopeText(executableOnly: string, entryNames: string[]): string {
  const visited = new Set<string>();
  const chunks: string[] = [];

  const visit = (fnName: string, depth: number) => {
    if (visited.has(fnName) || depth > 2) return;
    visited.add(fnName);
    const body = extractFunctionBody(executableOnly, fnName);
    if (!body) return;
    chunks.push(body);
    const callRe = /(?:^|[^.\w$])([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = callRe.exec(body)) !== null) {
      const callee = m[1];
      if (!HELPER_SKIP_NAMES.has(callee) && !visited.has(callee)) {
        visit(callee, depth + 1);
      }
    }
  };

  for (const entry of entryNames) {
    visit(entry, 0);
  }
  return chunks.join('\n');
}

function checkHumanoidUsageWarnings(executableOnly: string): string[] {
  if (!/\bhumanoid\s*\.\s*create\s*\(/.test(executableOnly)) {
    return [];
  }

  const foundWarnings: string[] = [];

  // 1. Static T-pose check: humanoid.create used without any humanoid.pose* in update3D / update (or helpers)
  const updateScope = collectUpdateScopeText(executableOnly, ['update3D', 'update']);
  const hasPoseInUpdate =
    /\bhumanoid\s*\.\s*pose[A-Za-z0-9_]*\s*\(/.test(updateScope) ||
    /\bpose(?:Idle|Walk|Wave|Sit|TurnHead|Point|Nod)\s*\(/.test(updateScope);
  if (updateScope.length > 0 && !hasPoseInUpdate) {
    foundWarnings.push(
      'Humanoid created with api.three.humanoid.create() without calling any api.three.humanoid.pose*(...) in update3D() — figure will stay in a static T-pose.'
    );
  }

  // 2. Orphaned humanoid check: assigned humanoid variable never passed to .add(...), or bare unassigned call
  const hasAnyAdd = /\.\s*add\s*\(/.test(executableOnly);
  const assignRe = /(?:^|[\s;,(])(?:(?:const|let|var)\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:api\s*\.\s*three\s*\.\s*)?humanoid\s*\.\s*create\s*\(/g;
  const checkedVars = new Set<string>();
  let assignMatch: RegExpExecArray | null;
  while ((assignMatch = assignRe.exec(executableOnly)) !== null) {
    const varName = assignMatch[1];
    if (!varName || checkedVars.has(varName)) continue;
    checkedVars.add(varName);
    const esc = escapeRegExp(varName);
    const directAddRe = new RegExp(`\\.\\s*add\\s*\\([^;{}]*\\b${esc}\\b`);
    const spreadOrArrayPushRe = new RegExp(`\\.\\s*push\\s*\\([^;{}]*\\b${esc}\\b`);
    const returnedFromFactoryRe = new RegExp(`\\breturn\\s+${esc}\\b`);
    const isAdded =
      directAddRe.test(executableOnly) ||
      (hasAnyAdd && (spreadOrArrayPushRe.test(executableOnly) || returnedFromFactoryRe.test(executableOnly)));
    if (!isAdded) {
      foundWarnings.push(
        `Humanoid "${varName}" created with api.three.humanoid.create() is never added to the scene or a parent group via .add(${varName}).`
      );
    }
  }

  const createCallRe = /(?:api\s*\.\s*three\s*\.\s*)?humanoid\s*\.\s*create\s*\(/g;
  let createMatch: RegExpExecArray | null;
  while ((createMatch = createCallRe.exec(executableOnly)) !== null) {
    let idx = createMatch.index - 1;
    while (idx >= 0 && /\s/.test(executableOnly[idx])) idx--;
    const prevCh = idx >= 0 ? executableOnly[idx] : '';
    const prevWord = idx >= 5 ? executableOnly.slice(Math.max(0, idx - 5), idx + 1) : '';
    const isValidContext =
      prevCh === '=' ||
      prevCh === '(' ||
      prevCh === ',' ||
      prevCh === ':' ||
      prevCh === '[' ||
      /\breturn$/.test(prevWord);
    if (!isValidContext) {
      foundWarnings.push(
        'Bare api.three.humanoid.create() call is not assigned or added to the scene via .add(...).'
      );
      break;
    }
  }

  return foundWarnings;
}

export function detectVideoCodeMode(rawCode: string): VideoCodeRenderMode {
  const sanitized = stripCodeMarkdownFences(rawCode);
  if (!sanitized) return '2d';
  const { executableOnly } = scanJsCode(sanitized);
  const hasSetup3D =
    /\bfunction\s+setup3D\b/.test(executableOnly) ||
    /\b(?:const|let|var)\s+setup3D\s*=/.test(executableOnly);
  const hasUpdate3D =
    /\bfunction\s+update3D\b/.test(executableOnly) ||
    /\b(?:const|let|var)\s+update3D\s*=/.test(executableOnly);
  const hasFacadeSetup = /\bapi\s*\.\s*three\s*\.\s*setup\s*\(/.test(executableOnly);
  return hasSetup3D || hasUpdate3D || hasFacadeSetup ? '3d' : '2d';
}

export function isThreeVideoCode(rawCode: string): boolean {
  return detectVideoCodeMode(rawCode) === '3d';
}

export function validateGeneratedVideoCode(
  rawCode: string,
  options?: ValidateCodeOptions
): CodeValidationResult {
  const errors: string[] = [];
  const policyErrors: string[] = [];
  const warnings: string[] = [];
  const sanitizedCode = stripCodeMarkdownFences(rawCode);

  if (!sanitizedCode) {
    return {
      ok: false,
      mode: '2d',
      sanitizedCode: '',
      errors: ['Generated video code is empty.'],
      warnings,
    };
  }

  if (sanitizedCode.length < MIN_GENERATED_CODE_CHARS) {
    errors.push(`Generated code is too short (${sanitizedCode.length} chars).`);
  }

  if (sanitizedCode.length > MAX_GENERATED_CODE_BYTES) {
    errors.push(
      `Generated code exceeds ${MAX_GENERATED_CODE_BYTES} byte limit (${sanitizedCode.length}).`
    );
  }

  // Disallow HTML tags or closing script tags anywhere (even inside strings)
  if (/<\/?\s*(?:script|iframe|object|embed|svg|style)\b/i.test(sanitizedCode)) {
    errors.push('HTML or script tags are not permitted inside generated video code.');
  }

  const { executableOnly, noComments, stringLiterals, unterminatedString } = scanJsCode(sanitizedCode);
  if (unterminatedString) {
    errors.push('Unterminated string or template literal detected.');
  }

  // Block unicode escape obfuscation inside executable code identifiers
  if (/\\u[0-9a-fA-F]{4}|\\u\{[0-9a-fA-F]+\}/.test(executableOnly)) {
    errors.push('Unicode escape identifiers are not allowed in executable code.');
  }

  // Block dynamic import(...) and ESM module keywords
  if (/\bimport\s*\(/.test(executableOnly) || /(?:^|\n)\s*(?:import|export)\b/.test(executableOnly)) {
    errors.push('Module import/export statements are not permitted in sandbox video code.');
  }

  // Block explicit infinite loops
  if (/while\s*\(\s*(?:true|1)\s*\)/.test(executableOnly) || /for\s*\(\s*;\s*;\s*\)/.test(executableOnly)) {
    errors.push('Unbounded infinite loop detected (while(true) / for(;;)).');
  }

  // Check standalone identifiers outside string literals/comments and outside `.prop` accesses
  const identRegex = /[A-Za-z_$][A-Za-z0-9_$]*/g;
  const foundForbidden = new Set<string>();
  let identMatch: RegExpExecArray | null;
  while ((identMatch = identRegex.exec(executableOnly)) !== null) {
    const id = identMatch[0];
    if (!FORBIDDEN_IDENTIFIERS.has(id)) continue;
    // Allow safe property access (`obj.location`) or safe object key definition (`{ location: 'x' }`),
    // while ALWAYS blocking `__proto__`, `constructor`, `prototype`, etc.
    let prevIdx = identMatch.index - 1;
    while (prevIdx >= 0 && /\s/.test(executableOnly[prevIdx])) prevIdx--;
    let nextIdx = identMatch.index + id.length;
    while (nextIdx < executableOnly.length && /\s/.test(executableOnly[nextIdx])) nextIdx++;
    const prevCh = prevIdx >= 0 ? executableOnly[prevIdx] : '';
    const nextCh = nextIdx < executableOnly.length ? executableOnly[nextIdx] : '';
    const isDotProp = prevCh === '.';
    const isObjectKeyDef = (prevCh === '{' || prevCh === ',') && nextCh === ':';
    if ((!isDotProp && !isObjectKeyDef) || FORBIDDEN_PROPERTY_NAMES.has(id)) {
      foundForbidden.add(id);
    }
  }

  // Explicitly block .constructor, .prototype, .__proto__ on ANY object
  const dotPropMatches = executableOnly.matchAll(/\.\s*([A-Za-z_$][A-Za-z0-9_$]*)/g);
  for (const m of dotPropMatches) {
    if (FORBIDDEN_PROPERTY_NAMES.has(m[1])) {
      foundForbidden.add(m[1]);
    }
  }

  // Check string literals for bracket-key escapes like ['constructor'] / ['__proto__'] / javascript:
  for (const lit of stringLiterals) {
    const trimmed = lit.trim();
    if (
      FORBIDDEN_PROPERTY_NAMES.has(trimmed) ||
      trimmed === 'eval' ||
      trimmed === 'Function' ||
      /^javascript:/i.test(trimmed)
    ) {
      foundForbidden.add(trimmed);
    }
  }

  if (foundForbidden.size > 0) {
    errors.push(
      `Disallowed sandbox token(s): ${Array.from(foundForbidden).slice(0, 6).join(', ')}.`
    );
  }

  // Require either renderFrame (2D) OR 3D setup + update (`setup3D`+`update3D` or `api.three.setup`+`update`)
  const hasRenderFrameDef =
    /\bfunction\s+renderFrame\b/.test(executableOnly) ||
    /\b(?:const|let|var)\s+renderFrame\s*=/.test(executableOnly);
  const hasSetup3DDef =
    /\bfunction\s+setup3D\b/.test(executableOnly) ||
    /\b(?:const|let|var)\s+setup3D\s*=/.test(executableOnly);
  const hasUpdate3DDef =
    /\bfunction\s+update3D\b/.test(executableOnly) ||
    /\b(?:const|let|var)\s+update3D\s*=/.test(executableOnly);
  const hasFacadeSetupDef = /\bapi\s*\.\s*three\s*\.\s*setup\s*\(/.test(executableOnly);
  const hasUpdateDef =
    /\bfunction\s+update\b/.test(executableOnly) ||
    /\b(?:const|let|var)\s+update\s*=/.test(executableOnly);

  const detectedMode: VideoCodeRenderMode =
    hasSetup3DDef || hasUpdate3DDef || hasFacadeSetupDef ? '3d' : '2d';

  if (detectedMode === '3d') {
    const hasValidPair =
      (hasSetup3DDef && hasUpdate3DDef) ||
      (hasFacadeSetupDef && (hasUpdateDef || hasUpdate3DDef));
    if (!hasValidPair) {
      if (hasFacadeSetupDef && !hasUpdateDef && !hasUpdate3DDef) {
        errors.push(
          'Generated 3D code calls `api.three.setup(...)` but is missing `update(t, state, api)` (or `update3D(t, state, api)`).'
        );
      } else if (!hasSetup3DDef && hasUpdate3DDef) {
        errors.push(
          'Generated 3D code defines `update3D(t, state, api)` but is missing `setup3D(scene, camera, THREE, api)`.'
        );
      } else if (hasSetup3DDef && !hasUpdate3DDef) {
        errors.push(
          'Generated 3D code defines `setup3D(scene, camera, THREE, api)` but is missing `update3D(t, state, api)`.'
        );
      } else {
        errors.push(
          'Generated 3D code must define both `setup3D(scene, camera, THREE, api)` and `update3D(t, state, api)`.'
        );
      }
    }
  } else if (!hasRenderFrameDef) {
    errors.push(
      'Generated code must define a `renderFrame(ctx, state, api)` function (or `setup3D` and `update3D` for 3D mode).'
    );
  }

  // Non-blocking warnings for literal unknown layout/transition tokens
  const knownLayouts = new Set([
    'centered-hero',
    'stacked-zones',
    'split-vertical',
    'split-left',
    'split-right',
    'data-stage',
    'rule-of-thirds',
    'poster',
    'hero-center',
    'top-bottom',
    'diagram-flow',
    'stat-stage',
    'chart-stage',
    'poster-quote',
    'default',
    'center',
    'stacked',
    'quote',
  ]);
  const layoutLiteralRe = /\bapi\s*\.\s*layout\s*\(\s*(?:'([^'\n]+)'|"([^"\n]+)")/g;
  let layM: RegExpExecArray | null;
  while ((layM = layoutLiteralRe.exec(noComments)) !== null) {
    const rawLay = (layM[1] ?? layM[2] ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (rawLay && !knownLayouts.has(rawLay)) {
      warnings.push(`Unknown literal layout "${rawLay}" in api.layout(); will fall back safely.`);
    }
  }

  const knownTrans = new Set([
    'crossfade',
    'accent-wipe',
    'slide-left',
    'scale-through',
    'wipe-up',
    'zoom-in',
    'cut',
    'hard-cut',
    'flash-cut',
    'flash',
    'dip-to-black',
    'dip-black',
    'dip',
    'fade',
    'dissolve',
    'wipe',
    'smooth-wipe',
    'slide',
    'push',
    'zoom',
    'scale',
  ]);
  const transLiteralRe =
    /\bapi\s*\.\s*transition\s*\([^;\n]*?,\s*(?:'([^'\n]+)'|"([^"\n]+)")\s*(?:,\s*(?:'([^'\n]+)'|"([^"\n]+)"))?/g;
  let trM: RegExpExecArray | null;
  while ((trM = transLiteralRe.exec(noComments)) !== null) {
    const tIn = (trM[1] ?? trM[2] ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-');
    const tOut = (trM[3] ?? trM[4] ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (tIn && !knownTrans.has(tIn)) {
      warnings.push(`Unknown literal transitionIn "${tIn}" in api.transition(); falls back to crossfade.`);
    }
    if (tOut && !knownTrans.has(tOut)) {
      warnings.push(`Unknown literal transitionOut "${tOut}" in api.transition(); falls back to crossfade.`);
    }
  }

  if (options?.screenTextPolicy === 'none') {
    const usesCaptionWords =
      /\bapi\s*\.\s*motion\s*\.\s*captionWords\b/.test(executableOnly) ||
      /\bmotion\s*\.\s*captionWords\b/.test(executableOnly) ||
      /\.\s*captionWords\b/.test(executableOnly) ||
      /\bcaptionWords\s*\(/.test(executableOnly);
    if (usesCaptionWords) {
      const msg =
        'Screen text policy is "none": do not call api.motion.captionWords when titles/captions are disabled.';
      policyErrors.push(msg);
      errors.push(msg);
    }

    const readsLayoutCaption =
      /\.\s*caption\b/.test(executableOnly) ||
      /\{\s*[^}]*\bcaption\b[^}]*\}\s*=\s*[^;\n]*(?:\bapi\s*\.\s*layout\b|\blayout\b)/.test(
        executableOnly
      );
    if (readsLayoutCaption) {
      const msg =
        'Screen text policy is "none": do not read layout.caption when titles/captions are disabled.';
      policyErrors.push(msg);
      errors.push(msg);
    }
  }

  if (detectedMode === '3d') {
    const humanoidWarnings = checkHumanoidUsageWarnings(executableOnly);
    for (const hw of humanoidWarnings) {
      warnings.push(hw);
      if (options?.softRepairWarnings) {
        policyErrors.push(hw);
        errors.push(hw);
      }
    }
  }

  // Check syntax validity when Function constructor is allowed in this JS environment
  if (errors.length === 0) {
    try {
      // Syntax-only parse check; the created function is NEVER invoked here.
      new Function(
        'ctx',
        'state',
        'api',
        '"use strict";\n' +
          sanitizedCode +
          '\n;return { renderFrame: typeof renderFrame, setup3D: typeof setup3D, update3D: typeof update3D, update: typeof update, overlay: typeof overlay };'
      );
    } catch (err) {
      if (err instanceof SyntaxError) {
        errors.push(`Syntax error: ${err.message}`);
      } else if (err instanceof Error && err.name !== 'EvalError') {
        errors.push(`Code validation error: ${err.message}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    mode: detectedMode,
    sanitizedCode,
    errors,
    ...(policyErrors.length > 0 ? { policyErrors } : {}),
    warnings,
  };
}
