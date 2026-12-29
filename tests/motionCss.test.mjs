import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MOTION_CSS = fs.readFileSync(path.resolve(process.cwd(), 'app/jx-motion.css'), 'utf8');
const GLOBALS_CSS = fs.readFileSync(path.resolve(process.cwd(), 'app/globals.css'), 'utf8');
const COMBINED_CSS = `${MOTION_CSS}\n${GLOBALS_CSS}`;

const ALLOWED_KEYFRAME_PROPS = new Set([
  'transform',
  'translate',
  'scale',
  'rotate',
  'opacity',
  'stroke-dashoffset',
  'visibility',
]);

const FORBIDDEN_TRANSITION_OR_KEYFRAME_PROPS = [
  'backdrop-filter',
  '-webkit-backdrop-filter',
  'filter',
  'box-shadow',
  'width',
  'height',
  'top',
  'left',
  'right',
  'bottom',
  'grid-template-rows',
  'background-color',
];

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

test('CSS @keyframes only animate compositor-safe properties', () => {
  const clean = stripComments(COMBINED_CSS);
  const keyframeMatches = [...clean.matchAll(/@keyframes\s+([\w-]+)\s*\{([\s\S]*?\n\})/g)];
  assert.ok(keyframeMatches.length >= 10, 'Expected motion keyframes to be defined');

  for (const [, name, body] of keyframeMatches) {
    const propMatches = [...body.matchAll(/([a-z-]+)\s*:/gi)];
    for (const [, propRaw] of propMatches) {
      const prop = propRaw.toLowerCase();
      assert.ok(
        ALLOWED_KEYFRAME_PROPS.has(prop),
        `@keyframes ${name} uses forbidden property "${prop}"`
      );
    }
  }
});

test('Motion rules forbid layout/blur/shadow transitions and keep finite durations <= 400ms', () => {
  const clean = stripComments(COMBINED_CSS);
  const blockMatches = [...clean.matchAll(/([^{}@]+)\{([^{}]+)\}/g)];

  for (const [, selectorRaw, decls] of blockMatches) {
    const selector = selectorRaw.trim();
    const lines = decls.split(';').map((l) => l.trim()).filter(Boolean);

    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const prop = line.slice(0, colonIdx).trim().toLowerCase();
      const val = line.slice(colonIdx + 1).trim().toLowerCase();

      if (prop === 'transition' || prop === 'transition-property') {
        assert.ok(
          !/\ball\b/.test(val),
          `Selector "${selector}" uses forbidden "transition: all"`
        );
        for (const forbidden of FORBIDDEN_TRANSITION_OR_KEYFRAME_PROPS) {
          assert.ok(
            !new RegExp(`(^|[,\\s])${forbidden}([,\\s]|$)`).test(val),
            `Selector "${selector}" transitions forbidden property "${forbidden}"`
          );
        }
      }

      if (prop === 'will-change') {
        assert.ok(
          selector.includes('.jx-shimmer') || selector.includes('.jx-toast-enter'),
          `will-change is restricted to .jx-shimmer and .jx-toast-enter, found on "${selector}"`
        );
      }

      if (prop === 'animation' && val !== 'none !important' && val !== 'none') {
        if (val.includes('infinite')) {
          assert.ok(
            selector.includes('.jx-shimmer') || selector.includes('.jx-spin'),
            `Infinite animation found outside .jx-shimmer/.jx-spin on "${selector}"`
          );
        } else {
          const msMatch = val.match(/(\d+(?:\.\d+)?)ms/);
          const sMatch = val.match(/(\d+(?:\.\d+)?)s\b/);
          const ms = msMatch ? Number(msMatch[1]) : sMatch ? Number(sMatch[1]) * 1000 : 0;
          assert.ok(
            ms > 0 && ms <= 400,
            `Finite animation duration must be <= 400ms on "${selector}", got ${ms}ms`
          );
        }
      }

      if (prop === 'animation-duration' && val !== '0.01ms !important') {
        const msMatch = val.match(/(\d+(?:\.\d+)?)ms/);
        const sMatch = val.match(/(\d+(?:\.\d+)?)s\b/);
        const ms = msMatch ? Number(msMatch[1]) : sMatch ? Number(sMatch[1]) * 1000 : 0;
        assert.ok(
          ms > 0 && ms <= 400,
          `Animation duration must be <= 400ms on "${selector}", got ${ms}ms`
        );
      }
    }
  }
});

test('Safe/low-end video still zone and independent data-motion="off" rules exist', () => {
  const clean = stripComments(GLOBALS_CSS);
  assert.match(clean, /\.low-end-mode\s+\.jx-video-zone/);
  assert.match(clean, /html\[data-gfx="safe"\]\s+\.jx-video-zone/);
  assert.match(clean, /html\[data-motion="off"\]\s+\*/);
  assert.match(clean, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  // Ensure global .low-end-mode * does not still kill all animations everywhere
  assert.doesNotMatch(
    clean,
    /\.low-end-mode\s+\*[\s\S]{0,220}animation:\s*none\s*!important/
  );
});
