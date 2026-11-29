import { Box, ComponentCompileContext, ComponentOutput } from '../types';
import { compileArtComponent } from './artComponent';
import { compileStructureOrVisualComponent } from './structureAndVisual';
import { compileTextOrDataComponent } from './textAndData';
import { compileUiComponent } from './uiKit';

export const CONTAINER_NODE_NAMES = new Set([
  'stack',
  'row',
  'grid',
  'split',
  'card',
  'frame',
  'spacer',
  'phone',
  'browser',
  'window',
]);

export function compileLeafComponent(
  name: string,
  p: Record<string, unknown>,
  box: Box,
  ctx: ComponentCompileContext,
  nodeId?: string
): ComponentOutput | null {
  if (name === 'art') {
    return compileArtComponent(p, box, ctx, nodeId);
  }
  return (
    compileTextOrDataComponent(name, p, box, ctx) ??
    compileStructureOrVisualComponent(name, p, box, ctx) ??
    compileUiComponent(name, p, box, ctx, nodeId)
  );
}
