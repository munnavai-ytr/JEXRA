import type { GeneratedVideoCode } from '@/lib/codeVideo/types';

/**
 * Built-in 4-second 9:16 3D feasibility test scene:
 * - Lit stage with a RoundedBoxGeometry + SphereGeometry on a matte shadow-receiving floor
 * - Soft shadows (PCFSoftShadowMap configured on sandbox WebGLRenderer)
 * - Procedural RoomEnvironment IBL via api.three.useRoomEnvironment(0.04) (zero external files)
 * - Deterministic slow-orbiting PerspectiveCamera with zero per-frame allocations inside update3D
 */
export const THREE_TEST_VIDEO_CODE_SOURCE = `
var _box = null;
var _sphere = null;
var _lookTarget = null;

function setup3D(scene, camera, THREE, api) {
  scene.background = new THREE.Color('#09090b');
  scene.fog = new THREE.Fog('#09090b', 7.5, 16.5);

  if (api && api.three && typeof api.three.useRoomEnvironment === 'function') {
    api.three.useRoomEnvironment(0.04);
  }

  _lookTarget = new THREE.Vector3(0, 0.56, 0);

  camera.fov = 38;
  camera.near = 0.1;
  camera.far = 40;
  camera.updateProjectionMatrix();

  var hemi = new THREE.HemisphereLight(0xdbeafe, 0x18181b, 0.45);
  scene.add(hemi);

  var keyLight = new THREE.DirectionalLight(0xfff4dc, 2.35);
  keyLight.position.set(3.4, 5.2, 3.6);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.width = 1024;
  keyLight.shadow.mapSize.height = 1024;
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 16;
  keyLight.shadow.camera.left = -3.4;
  keyLight.shadow.camera.right = 3.4;
  keyLight.shadow.camera.top = 3.4;
  keyLight.shadow.camera.bottom = -3.4;
  keyLight.shadow.bias = -0.0004;
  scene.add(keyLight);

  var rimLight = new THREE.DirectionalLight(0x60a5fa, 0.75);
  rimLight.position.set(-3.2, 2.8, -2.9);
  scene.add(rimLight);

  var floorGeo = new THREE.PlaneGeometry(18, 18);
  var floorMat = new THREE.MeshStandardMaterial({
    color: 0x15171e,
    roughness: 0.86,
    metalness: 0.08
  });
  var floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI * 0.5;
  floor.position.y = 0;
  floor.receiveShadow = true;
  scene.add(floor);

  var boxGeo = THREE.RoundedBoxGeometry
    ? new THREE.RoundedBoxGeometry(1.12, 1.12, 1.12, 6, 0.14)
    : new THREE.BoxGeometry(1.12, 1.12, 1.12);
  var boxMat = new THREE.MeshStandardMaterial({
    color: 0xf5c451,
    roughness: 0.3,
    metalness: 0.38
  });
  _box = new THREE.Mesh(boxGeo, boxMat);
  _box.position.set(-0.56, 0.56, 0.12);
  _box.castShadow = true;
  _box.receiveShadow = true;
  scene.add(_box);

  var sphereGeo = new THREE.SphereGeometry(0.56, 48, 32);
  var sphereMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.22,
    metalness: 0.25
  });
  _sphere = new THREE.Mesh(sphereGeo, sphereMat);
  _sphere.position.set(0.68, 0.56, -0.18);
  _sphere.castShadow = true;
  _sphere.receiveShadow = true;
  scene.add(_sphere);

  camera.position.set(0, 2.15, 4.8);
  camera.lookAt(_lookTarget);
}

function update3D(t, state, api) {
  var duration = state && state.duration > 0 ? state.duration : 4;
  var p = api.clamp(t / duration, 0, 1);

  var orbitAngle = -0.38 + p * Math.PI * 0.58;
  var radius = 4.65;
  var camY = 1.95 + Math.sin(p * Math.PI) * 0.28;

  api.three.camera.position.set(
    Math.sin(orbitAngle) * radius,
    camY,
    Math.cos(orbitAngle) * radius
  );
  if (_lookTarget) {
    api.three.camera.lookAt(_lookTarget);
  }

  if (_box) {
    _box.rotation.y = 0.24 + p * Math.PI * 0.45;
  }
  if (_sphere) {
    _sphere.position.y = 0.56 + Math.sin(p * Math.PI * 2) * 0.12;
  }
}
`.trim();

export function createThreeTestVideoCode(
  resolution: { width: number; height: number; fps: 24 | 30 } = {
    width: 720,
    height: 1280,
    fps: 30,
  }
): GeneratedVideoCode {
  return {
    version: 1,
    engine: 'canvas2d-code-v1',
    code: THREE_TEST_VIDEO_CODE_SOURCE,
    meta: {
      title: '3D Test Scene',
      aspect: '9:16',
      width: resolution.width,
      height: resolution.height,
      fps: resolution.fps,
      totalDuration: 4,
      language: 'en',
      palette: ['#09090b', '#F5C451', '#E2E8F0', '#60A5FA'],
      fontFamily: 'Inter',
    },
    scenesSummary: [
      { id: 'three-test-1', label: '3D Feasibility Scene', start: 0, end: 4 },
    ],
  };
}
