import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BUILT_IN_CAPTION_FONT_IDS,
  CAPTION_FONT_IDS,
  FONT_CATALOG,
  FONT_CATEGORIES,
  NOTO_FALLBACK_FONTS,
  getCatalogFont,
  getFontPreviewRequestText,
  getFontPreviewSample,
  isValidCaptionFontId,
} from '../lib/fonts/catalog.ts';
import {
  detectScriptsInText,
  detectTextDirection,
  fontSupportsAllScripts,
  formatScriptSupportLabel,
  getFallbackScriptsForFont,
  matchesUnicodeRange,
  parseUnicodeRange,
  collectUniqueCodePoints,
} from '../lib/fonts/scripts.ts';
import {
  FONT_CACHE_NAME,
  MAX_CONCURRENT_FONT_DOWNLOADS,
  buildGoogleFontsCssUrl,
  parseCssFontFaces,
} from '../lib/fonts/store.ts';
import {
  CAPTION_FONTS,
  CAPTION_FONT_SPECS,
  drawCaptions,
  getCaptionFontRequests,
} from '../lib/render3d/captions.ts';
import {
  CaptionLookSchema,
  createRegistry,
  registerCoreModules,
  SAMPLE_ORBIT_CUBE,
  validateSpec,
} from '../lib/engine/index.ts';

function createMockCtx() {
  const events = [];
  const ctx = {
    font: '',
    direction: 'inherit',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    lineJoin: 'miter',
    miterLimit: 10,
    lineWidth: 1,
    strokeStyle: '#000',
    fillStyle: '#000',
    globalAlpha: 1,
    save() { events.push(['save']); },
    restore() { events.push(['restore']); },
    clearRect(...args) { events.push(['clearRect', ...args]); },
    translate(...args) { events.push(['translate', ...args]); },
    rotate(...args) { events.push(['rotate', ...args]); },
    scale(...args) { events.push(['scale', ...args]); },
    measureText(text) {
      return {
        width: text.length * 16,
        actualBoundingBoxAscent: 24,
        actualBoundingBoxDescent: 8,
      };
    },
    strokeText(text) { events.push(['strokeText', text, ctx.font, ctx.direction]); },
    fillText(text) { events.push(['fillText', text, ctx.font, ctx.direction]); },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() {},
  };
  return { ctx, events };
}

test('legacy built-in font ids keep exact stacks, weights, and validation support', () => {
  assert.deepEqual([...CAPTION_FONTS], ['standard', 'modern', 'clean', 'light']);
  assert.deepEqual([...BUILT_IN_CAPTION_FONT_IDS], ['standard', 'modern', 'clean', 'light']);

  assert.equal(
    CAPTION_FONT_SPECS.standard.fontFamily,
    '"Noto Sans Bengali","Hind Siliguri","Noto Sans","Segoe UI",system-ui,sans-serif'
  );
  assert.equal(CAPTION_FONT_SPECS.standard.fontWeight, 800);
  assert.equal(
    CAPTION_FONT_SPECS.modern.fontFamily,
    '"Montserrat","Noto Sans Bengali","Hind Siliguri",system-ui,sans-serif'
  );
  assert.equal(CAPTION_FONT_SPECS.modern.fontWeight, 700);
  assert.equal(
    CAPTION_FONT_SPECS.clean.fontFamily,
    '"Noto Sans Bengali","Hind Siliguri","Inter","Segoe UI",system-ui,sans-serif'
  );
  assert.equal(CAPTION_FONT_SPECS.clean.fontWeight, 600);
  assert.equal(
    CAPTION_FONT_SPECS.light.fontFamily,
    '"Noto Sans Bengali","Montserrat",system-ui,sans-serif'
  );
  assert.equal(CAPTION_FONT_SPECS.light.fontWeight, 400);

  for (const id of BUILT_IN_CAPTION_FONT_IDS) {
    const entry = getCatalogFont(id);
    assert.ok(entry);
    assert.equal(entry.builtIn, true);
    assert.equal(isValidCaptionFontId(id), true);
    assert.equal(CaptionLookSchema.safeParse({ font: id }).success, true);
  }
});

test('downloadable catalog fonts use unique JX prefix, valid categories, and pass schema/validateSpec', () => {
  const reg = createRegistry();
  registerCoreModules(reg);

  const downloadable = FONT_CATALOG.filter((e) => !e.builtIn);
  assert.equal(downloadable.length, 26);
  assert.equal(CAPTION_FONT_IDS.length, 30);

  const seenIds = new Set();
  const seenFamilies = new Set();
  for (const entry of downloadable) {
    assert.equal(seenIds.has(entry.id), false, `duplicate id ${entry.id}`);
    seenIds.add(entry.id);
    assert.ok(entry.registeredFamily.startsWith('JX '), `${entry.id} must use JX prefix`);
    assert.equal(seenFamilies.has(entry.registeredFamily), false);
    seenFamilies.add(entry.registeredFamily);
    assert.ok(FONT_CATEGORIES.includes(entry.category));
    assert.ok(entry.googleFamily && entry.googleFamily.length > 0);
    assert.ok(entry.weight >= 100 && entry.weight <= 900);
    assert.ok(entry.scripts.length > 0);

    assert.equal(CaptionLookSchema.safeParse({ font: entry.id }).success, true);

    const spec = structuredClone(SAMPLE_ORBIT_CUBE);
    spec.captions = {
      mode: 'words',
      words: [{ t0: 0, t1: 0.8, text: 'Hello' }],
      look: { font: entry.id },
    };
    const validated = validateSpec(spec, reg);
    assert.equal(validated.ok, true);
    assert.equal(validated.spec?.captions.look?.font, entry.id);
  }
});

test('detectScriptsInText covers Bengali, English, Hindi, Arabic, Urdu, Hebrew, CJK, and all Noto scripts', () => {
  assert.deepEqual(detectScriptsInText('Hello world'), ['latin']);
  assert.deepEqual(detectScriptsInText('আমার বাংলা'), ['bengali']);
  assert.deepEqual(detectScriptsInText('বাংলা Title'), ['bengali', 'latin']);
  assert.deepEqual(detectScriptsInText('नमस्ते दुनिया'), ['devanagari']);
  assert.deepEqual(detectScriptsInText('مرحبا بالعالم'), ['arabic']);
  assert.deepEqual(detectScriptsInText('اردو متن'), ['arabic']);
  assert.deepEqual(detectScriptsInText('שלום עולם'), ['hebrew']);
  assert.deepEqual(detectScriptsInText('Привет'), ['cyrillic']);
  assert.deepEqual(detectScriptsInText('Γειά'), ['greek']);
  assert.deepEqual(detectScriptsInText('สวัสดี'), ['thai']);
  assert.deepEqual(detectScriptsInText('வணக்கம்'), ['tamil']);
  assert.deepEqual(detectScriptsInText('నమస్కారం'), ['telugu']);
  assert.deepEqual(detectScriptsInText('ನಮಸ್ಕಾರ'), ['kannada']);
  assert.deepEqual(detectScriptsInText('നമസ്കാരം'), ['malayalam']);
  assert.deepEqual(detectScriptsInText('નમસ્તે'), ['gujarati']);
  assert.deepEqual(detectScriptsInText('ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ'), ['gurmukhi']);
  assert.deepEqual(detectScriptsInText('ନମସ୍କାର'), ['oriya']);
  assert.deepEqual(detectScriptsInText('ආයුබෝවන්'), ['sinhala']);
  assert.deepEqual(detectScriptsInText('မင်္ဂလာပါ'), ['myanmar']);
  assert.deepEqual(detectScriptsInText('សួស្តី'), ['khmer']);
  assert.deepEqual(detectScriptsInText('ສະບາຍດີ'), ['lao']);
  assert.deepEqual(detectScriptsInText('ሰላም'), ['ethiopic']);
  assert.deepEqual(detectScriptsInText('გამარჯობა'), ['georgian']);
  assert.deepEqual(detectScriptsInText('Բարև'), ['armenian']);
  assert.deepEqual(detectScriptsInText('안녕하세요'), ['korean']);
  assert.deepEqual(detectScriptsInText('こんにちは'), ['japanese']);
  assert.deepEqual(detectScriptsInText('日本語テスト'), ['japanese']);

  // Han disambiguation by project language
  assert.deepEqual(detectScriptsInText('漢字', 'ja'), ['japanese']);
  assert.deepEqual(detectScriptsInText('漢字', 'ja-JP'), ['japanese']);
  assert.deepEqual(detectScriptsInText('漢字', 'zh-TW'), ['hant']);
  assert.deepEqual(detectScriptsInText('漢字', 'zh-HK'), ['hant']);
  assert.deepEqual(detectScriptsInText('漢字', 'zh-Hant'), ['hant']);
  assert.deepEqual(detectScriptsInText('汉字', 'zh-CN'), ['hans']);
  assert.deepEqual(detectScriptsInText('汉字', undefined), ['hans']);

  // Digits/punctuation alone do not force Latin
  assert.deepEqual(detectScriptsInText('12345 !?'), []);

  // Shared Indic danda (U+0964) and double danda (U+0965) are punctuation, not Devanagari
  assert.deepEqual(detectScriptsInText('ড্রোন হয়।'), ['bengali']);
  assert.deepEqual(detectScriptsInText('। ॥'), []);
  const hind = getCatalogFont('hind-siliguri');
  assert.ok(hind);
  assert.equal(fontSupportsAllScripts(hind, detectScriptsInText('ড্রোন হয়।')), true);
  assert.equal(
    matchesUnicodeRange(parseUnicodeRange('U+0964-0965, U+0980-09FF'), collectUniqueCodePoints('। ॥')),
    true
  );

  // Every script has a verified Noto fallback font entry
  for (const scriptId of Object.keys(NOTO_FALLBACK_FONTS)) {
    const fb = NOTO_FALLBACK_FONTS[scriptId];
    assert.ok(fb.registeredFamily.startsWith('JX Noto'));
    assert.ok(fb.googleFamily.startsWith('Noto+Sans'));
  }
});

test('detectTextDirection detects RTL for Arabic, Urdu, Hebrew and LTR for others', () => {
  assert.equal(detectTextDirection('مرحبا'), 'rtl');
  assert.equal(detectTextDirection('اردو کیپشن'), 'rtl');
  assert.equal(detectTextDirection('שלום'), 'rtl');
  assert.equal(detectTextDirection('123 مرحبا'), 'rtl');
  assert.equal(detectTextDirection('Hello'), 'ltr');
  assert.equal(detectTextDirection('বাংলা'), 'ltr');
  assert.equal(detectTextDirection('नमस्ते'), 'ltr');
  assert.equal(detectTextDirection('日本語'), 'ltr');
});

test('font script matching and badge labels work correctly', () => {
  const anton = getCatalogFont('anton');
  const hind = getCatalogFont('hind-siliguri');
  const cairo = getCatalogFont('cairo');
  const poppins = getCatalogFont('poppins');
  assert.ok(anton && hind && cairo && poppins);

  assert.equal(fontSupportsAllScripts(anton, ['latin']), true);
  assert.equal(fontSupportsAllScripts(anton, ['bengali']), false);
  assert.deepEqual(getFallbackScriptsForFont(anton, ['bengali', 'latin']), ['bengali']);
  assert.equal(formatScriptSupportLabel(anton), 'Latin only');

  assert.equal(fontSupportsAllScripts(hind, ['bengali', 'latin']), true);
  assert.equal(fontSupportsAllScripts(hind, ['arabic']), false);
  assert.equal(formatScriptSupportLabel(hind), 'Bengali and Latin');

  assert.equal(fontSupportsAllScripts(cairo, ['arabic']), true);
  assert.equal(formatScriptSupportLabel(cairo), 'Arabic and Latin');

  assert.equal(fontSupportsAllScripts(poppins, ['devanagari', 'latin']), true);
  assert.equal(formatScriptSupportLabel(poppins), 'Latin and Devanagari');
});

test('parseUnicodeRange and matchesUnicodeRange handle single, range, wildcard, and list values', () => {
  const single = parseUnicodeRange('U+0985');
  assert.deepEqual(single, [[0x0985, 0x0985]]);
  assert.equal(matchesUnicodeRange(single, collectUniqueCodePoints('অ')), true);
  assert.equal(matchesUnicodeRange(single, collectUniqueCodePoints('A')), false);

  const range = parseUnicodeRange('U+0000-00FF, U+0131');
  assert.deepEqual(range, [[0x0000, 0x00ff], [0x0131, 0x0131]]);
  assert.equal(matchesUnicodeRange(range, collectUniqueCodePoints('Hello')), true);
  assert.equal(matchesUnicodeRange(range, collectUniqueCodePoints('বাংলা')), false);

  const wildcard = parseUnicodeRange('U+4E??');
  assert.deepEqual(wildcard, [[0x4e00, 0x4eff]]);
  assert.equal(matchesUnicodeRange(wildcard, [0x4e2d]), true); // 中
  assert.equal(matchesUnicodeRange(wildcard, [0x5000]), false);

  assert.equal(matchesUnicodeRange(parseUnicodeRange(''), [0x41]), true);
});

test('parseCssFontFaces parses valid gstatic rules and blocks untrusted URLs', () => {
  const css = `
    /* bengali */
    @font-face {
      font-family: 'Hind Siliguri';
      font-style: normal;
      font-weight: 700;
      src: url(https://fonts.gstatic.com/s/hindsiliguri/v12/abc.woff2) format('woff2');
      unicode-range: U+0951-0952, U+0980-09FF;
    }
    @font-face {
      font-family: 'Evil Font';
      font-style: normal;
      font-weight: 700;
      src: url(https://evil.example.com/bad.woff2) format('woff2');
      unicode-range: U+0000-00FF;
    }
  `;
  const rules = parseCssFontFaces(css);
  assert.equal(rules.length, 1);
  assert.equal(rules[0].family, 'Hind Siliguri');
  assert.equal(rules[0].weight, 700);
  assert.equal(rules[0].unicodeRange, 'U+0951-0952, U+0980-09FF');

  const previewUrl = buildGoogleFontsCssUrl('Hind+Siliguri', 700, 'Hind Siliguri');
  assert.ok(previewUrl.includes('text=Hind%20Siliguri'));
  assert.equal(FONT_CACHE_NAME, 'jexra-fonts-v1');
  assert.equal(MAX_CONCURRENT_FONT_DOWNLOADS, 2);
});

test('drawCaptions sets RTL direction and adds Noto fallbacks for missing scripts', () => {
  // Arabic with Anton (Latin only) -> RTL + JX Noto Sans Arabic fallback
  {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: 'مرحبا', progress: 1 }], {
      width: 720,
      height: 1280,
      look: { font: 'anton' },
    });
    const fill = events.find((e) => e[0] === 'fillText');
    assert.ok(fill);
    assert.equal(fill[3], 'rtl');
    assert.ok(fill[2].includes('"JX Anton"'));
    assert.ok(fill[2].includes('"JX Noto Sans Arabic"'));
  }

  // Japanese kanji disambiguated with project language -> LTR + JX Noto Sans JP
  {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: '漢字', progress: 1 }], {
      width: 720,
      height: 1280,
      look: { font: 'poppins' },
      language: 'ja',
    });
    const fill = events.find((e) => e[0] === 'fillText');
    assert.ok(fill);
    assert.equal(fill[3], 'ltr');
    assert.ok(fill[2].includes('"JX Poppins"'));
    assert.ok(fill[2].includes('"JX Noto Sans JP"'));
  }

  // Traditional Chinese -> JX Noto Sans TC
  {
    const reqs = getCaptionFontRequests({ font: 'standard' }, '漢字', 'zh-TW');
    assert.ok(reqs.some((r) => r.includes('"JX Noto Sans TC"')));
  }

  // Simplified Chinese -> JX Noto Sans SC
  {
    const reqs = getCaptionFontRequests({ font: 'standard' }, '汉字', 'zh-CN');
    assert.ok(reqs.some((r) => r.includes('"JX Noto Sans SC"')));
  }

  // Legacy Bengali + standard keeps exact legacy stack (no extra Noto download)
  {
    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: 'বাংলা', progress: 1 }], {
      width: 720,
      height: 1280,
      look: { font: 'standard' },
    });
    const fill = events.find((e) => e[0] === 'fillText');
    assert.ok(fill);
    assert.equal(fill[3], 'ltr');
    assert.ok(fill[2].includes(CAPTION_FONT_SPECS.standard.fontFamily));
    assert.equal(fill[2].includes('JX Noto'), false);
  }

  // Hindi / Devanagari default resolves to downloadable Hind font without explicit selection
  {
    const baloo2 = getCatalogFont('baloo-2');
    const hind = getCatalogFont('hind');
    assert.ok(baloo2 && !baloo2.builtIn && baloo2.scripts.includes('devanagari'));
    assert.ok(hind && !hind.builtIn && hind.scripts.includes('devanagari'));

    const hindiReqs = getCaptionFontRequests(undefined, 'नमस्ते दुनिया', 'hi');
    assert.ok(hindiReqs.some((r) => r.includes('"JX Hind"')));

    const { ctx, events } = createMockCtx();
    drawCaptions(ctx, [{ text: 'नमस्ते', progress: 1 }], {
      width: 720,
      height: 1280,
    });
    const fill = events.find((e) => e[0] === 'fillText');
    assert.ok(fill);
    assert.ok(fill[2].includes('"JX Hind"'));
  }
});

test('public/sw.js preserves jexra-fonts-* caches on activate', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("!key.startsWith('jexra-fonts-')"));
});

test('10 new caption fonts are catalogued with verified weights, categories, scripts, and native preview samples', () => {
  const expected = [
    { id: 'archivo-black', name: 'Archivo Black', weight: 400, category: 'Bold', scripts: ['latin'], sample: undefined },
    { id: 'bangers', name: 'Bangers', weight: 400, category: 'Bold', scripts: ['latin'], sample: undefined },
    { id: 'luckiest-guy', name: 'Luckiest Guy', weight: 400, category: 'Bold', scripts: ['latin'], sample: undefined },
    { id: 'permanent-marker', name: 'Permanent Marker', weight: 400, category: 'Handwriting', scripts: ['latin'], sample: undefined },
    { id: 'alkatra', name: 'Alkatra', weight: 700, category: 'Stylish', scripts: ['bengali', 'devanagari', 'latin'], sample: 'কখগ' },
    { id: 'noto-serif-bengali', name: 'Noto Serif Bengali', weight: 800, category: 'Stylish', scripts: ['bengali', 'latin'], sample: 'কখগ' },
    { id: 'mina', name: 'Mina', weight: 700, category: 'Clean', scripts: ['bengali', 'latin'], sample: 'কখগ' },
    { id: 'teko', name: 'Teko', weight: 600, category: 'Bold', scripts: ['devanagari', 'latin'], sample: 'कखग' },
    { id: 'kalam', name: 'Kalam', weight: 700, category: 'Handwriting', scripts: ['devanagari', 'latin'], sample: 'कखग' },
    { id: 'rozha-one', name: 'Rozha One', weight: 400, category: 'Stylish', scripts: ['devanagari', 'latin'], sample: 'कखग' },
  ];

  for (const spec of expected) {
    const entry = getCatalogFont(spec.id);
    assert.ok(entry, `missing font ${spec.id}`);
    assert.equal(entry.builtIn, false);
    assert.equal(entry.name, spec.name);
    assert.equal(entry.weight, spec.weight);
    assert.equal(entry.category, spec.category);
    assert.deepEqual([...entry.scripts], spec.scripts);
    assert.equal(getFontPreviewSample(entry), spec.sample);
    assert.equal(
      getFontPreviewRequestText(entry),
      spec.sample ? `${spec.name} ${spec.sample}` : spec.name
    );
    const url = buildGoogleFontsCssUrl(entry.googleFamily, entry.weight, getFontPreviewRequestText(entry));
    assert.ok(url.includes(`wght@${spec.weight}`));
  }

  // Arabic font preview sample check
  const cairo = getCatalogFont('cairo');
  assert.ok(cairo);
  assert.equal(getFontPreviewSample(cairo), 'أبجد');
  assert.equal(getFontPreviewRequestText(cairo), 'Cairo أبجد');

  // Alkatra supports both Bengali and Devanagari without extra fallback fonts
  const alkatra = getCatalogFont('alkatra');
  assert.equal(fontSupportsAllScripts(alkatra, ['bengali', 'devanagari', 'latin']), true);
  assert.deepEqual(getFallbackScriptsForFont(alkatra, ['bengali', 'devanagari']), []);
});
