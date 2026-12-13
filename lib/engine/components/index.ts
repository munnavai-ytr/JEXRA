import { Box, ComponentCompileContext, ComponentOutput } from '../types';
import { compileStructureOrVisualComponent } from './structureAndVisual';
import { compileTextOrDataComponent } from './textAndData';
import { compileUiComponent } from './uiKit';

export function compileLeafComponent(
  name: string,
  p: Record<string, unknown>,
  box: Box,
  ctx: ComponentCompileContext,
  nodeId?: string
): ComponentOutput | null {
  return (
    compileTextOrDataComponent(name, p, box, ctx) ??
    compileStructureOrVisualComponent(name, p, box, ctx) ??
    compileUiComponent(name, p, box, ctx, nodeId)
  );
}
