import { bedroomSetGenerator, kitchenSetGenerator, livingSetGenerator } from './interiors';
import { houseGenerator, roomGenerator, shopFrontGenerator } from './buildings';
import { forestGenerator, rockClusterGenerator, treeGenerator } from './nature';
import { registerGenerator } from './registry';
import { carGenerator, fenceGenerator, lampPostGenerator, roadGenerator, streetBlockGenerator } from './urban';

let registered = false;

export function ensureBuiltinGenerators(): void {
  if (registered) return;
  registered = true;
  registerGenerator(houseGenerator);
  registerGenerator(shopFrontGenerator);
  registerGenerator(roomGenerator);
  registerGenerator(livingSetGenerator);
  registerGenerator(bedroomSetGenerator);
  registerGenerator(kitchenSetGenerator);
  registerGenerator(treeGenerator);
  registerGenerator(forestGenerator);
  registerGenerator(rockClusterGenerator);
  registerGenerator(roadGenerator);
  registerGenerator(streetBlockGenerator);
  registerGenerator(fenceGenerator);
  registerGenerator(lampPostGenerator);
  registerGenerator(carGenerator);
}

ensureBuiltinGenerators();

export {
  describeAllGenerators,
  describeGenerator,
  getGenerator,
  listGeneratorCategories,
  listGenerators,
  registerGenerator,
} from './registry';
export { resolveRefs, type ResolveRefsResult } from './resolve';
export type { GenCtx, GeneratorCategory, GeneratorDef, GenOut, ParamSpec } from './types';
