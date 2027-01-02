import test from 'node:test';
import assert from 'node:assert/strict';
import { detectLanguage } from '../lib/connections/elevenlabs/language.ts';

test('detectLanguage detects Bengali, Hindi, Arabic, Japanese, Korean, Chinese over Latin hint', () => {
  const bn = detectLanguage('আজকের গল্প শুরু করা যাক', 'en');
  assert.equal(bn.code, 'bn');
  assert.equal(bn.detectedFromScript, true);

  const hi = detectLanguage('आज की कहानी शुरू करते हैं', 'en');
  assert.equal(hi.code, 'hi');
  assert.equal(hi.detectedFromScript, true);

  const ar = detectLanguage('مرحبا بكم في هذا الفيديو', 'en');
  assert.equal(ar.code, 'ar');
  assert.equal(ar.detectedFromScript, true);

  const ja = detectLanguage('こんにちは世界テスト', 'en');
  assert.equal(ja.code, 'ja');
  assert.equal(ja.detectedFromScript, true);

  const ko = detectLanguage('안녕하세요 테스트입니다', 'en');
  assert.equal(ko.code, 'ko');
  assert.equal(ko.detectedFromScript, true);

  const zh = detectLanguage('你好世界今天天气', 'en');
  assert.equal(zh.code, 'zh');
  assert.equal(zh.detectedFromScript, true);
});

test('detectLanguage uses planHint for Latin scripts and defaults to en', () => {
  const es = detectLanguage('Hola amigos, bienvenidos al video.', 'es-ES');
  assert.equal(es.code, 'es');
  assert.equal(es.label, 'Spanish');
  assert.equal(es.detectedFromScript, false);

  const fr = detectLanguage('Bonjour tout le monde.', 'fr');
  assert.equal(fr.code, 'fr');
  assert.equal(fr.label, 'French');

  const def = detectLanguage('Hello world.', undefined);
  assert.equal(def.code, 'en');
  assert.equal(def.label, 'English');
});
