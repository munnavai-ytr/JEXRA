import test from 'node:test';
import assert from 'node:assert/strict';

import { detectLanguage, isMixed } from '../lib/film/text/lang.ts';
import { splitSentences } from '../lib/film/text/sentences.ts';
import { scriptStats } from '../lib/film/text/stats.ts';
import { graphemeCount, splitWords, textWeight } from '../lib/film/text/weight.ts';

test('detectLanguage and isMixed handle Bangla, English, and mixed text', () => {
  assert.equal(detectLanguage('একদিন সকালে রফিক বাজারে গেল।'), 'bn');
  assert.equal(detectLanguage('One morning Rafiq went to the busy market.'), 'en');
  // >= 30% Bangla letters -> bn
  assert.equal(detectLanguage('আমি YouTube video বানাই প্রতিদিন।'), 'bn');
  assert.equal(detectLanguage('Today I learned about বাংলা literature in class.'), 'en');

  assert.equal(isMixed('আমি আজ YouTube video তৈরি করলাম।'), true);
  assert.equal(isMixed('Pure English story with no Bangla at all.'), false);
  assert.equal(isMixed('সম্পূর্ণ বাংলা একটি ছোট গল্প।'), false);
});

test('splitSentences splits Bangla । and English .?! without breaking decimals, abbreviations, or quotes', () => {
  const bn = splitSentences(
    'একদিন সকালে রফিক বাজারে গেল। সেখানে তার পুরনো বন্ধুর সাথে দেখা হলো! তারা দুজন একসাথে চা খেল?',
    'bn'
  );
  assert.equal(bn.length, 3);
  assert.deepEqual(
    bn.map((s) => s.id),
    ['s1', 's2', 's3']
  );

  const en = splitSentences(
    'Dr. Rahman checked the 3.5 liter bottle at St. Mary road. "Come here quickly," he said softly.Wait… did Mr. Karim hear that!',
    'en'
  );
  assert.ok(en.every((s) => !s.text.endsWith('Dr.') && !s.text.endsWith('St.') && !s.text.endsWith('Mr.')));
  assert.ok(en.some((s) => s.text.includes('3.5 liter bottle')));
  assert.ok(en.some((s) => s.text.includes('"Come here quickly," he said softly.')));
});

test('splitSentences merges tiny fragments, splits long sentences, and caps at 40', () => {
  const tiny = splitSentences('Hi! We walked all the way across the river before sunset.', 'en');
  assert.equal(tiny.length, 1);
  assert.ok(tiny[0].text.startsWith('Hi!'));

  const long =
    'Every single morning before sunrise he packed his wooden cart with fresh mangoes, sweet bananas, green coconuts, and cold water, and then he walked slowly along the dusty village road toward the crowded train station where travelers always waited.';
  const splitLong = splitSentences(long, 'en');
  assert.ok(splitLong.length >= 2);
  for (const s of splitLong) {
    assert.ok(s.text.length <= 180);
  }

  const many = Array.from(
    { length: 55 },
    (_, i) => `Sentence number ${i + 1} tells another part of this adventure.`
  ).join(' ');
  const capped = splitSentences(many, 'en');
  assert.equal(capped.length, 40);
  assert.equal(capped[0].id, 's1');
  assert.equal(capped[39].id, 's40');
});

test('textWeight handles Bangla conjuncts/combining marks and splitWords keeps trailing punctuation', () => {
  const words = splitWords('রফিক বলল, "চলো!" — আজকে।');
  assert.ok(words.includes('বলল,'));
  assert.ok(words.includes('"চলো!" —'));

  // Bangla conjunct word should count fewer graphemes than raw UTF-16 code units
  const conjunct = 'বন্ধু';
  assert.ok(graphemeCount(conjunct, 'bn') < conjunct.length);
  assert.ok(textWeight('এটি একটি সুন্দর সকাল।', 'bn') > textWeight('হ্যাঁ।', 'bn'));
});

test('scriptStats computes expectedSec using language-specific speaking rate', () => {
  const bnText = 'একদিন সকালে রফিক খুব আনন্দে বাজারে গেল এবং ফল কিনল।';
  const enText = 'One bright morning Rafiq happily walked to the local market to buy fruit.';
  const bnStats = scriptStats(bnText);
  const enStats = scriptStats(enText);

  assert.ok(bnStats.words >= 8);
  assert.ok(enStats.words >= 10);
  assert.ok(Math.abs(bnStats.expectedSec - bnStats.words / 2.6) <= 0.15);
  assert.ok(Math.abs(enStats.expectedSec - enStats.words / 2.7) <= 0.15);
});

test('splitSentences keeps Bangla and English dialogue speech tags merged while splitting next sentences', () => {
  const bnSample =
    'একদিন সকালে রফিক খুব তাড়াহুড়ো করে গ্রামের বাজারে গেল। সে তার ছোট ছেলে তুহিনকে সাথে নিয়েছিল। বাজারে গিয়ে রফিক দোকানদারের সাথে কথা বলতে লাগল। ঠিক তখন একটা কুকুর হঠাৎ দৌড়ে এল! "তুহিন, দৌড়ে এসো!" বলে চিৎকার করল সে। তুহিন ভয় পেয়ে বাবার পেছনে লুকিয়ে পড়ল। দোকানদার হাসিমুখে কুকুরটাকে সরিয়ে দিল। তারপর রফিক মিষ্টি আম আর কলা কিনে নিল। দুজনে হাত ধরে খুশি মনে বাড়ি ফিরে এল। মা তাদের জন্য গরম চা আর পিঠা রেখেছিলেন।';
  const bnSentences = splitSentences(bnSample, 'bn');
  assert.equal(bnSentences.length, 10);
  assert.equal(bnSentences[4].text, '"তুহিন, দৌড়ে এসো!" বলে চিৎকার করল সে।');

  const enTag = splitSentences('"Come here!" he shouted.', 'en');
  assert.equal(enTag.length, 1);
  assert.equal(enTag[0].text, '"Come here!" he shouted.');

  const enTwo = splitSentences('"Come here!" The baker ran.', 'en');
  assert.equal(enTwo.length, 2);
  assert.equal(enTwo[0].text, '"Come here!"');
  assert.equal(enTwo[1].text, 'The baker ran.');

  const bnKeepDecimalsAndAbbr = splitSentences(
    'Dr. Rahman measured 3.5 kg at St. Road! "Wait!" বলে দাঁড়াল রফিক।',
    'bn'
  );
  assert.equal(bnKeepDecimalsAndAbbr.length, 2);
  assert.ok(bnKeepDecimalsAndAbbr[0].text.includes('3.5'));
  assert.ok(bnKeepDecimalsAndAbbr[0].text.includes('Dr.'));
  assert.equal(bnKeepDecimalsAndAbbr[1].text, '"Wait!" বলে দাঁড়াল রফিক।');
});

