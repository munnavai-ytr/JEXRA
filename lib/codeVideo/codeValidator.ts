export interface CodeValidationResult {
  ok: boolean;
  sanitizedCode: string;
  errors: string[];
  warnings: string[];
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
  stringLiterals: string[];
  unterminatedString: boolean;
} {
  let out = '';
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
      i += 2;
      while (i < n && code[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        out += code[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < n) {
        out += '  ';
        i += 2;
      }
      continue;
    }

    // Single or double quoted string
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let lit = '';
      out += ' ';
      i++;
      let closed = false;
      while (i < n) {
        const c = code[i];
        if (c === '\\') {
          lit += code.slice(i, i + 2);
          out += '  ';
          i += 2;
          continue;
        }
        if (c === quote) {
          out += ' ';
          i++;
          closed = true;
          break;
        }
        if (c === '\n') {
          out += '\n';
        } else {
          out += ' ';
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
      i++;
      let closed = false;
      while (i < n) {
        const c = code[i];
        if (c === '\\') {
          lit += code.slice(i, i + 2);
          out += '  ';
          i += 2;
          continue;
        }
        if (c === '`') {
          out += ' ';
          i++;
          closed = true;
          break;
        }
        if (c === '$' && code[i + 1] === '{') {
          out += ' ( ';
          i += 2;
          let depth = 1;
          while (i < n && depth > 0) {
            const ic = code[i];
            if (ic === '{') depth++;
            else if (ic === '}') {
              depth--;
              if (depth === 0) {
                out += ' ) ';
                i++;
                break;
              }
            }
            out += ic;
            i++;
          }
          continue;
        }
        out += c === '\n' ? '\n' : ' ';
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
    i++;
  }

  return { executableOnly: out, stringLiterals, unterminatedString };
}

export function validateGeneratedVideoCode(rawCode: string): CodeValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const sanitizedCode = stripCodeMarkdownFences(rawCode);

  if (!sanitizedCode) {
    return { ok: false, sanitizedCode: '', errors: ['Generated video code is empty.'], warnings };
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

  const { executableOnly, stringLiterals, unterminatedString } = scanJsCode(sanitizedCode);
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

  // Require renderFrame definition
  const hasRenderFrameDef =
    /\bfunction\s+renderFrame\b/.test(executableOnly) ||
    /\b(?:const|let|var)\s+renderFrame\s*=/.test(executableOnly);
  if (!hasRenderFrameDef) {
    errors.push('Generated code must define a `renderFrame(ctx, state, api)` function.');
  }

  // Check syntax validity when Function constructor is allowed in this JS environment
  if (errors.length === 0) {
    try {
      // Syntax-only parse check; the created function is NEVER invoked here.
      new Function(
        'ctx',
        'state',
        'api',
        '"use strict";\n' + sanitizedCode + '\n;return typeof renderFrame;'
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
    sanitizedCode,
    errors,
    warnings,
  };
}
