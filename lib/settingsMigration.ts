import { AppSettings, QualityMode, ThemePreference, VideoFps, VideoResolution } from './types';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  selectedModel: '',
  backupEnabled: true,
  retryCount: 2,
  fallbackOrder: [],
  defaultResolution: '720p',
  defaultFps: 24,
  lowEndMode: false,
  lowEndAutoDetected: false,
  quality: 'fast',
  reviewWithAi: false,
  theme: 'dark',
  autoVoiceOnCreate: true,
};

function isValidResolution(val: unknown): val is VideoResolution {
  return val === '480p' || val === '720p' || val === '1080p';
}

function isValidFps(val: unknown): val is VideoFps {
  return val === 24 || val === 30;
}

function isValidRetryCount(val: unknown): val is 1 | 2 | 3 {
  return val === 1 || val === 2 || val === 3;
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
  const hadLegacyKeyType = 'keyType' in parsed;

  const migratedQuality: QualityMode =
    parsed.quality === 'best' || parsed.quality === 'fast'
      ? parsed.quality
      : parsed.reviewWithAi === true
        ? 'best'
        : 'fast';

  const fallbackOrder = Array.isArray(parsed.fallbackOrder)
    ? parsed.fallbackOrder
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id) => id.replace(/^models\//, '').trim())
    : [];

  const settings: AppSettings = {
    selectedModel:
      typeof parsed.selectedModel === 'string'
        ? parsed.selectedModel.replace(/^models\//, '').trim()
        : DEFAULT_APP_SETTINGS.selectedModel,
    backupEnabled:
      typeof parsed.backupEnabled === 'boolean'
        ? parsed.backupEnabled
        : DEFAULT_APP_SETTINGS.backupEnabled,
    retryCount: isValidRetryCount(parsed.retryCount)
      ? parsed.retryCount
      : DEFAULT_APP_SETTINGS.retryCount,
    fallbackOrder,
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
    quality: migratedQuality,
    reviewWithAi: migratedQuality === 'best',
    theme: isValidTheme(parsed.theme) ? parsed.theme : DEFAULT_APP_SETTINGS.theme,
    autoVoiceOnCreate:
      typeof parsed.autoVoiceOnCreate === 'boolean'
        ? parsed.autoVoiceOnCreate
        : DEFAULT_APP_SETTINGS.autoVoiceOnCreate,
  };

  return {
    settings,
    hadLegacyFields: hadLegacyKeyType,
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
