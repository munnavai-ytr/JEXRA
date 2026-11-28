'use client';

import { Play } from 'lucide-react';

export function BrandMark({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const iconBox =
    size === 'sm' ? 'w-8 h-8 rounded-xl' : size === 'lg' ? 'w-11 h-11 rounded-2xl' : 'w-9 h-9 rounded-xl';
  const playSize = size === 'sm' ? 'w-3.5 h-3.5' : size === 'lg' ? 'w-5 h-5' : 'w-4 h-4';
  const textSize = size === 'sm' ? 'text-base' : size === 'lg' ? 'text-2xl' : 'text-lg';

  return (
    <div className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <div
        className={`${iconBox} jexra-gradient flex items-center justify-center shadow-md shadow-[#F5C451]/10`}
      >
        <Play className={`${playSize} text-zinc-950 fill-zinc-950 ml-0.5`} />
      </div>
      <span
        className={`${textSize} font-display font-bold tracking-tight text-zinc-900 dark:text-zinc-50`}
      >
        JEXRA
      </span>
    </div>
  );
}
