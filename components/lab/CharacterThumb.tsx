'use client';

import React, { useEffect, useState } from 'react';
import type { CharacterDef } from '@/lib/shortkit/library';

export interface CharacterThumbProps {
  def: CharacterDef;
  blob: Blob | null;
  pending: boolean;
  webglUnavailable: boolean;
}

function FlatStickerFallback({ def }: { def: CharacterDef }) {
  const skin = def.style.skin;
  const torso = def.style.clothes?.find((l) => l.t === 'plain')?.color ?? def.style.stripeA;
  const accent =
    def.style.hat?.color ?? def.style.hair?.color ?? def.style.bandana;

  return (
    <div
      className="w-full h-full flex flex-col items-center justify-center gap-1 select-none"
      style={{ backgroundColor: '#E9E5DF' }}
      aria-label={`${def.name} preview placeholder`}
    >
      <div
        className="w-12 h-11 rounded-full border-[3px] border-[#321D26] relative overflow-hidden"
        style={{ backgroundColor: skin }}
      >
        <div
          className="absolute inset-x-0 top-0 h-4 border-b-2 border-[#321D26]"
          style={{ backgroundColor: accent }}
        />
        <div className="absolute inset-x-0 bottom-3 flex justify-center gap-2.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#321D26]" />
          <span className="w-1.5 h-1.5 rounded-full bg-[#321D26]" />
        </div>
      </div>
      <div
        className="w-10 h-14 rounded-2xl border-[3px] border-[#321D26]"
        style={{ backgroundColor: torso }}
      />
    </div>
  );
}

export function CharacterThumb({
  def,
  blob,
  pending,
  webglUnavailable,
}: CharacterThumbProps) {
  const [entry, setEntry] = useState<{ blob: Blob; url: string } | null>(null);
  const url = blob && entry?.blob === blob ? entry.url : null;

  useEffect(() => {
    if (!blob) return;
    const nextUrl = URL.createObjectURL(blob);
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setEntry({ blob, url: nextUrl });
      }
    });
    return () => {
      cancelled = true;
      URL.revokeObjectURL(nextUrl);
    };
  }, [blob]);

  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={def.name}
        className="w-full h-full object-cover block"
      />
    );
  }

  if (webglUnavailable || !pending) {
    return <FlatStickerFallback def={def} />;
  }

  return (
    <div
      className="relative w-full h-full bg-[var(--jx-surface-2)] overflow-hidden"
      aria-label={`Loading ${def.name}`}
    >
      <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/25 to-transparent jx-shimmer" />
    </div>
  );
}
