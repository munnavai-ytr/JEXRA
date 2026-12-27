import test from 'node:test';
import assert from 'node:assert/strict';
import {
  listModels,
  listVoices,
  textToSpeechWithTimestamps,
  validateElevenLabsKey,
} from '../lib/connections/elevenlabs/browser/api.ts';
import { ConnectionError } from '../lib/connections/elevenlabs/errors.ts';

const TEST_KEY = 'sk_test_fake_api_key_00112233';

test('validateElevenLabsKey calls only read-only GET /v1/models and /v2/voices with xi-api-key header', async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, method: init?.method, headers: init?.headers });
    if (String(url).includes('/v1/models')) {
      return new Response(
        JSON.stringify([
          {
            model_id: 'eleven_v3',
            name: 'Eleven v3',
            can_do_text_to_speech: true,
            languages: [{ language_id: 'en' }, { language_id: 'bn' }],
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (String(url).includes('/v2/voices')) {
      return new Response(
        JSON.stringify({
          voices: [{ voice_id: 'v1', name: 'Aria', labels: { accent: 'neutral' } }],
          has_more: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const res = await validateElevenLabsKey(TEST_KEY, { fetchFn });
  assert.equal(res.ok, true);
  assert.equal(res.models.length, 1);
  assert.equal(res.voices.length, 1);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.method, 'GET');
    assert.equal(call.headers['xi-api-key'], TEST_KEY);
    assert.equal(String(call.url).includes('text-to-speech'), false);
  }
});

test('listVoices paginates /v2/voices using next_page_token', async () => {
  let count = 0;
  const fetchFn = async (url) => {
    count += 1;
    if (count === 1) {
      return new Response(
        JSON.stringify({
          voices: [{ voice_id: 'v1', name: 'One' }],
          has_more: true,
          next_page_token: 'tok_2',
        }),
        { status: 200 }
      );
    }
    assert.match(String(url), /next_page_token=tok_2/);
    return new Response(
      JSON.stringify({
        voices: [{ voice_id: 'v2', name: 'Two' }],
        has_more: false,
      }),
      { status: 200 }
    );
  };

  const voices = await listVoices(TEST_KEY, { fetchFn });
  assert.equal(voices.length, 2);
  assert.deepEqual(voices.map((v) => v.voice_id), ['v1', 'v2']);
});

test('listModels retries once on 429 and returns models', async () => {
  let attempts = 0;
  const fetchFn = async () => {
    attempts += 1;
    if (attempts === 1) {
      return new Response(JSON.stringify({ detail: 'rate limit' }), {
        status: 429,
        headers: { 'retry-after': '0' },
      });
    }
    return new Response(JSON.stringify([{ model_id: 'eleven_multilingual_v2', can_do_text_to_speech: true, languages: [] }]), {
      status: 200,
    });
  };

  const models = await listModels(TEST_KEY, {
    fetchFn,
    sleep: async () => {},
  });
  assert.equal(attempts, 2);
  assert.equal(models.length, 1);
});

test('textToSpeechWithTimestamps sends single POST (never retries on 500) and decodes audio + alignment', async () => {
  const sampleAudio = btoa('ID3mockmp3bytes');
  let postCount = 0;
  const fetchFn = async (url, init) => {
    postCount += 1;
    assert.equal(init?.method, 'POST');
    assert.match(String(url), /\/v1\/text-to-speech\/voice_abc\/with-timestamps\?output_format=mp3_44100_128/);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model_id, 'eleven_multilingual_v2');
    assert.equal(body.language_code, 'en');
    assert.deepEqual(body.voice_settings, { speed: 1.1 });

    return new Response(
      JSON.stringify({
        audio_base64: sampleAudio,
        alignment: {
          characters: ['H', 'i'],
          character_start_times_seconds: [0.1, 0.2],
          character_end_times_seconds: [0.2, 0.35],
        },
        normalized_alignment: null,
      }),
      { status: 200 }
    );
  };

  const res = await textToSpeechWithTimestamps(
    TEST_KEY,
    {
      voiceId: 'voice_abc',
      text: 'Hi',
      modelId: 'eleven_multilingual_v2',
      languageCode: 'en',
      speed: 1.1,
    },
    { fetchFn }
  );

  assert.equal(postCount, 1);
  assert.equal(res.mime, 'audio/mpeg');
  assert.ok(res.audioBlob.size > 0);
  assert.equal(res.alignment?.characters.length, 2);

  // Ensure 500 fails cleanly on first attempt without retrying paid POST and scrubs key
  let failPosts = 0;
  await assert.rejects(
    () =>
      textToSpeechWithTimestamps(
        TEST_KEY,
        { voiceId: 'voice_abc', text: 'Hi', modelId: 'eleven_v3' },
        {
          fetchFn: async () => {
            failPosts += 1;
            return new Response(`server error using ${TEST_KEY}`, { status: 500 });
          },
        }
      ),
    (err) => {
      assert.equal(err instanceof ConnectionError, true);
      assert.equal(err.kind, 'server');
      assert.equal(err.details.includes(TEST_KEY), false);
      return true;
    }
  );
  assert.equal(failPosts, 1);
});
