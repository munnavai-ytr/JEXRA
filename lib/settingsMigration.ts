import { AppSettings, ThemePreference, VideoFps, VideoResolution } from './types';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  defaultResolution: '720p',
  defaultFps: 24,
  lowEndMode: false,
  lowEndAutoDetected: false,
  theme: 'dark',
};

const LEGACY_SETTING_KEYS = [
  'keyType',
  'selectedModel',
  'backupEnabled',
  'retryCount',
  'fallbackOrder',
  'quality',
  'reviewWithAi',
  'autoVoiceOnCreate',
] as const;

function isValidResolution(val: unknown): val is VideoResolution {
  return val === '480p' || val === '720p' || val === '1080p';
}

function isValidFps(val: unknown): val is VideoFps {
  return val === 24 || val === 30;
}

function isValidTheme(val: unknown): val is ThemePreference {
  return val === 'dark' || val === 'light' || val === 'system';
}

export function migrateParsedSettings(rawInput: unknown): {
  settings: AppSettings;
  hadLegacyFields: boolean;
} {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    return { settings: { ...DEFAULT_APP_SETTINGS }, hadLegacyFields: false };
  }

  const parsed = rawInput as Record<string, unknown>;
  const hadLegacyFields = LEGACY_SETTING_KEYS.some((key) => key in parsed);

  const settings: AppSettings = {
    defaultResolution: isValidResolution(parsed.defaultResolution)
      ? parsed.defaultResolution
      : DEFAULT_APP_SETTINGS.defaultResolution,
    defaultFps: isValidFps(parsed.defaultFps)
      ? parsed.defaultFps
      : DEFAULT_APP_SETTINGS.defaultFps,
    lowEndMode:
      typeof parsed.lowEndMode === 'boolean'
        ? parsed.lowEndMode
        : DEFAULT_APP_SETTINGS.lowEndMode,
    lowEndAutoDetected:
      typeof parsed.lowEndAutoDetected === 'boolean'
        ? parsed.lowEndAutoDetected
        : DEFAULT_APP_SETTINGS.lowEndAutoDetected,
    theme: isValidTheme(parsed.theme) ? parsed.theme : DEFAULT_APP_SETTINGS.theme,
  };

  return {
    settings,
    hadLegacyFields,
  };
}

export function parseAndMigrateSettingsJson(rawJson: string | null | undefined): {
  settings: AppSettings;
  hadLegacyFields: boolean;
} {
  if (!rawJson || typeof rawJson !== 'string') {
    return { settings: { ...DEFAULT_APP_SETTINGS }, hadLegacyFields: false };
  }
  try {
    const parsed: unknown = JSON.parse(rawJson);
    return migrateParsedSettings(parsed);
  } catch {
    return { settings: { ...DEFAULT_APP_SETTINGS }, hadLegacyFields: false };
  }
}
