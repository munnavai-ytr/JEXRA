'use client';

import { useState } from 'react';
import {
  Check,
  ChevronRight,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { validateCustomConfig } from '@/lib/ai/adapters';
import { KeyMeta, readKey } from '@/lib/ai/keyVault';
import {
  CUSTOM_PROVIDER_ID,
  CustomProviderConfig,
  getProviderById,
  ResolvedProvider,
  validateCustomBaseUrl,
} from '@/lib/ai/providers';
import { testProviderConnection } from '@/lib/ai/testKey';
import { useAiStore } from '@/lib/ai/useAiStore';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import { ConfirmBottomSheet } from '@/components/settings/SettingsPrimitives';
import {
  buildCustomValidationInput,
  createInitialCustomFormValues,
  CustomFormValues,
  CustomProviderFields,
} from './AddKeySheet';

interface KeyDetailSheetProps {
  open: boolean;
  keyMeta: KeyMeta | null;
  isActive: boolean;
  selectedModel: string | null;
  onClose: () => void;
  onOpenModelPicker: (keyId: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

export function KeyDetailSheet(props: KeyDetailSheetProps) {
  if (!props.open || !props.keyMeta) return null;
  return (
    <KeyDetailSheetContent
      key={props.keyMeta.id}
      keyMeta={props.keyMeta}
      isActive={props.isActive}
      selectedModel={props.selectedModel}
      onClose={props.onClose}
      onOpenModelPicker={props.onOpenModelPicker}
      onNotify={props.onNotify}
    />
  );
}

function KeyDetailSheetContent({
  keyMeta,
  isActive,
  selectedModel,
  onClose,
  onOpenModelPicker,
  onNotify,
}: Omit<KeyDetailSheetProps, 'open' | 'keyMeta'> & { keyMeta: KeyMeta }) {
  const updateKeyMeta = useAiStore((s) => s.updateKeyMeta);
  const setActiveKey = useAiStore((s) => s.setActiveKey);
  const removeKey = useAiStore((s) => s.removeKey);
  const setCachedModels = useAiStore((s) => s.setCachedModels);
  const setModel = useAiStore((s) => s.setModel);
  const modelByKey = useAiStore((s) => s.modelByKey);

  const isCustom = keyMeta.providerId === CUSTOM_PROVIDER_ID;

  const [labelInput, setLabelInput] = useState(keyMeta.label);
  const [customUrlInput, setCustomUrlInput] = useState(keyMeta.baseUrl || '');
  const [customUrlError, setCustomUrlError] = useState<string | null>(null);
  const [customValues, setCustomValues] = useState<CustomFormValues>(() =>
    createInitialCustomFormValues(keyMeta.custom)
  );
  const [customConfigError, setCustomConfigError] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const provider = getProviderById(keyMeta.providerId);
  const statusLabel =
    keyMeta.lastTestOk === true
      ? 'Connected'
      : keyMeta.lastTestOk === false
        ? 'Failed'
        : 'Not tested';
  const statusClass =
    keyMeta.lastTestOk === true
      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
      : keyMeta.lastTestOk === false
        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
        : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)]';

  const handleRename = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = labelInput.trim();
    if (!trimmed) return;
    updateKeyMeta(keyMeta.id, { label: trimmed });
    onNotify('success', 'Key renamed');
  };

  const validateCustomEdit = (
    apiKey?: string
  ): { baseUrl: string; config: CustomProviderConfig } | null => {
    const urlCheck = validateCustomBaseUrl(customUrlInput, customValues.apiFormat);
    if (!urlCheck.ok) {
      setCustomUrlError(urlCheck.error);
      return null;
    }
    setCustomUrlError(null);

    const cfgCheck = validateCustomConfig(buildCustomValidationInput(customValues), apiKey);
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

  const handleSaveCustomSettings = () => {
    const validated = validateCustomEdit();
    if (!validated) return;
    updateKeyMeta(keyMeta.id, {
      baseUrl: validated.baseUrl,
      custom: validated.config,
    });
    if (validated.config.modelId) {
      setModel(keyMeta.id, validated.config.modelId);
    }
    onNotify('success', 'Custom settings saved');
  };

  const handleTestAgain = async () => {
    setTestError(null);
    let providerConfig: ResolvedProvider;
    let fallbackModel = modelByKey[keyMeta.id] || keyMeta.custom?.modelId;

    if (isCustom) {
      const validated = validateCustomEdit();
      if (!validated) return;
      providerConfig = {
        id: keyMeta.providerId,
        baseUrl: validated.baseUrl,
        custom: validated.config,
      };
      fallbackModel = validated.config.modelId || modelByKey[keyMeta.id];
    } else if (provider) {
      providerConfig = provider;
    } else {
      providerConfig = {
        id: keyMeta.providerId,
        baseUrl: keyMeta.baseUrl || '',
        ...(keyMeta.custom ? { custom: keyMeta.custom } : {}),
      };
    }

    setTesting(true);
    try {
      const plaintext = await readKey(keyMeta.id);
      if (!plaintext) {
        updateKeyMeta(keyMeta.id, { lastTestOk: false });
        setTestError('Could not read this encrypted key from device storage.');
        return;
      }

      if (isCustom) {
        const rechecked = validateCustomEdit(plaintext);
        if (!rechecked) return;
      }

      const result = await testProviderConnection({
        provider: providerConfig,
        apiKey: plaintext,
        fallbackModel,
      });

      if (result.ok) {
        updateKeyMeta(keyMeta.id, { lastTestOk: true });
        if (result.models.length > 0) {
          setCachedModels(keyMeta.id, result.models);
          if (!modelByKey[keyMeta.id]) {
            setModel(keyMeta.id, fallbackModel || result.models[0].id);
          }
        }
        onNotify(
          'success',
          'Key connected',
          result.usedChatFallback
            ? 'Test request succeeded.'
            : `${result.models.length} models found.`
        );
      } else {
        updateKeyMeta(keyMeta.id, { lastTestOk: false });
        setTestError(result.errorMessage || 'Connection test failed.');
      }
    } finally {
      setTesting(false);
    }
  };

  const handleDeleteConfirmed = async () => {
    setDeleting(true);
    try {
      await removeKey(keyMeta.id);
      setConfirmDeleteOpen(false);
      onNotify('info', 'API key removed');
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <BottomSheetFrame
        open
        title={keyMeta.label}
        subtitle={`${provider?.name || 'Custom'} · •••• ${keyMeta.last4}`}
        busy={deleting}
        maxWidthClass="max-w-md"
        onClose={onClose}
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className={`px-2.5 py-1 rounded-md text-xs font-semibold ${statusClass}`}>
              {statusLabel}
            </span>
            {isActive ? (
              <span className="text-xs font-semibold text-[var(--jx-accent)] inline-flex items-center gap-1">
                <Check className="w-3.5 h-3.5" />
                <span>Active key</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setActiveKey(keyMeta.id);
                  onNotify('success', 'Active key updated');
                }}
                className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                Use this key
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenModelPicker(keyMeta.id)}
            className="w-full min-h-[54px] px-4 py-3 rounded-[16px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <div className="min-w-0">
              <p className="text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]">
                Model
              </p>
              <p className="text-sm font-mono text-[var(--jx-text)] truncate mt-0.5">
                {selectedModel || 'Choose a model'}
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-[var(--jx-text-3)] shrink-0" />
          </button>

          <form onSubmit={handleRename} className="space-y-1.5">
            <label
              htmlFor="jx-rename-key"
              className="block text-[11px] font-semibold tracking-wider uppercase text-[var(--jx-text-3)]"
            >
              Rename
            </label>
            <div className="flex items-center gap-2">
              <input
                id="jx-rename-key"
                type="text"
                maxLength={48}
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                className="flex-1 min-w-0 min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-sm text-[var(--jx-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              />
              <button
                type="submit"
                disabled={!labelInput.trim() || labelInput.trim() === keyMeta.label}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] disabled:opacity-50 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                Save
              </button>
            </div>
          </form>

          {isCustom && (
            <div className="space-y-3 pt-2 border-t border-[var(--jx-border)]">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[var(--jx-text)]">
                  Custom endpoint settings
                </p>
                <button
                  type="button"
                  onClick={handleSaveCustomSettings}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  Save settings
                </button>
              </div>
              <CustomProviderFields
                idPrefix="jx-edit-custom"
                baseUrl={customUrlInput}
                baseUrlError={customUrlError}
                onBaseUrlChange={(v) => {
                  setCustomUrlInput(v);
                  if (customUrlError) setCustomUrlError(null);
                }}
                values={customValues}
                onValuesChange={setCustomValues}
                advancedOpen={advancedOpen}
                onToggleAdvanced={() => setAdvancedOpen((v) => !v)}
                configError={customConfigError}
                onClearConfigError={() => {
                  if (customConfigError) setCustomConfigError(null);
                }}
              />
            </div>
          )}

          {testError && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/10 border border-rose-500/20 px-3.5 py-2.5 text-xs text-rose-500 dark:text-rose-400"
            >
              {testError}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-[var(--jx-border)]">
            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTestAgain()}
              className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              {testing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Test again</span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              className="min-h-[44px] px-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs font-semibold text-rose-500 dark:text-rose-400 inline-flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>
        </div>
      </BottomSheetFrame>

      <ConfirmBottomSheet
        open={confirmDeleteOpen}
        title="Delete this API key?"
        description={`"${keyMeta.label}" (•••• ${keyMeta.last4}) will be permanently deleted from this device.`}
        confirmLabel="Delete key"
        destructive
        busy={deleting}
        onConfirm={() => void handleDeleteConfirmed()}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </>
  );
}
