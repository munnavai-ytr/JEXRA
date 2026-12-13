import type { Box, ComponentCompileContext } from './types';

/**
 * Calibration reference for layer coordinates (`fontSize`, `size`, `radius`, `strokeWidth`).
 * `src/lib/renderer.ts` scales all pixel properties by `Math.min(width, height) / 1080`,
 * so storing `token * REFERENCE_S` guarantees every rendered frame hits exact `token * S` pixels
 * across 480p, 720p, 1080p, and 360px preview/quality canvases.
 */
export const REFERENCE_S = 1080;

export const TOKENS = {
  type: {
    display: 0.115,
    headline: 0.085,
    title: 0.065,
    body: 0.048,
    caption: 0.036,
    uiMock: 0.032,
  },
  floors: {
    display: 0.095,
    headline: 0.07,
    title: 0.055,
    body: 0.04,
    caption: 0.032,
    uiMock: 0.028,
  },
  hero: {
    icon: 0.3,
    iconMin: 0.28,
    uiFrameMinW: 0.7,
    chartMinW: 0.6,
    artMinW: 0.5,
    inlineIcon: 0.065,
    cardIcon: 0.11,
    uiIcon: 0.042,
    cursor: 0.052,
  },
  space: {
    xs: 0.02,
    sm: 0.04,
    md: 0.06,
    lg: 0.1,
  },
  radius: 0.03,
  radiusSm: 0.018,
  radiusXs: 0.012,
  radiusPill: 0.034,
  stroke: 0.006,
  strokeThin: 0.003,
  strokeThick: 0.009,
} as const;

export type SizeRole =
  | 'display'
  | 'headline'
  | 'headline-xl'
  | 'headline-lg'
  | 'headline-md'
  | 'headline-sm'
  | 'title'
  | 'body'
  | 'body-compact'
  | 'caption'
  | 'badge'
  | 'ui-title'
  | 'ui-body'
  | 'ui-caption'
  | 'hero-icon'
  | 'card-icon'
  | 'inline-icon'
  | 'ui-icon'
  | 'cursor'
  | 'radius'
  | 'radius-sm'
  | 'radius-xs'
  | 'radius-pill'
  | 'stroke'
  | 'stroke-thin'
  | 'stroke-thick';

export interface DesignTokenContext {
  S: number;
  typeScale: {
    display: number;
    headline: number;
    title: number;
    body: number;
    caption: number;
    uiMock: number;
  };
  spacing: {
    xs: number;
    sm: number;
    md: number;
    lg: number;
  };
  radius: number;
  stroke: number;
}

export function px(token: number, shortSide = REFERENCE_S): number {
  return Math.round(token * shortSide);
}

export function buildDesignTokens(width: number, height: number): DesignTokenContext {
  const S = Math.max(180, Math.min(width, height));
  return {
    S,
    typeScale: {
      display: px(TOKENS.type.display, S),
      headline: px(TOKENS.type.headline, S),
      title: px(TOKENS.type.title, S),
      body: px(TOKENS.type.body, S),
      caption: px(TOKENS.type.caption, S),
      uiMock: px(TOKENS.type.uiMock, S),
    },
    spacing: {
      xs: px(TOKENS.space.xs, S),
      sm: px(TOKENS.space.sm, S),
      md: px(TOKENS.space.md, S),
      lg: px(TOKENS.space.lg, S),
    },
    radius: px(TOKENS.radius, S),
    stroke: Math.max(1, px(TOKENS.stroke, S)),
  };
}

export function spaceX(token: number, ctx: Pick<ComponentCompileContext, 'S' | 'width'>): number {
  return (token * ctx.S) / Math.max(1, ctx.width);
}

export function spaceY(token: number, ctx: Pick<ComponentCompileContext, 'S' | 'height'>): number {
  return (token * ctx.S) / Math.max(1, ctx.height);
}

/**
 * Returns renderer-calibrated values (`token * REFERENCE_S`) for any semantic role,
 * respecting `ctx.fontScale` while never dropping text roles below their token floors.
 */
export function sizeFor(
  role: SizeRole,
  ctx: Pick<ComponentCompileContext, 'S' | 'fontScale' | 'width' | 'height'>,
  box?: Box
): number {
  const isPortrait = ctx.width < ctx.height;
  const fontScale = ctx.fontScale ?? 1;

  switch (role) {
    case 'display':
      return Math.max(
        px(TOKENS.floors.display),
        Math.round(px(TOKENS.type.display) * fontScale)
      );
    case 'headline':
    case 'headline-lg':
      return Math.max(
        px(TOKENS.floors.headline),
        Math.round(px(isPortrait ? TOKENS.type.headline * 0.94 : TOKENS.type.headline) * fontScale)
      );
    case 'headline-xl':
      return Math.max(
        px(TOKENS.floors.headline),
        Math.round(px(isPortrait ? TOKENS.type.headline * 1.05 : TOKENS.type.headline * 1.12) * fontScale)
      );
    case 'headline-md':
    case 'headline-sm':
      return Math.max(
        px(TOKENS.floors.headline),
        Math.round(px(TOKENS.type.headline * 0.86) * fontScale)
      );
    case 'title':
      return Math.max(
        px(TOKENS.floors.title),
        Math.round(px(TOKENS.type.title) * fontScale)
      );
    case 'body':
      return Math.max(
        px(TOKENS.floors.body),
        Math.round(px(TOKENS.type.body) * fontScale)
      );
    case 'body-compact':
      return Math.max(
        px(TOKENS.floors.body),
        Math.round(px(TOKENS.type.body * 0.88) * fontScale)
      );
    case 'caption':
    case 'badge':
      return Math.max(
        px(TOKENS.floors.caption),
        Math.round(px(TOKENS.type.caption) * fontScale)
      );
    case 'ui-title':
      return Math.max(
        px(TOKENS.floors.uiMock),
        Math.round(px(TOKENS.type.uiMock * 1.15) * fontScale)
      );
    case 'ui-body':
      return Math.max(
        px(TOKENS.floors.uiMock),
        Math.round(px(TOKENS.type.uiMock) * fontScale)
      );
    case 'ui-caption':
      return Math.max(
        px(TOKENS.floors.uiMock),
        Math.round(px(TOKENS.floors.uiMock) * fontScale)
      );
    case 'hero-icon': {
      const boxMaxRatio = box
        ? Math.min((box.w * ctx.width) / ctx.S, (box.h * ctx.height) / ctx.S) * 0.88
        : TOKENS.hero.icon;
      const ratio = Math.max(TOKENS.hero.iconMin, Math.min(TOKENS.hero.icon, Math.max(TOKENS.hero.iconMin, boxMaxRatio)));
      return px(ratio);
    }
    case 'card-icon':
      return px(TOKENS.hero.cardIcon);
    case 'inline-icon':
      return px(TOKENS.hero.inlineIcon);
    case 'ui-icon':
      return px(TOKENS.hero.uiIcon);
    case 'cursor':
      return px(TOKENS.hero.cursor);
    case 'radius':
      return px(TOKENS.radius);
    case 'radius-sm':
      return px(TOKENS.radiusSm);
    case 'radius-xs':
      return px(TOKENS.radiusXs);
    case 'radius-pill':
      return px(TOKENS.radiusPill);
    case 'stroke':
      return Math.max(2, px(TOKENS.stroke));
    case 'stroke-thin':
      return Math.max(1, px(TOKENS.strokeThin));
    case 'stroke-thick':
      return Math.max(3, px(TOKENS.strokeThick));
  }
}
