import { Box, ComponentCompileContext, ComponentOutput } from '../types';
import { compileArtComponent } from './artComponent';
import { compileStructureOrVisualComponent } from './structureAndVisual';
import { compileTextOrDataComponent } from './textAndData';
import { compileUiComponent } from './uiKit';

export interface ComponentDescriptor {
  name: string;
  category: 'container' | 'text' | 'data' | 'structure' | 'visual' | 'ui';
  props: string;
}

export const COMPONENT_CATALOG: ComponentDescriptor[] = [
  // Containers (c: [...])
  { name: 'stack', category: 'container', props: 'gap:xs|sm|md, align:center|left' },
  { name: 'row', category: 'container', props: 'gap:xs|sm' },
  { name: 'grid', category: 'container', props: 'cols:2|3' },
  { name: 'split', category: 'container', props: '2 children' },
  { name: 'card', category: 'container', props: 'accent?:bool, surface?:0|1|2' },
  { name: 'frame', category: 'container', props: 'padded box' },
  { name: 'spacer', category: 'container', props: 'h:0.04..0.25' },
  { name: 'phone', category: 'container', props: 'c:[ui nodes]' },
  { name: 'browser', category: 'container', props: 'url, c:[ui nodes]' },
  { name: 'window', category: 'container', props: 'title, c:[ui nodes]' },

  // Text & Callouts
  { name: 'title', category: 'text', props: 'text (**word** highlights), size:md|lg|xl' },
  { name: 'text', category: 'text', props: 'text' },
  { name: 'caption', category: 'text', props: 'text' },
  { name: 'badge', category: 'text', props: 'text' },
  { name: 'quote', category: 'text', props: 'text, author?' },

  // Data
  { name: 'number', category: 'data', props: 'value, prefix?, suffix?, label' },
  { name: 'bar-chart', category: 'data', props: 'title?, items:[{label,value}]' },
  { name: 'line-chart', category: 'data', props: 'title?, points:number[], endLabel?' },
  { name: 'donut', category: 'data', props: 'percent, label?' },
  { name: 'progress', category: 'data', props: 'percent, label?' },
  { name: 'table', category: 'data', props: 'headers:[], rows:[[]]' },

  // Structure
  { name: 'checklist', category: 'structure', props: 'items:[string|{text}]' },
  { name: 'steps', category: 'structure', props: 'items:[{title,desc?}]' },
  { name: 'compare', category: 'structure', props: 'left:{title,text}, right:{title,text}' },
  { name: 'timeline', category: 'structure', props: 'items:[{label,title}]' },
  { name: 'flow', category: 'structure', props: 'nodes:string[]' },
  { name: 'pill-list', category: 'structure', props: 'items:string[]' },
  { name: 'stat-grid', category: 'structure', props: 'items:[{value,label}]' },
  { name: 'highlight', category: 'structure', props: 'text' },

  // Visuals
  { name: 'icon', category: 'visual', props: 'name, role?:hero|card' },
  { name: 'art', category: 'visual', props: 'id, brief' },
  { name: 'shape', category: 'visual', props: 'shape:roundRect|circle' },
  { name: 'blob', category: 'visual', props: 'decorative' },
  { name: 'divider', category: 'visual', props: 'line separator' },
  { name: 'grid-bg', category: 'visual', props: 'background grid' },

  // UI Kit
  { name: 'app-bar', category: 'ui', props: 'title' },
  { name: 'button', category: 'ui', props: 'label' },
  { name: 'input', category: 'ui', props: 'label, placeholder?' },
  { name: 'search-bar', category: 'ui', props: 'placeholder' },
  { name: 'toggle', category: 'ui', props: 'label, checked:bool' },
  { name: 'tabs', category: 'ui', props: 'tabs:string[], active:0..2' },
  { name: 'profile', category: 'ui', props: 'title, handle, button' },
  { name: 'video-card', category: 'ui', props: 'title, sub' },
  { name: 'thumbnail-compare', category: 'ui', props: 'aLabel, bLabel' },
  { name: 'list', category: 'ui', props: 'items:[{title,sub}]' },
  { name: 'settings-panel', category: 'ui', props: 'title, items:[{label,on}]' },
  { name: 'notification', category: 'ui', props: 'title, meta' },
  { name: 'chat', category: 'ui', props: 'messages:[{from,text}]' },
  { name: 'form', category: 'ui', props: 'title, fields:[], button' },
  { name: 'progress-bar', category: 'ui', props: 'label, percent' },
  { name: 'banner', category: 'ui', props: 'title, subtitle' },
];

export const CONTAINER_NODE_NAMES = new Set(
  COMPONENT_CATALOG.filter((c) => c.category === 'container').map((c) => c.name)
);

export const ALLOWED_NODE_NAMES = new Set(COMPONENT_CATALOG.map((c) => c.name));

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
