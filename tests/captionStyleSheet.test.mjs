import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeSheetGeometry,
  resolveSheetRelease,
} from '../components/new/editor/CaptionStyleSheet.tsx';
import {
  getAnimationSampleText,
  getTileCycleDurationMs,
  resolveTileFrame,
} from '../components/new/editor/AnimationPanel.tsx';
import {
  PHRASE_STYLE_CYCLE_MS,
  PHRASE_STYLE_FRAME_INTERVAL_MS,
  PHRASE_STYLE_LANGUAGE_TABS,
  PHRASE_STYLE_SAMPLES,
  buildPhraseSampleWords,
} from '../components/new/editor/CaptionStylesPanel.tsx';
import {
  CAPTION_PHRASE_STYLE_LABELS,
  matchPhraseEmoji,
  resolveInitialPhraseStyleTab,
} from '../lib/render3d/phraseStyles.ts';
import {
  computeInAnimWindow,
  computeOutAnimWindow,
} from '../lib/render3d/captionAnims.ts';

const ROOT = process.cwd();

test('CaptionStyleSheet geometry and snap release physics work on 360x800 viewport', () => {
  const geom = computeSheetGeometry(800, 52);
  assert.equal(geom.expandedTop, 56);
  assert.equal(geom.expandedH, 744);
  assert.equal(geom.compactH, 352);
  assert.equal(geom.compactOffset, 392);

  // Above compact sheet: TopBar (52) + ControlRow (40) leaves 356px for preview canvas
  const previewHeightPx = 800 - 52 - 40 - geom.compactH;
  assert.equal(previewHeightPx, 356);

  // Inside 352px compact sheet: Handle (44) + Tabs (44) + SubHeader (44) + Footer (48) = 180px chrome
  // Leaves 172px for tile grid — fits a full 4-col square row (78px tile + label = ~98px) cleanly
  const tileWidth360 = (360 - 24 - 24) / 4;
  assert.equal(tileWidth360, 78);
  assert.ok(geom.compactH - 180 > tileWidth360 + 20);

  // Drag up from compact -> expanded (position or upward velocity)
  assert.equal(
    resolveSheetRelease({
      startSnap: 'compact',
      offsetY: 180,
      velocityY: 0,
      compactOffset: geom.compactOffset,
      compactH: geom.compactH,
    }),
    'expanded'
  );
  assert.equal(
    resolveSheetRelease({
      startSnap: 'compact',
      offsetY: 360,
      velocityY: -0.6,
      compactOffset: geom.compactOffset,
      compactH: geom.compactH,
    }),
    'expanded'
  );

  // Small drag stays compact
  assert.equal(
    resolveSheetRelease({
      startSnap: 'compact',
      offsetY: 375,
      velocityY: 0.05,
      compactOffset: geom.compactOffset,
      compactH: geom.compactH,
    }),
    'compact'
  );

  // Drag down from compact -> close (position or downward velocity)
  assert.equal(
    resolveSheetRelease({
      startSnap: 'compact',
      offsetY: geom.compactOffset + 120,
      velocityY: 0,
      compactOffset: geom.compactOffset,
      compactH: geom.compactH,
    }),
    'close'
  );
  assert.equal(
    resolveSheetRelease({
      startSnap: 'compact',
      offsetY: geom.compactOffset + 24,
      velocityY: 0.65,
      compactOffset: geom.compactOffset,
      compactH: geom.compactH,
    }),
    'close'
  );

  // Drag down from expanded -> returns to compact
  assert.equal(
    resolveSheetRelease({
      startSnap: 'expanded',
      offsetY: 200,
      velocityY: 0,
      compactOffset: geom.compactOffset,
      compactH: geom.compactH,
    }),
    'compact'
  );
  assert.equal(
    resolveSheetRelease({
      startSnap: 'expanded',
      offsetY: 40,
      velocityY: 0.7,
      compactOffset: geom.compactOffset,
      compactH: geom.compactH,
    }),
    'compact'
  );
  assert.equal(
    resolveSheetRelease({
      startSnap: 'expanded',
      offsetY: 30,
      velocityY: 0,
      compactOffset: geom.compactOffset,
      compactH: geom.compactH,
    }),
    'expanded'
  );
});

test('AnimationPanel fixed sample text and tile timing cycle match specification', () => {
  assert.equal(getAnimationSampleText([]), 'ABC123');
  assert.equal(getAnimationSampleText(['latin']), 'ABC123');
  assert.equal(getAnimationSampleText(['bengali']), 'ABC123');
  assert.equal(getAnimationSampleText(['latin', 'bengali']), 'ABC123');
  assert.equal(getAnimationSampleText(['arabic']), 'ABC123');

  // Speed 1x: 900ms animate, 600ms hold, 150ms blank -> 1650ms cycle
  const c1 = getTileCycleDurationMs(1);
  assert.equal(c1.animDurationMs, 900);
  assert.equal(c1.holdMs, 600);
  assert.equal(c1.blankMs, 150);
  assert.equal(c1.cycleMs, 1650);

  // Speed 2x: 450ms animate, 600ms hold, 150ms blank -> 1200ms cycle
  const c2 = getTileCycleDurationMs(2);
  assert.equal(c2.animDurationMs, 450);
  assert.equal(c2.cycleMs, 1200);

  // In animation sweeps 0 -> computeInAnimWindow over 900ms/speed, holds at 1, then blanks
  const inWin = computeInAnimWindow('slide_left', 1);
  const fStart = resolveTileFrame('in', 0, 'slide_left', 1);
  assert.equal(fStart.blank, false);
  assert.equal(fStart.progress, 0);

  const fMid = resolveTileFrame('in', 450, 'slide_left', 1);
  assert.equal(fMid.blank, false);
  assert.ok(Math.abs(fMid.progress - inWin * 0.5) < 1e-6);

  const fHold = resolveTileFrame('in', 1100, 'slide_left', 1);
  assert.equal(fHold.blank, false);
  assert.equal(fHold.progress, 1);

  const fBlankIn = resolveTileFrame('in', 1550, 'slide_left', 1);
  assert.equal(fBlankIn.blank, true);

  // Out animation holds 600ms at progress=0, then sweeps (1 - win) -> 1, then blanks
  const outWin = computeOutAnimWindow('fade', 1);
  const outHold = resolveTileFrame('out', 300, 'fade', 1);
  assert.equal(outHold.blank, false);
  assert.equal(outHold.progress, 0);

  const outMid = resolveTileFrame('out', 600 + 450, 'fade', 1);
  assert.equal(outMid.blank, false);
  assert.ok(Math.abs(outMid.progress - (1 - outWin + outWin * 0.5)) < 1e-6);

  const outBlank = resolveTileFrame('out', 600 + 900 + 50, 'fade', 1);
  assert.equal(outBlank.blank, true);
});

test('CaptionStylesPanel sample phrases, language tabs, and ~15fps loop timing match specification', () => {
  assert.equal(PHRASE_STYLE_CYCLE_MS, 1800);
  assert.equal(PHRASE_STYLE_FRAME_INTERVAL_MS, 66);
  assert.deepEqual(
    PHRASE_STYLE_LANGUAGE_TABS.map((t) => t.label),
    ['Bangla', 'English', 'Hindi']
  );

  // Auto-picks tab matching video language
  assert.equal(resolveInitialPhraseStyleTab('bn', []), 'bn');
  assert.equal(resolveInitialPhraseStyleTab('Bangla', []), 'bn');
  assert.equal(resolveInitialPhraseStyleTab('hi', []), 'hi');
  assert.equal(resolveInitialPhraseStyleTab('Hindi', []), 'hi');
  assert.equal(resolveInitialPhraseStyleTab('en', []), 'en');
  assert.equal(resolveInitialPhraseStyleTab(undefined, ['bengali']), 'bn');
  assert.equal(resolveInitialPhraseStyleTab(undefined, ['devanagari']), 'hi');

  // All 3 sample phrases have 3 words and trigger an Emoji Pop match cleanly
  for (const tab of ['bn', 'en', 'hi']) {
    const words = PHRASE_STYLE_SAMPLES[tab];
    assert.equal(words.length, 3);
    assert.ok(
      matchPhraseEmoji(words.map((text) => ({ text })), 1),
      `${tab} preview sample matches an Emoji Pop keyword`
    );
    const frame0 = buildPhraseSampleWords(tab, 0);
    assert.equal(frame0[0].active, true);
    const frame1 = buildPhraseSampleWords(tab, 840);
    assert.equal(frame1[1].active, true);
    const frame2 = buildPhraseSampleWords(tab, 1500);
    assert.equal(frame2[2].active, true);
  }
});

test('UI components use Lucide icons only, no custom SVGs, and Font/Animation/Styles use CaptionStyleSheet cleanly', () => {
  const sheetSrc = fs.readFileSync(path.join(ROOT, 'components/new/editor/CaptionStyleSheet.tsx'), 'utf8');
  const toolBarSrc = fs.readFileSync(path.join(ROOT, 'components/new/editor/CaptionToolBar.tsx'), 'utf8');
  const editorSrc = fs.readFileSync(path.join(ROOT, 'components/new/editor/EditorScreen.tsx'), 'utf8');
  const toolPanelSrc = fs.readFileSync(path.join(ROOT, 'components/new/editor/CaptionToolPanel.tsx'), 'utf8');
  const fontSrc = fs.readFileSync(path.join(ROOT, 'components/new/editor/FontPanel.tsx'), 'utf8');
  const animSrc = fs.readFileSync(path.join(ROOT, 'components/new/editor/AnimationPanel.tsx'), 'utf8');
  const stylesSrc = fs.readFileSync(path.join(ROOT, 'components/new/editor/CaptionStylesPanel.tsx'), 'utf8');

  for (const [name, src] of [
    ['CaptionStyleSheet.tsx', sheetSrc],
    ['FontPanel.tsx', fontSrc],
    ['AnimationPanel.tsx', animSrc],
    ['CaptionStylesPanel.tsx', stylesSrc],
  ]) {
    assert.equal(/<svg[\s>]/i.test(src), false, `${name} must not render custom <svg> elements`);
  }

  assert.equal(/role="tablist"/.test(sheetSrc), false);
  assert.equal(/'Fonts'/.test(sheetSrc), false);
  assert.equal(/'Animations'/.test(sheetSrc), false);
  assert.match(toolBarSrc, /label:\s*'Styles'/);
  assert.match(editorSrc, /activeCaptionTool === 'style'/);
  assert.match(toolPanelSrc, /key="font"/);
  assert.match(toolPanelSrc, /title="Font"/);
  assert.match(toolPanelSrc, /key="anim"/);
  assert.match(toolPanelSrc, /title="Animation"/);
  assert.match(toolPanelSrc, /key="style"/);
  assert.match(toolPanelSrc, /title="Caption Styles"/);
  assert.equal(/cap_phrase_style/.test(toolPanelSrc), false);
  assert.match(stylesSrc, /grid-cols-2/);
  assert.match(stylesSrc, /Apply to all/);
  assert.match(stylesSrc, /IntersectionObserver/);
  assert.match(stylesSrc, /reducedGfx/);
  assert.match(stylesSrc, /drawPhraseCaptions/);
  assert.match(stylesSrc, /ensureFontLoaded/);
  assert.match(stylesSrc, /presetChoices/);
  assert.equal(/coalesceKey:\s*'cap_phrase_style'/.test(stylesSrc), false);
  assert.equal(Object.keys(CAPTION_PHRASE_STYLE_LABELS).length, 21);
  assert.match(fontSrc, /'System'/);
  assert.match(fontSrc, /Other languages/);
  assert.match(fontSrc, /aria-label="Reset font"/);
  assert.equal(/Done choosing font/.test(fontSrc), false);
  assert.equal(/formatScriptSupportLabel/.test(fontSrc), false);
  assert.match(animSrc, /Ban/);
  assert.match(animSrc, /aria-label="Reset animation"/);
  assert.equal(/Done choosing animation/.test(animSrc), false);
});

