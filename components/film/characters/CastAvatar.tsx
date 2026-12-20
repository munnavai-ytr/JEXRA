'use client';

import React, { memo } from 'react';

export interface CastAvatarProps {
  lookId: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP = {
  sm: 'w-10 h-10',
  md: 'w-14 h-14',
  lg: 'w-20 h-20',
} as const;

function AvatarArtwork({ lookId }: { lookId: string }) {
  switch (lookId) {
    case 'captain':
      return (
        <>
          <rect width="64" height="64" rx="16" fill="#1C294A" />
          {/* Navy coat + shirt + gold buttons + red sash */}
          <path d="M10 64c2-14 11-20 22-20s20 6 22 20H10z" fill="#27409A" />
          <path d="M26 44h12l-4 20h-4l-4-20z" fill="#F8EEDF" />
          <rect x="20" y="57" width="24" height="7" rx="2" fill="#E3352B" />
          <circle cx="23" cy="50" r="1.8" fill="#F2B92E" />
          <circle cx="41" cy="50" r="1.8" fill="#F2B92E" />
          {/* Head & hair */}
          <circle cx="32" cy="31" r="12" fill="#FFF3E3" />
          <path d="M20 29c0-6 5-9 12-9s12 3 12 9c-2-2-6-3-12-3s-10 1-12 3z" fill="#3B2A26" />
          {/* Tricorn hat */}
          <path d="M14 25c5-12 31-12 36 0l-6 2H20l-6-2z" fill="#22306B" />
          <path d="M16 24c8-5 24-5 32 0" fill="none" stroke="#F2B92E" strokeWidth="2.2" strokeLinecap="round" />
          {/* Eyes & mustache */}
          <circle cx="27.5" cy="31" r="1.8" fill="#1D1A18" />
          <circle cx="36.5" cy="31" r="1.8" fill="#1D1A18" />
          <path d="M23 36c3-2 6-1 9 1 3-2 6-3 9-1-2 3-6 4-9 2-3 2-7 1-9-2z" fill="#3B2A26" />
        </>
      );
    case 'deckhand':
      return (
        <>
          <rect width="64" height="64" rx="16" fill="#1D3E6E" />
          {/* Striped sailor shirt */}
          <path d="M10 64c2-14 11-20 22-20s20 6 22 20H10z" fill="#2F62C9" />
          <rect x="13" y="51" width="38" height="3.5" fill="#F7F0E8" />
          <rect x="11" y="58" width="42" height="3.5" fill="#F7F0E8" />
          {/* Head */}
          <circle cx="32" cy="32" r="12" fill="#FFF3E3" />
          {/* Yellow polka-dot bandana */}
          <path d="M19 29c1-8 6-13 13-13s12 5 13 13c-4-2-9-3-13-3s-9 1-13 3z" fill="#F5B72A" />
          <circle cx="26" cy="21" r="1.6" fill="#FFF6E2" />
          <circle cx="34" cy="19" r="1.6" fill="#FFF6E2" />
          <circle cx="39" cy="24" r="1.4" fill="#FFF6E2" />
          {/* Eyes & bright smile */}
          <circle cx="27.5" cy="32" r="2.2" fill="#1D1A18" />
          <circle cx="36.5" cy="32" r="2.2" fill="#1D1A18" />
          <circle cx="28.1" cy="31.3" r="0.7" fill="#FFFFFF" />
          <circle cx="37.1" cy="31.3" r="0.7" fill="#FFFFFF" />
          <path d="M27 37.5c2.5 2.5 7.5 2.5 10 0" fill="none" stroke="#1D1A18" strokeWidth="2" strokeLinecap="round" />
        </>
      );
    case 'merchant':
      return (
        <>
          <rect width="64" height="64" rx="16" fill="#244032" />
          {/* Olive tunic + cream apron */}
          <path d="M10 64c2-14 11-20 22-20s20 6 22 20H10z" fill="#3F6A52" />
          <path d="M22 45h20v19H22V45z" fill="#F7EFE1" />
          <rect x="20" y="56" width="24" height="3.5" fill="#C78836" />
          {/* Head & straw sun hat */}
          <circle cx="32" cy="32" r="12" fill="#FBEEDB" />
          <ellipse cx="32" cy="23" rx="19" ry="4.5" fill="#E8C56E" />
          <path d="M21 22c1-8 21-8 22 0H21z" fill="#E8C56E" />
          <rect x="21" y="20" width="22" height="3" fill="#2B533E" />
          {/* Arc eyes, mustache, warm smile */}
          <path d="M25 32c1.5-2 3.5-2 5 0" fill="none" stroke="#2B211A" strokeWidth="2" strokeLinecap="round" />
          <path d="M34 32c1.5-2 3.5-2 5 0" fill="none" stroke="#2B211A" strokeWidth="2" strokeLinecap="round" />
          <path d="M25 37c2.5-1.5 4.8-.8 7 .5 2.2-1.3 4.5-2 7-.5-1.5 2-4.5 2.5-7 1-2.5 1.5-5.5 1-7-1z" fill="#4B3227" />
        </>
      );
    case 'mechanic':
      return (
        <>
          <rect width="64" height="64" rx="16" fill="#4A2A1C" />
          {/* Amber shirt + denim overalls */}
          <path d="M10 64c2-14 11-20 22-20s20 6 22 20H10z" fill="#E99C43" />
          <path d="M20 48h24v16H20V48z" fill="#2F4D7D" />
          <rect x="21" y="45" width="4" height="10" fill="#385A90" />
          <rect x="39" y="45" width="4" height="10" fill="#385A90" />
          <circle cx="23" cy="50" r="1.6" fill="#F2B92E" />
          <circle cx="41" cy="50" r="1.6" fill="#F2B92E" />
          {/* Head, spiky hair, orange bandana */}
          <circle cx="32" cy="32" r="12" fill="#F5DFC9" />
          <path d="M19 28l3-9 6 3 4-6 4 6 6-3 3 9c-4-3-8-4-13-4s-9 1-13 4z" fill="#242026" />
          <rect x="20" y="24" width="24" height="4.5" rx="2" fill="#E05B2C" />
          {/* Eyes, smudge, smirk */}
          <circle cx="27.5" cy="33" r="2" fill="#1D1A18" />
          <circle cx="36.5" cy="33" r="2" fill="#1D1A18" />
          <path d="M38 37l4-1" stroke="#3D312E" strokeWidth="1.8" strokeLinecap="round" opacity="0.65" />
          <path d="M28 38.5c2.5 1 5.5.4 7.5-1" fill="none" stroke="#1D1A18" strokeWidth="2" strokeLinecap="round" />
        </>
      );
    case 'detective':
      return (
        <>
          <rect width="64" height="64" rx="16" fill="#2D2A27" />
          {/* Camel trench coat + inner shirt + belt */}
          <path d="M10 64c2-14 11-20 22-20s20 6 22 20H10z" fill="#8C6B47" />
          <path d="M27 44h10l-3 18h-4l-3-18z" fill="#EADCC6" />
          <rect x="18" y="57" width="28" height="3.5" fill="#5C4128" />
          <circle cx="39" cy="51" r="1.6" fill="#3B2A1C" />
          {/* Head & charcoal tricorn hat */}
          <circle cx="32" cy="32" r="12" fill="#F9EFE4" />
          <path d="M15 26c4-11 30-11 34 0l-6 2H21l-6-2z" fill="#2C303A" />
          <path d="M17 25c8-4 22-4 30 0" fill="none" stroke="#6B7487" strokeWidth="2" strokeLinecap="round" />
          {/* Half-lidded calm eyes & line mouth */}
          <path d="M25 32h5" stroke="#1D1A18" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M34 32h5" stroke="#1D1A18" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="27.5" cy="33.3" r="1.3" fill="#1D1A18" />
          <circle cx="36.5" cy="33.3" r="1.3" fill="#1D1A18" />
          <path d="M28.5 38.5h7" stroke="#1D1A18" strokeWidth="1.9" strokeLinecap="round" />
        </>
      );
    case 'child':
      return (
        <>
          <rect width="64" height="64" rx="16" fill="#5A4212" />
          {/* Yellow striped tee + red neck scarf */}
          <path d="M14 64c2-11 9-17 18-17s16 6 18 17H14z" fill="#F0B829" />
          <rect x="16" y="54" width="32" height="3.2" fill="#FAF4E8" />
          <path d="M21 47c4 3 18 3 22 0v5c-5 3-17 3-22 0v-5z" fill="#DC3E32" />
          {/* Head & spiky chestnut hair */}
          <circle cx="32" cy="34" r="12.5" fill="#FFF2E6" />
          <path d="M19 31l3-10 5 4 5-7 5 7 5-4 3 10c-4-3-9-4-13-4s-9 1-13 4z" fill="#6B3E26" />
          {/* Big shiny eyes & smile */}
          <circle cx="27" cy="34" r="2.8" fill="#1D1A18" />
          <circle cx="37" cy="34" r="2.8" fill="#1D1A18" />
          <circle cx="28" cy="33" r="1" fill="#FFFFFF" />
          <circle cx="38" cy="33" r="1" fill="#FFFFFF" />
          <path d="M27.5 39.5c2.2 2.2 6.8 2.2 9 0" fill="none" stroke="#1D1A18" strokeWidth="2" strokeLinecap="round" />
        </>
      );
    case 'elder':
      return (
        <>
          <rect width="64" height="64" rx="16" fill="#3B2D44" />
          {/* Plum cardigan over cream tunic + teal sash */}
          <path d="M10 64c2-14 11-20 22-20s20 6 22 20H10z" fill="#6D597A" />
          <path d="M26 44h12l-3 20h-6l-3-20z" fill="#F2E9E4" />
          <rect x="20" y="57" width="24" height="4" fill="#4A7C82" />
          {/* Side ponytail */}
          <ellipse cx="47" cy="35" rx="4.5" ry="9" fill="#E6E2DC" />
          <circle cx="44" cy="27" r="2.6" fill="#D64538" />
          {/* Head & silver hair */}
          <circle cx="32" cy="32" r="12" fill="#F8EBE0" />
          <path d="M19 31c0-10 6-14 13-14s13 4 13 14c-3-4-8-6-13-6s-10 2-13 6z" fill="#E6E2DC" />
          {/* Gentle moon eyes & smile */}
          <path d="M25.5 32.5c1.3 1.4 3.2 1.4 4.5 0" fill="none" stroke="#2D2624" strokeWidth="2" strokeLinecap="round" />
          <path d="M34 32.5c1.3 1.4 3.2 1.4 4.5 0" fill="none" stroke="#2D2624" strokeWidth="2" strokeLinecap="round" />
          <path d="M28 38c2 1.6 6 1.6 8 0" fill="none" stroke="#2D2624" strokeWidth="1.9" strokeLinecap="round" />
        </>
      );
    default:
      return (
        <>
          <rect width="64" height="64" rx="16" fill="#1E293B" />
          <path d="M12 64c2-13 10-19 20-19s18 6 20 19H12z" fill="#64748B" />
          <circle cx="32" cy="29" r="11" fill="#CBD5E1" />
        </>
      );
  }
}

export const CastAvatar = memo(function CastAvatar({
  lookId,
  size = 'md',
  className = '',
}: CastAvatarProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      className={`${SIZE_MAP[size]} shrink-0 rounded-2xl overflow-hidden block ${className}`}
    >
      <AvatarArtwork lookId={lookId} />
    </svg>
  );
});
