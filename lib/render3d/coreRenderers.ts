import * as THREE from 'three';
import type { FrameNode } from '@/lib/engine';
import { propsShallowEqual } from './cache';
import { DEG2RAD } from './math';
import type { RendererRegistry } from './registry';
import { OUTLINE_FRAG, OUTLINE_VERT } from './shaders';
import { LIGHT_INTENSITY_SCALE, type NodeRendererDef, type RendererContext } from './types';

// Scratch objects reused during updates
const _color = new THREE.Color();
const _mixColor = new THREE.Color(0xffffff);

interface PrimUserData {
  lastProps?: Record<string, unknown>;
  lastLook?: string;
  mesh: THREE.Mesh;
  outline?: THREE.Mesh;
  geometryKey: string;
}

interface LightUserData {
  lastProps?: Record<string, unknown>;
  light: THREE.Light;
  target?: THREE.Object3D;
}

interface GroundUserData {
  lastProps?: Record<string, unknown>;
  plane: THREE.Mesh;
  grid?: THREE.LineSegments;
}

interface ImageUserData {
  lastProps?: Record<string, unknown>;
  lastAssetVersion: number;
  hasTexture: boolean;
  mesh: THREE.Mesh;
  texture?: THREE.Texture;
}

/**
 * Applies local position, Euler XYZ rotation (degrees -> radians), scale, and visibility.
 */
export function applyNodeTransform(obj: THREE.Object3D, node: FrameNode): void {
  obj.position.set(node.pos[0], node.pos[1], node.pos[2]);
  obj.rotation.order = 'XYZ';
  obj.rotation.set(
    node.rotDeg[0] * DEG2RAD,
    node.rotDeg[1] * DEG2RAD,
    node.rotDeg[2] * DEG2RAD
  );
  obj.scale.set(node.scale[0], node.scale[1], node.scale[2]);
  obj.visible = node.visible;
}

export function createToonGradientTexture(): THREE.DataTexture {
  const bytes = new Uint8Array([92, 176, 255]);
  const tex = new THREE.DataTexture(bytes, 3, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export function buildUnitPrimGeometry(shape: string, rawSegments: number): THREE.BufferGeometry {
  const seg = Math.max(6, Math.min(48, Math.trunc(rawSegments) || 16));
  switch (shape) {
    case 'sphere':
      return new THREE.SphereGeometry(0.5, seg, Math.max(6, Math.round(seg * 0.75)));
    case 'cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 1, seg);
    case 'cone':
      return new THREE.ConeGeometry(0.5, 1, seg);
    case 'capsule':
      // Height = 0.3 + 2 * 0.35 = 1.0, max diameter = 0.7 <= 1.0
      return new THREE.CapsuleGeometry(0.35, 0.3, Math.max(4, Math.round(seg / 3)), seg);
    case 'torus': {
      // Outer diameter = 2 * (0.375 + 0.125) = 1.0, rotated to lie flat in XZ
      const geo = new THREE.TorusGeometry(0.375, 0.125, Math.max(6, Math.round(seg * 0.6)), seg);
      geo.rotateX(Math.PI / 2);
      return geo;
    }
    case 'plane':
      return new THREE.PlaneGeometry(1, 1);
    case 'box':
    default:
      return new THREE.BoxGeometry(1, 1, 1);
  }
}

function buildPrimMaterial(
  props: Record<string, unknown>,
  ctx: RendererContext
): THREE.MeshStandardMaterial | THREE.MeshToonMaterial {
  const colorHex = typeof props.color === 'string' ? props.color : '#f59e0b';
  const emissive =
    props.emissive && typeof props.emissive === 'object'
      ? (props.emissive as { color?: unknown; intensity?: unknown })
      : undefined;
  const emColor = typeof emissive?.color === 'string' ? emissive.color : '#000000';
  const emInt = typeof emissive?.intensity === 'number' ? emissive.intensity : 0;

  if (ctx.look === 'toon') {
    return new THREE.MeshToonMaterial({
      color: colorHex,
      gradientMap: ctx.getToonGradient(),
      emissive: emColor,
      emissiveIntensity: emInt,
      side: props.shape === 'plane' ? THREE.DoubleSide : THREE.FrontSide,
    });
  }

  return new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: typeof props.rough === 'number' ? props.rough : 0.6,
    metalness: typeof props.metal === 'number' ? props.metal : 0.05,
    emissive: emColor,
    emissiveIntensity: emInt,
    side: props.shape === 'plane' ? THREE.DoubleSide : THREE.FrontSide,
  });
}

function createOutlineMesh(
  geometry: THREE.BufferGeometry,
  size: readonly [number, number, number],
  ctx: RendererContext
): THREE.Mesh {
  const mat = ctx.getOutlineMaterial(size);
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.__ownedOutlineMat = mat;
  return mesh;
}

export function createOutlineShaderMaterial(scale: readonly [number, number, number]): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uThickness: { value: 0.02 },
      uScale: { value: new THREE.Vector3(scale[0], scale[1], scale[2]) },
      uColor: { value: new THREE.Color('#0b0b10') },
    },
    vertexShader: OUTLINE_VERT,
    fragmentShader: OUTLINE_FRAG,
    side: THREE.BackSide,
    depthWrite: true,
  });
}

function buildGridLines(width: number, depth: number, baseColor: string): THREE.LineSegments {
  const halfW = width / 2;
  const halfD = depth / 2;
  const verts: number[] = [];

  for (let x = -Math.floor(halfW); x <= Math.floor(halfW); x += 1) {
    verts.push(x, 0.002, -halfD, x, 0.002, halfD);
  }
  for (let z = -Math.floor(halfD); z <= Math.floor(halfD); z += 1) {
    verts.push(-halfW, 0.002, z, halfW, 0.002, z);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));

  _color.set(baseColor).lerp(_mixColor, 0.22);
  const mat = new THREE.LineBasicMaterial({
    color: _color.clone(),
    transparent: true,
    opacity: 0.45,
  });
  return new THREE.LineSegments(geo, mat);
}

function readSize3(raw: unknown): [number, number, number] {
  if (Array.isArray(raw) && raw.length >= 3) {
    return [
      Number(raw[0]) || 1,
      Number(raw[1]) || 1,
      Number(raw[2]) || 1,
    ];
  }
  return [1, 1, 1];
}

function readSize2(raw: unknown): [number, number] {
  if (Array.isArray(raw) && raw.length >= 2) {
    return [Number(raw[0]) || 1, Number(raw[1]) || 1];
  }
  return [1, 1];
}

function disposeObjectMaterial(mat: THREE.Material | THREE.Material[] | undefined): void {
  if (!mat) return;
  if (Array.isArray(mat)) {
    for (const m of mat) m.dispose();
  } else {
    mat.dispose();
  }
}

export const groupRendererDef: NodeRendererDef = {
  create(node) {
    const g = new THREE.Group();
    g.name = node.id;
    applyNodeTransform(g, node);
    return g;
  },
  update(obj, node) {
    applyNodeTransform(obj, node);
  },
  dispose() {
    // Group holds no GPU resources of its own
  },
};

export const primRendererDef: NodeRendererDef = {
  create(node, ctx) {
    const group = new THREE.Group();
    group.name = node.id;

    const props = node.props;
    const shape = typeof props.shape === 'string' ? props.shape : 'box';
    const seg = typeof props.segments === 'number' ? props.segments : 16;
    const size = readSize3(props.size);
    const geoKey = `prim:${shape}:${Math.max(6, Math.min(48, Math.trunc(seg) || 16))}`;
    const geometry = ctx.getGeometry(geoKey, () => buildUnitPrimGeometry(shape, seg));
    const material = buildPrimMaterial(props, ctx);

    const mesh = new THREE.Mesh(geometry, material);
    mesh.scale.set(size[0], size[1], size[2]);
    mesh.castShadow = ctx.shadowsEnabled && shape !== 'plane';
    mesh.receiveShadow = ctx.shadowsEnabled;
    group.add(mesh);

    let outline: THREE.Mesh | undefined;
    if (props.outline === true) {
      outline = createOutlineMesh(geometry, size, ctx);
      outline.scale.set(size[0], size[1], size[2]);
      group.add(outline);
    }

    group.userData = {
      lastProps: { ...props },
      lastLook: ctx.look,
      mesh,
      outline,
      geometryKey: geoKey,
    } satisfies PrimUserData;

    applyNodeTransform(group, node);
    return group;
  },
  update(obj, node, ctx) {
    applyNodeTransform(obj, node);
    const data = obj.userData as PrimUserData;
    if (!data?.mesh) return;

    const props = node.props;
    if (data.lastLook === ctx.look && propsShallowEqual(data.lastProps, props)) {
      return;
    }

    const shape = typeof props.shape === 'string' ? props.shape : 'box';
    const seg = typeof props.segments === 'number' ? props.segments : 16;
    const size = readSize3(props.size);
    const geoKey = `prim:${shape}:${Math.max(6, Math.min(48, Math.trunc(seg) || 16))}`;

    let geometry = data.mesh.geometry;
    if (geoKey !== data.geometryKey) {
      geometry = ctx.getGeometry(geoKey, () => buildUnitPrimGeometry(shape, seg));
      data.mesh.geometry = geometry;
      data.geometryKey = geoKey;
    }

    // Update or recreate material when look changes
    if (data.lastLook !== ctx.look) {
      disposeObjectMaterial(data.mesh.material);
      data.mesh.material = buildPrimMaterial(props, ctx);
    } else {
      const mat = data.mesh.material as THREE.MeshStandardMaterial | THREE.MeshToonMaterial;
      const colorHex = typeof props.color === 'string' ? props.color : '#f59e0b';
      mat.color.set(colorHex);
      const em =
        props.emissive && typeof props.emissive === 'object'
          ? (props.emissive as { color?: unknown; intensity?: unknown })
          : undefined;
      mat.emissive.set(typeof em?.color === 'string' ? em.color : '#000000');
      mat.emissiveIntensity = typeof em?.intensity === 'number' ? em.intensity : 0;
      mat.side = shape === 'plane' ? THREE.DoubleSide : THREE.FrontSide;
      if (mat instanceof THREE.MeshStandardMaterial) {
        mat.roughness = typeof props.rough === 'number' ? props.rough : 0.6;
        mat.metalness = typeof props.metal === 'number' ? props.metal : 0.05;
      }
    }

    data.mesh.scale.set(size[0], size[1], size[2]);
    data.mesh.castShadow = ctx.shadowsEnabled && shape !== 'plane';
    data.mesh.receiveShadow = ctx.shadowsEnabled;

    const wantsOutline = props.outline === true;
    if (wantsOutline && !data.outline) {
      data.outline = createOutlineMesh(geometry, size, ctx);
      data.outline.scale.set(size[0], size[1], size[2]);
      obj.add(data.outline);
    } else if (!wantsOutline && data.outline) {
      obj.remove(data.outline);
      disposeObjectMaterial(data.outline.material);
      data.outline = undefined;
    } else if (wantsOutline && data.outline) {
      data.outline.geometry = geometry;
      data.outline.scale.set(size[0], size[1], size[2]);
      const oMat = data.outline.material as THREE.ShaderMaterial;
      if (oMat.uniforms?.uScale?.value instanceof THREE.Vector3) {
        oMat.uniforms.uScale.value.set(size[0], size[1], size[2]);
      }
    }

    data.lastProps = { ...props };
    data.lastLook = ctx.look;
  },
  dispose(obj) {
    const data = obj.userData as PrimUserData | undefined;
    if (!data?.mesh) return;
    disposeObjectMaterial(data.mesh.material);
    if (data.outline) {
      disposeObjectMaterial(data.outline.material);
    }
  },
};

export const lightRendererDef: NodeRendererDef = {
  create(node, ctx) {
    const group = new THREE.Group();
    group.name = node.id;

    const kind = typeof node.props.kind === 'string' ? node.props.kind : 'dir';
    const color = typeof node.props.color === 'string' ? node.props.color : '#ffffff';
    const rawInt = typeof node.props.intensity === 'number' ? node.props.intensity : 1.5;
    const wantsShadow = node.props.castShadow === true;

    let light: THREE.Light;
    let target: THREE.Object3D | undefined;

    if (kind === 'ambient') {
      light = new THREE.AmbientLight(color, rawInt * LIGHT_INTENSITY_SCALE.ambient);
    } else if (kind === 'point') {
      light = new THREE.PointLight(color, rawInt * LIGHT_INTENSITY_SCALE.point, 0, 2);
      if (wantsShadow && ctx.allowShadowCaster()) {
        light.castShadow = true;
        light.shadow!.mapSize.set(ctx.shadowMapSize, ctx.shadowMapSize);
        light.shadow!.bias = -0.0005;
      }
    } else if (kind === 'spot') {
      const spot = new THREE.SpotLight(
        color,
        rawInt * LIGHT_INTENSITY_SCALE.spot,
        0,
        35 * DEG2RAD,
        0.35,
        2
      );
      target = new THREE.Object3D();
      target.position.set(0, 0, 0);
      spot.target = target;
      if (wantsShadow && ctx.allowShadowCaster()) {
        spot.castShadow = true;
        spot.shadow.mapSize.set(ctx.shadowMapSize, ctx.shadowMapSize);
        spot.shadow.bias = -0.0005;
      }
      light = spot;
    } else {
      const dir = new THREE.DirectionalLight(color, rawInt * LIGHT_INTENSITY_SCALE.dir);
      target = new THREE.Object3D();
      target.position.set(0, 0, 0);
      dir.target = target;
      if (wantsShadow && ctx.allowShadowCaster()) {
        dir.castShadow = true;
        dir.shadow.mapSize.set(ctx.shadowMapSize, ctx.shadowMapSize);
        dir.shadow.camera.near = 0.5;
        dir.shadow.camera.far = 30;
        const d = 6;
        dir.shadow.camera.left = -d;
        dir.shadow.camera.right = d;
        dir.shadow.camera.top = d;
        dir.shadow.camera.bottom = -d;
        dir.shadow.bias = -0.0005;
        dir.shadow.normalBias = 0.02;
      }
      light = dir;
    }

    group.add(light);
    group.userData = {
      lastProps: { ...node.props },
      light,
      target,
    } satisfies LightUserData;

    applyNodeTransform(group, node);
    return group;
  },
  update(obj, node) {
    applyNodeTransform(obj, node);
    const data = obj.userData as LightUserData | undefined;
    if (!data?.light) return;
    if (propsShallowEqual(data.lastProps, node.props)) return;

    const kind = typeof node.props.kind === 'string' ? node.props.kind : 'dir';
    const color = typeof node.props.color === 'string' ? node.props.color : '#ffffff';
    const rawInt = typeof node.props.intensity === 'number' ? node.props.intensity : 1.5;

    data.light.color.set(color);
    if (kind === 'ambient') {
      data.light.intensity = rawInt * LIGHT_INTENSITY_SCALE.ambient;
    } else if (kind === 'point') {
      data.light.intensity = rawInt * LIGHT_INTENSITY_SCALE.point;
    } else if (kind === 'spot') {
      data.light.intensity = rawInt * LIGHT_INTENSITY_SCALE.spot;
    } else {
      data.light.intensity = rawInt * LIGHT_INTENSITY_SCALE.dir;
    }
    data.lastProps = { ...node.props };
  },
  dispose(obj) {
    const data = obj.userData as LightUserData | undefined;
    if (data?.light && typeof data.light.dispose === 'function') {
      data.light.dispose();
    }
  },
};

export const groundRendererDef: NodeRendererDef = {
  create(node, ctx) {
    const group = new THREE.Group();
    group.name = node.id;

    const color = typeof node.props.color === 'string' ? node.props.color : '#1e293b';
    const [w, d] = readSize2(node.props.size);
    const geo = ctx.getGeometry('ground:plane', () => {
      const g = new THREE.PlaneGeometry(1, 1);
      g.rotateX(-Math.PI / 2);
      return g;
    });
    const mat =
      ctx.look === 'toon'
        ? new THREE.MeshToonMaterial({ color, gradientMap: ctx.getToonGradient() })
        : new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0.0 });

    const plane = new THREE.Mesh(geo, mat);
    plane.scale.set(w, 1, d);
    plane.receiveShadow = ctx.shadowsEnabled;
    plane.castShadow = false;
    group.add(plane);

    let grid: THREE.LineSegments | undefined;
    if (node.props.grid === true) {
      grid = buildGridLines(w, d, color);
      group.add(grid);
    }

    group.userData = {
      lastProps: { ...node.props },
      plane,
      grid,
    } satisfies GroundUserData;

    applyNodeTransform(group, node);
    return group;
  },
  update(obj, node, ctx) {
    applyNodeTransform(obj, node);
    const data = obj.userData as GroundUserData | undefined;
    if (!data?.plane) return;
    if (propsShallowEqual(data.lastProps, node.props)) return;

    const color = typeof node.props.color === 'string' ? node.props.color : '#1e293b';
    const [w, d] = readSize2(node.props.size);
    data.plane.scale.set(w, 1, d);
    data.plane.receiveShadow = ctx.shadowsEnabled;
    const mat = data.plane.material as THREE.MeshStandardMaterial | THREE.MeshToonMaterial;
    mat.color.set(color);

    if (data.grid) {
      obj.remove(data.grid);
      data.grid.geometry.dispose();
      disposeObjectMaterial(data.grid.material);
      data.grid = undefined;
    }
    if (node.props.grid === true) {
      data.grid = buildGridLines(w, d, color);
      obj.add(data.grid);
    }

    data.lastProps = { ...node.props };
  },
  dispose(obj) {
    const data = obj.userData as GroundUserData | undefined;
    if (!data?.plane) return;
    disposeObjectMaterial(data.plane.material);
    if (data.grid) {
      data.grid.geometry.dispose();
      disposeObjectMaterial(data.grid.material);
    }
  },
};

function syncImageTexture(data: ImageUserData, assetId: string, ctx: RendererContext): void {
  const source = ctx.assets.getImage(assetId);
  const mat = data.mesh.material as THREE.MeshBasicMaterial;
  if (source) {
    if (data.texture) data.texture.dispose();
    const tex = new THREE.CanvasTexture(source as HTMLCanvasElement);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    data.texture = tex;
    data.hasTexture = true;
    mat.map = tex;
    mat.color.set('#ffffff');
    mat.opacity = 1;
    mat.transparent = false;
    mat.needsUpdate = true;
  } else {
    if (data.texture) {
      data.texture.dispose();
      data.texture = undefined;
    }
    data.hasTexture = false;
    mat.map = null;
    mat.color.set('#64748b');
    mat.opacity = 0.45;
    mat.transparent = true;
    mat.needsUpdate = true;
  }
  data.lastAssetVersion = ctx.assetVersion;
}

export const imageRendererDef: NodeRendererDef = {
  create(node, ctx) {
    const group = new THREE.Group();
    group.name = node.id;

    const [w, h] = readSize2(node.props.size);
    const geo = ctx.getGeometry('image:plane', () => new THREE.PlaneGeometry(1, 1));
    const mat = new THREE.MeshBasicMaterial({
      color: '#64748b',
      opacity: 0.45,
      transparent: true,
      side: THREE.DoubleSide,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.scale.set(w, h, 1);
    group.add(mesh);

    const data: ImageUserData = {
      lastProps: { ...node.props },
      lastAssetVersion: -1,
      hasTexture: false,
      mesh,
    };
    group.userData = data;

    const assetId = typeof node.props.assetId === 'string' ? node.props.assetId : '';
    syncImageTexture(data, assetId, ctx);

    applyNodeTransform(group, node);
    if (node.props.billboard === true) {
      group.quaternion.copy(ctx.camera.quaternion);
    }
    return group;
  },
  update(obj, node, ctx) {
    applyNodeTransform(obj, node);
    const data = obj.userData as ImageUserData | undefined;
    if (!data?.mesh) return;

    const propsChanged = !propsShallowEqual(data.lastProps, node.props);
    const assetChanged = data.lastAssetVersion !== ctx.assetVersion;
    if (propsChanged || assetChanged) {
      const [w, h] = readSize2(node.props.size);
      data.mesh.scale.set(w, h, 1);
      const assetId = typeof node.props.assetId === 'string' ? node.props.assetId : '';
      const prevAssetId = typeof data.lastProps?.assetId === 'string' ? data.lastProps.assetId : '';
      if (assetChanged || assetId !== prevAssetId) {
        syncImageTexture(data, assetId, ctx);
      }
      data.lastProps = { ...node.props };
    }

    if (node.props.billboard === true) {
      obj.quaternion.copy(ctx.camera.quaternion);
    }
  },
  dispose(obj) {
    const data = obj.userData as ImageUserData | undefined;
    if (!data?.mesh) return;
    if (data.texture) {
      data.texture.dispose();
      data.texture = undefined;
    }
    disposeObjectMaterial(data.mesh.material);
  },
};

export function registerCoreRenderers(registry: RendererRegistry): void {
  registry.register('group', groupRendererDef);
  registry.register('prim', primRendererDef);
  registry.register('light', lightRendererDef);
  registry.register('ground', groundRendererDef);
  registry.register('image', imageRendererDef);
}
