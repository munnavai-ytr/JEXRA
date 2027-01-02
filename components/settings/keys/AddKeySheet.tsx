'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  defaultAuthTypeForFormat,
  defaultChatPathForFormat,
  defaultModelsPathForFormat,
  FORBIDDEN_SECRET_MESSAGE,
  isForbiddenExtraName,
  looksLikeSecretValue,
  MAX_CUSTOM_EXTRA_ITEMS,
  resolveCustomAuthType,
  resolveCustomFormat,
  validateCustomConfig,
} from '@/lib/ai/adapters';
import {
  CUSTOM_BASE_URL_HELPERS,
  CUSTOM_PROVIDER_ID,
  CustomApiFormat,
  CustomAuthType,
  CustomKeyValueEntry,
  CustomProviderConfig,
  filterProviders,
  getBaseUrlHost,
  ProviderDef,
  validateCustomBaseUrl,
} from '@/lib/ai/providers';
import { isKeyVaultSupported, KeyVaultUnavailableError } from '@/lib/ai/keyVault';
import { testProviderConnection, KeyTestResult } from '@/lib/ai/testKey';
import { useAiStore } from '@/lib/ai/useAiStore';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';

type Step = 'provider' | 'credentials' | 'test';

export interface CustomFormValues {
  apiFormat: CustomApiFormat;
  authType: CustomAuthType;
  authTypeCustomized: boolean;
  authHeaderName: string;
  authPrefix: string;
  authQueryParam: string;
  extraHeaders: CustomKeyValueEntry[];
  queryParams: CustomKeyValueEntry[];
  chatPath: string;
  modelsPath: string;
  modelId: string;
}

export function createInitialCustomFormValues(custom?: CustomProviderConfig): CustomFormValues {
  const apiFormat = resolveCustomFormat(custom);
  const authType = resolveCustomAuthType(custom);
  return {
    apiFormat,
    authType,
    authTypeCustomized: Boolean(custom?.authType),
    authHeaderName: custom?.authHeaderName ?? '',
    authPrefix: custom?.authPrefix ?? '',
    authQueryParam: custom?.authQueryParam ?? '',
    extraHeaders: custom?.extraHeaders ? custom.extraHeaders.map((e) => ({ ...e })) : [],
    queryParams: custom?.queryParams ? custom.queryParams.map((e) => ({ ...e })) : [],
    chatPath: custom?.chatPath ?? '',
    modelsPath: custom?.modelsPath ?? '',
    modelId: custom?.modelId ?? '',
  };
}

export function buildCustomValidationInput(values: CustomFormValues): CustomProviderConfig {
  return {
    apiFormat: values.apiFormat,
    authType: values.authType,
    authHeaderName: values.authHeaderName,
    authPrefix: values.authPrefix,
    authQueryParam: values.authQueryParam,
    extraHeaders: values.extraHeaders,
    queryParams: values.queryParams,
    chatPath: values.chatPath,
    modelsPath: values.modelsPath,
    modelId: values.modelId,
  };
}

const FORMAT_OPTIONS: readonly { id: CustomApiFormat; label: string }[] = [
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'gemini', label: 'Gemini' },
];

const AUTH_TYPE_OPTIONS: readonly { id: CustomAuthType; label: string }[] = [
  { id: 'bearer', label: 'Bearer header (Authorization)' },
  { id: 'x-api-key', label: 'x-api-key header' },
  { id: 'api-key', label: 'api-key header (Azure)' },
  { id: 'x-goog-api-key', label: 'x-goog-api-key header' },
  { id: 'header', label: 'Custom header' },
  { id: 'query', label: 'Query parameter' },
];

const MODEL_PLACEHOLDERS: Record<CustomApiFormat, string> = {
  openai: 'e.g. gpt-4o-mini',
  anthropic: 'e.g. claude-sonnet-4-20250514',
  gemini: 'e.g. gemini-2.5-flash',
};

const BASE_URL_PLACEHOLDERS: Record<CustomApiFormat, string> = {
  openai: 'https://example.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

function hasEntrySecretError(entries: readonly CustomKeyValueEntry[], apiKey?: string): boolean {
  return entries.some(
    (row) => isForbiddenExtraName(row.name) || looksLikeSecretValue(row.value, apiKey)
  );
}

interface CustomProviderFieldsProps {
  idPrefix: string;
  baseUrl: string;
  baseUrlError: string | null;
  onBaseUrlChange: (value: string) => void;
  values: CustomFormValues;
  onValuesChange: (next: CustomFormValues) => void;
  apiKey?: string;
  advancedOpen: boolean;
  onToggleAdvanced: () => void;
  configError: string | null;
  onClearConfigError: () => void;
  renderAfterBaseUrl?: React.ReactNode;
}

export function CustomProviderFields({
  idPrefix,
  baseUrl,
  baseUrlError,
  onBaseUrlChange,
  values,
  onValuesChange,
  apiKey,
  advancedOpen,
  onToggleAdvanced,
  configError,
  onClearConfigError,
  renderAfterBaseUrl,
}: CustomProviderFieldsProps) {
  const headerSecretWarning = hasEntrySecretError(values.extraHeaders, apiKey);
  const querySecretWarning = hasEntrySecretError(values.queryParams, apiKey);

  const updateValues = (patch: Partial<CustomFormValues>) => {
    onClearConfigError();
    onValuesChange({ ...values, ...patch });
  };

  const handleFormatSelect = (nextFormat: CustomApiFormat) => {
    onClearConfigError();
    onValuesChange({
      ...values,
      apiFormat: nextFormat,
      authType: values.authTypeCustomized
        ? values.authType
        : defaultAuthTypeForFormat(nextFormat),
    });
  };

  const updateEntry = (
    field: 'extraHeaders' | 'queryParams',
    index: number,
    key: 'name' | 'value',
    val: string
  ) => {
    const nextList = values[field].map((row, idx) =>
      idx === index ? { ...row, [key]: val } : row
    );
    updateValues({ [field]: nextList });
  };

  const addEntry = (field: 'extraHeaders' | 'queryParams') => {
    if (values[field].length >= MAX_CUSTOM_EXTRA_ITEMS) return;
    updateValues({ [field]: [...values[field], { name: '', value: '' }] });
  };

  const removeEntry = (field: 'extraHeaders' | 'queryParams', index: number) => {
    updateValues({ [field]: values[field].filter((_, idx) => idx !== index) });
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <span className="block text-xs font-semibold text-[var(--jx-text-2)]">
          API format
        </span>
        <div
          role="radiogroup"
          aria-label="API format"
          className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
        >
          {FORMAT_OPTIONS.map((opt) => {
            const active = values.apiFormat === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleFormatSelect(opt.id)}
                className={`min-h-[44px] px-2 rounded-lg text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                  active
                    ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] border border-[var(--jx-border)]'
                    : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor={`${idPrefix}-base-url`}
          className="block text-xs font-semibold text-[var(--jx-text-2)]"
        >
          Base URL
        </label>
        <input
          id={`${idPrefix}-base-url`}
          type="url"
          autoComplete="off"
          value={baseUrl}
          onChange={(e) => onBaseUrlChange(e.target.value)}
          placeholder={BASE_URL_PLACEHOLDERS[values.apiFormat]}
          className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-sm font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        />
        <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">
          {CUSTOM_BASE_URL_HELPERS[values.apiFormat]}
        </p>
        {baseUrlError && (
          <p role="alert" className="text-xs text-rose-500 dark:text-rose-400">
            {baseUrlError}
          </p>
        )}
      </div>

      {renderAfterBaseUrl}

      <div className="space-y-1.5">
        <label
          htmlFor={`${idPrefix}-model-id`}
          className="block text-xs font-semibold text-[var(--jx-text-2)]"
        >
          Model ID (optional)
        </label>
        <input
          id={`${idPrefix}-model-id`}
          type="text"
          autoComplete="off"
          spellCheck={false}
          maxLength={160}
          value={values.modelId}
          onChange={(e) => updateValues({ modelId: e.target.value })}
          placeholder={MODEL_PLACEHOLDERS[values.apiFormat]}
          className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-sm font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        />
        <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">
          Enter a model name if this endpoint does not list models.
        </p>
      </div>

      <div className="rounded-xl bg-[var(--jx-surface-2)]/60 border border-[var(--jx-border)] overflow-hidden">
        <button
          type="button"
          onClick={onToggleAdvanced}
          aria-expanded={advancedOpen}
          className="w-full min-h-[46px] px-3.5 flex items-center justify-between gap-2 text-left text-xs font-semibold text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
        >
          <span>Advanced settings</span>
          {advancedOpen ? (
            <ChevronUp className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
          )}
        </button>

        {advancedOpen && (
          <div className="px-3.5 pb-4 pt-3 border-t border-[var(--jx-border)] space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-auth-type`}
                className="block text-xs font-semibold text-[var(--jx-text-2)]"
              >
                Auth type
              </label>
              <select
                id={`${idPrefix}-auth-type`}
                value={values.authType}
                onChange={(e) =>
                  updateValues({
                    authType: e.target.value as CustomAuthType,
                    authTypeCustomized: true,
                  })
                }
                className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 text-sm text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                {AUTH_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {values.authType === 'header' && (
              <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label
                    htmlFor={`${idPrefix}-auth-header-name`}
                    className="block text-xs font-medium text-[var(--jx-text-2)]"
                  >
                    Header name
                  </label>
                  <input
                    id={`${idPrefix}-auth-header-name`}
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={80}
                    value={values.authHeaderName}
                    onChange={(e) => updateValues({ authHeaderName: e.target.value })}
                    placeholder="X-Custom-Key"
                    className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 text-sm font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor={`${idPrefix}-auth-prefix`}
                    className="block text-xs font-medium text-[var(--jx-text-2)]"
                  >
                    Prefix (optional)
                  </label>
                  <input
                    id={`${idPrefix}-auth-prefix`}
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={40}
                    value={values.authPrefix}
                    onChange={(e) => updateValues({ authPrefix: e.target.value })}
                    placeholder="Bearer or leave blank"
                    className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 text-sm font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  />
                </div>
              </div>
            )}

            {values.authType === 'query' && (
              <div className="space-y-1">
                <label
                  htmlFor={`${idPrefix}-auth-query-param`}
                  className="block text-xs font-medium text-[var(--jx-text-2)]"
                >
                  Parameter name
                </label>
                <input
                  id={`${idPrefix}-auth-query-param`}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={80}
                  value={values.authQueryParam}
                  onChange={(e) => updateValues({ authQueryParam: e.target.value })}
                  placeholder="key or api-key"
                  className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 text-sm font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                />
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--jx-text-2)]">
                  Extra headers
                </span>
                {values.extraHeaders.length < MAX_CUSTOM_EXTRA_ITEMS && (
                  <button
                    type="button"
                    onClick={() => addEntry('extraHeaders')}
                    className="min-h-[44px] px-2.5 rounded-lg text-xs font-semibold text-[var(--jx-text)] hover:bg-[var(--jx-surface)] inline-flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add header</span>
                  </button>
                )}
              </div>

              {values.extraHeaders.map((row, idx) => (
                <div key={`hdr-${idx}`} className="flex items-start gap-1.5">
                  <div className="flex-1 min-w-0 grid grid-cols-1 min-[400px]:grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      aria-label={`Extra header ${idx + 1} name`}
                      value={row.name}
                      onChange={(e) => updateEntry('extraHeaders', idx, 'name', e.target.value)}
                      placeholder="Header name"
                      maxLength={80}
                      className="w-full min-h-[44px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-2.5 text-xs font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    />
                    <input
                      type="text"
                      aria-label={`Extra header ${idx + 1} value`}
                      value={row.value}
                      onChange={(e) => updateEntry('extraHeaders', idx, 'value', e.target.value)}
                      placeholder="Value"
                      maxLength={240}
                      className="w-full min-h-[44px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-2.5 text-xs font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    />
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove header ${idx + 1}`}
                    onClick={() => removeEntry('extraHeaders', idx)}
                    className="min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
              {headerSecretWarning && (
                <p role="alert" className="text-xs text-rose-500 dark:text-rose-400">
                  {FORBIDDEN_SECRET_MESSAGE}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--jx-text-2)]">
                  Query parameters
                </span>
                {values.queryParams.length < MAX_CUSTOM_EXTRA_ITEMS && (
                  <button
                    type="button"
                    onClick={() => addEntry('queryParams')}
                    className="min-h-[44px] px-2.5 rounded-lg text-xs font-semibold text-[var(--jx-text)] hover:bg-[var(--jx-surface)] inline-flex items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add parameter</span>
                  </button>
                )}
              </div>

              {values.queryParams.map((row, idx) => (
                <div key={`qp-${idx}`} className="flex items-start gap-1.5">
                  <div className="flex-1 min-w-0 grid grid-cols-1 min-[400px]:grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      aria-label={`Query parameter ${idx + 1} name`}
                      value={row.name}
                      onChange={(e) => updateEntry('queryParams', idx, 'name', e.target.value)}
                      placeholder="e.g. api-version"
                      maxLength={80}
                      className="w-full min-h-[44px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-2.5 text-xs font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    />
                    <input
                      type="text"
                      aria-label={`Query parameter ${idx + 1} value`}
                      value={row.value}
                      onChange={(e) => updateEntry('queryParams', idx, 'value', e.target.value)}
                      placeholder="e.g. 2024-10-21"
                      maxLength={240}
                      className="w-full min-h-[44px] rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] px-2.5 text-xs font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    />
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove query parameter ${idx + 1}`}
                    onClick={() => removeEntry('queryParams', idx)}
                    className="min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
              {querySecretWarning && (
                <p role="alert" className="text-xs text-rose-500 dark:text-rose-400">
                  {FORBIDDEN_SECRET_MESSAGE}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label
                  htmlFor={`${idPrefix}-chat-path`}
                  className="block text-xs font-medium text-[var(--jx-text-2)]"
                >
                  Chat path (optional)
                </label>
                <input
                  id={`${idPrefix}-chat-path`}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={160}
                  value={values.chatPath}
                  onChange={(e) => updateValues({ chatPath: e.target.value })}
                  placeholder={defaultChatPathForFormat(values.apiFormat)}
                  className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 text-xs font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor={`${idPrefix}-models-path`}
                  className="block text-xs font-medium text-[var(--jx-text-2)]"
                >
                  Models path (optional)
                </label>
                <input
                  id={`${idPrefix}-models-path`}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={160}
                  value={values.modelsPath}
                  onChange={(e) => updateValues({ modelsPath: e.target.value })}
                  placeholder={defaultModelsPathForFormat(values.apiFormat)}
                  className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] px-3 text-xs font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                />
              </div>
            </div>

            {configError && (
              <p role="alert" className="text-xs text-rose-500 dark:text-rose-400">
                {configError}
              </p>
            )}
          </div>
        )}

        {!advancedOpen && configError && (
          <p role="alert" className="px-3.5 pb-3 text-xs text-rose-500 dark:text-rose-400">
            {configError}
          </p>
        )}
      </div>
    </div>
  );
}

interface AddKeySheetProps {
  open: boolean;
  onClose: () => void;
  onSaved: (keyId: string) => void;
}

export function AddKeySheet({ open, onClose, onSaved }: AddKeySheetProps) {
  if (!open) return null;
  return <AddKeySheetContent onClose={onClose} onSaved={onSaved} />;
}

function AddKeySheetContent({
  onClose,
  onSaved,
}: Omit<AddKeySheetProps, 'open'>) {
  const addKey = useAiStore((s) => s.addKey);
  const setCachedModels = useAiStore((s) => s.setCachedModels);

  const [step, setStep] = useState<Step>('provider');
  const [providerQuery, setProviderQuery] = useState('');
  const [selectedProvider, setSelectedProvider] = useState<ProviderDef | null>(null);

  // Plaintext key lives only in transient state while this sheet is open and is destroyed on unmount/save.
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [labelInput, setLabelInput] = useState('');
  const [customUrlInput, setCustomUrlInput] = useState('');
  const [customUrlError, setCustomUrlError] = useState<string | null>(null);
  const [customValues, setCustomValues] = useState<CustomFormValues>(() =>
    createInitialCustomFormValues()
  );
  const [customConfigError, setCustomConfigError] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<KeyTestResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const testAbortRef = useRef<AbortController | null>(null);

  const resetAndClear = () => {
    testAbortRef.current?.abort();
    testAbortRef.current = null;
    setStep('provider');
    setProviderQuery('');
    setSelectedProvider(null);
    setApiKeyInput('');
    setShowKey(false);
    setLabelInput('');
    setCustomUrlInput('');
    setCustomUrlError(null);
    setCustomValues(createInitialCustomFormValues());
    setCustomConfigError(null);
    setAdvancedOpen(false);
    setPasteNotice(null);
    setTesting(false);
    setTestResult(null);
    setSaving(false);
    setSaveError(null);
  };

  useEffect(() => {
    return () => {
      testAbortRef.current?.abort();
    };
  }, []);

  const filteredProviders = useMemo(() => filterProviders(providerQuery), [providerQuery]);

  const isCustom = selectedProvider?.id === CUSTOM_PROVIDER_ID;

  const handleClose = () => {
    if (saving) return;
    resetAndClear();
    onClose();
  };

  const handlePickProvider = (provider: ProviderDef) => {
    setSelectedProvider(provider);
    setLabelInput(provider.name);
    setCustomUrlError(null);
    setCustomValues(createInitialCustomFormValues());
    setCustomConfigError(null);
    setAdvancedOpen(false);
    setPasteNotice(null);
    setSaveError(null);
    setTestResult(null);
    setStep('credentials');
  };

  const handlePasteKey = async () => {
    setPasteNotice(null);
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
      setPasteNotice('Paste directly into the field below.');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        setApiKeyInput(text.trim());
      } else {
        setPasteNotice('Clipboard is empty.');
      }
    } catch {
      setPasteNotice('Clipboard access was blocked. Paste directly into the field.');
    }
  };

  const validateCustomFields = (
    trimmedKey: string
  ): { baseUrl: string; config: CustomProviderConfig } | null => {
    const urlCheck = validateCustomBaseUrl(customUrlInput, customValues.apiFormat);
    if (!urlCheck.ok) {
      setCustomUrlError(urlCheck.error);
      return null;
    }
    setCustomUrlError(null);

    const cfgCheck = validateCustomConfig(buildCustomValidationInput(customValues), trimmedKey);
    if (!cfgCheck.ok) {
      setCustomConfigError(cfgCheck.error);
      if (cfgCheck.section === 'advanced') {
        setAdvancedOpen(true);
      }
      return null;
    }
    setCustomConfigError(null);
    return { baseUrl: urlCheck.url, config: cfgCheck.config };
  };

  const runTest = async () => {
    if (!selectedProvider) return;
    const trimmedKey = apiKeyInput.trim();
    if (!trimmedKey) {
      setSaveError('Paste your API key to continue.');
      return;
    }

    let resolvedBaseUrl = selectedProvider.baseUrl;
    let customConfig: CustomProviderConfig | undefined;
    if (isCustom) {
      const validated = validateCustomFields(trimmedKey);
      if (!validated) return;
      resolvedBaseUrl = validated.baseUrl;
      customConfig = validated.config;
    }

    setSaveError(null);
    setTestResult(null);
    setStep('test');
    setTesting(true);

    testAbortRef.current?.abort();
    const controller = new AbortController();
    testAbortRef.current = controller;

    try {
      const result = await testProviderConnection({
        provider: isCustom
          ? { id: CUSTOM_PROVIDER_ID, baseUrl: resolvedBaseUrl, custom: customConfig }
          : selectedProvider,
        apiKey: trimmedKey,
        fallbackModel: customConfig?.modelId,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setTestResult(result);
      }
    } finally {
      if (!controller.signal.aborted) {
        setTesting(false);
      }
    }
  };

  const handleSave = async (lastTestOk: boolean) => {
    if (!selectedProvider) return;
    if (!isKeyVaultSupported()) {
      setSaveError("This browser can't store keys securely.");
      return;
    }

    const trimmedKey = apiKeyInput.trim();
    if (!trimmedKey) {
      setSaveError('API key is required.');
      return;
    }

    let validatedCustomUrl: string | undefined;
    let validatedCustomConfig: CustomProviderConfig | undefined;
    if (isCustom) {
      const validated = validateCustomFields(trimmedKey);
      if (!validated) {
        setStep('credentials');
        return;
      }
      validatedCustomUrl = validated.baseUrl;
      validatedCustomConfig = validated.config;
    }

    setSaving(true);
    setSaveError(null);

    try {
      const testedModels = testResult?.models ?? [];
      const meta = await addKey({
        providerId: selectedProvider.id,
        label: labelInput.trim() || selectedProvider.name,
        baseUrl: validatedCustomUrl,
        custom: validatedCustomConfig,
        plaintext: trimmedKey,
        model: validatedCustomConfig?.modelId || testedModels[0]?.id,
        lastTestOk,
      });

      if (testedModels.length > 0) {
        setCachedModels(meta.id, testedModels);
      }

      // Immediately wipe plaintext key from React state.
      setApiKeyInput('');
      setShowKey(false);
      onSaved(meta.id);
      resetAndClear();
      onClose();
    } catch (err) {
      if (err instanceof KeyVaultUnavailableError) {
        setSaveError("This browser can't store keys securely.");
      } else {
        setSaveError('Could not save this key on this device.');
      }
    } finally {
      setSaving(false);
    }
  };

  const titleByStep: Record<Step, string> = {
    provider: 'Add API key',
    credentials: selectedProvider?.name || 'Paste API key',
    test: 'Test connection',
  };

  const subtitleByStep: Record<Step, string> = {
    provider: 'Step 1 of 3 · Choose your AI provider',
    credentials: 'Step 2 of 3 · Enter your key',
    test: 'Step 3 of 3 · Verify before saving',
  };

  const canBack = step === 'credentials' || step === 'test';

  const apiKeyField = selectedProvider ? (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="jx-api-key-input"
          className="text-xs font-semibold text-[var(--jx-text-2)]"
        >
          API key
        </label>
        {!isCustom && (
          <a
            href={selectedProvider.docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-medium text-[var(--jx-accent)] inline-flex items-center gap-1 hover:underline"
          >
            <span>Where do I get a key?</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>

      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <input
            id="jx-api-key-input"
            type={showKey ? 'text' : 'password'}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            value={apiKeyInput}
            onChange={(e) => {
              setApiKeyInput(e.target.value);
              if (saveError) setSaveError(null);
            }}
            placeholder={selectedProvider.keyHint}
            className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-3.5 pr-11 text-sm font-mono text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
          <button
            type="button"
            onClick={() => setShowKey((v) => !v)}
            aria-label={showKey ? 'Hide API key' : 'Show API key'}
            className="min-w-[44px] min-h-[44px] absolute right-0 top-1/2 -translate-y-1/2 flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)]"
          >
            {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
        <button
          type="button"
          onClick={() => void handlePasteKey()}
          aria-label="Paste key"
          className="min-h-[46px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
        >
          <ClipboardPaste className="w-4 h-4" />
          <span>Paste</span>
        </button>
      </div>
      <p className="text-xs text-[var(--jx-text-2)]">
        {selectedProvider.keyHint}. Encrypted on this device before saving.
      </p>
      {pasteNotice && <p className="text-xs text-[var(--jx-text-2)]">{pasteNotice}</p>}
    </div>
  ) : null;

  return (
    <BottomSheetFrame
      open
      title={titleByStep[step]}
      subtitle={subtitleByStep[step]}
      busy={saving}
      onClose={handleClose}
      headerLeft={
        canBack ? (
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              testAbortRef.current?.abort();
              setTesting(false);
              setSaveError(null);
              setStep(step === 'test' ? 'credentials' : 'provider');
            }}
            aria-label="Back"
            className="min-w-[44px] min-h-[44px] -ml-2 rounded-xl flex items-center justify-center text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        ) : undefined
      }
      footer={
        step === 'credentials' ? (
          <button
            type="button"
            onClick={() => void runTest()}
            disabled={!apiKeyInput.trim() || (isCustom && !customUrlInput.trim())}
            className="w-full min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Test &amp; continue
          </button>
        ) : step === 'test' && !testing ? (
          <div className="space-y-2">
            {testResult?.ok ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(true)}
                className="w-full min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Save key</span>
              </button>
            ) : (
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void runTest()}
                  className="flex-1 min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-sm font-semibold text-[var(--jx-text)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  Test again
                </button>
                {testResult?.canSaveAnyway && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave(false)}
                    className="flex-1 min-h-[46px] rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  >
                    {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>Save anyway</span>
                  </button>
                )}
              </div>
            )}
          </div>
        ) : undefined
      }
    >
      {step === 'provider' && (
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={providerQuery}
              onChange={(e) => setProviderQuery(e.target.value)}
              placeholder="Search providers..."
              aria-label="Search providers"
              className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-10 pr-3.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>

          <div className="rounded-[16px] bg-[var(--jx-surface-2)]/50 border border-[var(--jx-border)] divide-y divide-[var(--jx-border)] overflow-hidden">
            {filteredProviders.length === 0 ? (
              <p className="py-6 text-center text-xs text-[var(--jx-text-2)]">
                No matching providers
              </p>
            ) : (
              filteredProviders.map((provider) => {
                const host = getBaseUrlHost(provider.baseUrl);
                return (
                  <button
                    key={provider.id}
                    type="button"
                    onClick={() => handlePickProvider(provider)}
                    className="w-full min-h-[56px] px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-[var(--jx-surface-2)] active:scale-[0.99] transition-transform duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[var(--jx-text)] leading-[1.4]">
                        {provider.name}
                      </p>
                      <p className="text-xs text-[var(--jx-text-2)] truncate">
                        {provider.note || host || 'OpenAI-compatible endpoint'}
                      </p>
                    </div>
                    {host && (
                      <span className="text-[11px] font-mono text-[var(--jx-text-3)] shrink-0 hidden sm:inline">
                        {host}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {step === 'credentials' && selectedProvider && (
        <div className="space-y-4">
          {!isKeyVaultSupported() && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/10 border border-rose-500/20 px-3.5 py-2.5 text-xs text-rose-500 dark:text-rose-400"
            >
              This browser can&apos;t store keys securely.
            </div>
          )}

          {isCustom ? (
            <CustomProviderFields
              idPrefix="jx-add-custom"
              baseUrl={customUrlInput}
              baseUrlError={customUrlError}
              onBaseUrlChange={(v) => {
                setCustomUrlInput(v);
                if (customUrlError) setCustomUrlError(null);
              }}
              values={customValues}
              onValuesChange={setCustomValues}
              apiKey={apiKeyInput}
              advancedOpen={advancedOpen}
              onToggleAdvanced={() => setAdvancedOpen((v) => !v)}
              configError={customConfigError}
              onClearConfigError={() => {
                if (customConfigError) setCustomConfigError(null);
              }}
              renderAfterBaseUrl={apiKeyField}
            />
          ) : (
            apiKeyField
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="jx-api-key-label"
              className="block text-xs font-semibold text-[var(--jx-text-2)]"
            >
              Label (optional)
            </label>
            <input
              id="jx-api-key-label"
              type="text"
              maxLength={48}
              value={labelInput}
              onChange={(e) => setLabelInput(e.target.value)}
              placeholder={selectedProvider.name}
              className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
          </div>

          {saveError && (
            <p role="alert" className="text-xs text-rose-500 dark:text-rose-400">
              {saveError}
            </p>
          )}
        </div>
      )}

      {step === 'test' && selectedProvider && (
        <div className="py-4 space-y-4">
          {testing ? (
            <div className="flex flex-col items-center justify-center py-6 gap-3 text-center">
              <Loader2 className="w-8 h-8 text-[var(--jx-accent)] animate-spin" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[var(--jx-text)]">
                  Testing {selectedProvider.name}...
                </p>
                <p className="text-xs text-[var(--jx-text-2)]">
                  Checking models and verifying your key.
                </p>
              </div>
            </div>
          ) : testResult?.ok ? (
            <div className="rounded-[16px] bg-emerald-500/10 border border-emerald-500/20 p-4 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="text-sm font-semibold text-[var(--jx-text)]">
                  Connected
                </p>
                <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">
                  {testResult.usedChatFallback
                    ? 'Your key responded to a short test request.'
                    : `Found ${testResult.models.length} model${testResult.models.length === 1 ? '' : 's'} ready to use.`}
                </p>
                {(customValues.modelId.trim() || testResult.models[0]) && (
                  <p className="text-xs font-mono text-[var(--jx-text-2)] truncate pt-1">
                    Default model: {customValues.modelId.trim() || testResult.models[0]?.id}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-[16px] bg-rose-500/10 border border-rose-500/20 p-4 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="text-sm font-semibold text-[var(--jx-text)]">
                  Connection failed
                </p>
                <p className="text-xs text-[var(--jx-text-2)] leading-[1.45]">
                  {testResult?.errorMessage || 'Could not verify this key.'}
                </p>
                {testResult?.canSaveAnyway && (
                  <p className="text-xs text-[var(--jx-text-3)] pt-1">
                    You can still save this key and test again later.
                  </p>
                )}
              </div>
            </div>
          )}

          {saveError && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/10 border border-rose-500/20 px-3.5 py-2.5 text-xs text-rose-500 dark:text-rose-400"
            >
              {saveError}
            </div>
          )}
        </div>
      )}
    </BottomSheetFrame>
  );
}
