export const JEXRA_PUBLIC_BASE_URL = 'https://jexra-ts.vercel.app';
export const PRODUCTION_ORIGIN = JEXRA_PUBLIC_BASE_URL;
export const OAUTH_CLIENT_METADATA_URL = `${JEXRA_PUBLIC_BASE_URL}/oauth/jexra-client.json`;
export const OAUTH_REDIRECT_URI = `${JEXRA_PUBLIC_BASE_URL}/oauth/callback`;

export const ELEVENLABS_API_BASE_URL = 'https://api.elevenlabs.io';
export const ELEVENLABS_API_KEYS_URL = 'https://elevenlabs.io/app/developers/api-keys';
export const ELEVENLABS_API_KEYS_LEGACY_URL = 'https://elevenlabs.io/app/settings/api-keys';
export const ELEVENLABS_MCP_DEFAULT_URL = 'https://api.elevenlabs.io/v1/mcp';
export const ELEVENLABS_MCP_CLAUDE_HINT_URL = 'https://api.elevenlabs.io/v1/mcp-claude-marketplace';
export const ELEVENLABS_OAUTH_SETTINGS_URL = 'https://elevenlabs.io/app/settings';

export const ELEVENLABS_DISCOVERY_CACHE_KEY = 'jexra_eleven_oauth_discovery_v1';
export const ELEVENLABS_DISCOVERY_CACHE_TTL_MS = 6 * 60 * 60_000;
export const ELEVENLABS_UNSUPPORTED_STORAGE_KEY = 'jexra_eleven_oauth_unsupported_until';
export const ELEVENLABS_UNSUPPORTED_TTL_MS = 24 * 60 * 60_000;
export const ELEVENLABS_STALL_COUNT_KEY = 'jexra_eleven_oauth_stall_count';
export const OAUTH_CONNECT_REPORT_STORAGE_KEY = 'jexra_oauth_connect_report';

// Set to true only after the Developer test shows REST accepts OAuth token: YES and a real sign-in completes on a phone.
export const ELEVEN_SIGNIN_PUBLIC = false;

export const ELEVENLABS_DEFAULT_MAX_CHARS = 3000;
export const VOICE_MAX_DURATION_SEC = 60;
