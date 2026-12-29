'use client';

import React from 'react';
import { Check, KeyRound, Settings2 } from 'lucide-react';
import type { KeyMeta } from '@/lib/ai/keyVault';
import { getProviderById } from '@/lib/ai/providers';
import { BottomSheetFrame } from './BottomSheetFrame';

export interface KeyPickerSheetProps {
  open: boolean;
  keys: KeyMeta[];
  activeKeyId: string | null;
  modelByKey: Record<string, string>;
  onSelect: (keyId: string) => void;
  onManageKeys?: () => void;
  onClose: () => void;
}

export function KeyPickerSheet({
  open,
  keys,
  activeKeyId,
  modelByKey,
  onSelect,
  onManageKeys,
  onClose,
}: KeyPickerSheetProps) {
  return (
    <BottomSheetFrame
      open={open}
      title="Switch API key"
      subtitle={keys.length > 0 ? `${keys.length} saved on this device` : 'No keys saved yet'}
      maxWidthClass="max-w-md"
      onClose={onClose}
      footer={
        onManageKeys ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              onManageKeys();
            }}
            className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <Settings2 className="w-4 h-4" />
            <span>Manage API Keys</span>
          </button>
        ) : undefined
      }
    >
      {keys.length === 0 ? (
        <div className="py-6 text-center space-y-1.5">
          <p className="text-sm font-medium text-[var(--jx-text)]">No API keys added</p>
          <p className="text-xs text-[var(--jx-text-2)]">
            Add your own AI key in Settings to get started.
          </p>
        </div>
      ) : (
        <div
          role="radiogroup"
          aria-label="Saved API keys"
          className="rounded-[16px] bg-[var(--jx-surface-2)]/50 border border-[var(--jx-border)] divide-y divide-[var(--jx-border)] overflow-hidden"
        >
          {keys.map((key, idx) => {
            const active = key.id === activeKeyId;
            const provider = getProviderById(key.providerId);
            const selectedModel = modelByKey[key.id];

            return (
              <button
                key={key.id}
                type="button"
                role="radio"
                aria-checked={active}
                style={idx < 8 ? ({ '--i': idx } as React.CSSProperties) : undefined}
                onClick={() => {
                  onSelect(key.id);
                  onClose();
                }}
                className={`${
                  idx < 8 ? 'jx-stagger ' : ''
                }w-full min-h-[58px] px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)] ${
                  active ? 'bg-[var(--jx-accent)]/10' : 'hover:bg-[var(--jx-surface-2)]'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-8 h-8 rounded-lg bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center shrink-0">
                    <KeyRound
                      className={`w-4 h-4 ${
                        active ? 'text-[var(--jx-accent)]' : 'text-[var(--jx-text-3)]'
                      }`}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-medium text-[var(--jx-text)] truncate">
                        {key.label}
                      </span>
                      <span className="text-[11px] font-mono text-[var(--jx-text-3)] shrink-0">
                        •••• {key.last4}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--jx-text-2)] truncate">
                      {provider?.name || 'Custom'}
                      {selectedModel ? ` · ${selectedModel}` : ''}
                    </p>
                  </div>
                </div>

                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                    active
                      ? 'border-[var(--jx-accent)] bg-[var(--jx-accent)] text-[var(--jx-on-accent)] jx-pop'
                      : 'border-[var(--jx-border)] bg-[var(--jx-surface)]'
                  }`}
                >
                  {active && <Check className="w-3 h-3" />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </BottomSheetFrame>
  );
}
