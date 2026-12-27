import test from 'node:test';
import assert from 'node:assert/strict';
import {
  completeOAuthCallback,
  OAUTH_DIAG_CONFIG_STORAGE_KEY,
  OAUTH_DIAG_REPORT_STORAGE_KEY,
  OAUTH_DIAG_STATE_STORAGE_KEY,
  OAUTH_DIAG_STEPS_STORAGE_KEY,
  OAUTH_DIAG_VERIFIER_STORAGE_KEY,
  runStep6TinyVoiceTest,
} from '../lib/connections/elevenlabs/browser/oauthTest.ts';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

test('completeOAuthCallback rejects state mismatch without calling token endpoint', async () => {
  const storage = createMemoryStorage({
    [OAUTH_DIAG_STATE_STORAGE_KEY]: 'expected_state_value_999',
    [OAUTH_DIAG_VERIFIER_STORAGE_KEY]: 'secret_verifier_value_111',
    [OAUTH_DIAG_CONFIG_STORAGE_KEY]: JSON.stringify({
      mcpUrl: 'https://mcp.elevenlabs.io/mcp',
      clientId: 'https://example.com/oauth/jexra-client.json',
      tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
    }),
  });

  let fetchCalls = 0;
  const res = await completeOAuthCallback({
    search: '?code=secret_auth_code_777&state=wrong_state_value_000',
    storage,
    fetchFn: async () => {
      fetchCalls += 1;
      throw new Error('fetch should not be called');
    },
  });

  assert.equal(fetchCalls, 0);
  assert.equal(res.accessToken, undefined);
  assert.equal(res.steps.length, 1);
  assert.equal(res.steps[0].step, 3);
  assert.equal(res.steps[0].status, 'fail');
  assert.equal(res.reportText.includes('secret_auth_code_777'), false);
  assert.equal(res.reportText.includes('expected_state_value_999'), false);
  assert.equal(res.reportText.includes('wrong_state_value_000'), false);
});

test('completeOAuthCallback handles access_denied error param cleanly', async () => {
  const storage = createMemoryStorage({
    [OAUTH_DIAG_STATE_STORAGE_KEY]: 'expected_state_abc',
  });

  const res = await completeOAuthCallback({
    search: '?error=access_denied&error_description=User+cancelled+consent&state=expected_state_abc',
    storage,
    fetchFn: async () => {
      throw new Error('fetch should not be called');
    },
  });

  assert.equal(res.accessToken, undefined);
  assert.equal(res.steps[0].step, 3);
  assert.equal(res.steps[0].status, 'fail');
  assert.match(res.errorBanner || '', /access_denied/);
});

test('completeOAuthCallback handles empty or null sessionStorage without throwing', async () => {
  const resNull = await completeOAuthCallback({
    search: '?code=auth_code_1234&state=state_1234',
    storage: null,
  });
  assert.equal(resNull.steps[0].step, 3);
  assert.equal(resNull.steps[0].status, 'fail');
  assert.equal(resNull.accessToken, undefined);

  const emptyStorage = createMemoryStorage();
  const resEmpty = await completeOAuthCallback({
    search: '?code=auth_code_1234&state=state_1234',
    storage: emptyStorage,
  });
  assert.equal(resEmpty.steps[0].status, 'fail');
});

test('completeOAuthCallback merges prior steps, runs steps 4 & 5, holds token only in memory, and scrubs storage/report', async () => {
  const CODE = 'secret_code_xyz9876';
  const STATE = 'secret_state_abc1234';
  const VERIFIER = 'secret_verifier_qrs5678';
  const TOKEN = 'FAKE_oat_secret_token_9988776655';

  const storage = createMemoryStorage({
    [OAUTH_DIAG_STATE_STORAGE_KEY]: STATE,
    [OAUTH_DIAG_VERIFIER_STORAGE_KEY]: VERIFIER,
    [OAUTH_DIAG_CONFIG_STORAGE_KEY]: JSON.stringify({
      mcpUrl: 'https://mcp.elevenlabs.io/mcp',
      clientId: 'https://jexra.app/oauth/jexra-client.json',
      tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
    }),
    [OAUTH_DIAG_STEPS_STORAGE_KEY]: JSON.stringify([
      { step: 1, title: '1. MCP probe', status: 'pass', summary: 'PRM ok', details: ['HTTP 401 -> PRM 200'] },
      { step: 2, title: '2. AS Metadata', status: 'pass', summary: 'CIMD ok', details: ['CIMD: true'] },
    ]),
  });

  const fetchFn = async (url, init) => {
    const u = String(url);
    if (u.includes('/oauth/token')) {
      return new Response(
        JSON.stringify({
          access_token: TOKEN,
          token_type: 'Bearer',
          expires_in: 3600,
          scope: 'text_to_speech',
          refresh_token: 'FAKE_refresh_secret_1234',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('mcp.elevenlabs.io')) {
      const body = JSON.parse(String(init?.body || '{}'));
      if (body.method === 'initialize') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: { serverInfo: { name: 'ElevenLabs MCP', version: '2.1.0' } },
          }),
          { status: 200, headers: { 'Mcp-Session-Id': 'sess_1' } }
        );
      }
      if (body.method === 'tools/list') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            result: {
              tools: [
                { name: 'text_to_speech', description: 'Convert text to speech audio' },
                { name: 'search_voices', description: 'Search available voices' },
              ],
            },
          }),
          { status: 200 }
        );
      }
    }
    if (u.endsWith('/v1/models')) {
      return new Response(JSON.stringify([{ model_id: 'eleven_v3' }]), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  const result = await completeOAuthCallback({
    search: `?code=${CODE}&state=${STATE}`,
    storage,
    fetchFn,
  });

  assert.equal(result.accessToken, TOKEN);
  assert.deepEqual(
    result.steps.map((s) => s.step),
    [1, 2, 3, 4, 5]
  );
  assert.equal(result.steps.every((s) => s.status === 'pass'), true);

  const step5Joined = result.steps[4].details.join('\n');
  assert.match(step5Joined, /ElevenLabs MCP/);
  assert.match(step5Joined, /text_to_speech/);
  assert.match(step5Joined, /REST \/v1\/models succeeded \(1 models returned\)/);

  const serializedStorage = JSON.stringify(storage.dump());
  for (const secret of [CODE, STATE, VERIFIER, TOKEN, 'FAKE_refresh_secret_1234']) {
    assert.equal(serializedStorage.includes(secret), false, `storage leaked ${secret}`);
    assert.equal(result.reportText.includes(secret), false, `report leaked ${secret}`);
  }
  assert.ok(storage.getItem(OAUTH_DIAG_REPORT_STORAGE_KEY));
});

test('completeOAuthCallback classifies CORS-blocked token exchange as cors_blocked', async () => {
  const storage = createMemoryStorage({
    [OAUTH_DIAG_STATE_STORAGE_KEY]: 'valid_state_88',
    [OAUTH_DIAG_VERIFIER_STORAGE_KEY]: 'valid_verifier_88',
    [OAUTH_DIAG_CONFIG_STORAGE_KEY]: JSON.stringify({
      mcpUrl: 'https://mcp.elevenlabs.io/mcp',
      clientId: 'https://jexra.app/oauth/jexra-client.json',
      tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
    }),
  });

  const res = await completeOAuthCallback({
    search: '?code=code_88&state=valid_state_88',
    storage,
    fetchFn: async () => {
      throw new TypeError('Failed to fetch');
    },
  });

  assert.equal(res.accessToken, undefined);
  assert.equal(res.steps.length, 2);
  assert.equal(res.steps[1].step, 4);
  assert.equal(res.steps[1].status, 'cors_blocked');
});

test('completeOAuthCallback Step 5 captures REST 401 body while MCP succeeds', async () => {
  const storage = createMemoryStorage({
    [OAUTH_DIAG_STATE_STORAGE_KEY]: 'st_ok_55',
    [OAUTH_DIAG_VERIFIER_STORAGE_KEY]: 'ver_ok_55',
    [OAUTH_DIAG_CONFIG_STORAGE_KEY]: JSON.stringify({
      mcpUrl: 'https://mcp.elevenlabs.io/mcp',
      clientId: 'https://jexra.app/oauth/jexra-client.json',
      tokenEndpoint: 'https://api.us.elevenlabs.io/oauth/token',
    }),
  });

  const res = await completeOAuthCallback({
    search: '?code=code_55&state=st_ok_55',
    storage,
    fetchFn: async (url) => {
      const u = String(url);
      if (u.includes('/oauth/token')) {
        return new Response(JSON.stringify({ access_token: 'FAKE_tok_55', token_type: 'Bearer' }), { status: 200 });
      }
      if (u.includes('mcp.elevenlabs.io')) {
        return new Response(JSON.stringify({ result: { tools: [] } }), { status: 200 });
      }
      return new Response('invalid_api_key for Bearer FAKE_tok_55', { status: 401 });
    },
  });

  const step5 = res.steps.find((s) => s.step === 5);
  assert.ok(step5);
  assert.equal(step5.status, 'pass');
  assert.equal(step5.details.some((d) => d.includes('HTTP 401')), true);
  assert.equal(res.reportText.includes('FAKE_tok_55'), false);
});

test('runStep6TinyVoiceTest inspects inline audio + alignment keys and scrubs token', async () => {
  const res = await runStep6TinyVoiceTest({
    accessToken: 'FAKE_step6_token_99',
    voiceId: 'voice_1',
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          audio_base64: 'SGVsbG8=',
          alignment: {
            characters: ['H'],
            character_start_times_seconds: [0],
            character_end_times_seconds: [0.2],
          },
        }),
        { status: 200 }
      ),
  });

  assert.equal(res.status, 'pass');
  assert.equal(res.details.some((d) => d.includes('inline base64')), true);
  assert.equal(res.details.some((d) => d.includes('character_start_times_seconds')), true);
  assert.equal(res.details.join('\n').includes('FAKE_step6_token_99'), false);
});
