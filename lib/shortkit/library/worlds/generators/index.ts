import { barnGenerator, gazeboGenerator, officeBlockGenerator, tentGenerator, warehouseGenerator } from './buildingsExtra';
import { houseGenerator, roomGenerator, shopFrontGenerator } from './buildings';
import { bedroomSetGenerator, kitchenSetGenerator, livingSetGenerator } from './interiors';
import { classroomSetGenerator, officeSetGenerator, shopInteriorGenerator } from './interiorsExtra';
import { forestGenerator, rockClusterGenerator, treeGenerator } from './nature';
import { beachGenerator, campsiteGenerator, cropFieldGenerator, landscapeGenerator, pondGenerator } from './natureExtra';
import { registerGenerator } from './registry';
import { carGenerator, fenceGenerator, lampPostGenerator, roadGenerator, streetBlockGenerator } from './urban';
import {
  bridgeGenerator,
  busStopGenerator,
  dockGenerator,
  marketStallGenerator,
  parkingLotGenerator,
  playgroundGenerator,
  plazaGenerator,
  rooftopGenerator,
  trainPlatformGenerator,
} from './urbanExtra';
import { boatGenerator, busGenerator, cartGenerator } from './vehiclesExtra';

let registered = false;

export function ensureBuiltinGenerators(): void {
  if (registered) return;
  registered = true;
  // E6a (14)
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
  // E6b buildings (5)
  registerGenerator(warehouseGenerator);
  registerGenerator(barnGenerator);
  registerGenerator(officeBlockGenerator);
  registerGenerator(tentGenerator);
  registerGenerator(gazeboGenerator);
  // E6b nature (5)
  registerGenerator(pondGenerator);
  registerGenerator(landscapeGenerator);
  registerGenerator(cropFieldGenerator);
  registerGenerator(campsiteGenerator);
  registerGenerator(beachGenerator);
  // E6b urban (9)
  registerGenerator(busStopGenerator);
  registerGenerator(marketStallGenerator);
  registerGenerator(plazaGenerator);
  registerGenerator(parkingLotGenerator);
  registerGenerator(bridgeGenerator);
  registerGenerator(rooftopGenerator);
  registerGenerator(trainPlatformGenerator);
  registerGenerator(dockGenerator);
  registerGenerator(playgroundGenerator);
  // E6b interiors (3)
  registerGenerator(officeSetGenerator);
  registerGenerator(classroomSetGenerator);
  registerGenerator(shopInteriorGenerator);
  // E6b vehicles (3)
  registerGenerator(boatGenerator);
  registerGenerator(busGenerator);
  registerGenerator(cartGenerator);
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
