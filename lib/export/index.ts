/**
 * `lib/export` — Pure, DOM-free MP4 export planning, estimation, audio math,
 * error mapping, filename generation, and testable frame scheduling loop.
 *
 * Browser WebCodecs + muxer glue lives under `lib/export/browser/` and is
 * always lazy-loaded via dynamic `import()` on export start.
 */

export * from './plan';
export * from './estimate';
export * from './audioMix';
export * from './errors';
export * from './fileName';
export * from './loop';
export * from './probe';
export * from './chain';
