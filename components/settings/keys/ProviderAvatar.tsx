'use client';

import React from 'react';
import { getProvider } from '@/lib/ai/providers';

export function ProviderAvatar({
  providerId,
  size = 'md',
  className = '',
}: {
  providerId: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const provider = getProvider(providerId);
  const dim =
    size === 'sm'
      ? 'w-7 h-7 text-[11px] rounded-lg'
      : size === 'lg'
        ? 'w-11 h-11 text-sm rounded-2xl'
        : 'w-9 h-9 text-xs rounded-xl';

  return (
    <div
      aria-hidden="true"
      className={`${dim} shrink-0 inline-flex items-center justify-center font-display font-bold text-white shadow-sm select-none ${className}`}
      style={{ backgroundColor: provider.color }}
    >
      {provider.short}
    </div>
  );
}
