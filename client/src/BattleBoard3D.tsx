import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  BENCH_SIZE,
  BOARD_COLS,
  BOARD_ROWS_PER_PLAYER,
  BOARD_ROWS_TOTAL,
  CombatEvent,
  CombatUnitState,
  GamePhase,
  MatchCombatSnapshot,
  OwnedUnit,
  UnitDefId,
  UNITS,
} from '../../shared/src';

export interface InspectedUnitInfo {
  instanceId: string;
  defId: UnitDefId;
  star: 1 | 2 | 3;
  team: 'home' | 'away';
  location: 'bench' | 'board' | 'combat';
  canSell: boolean;
  liveHp?: number;
  liveMaxHp?: number;
  liveShield?: number;
  liveMana?: number;
  liveManaMax?: number;
  liveAttack?: number;
  liveAttackSpeed?: number;
  liveArmor?: number;
  liveRange?: number;
}

interface Props {
  phase: GamePhase;
  boardUnits: OwnedUnit[];
  benchUnits: OwnedUnit[];
  combat?: MatchCombatSnapshot;
  scouting: boolean;
  selectedUnitId: string | null;
  onSelectUnit: (instanceId: string | null) => void;
  onMoveUnit: (payload: {
    instanceId: string;
    toLocation: 'bench' | 'board';
    benchIndex?: number;
    row?: number;
    col?: number;
  }) => void;
  onSellUnit: (instanceId: string) => void;
  onDragSellState?: (unit: OwnedUnit | null, isOverSell: boolean) => void;
  onInspectUnit?: (info: InspectedUnitInfo | null) => void;
}

interface OverheadItem {
  id: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  shield: number;
  mana: number;
  manaMax: number;
  star: number;
  team: 'home' | 'away';
  name: string;
  alive: boolean;
  isBench: boolean;
}

interface FloatingBadge {
  id: string;
  x: number;
  y: number;
  text: string;
  color: string;
}

const TILE_SIZE = 1.24;
const BOARD_W = BOARD_COLS * TILE_SIZE;
const BOARD_H = BOARD_ROWS_TOTAL * TILE_SIZE;

function gridToWorld(row: number, col: number): THREE.Vector3 {
  const x = (col - (BOARD_COLS - 1) / 2) * TILE_SIZE;
  const z = (row - (BOARD_ROWS_TOTAL - 1) / 2) * TILE_SIZE;
  return new THREE.Vector3(x, 0.1, z);
}

function benchToWorld(benchIndex: number): THREE.Vector3 {
  const spacing = 1.08;
  const x = (benchIndex - (BENCH_SIZE - 1) / 2) * spacing;
  const z = BOARD_H / 2 + 1.18;
  return new THREE.Vector3(x, 0.1, z);
}

/** Generate procedural weathered medieval stone / moss canvas textures */
function createStoneTexture(baseHex: string, tintHex: string, mossy = false): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Stone grain & speckles
  for (let i = 0; i < 2400; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = Math.random() * 3.5 + 0.5;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.09)';
    ctx.fillRect(x, y, r, r);
  }

  // Flagstone mortar lines
  ctx.strokeStyle = 'rgba(0,0,0,0.38)';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, size - 8, size - 8);
  ctx.strokeStyle = tintHex;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(8, 8, size - 16, size - 16);

  // Hairline cracks
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(40, 12);
  ctx.lineTo(75, 58);
  ctx.lineTo(118, 66);
  ctx.moveTo(210, 240);
  ctx.lineTo(175, 195);
  ctx.stroke();

  if (mossy) {
    for (let i = 0; i < 16; i++) {
      const mx = Math.random() < 0.5 ? Math.random() * 28 : size - Math.random() * 28;
      const my = Math.random() * size;
      const g = ctx.createRadialGradient(mx, my, 2, mx, my, 22);
      g.addColorStop(0, 'rgba(65, 110, 48, 0.38)');
      g.addColorStop(1, 'rgba(65, 110, 48, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(mx - 24, my - 24, 48, 48);
    }
  }

  const bc = document.createElement('canvas');
  bc.width = size;
  bc.height = size;
  const bctx = bc.getContext('2d')!;
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 2000; i++) {
    const v = Math.floor(90 + Math.random() * 80);
    bctx.fillStyle = `rgb(${v},${v},${v})`;
    bctx.fillRect(Math.random() * size, Math.random() * size, 3, 3);
  }
  bctx.strokeStyle = '#202020';
  bctx.lineWidth = 5;
  bctx.strokeRect(4, 4, size - 8, size - 8);

  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  return { map, bumpMap };
}

function createMedievalGroundTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1e2c1d';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 6500; i++) {
    const x = Math.random() * size;
    const y = Math.random() * size;
    const r = Math.random() * 6 + 1;
    const shade = Math.random();
    ctx.fillStyle =
      shade < 0.45
        ? 'rgba(34, 54, 30, 0.35)'
        : shade < 0.78
        ? 'rgba(52, 66, 36, 0.28)'
        : 'rgba(68, 56, 38, 0.22)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  return tex;
}

export const BattleBoard3D: React.FC<Props> = ({
  phase,
  boardUnits,
  benchUnits,
  combat,
  scouting,
  selectedUnitId,
  onSelectUnit,
  onMoveUnit,
  onSellUnit,
  onDragSellState,
  onInspectUnit,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [overheads, setOverheads] = useState<OverheadItem[]>([]);
  const [floaters, setFloaters] = useState<FloatingBadge[]>([]);

  const stateRef = useRef({ phase, boardUnits, benchUnits, combat, scouting, selectedUnitId });
  stateRef.current = { phase, boardUnits, benchUnits, combat, scouting, selectedUnitId };

  const callbacksRef = useRef({ onSelectUnit, onMoveUnit, onSellUnit, onDragSellState, onInspectUnit });
  callbacksRef.current = { onSelectUnit, onMoveUnit, onSellUnit, onDragSellState, onInspectUnit };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0c1320);
    scene.fog = new THREE.FogExp2(0x101826, 0.022);

    const camera = new THREE.PerspectiveCamera(38, container.clientWidth / container.clientHeight, 0.1, 140);
    // Framed higher and tilted so the ENTIRE bench sits cleanly ABOVE the shop panel!
    const updateCamera = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      const aspect = w / Math.max(1, h);
      camera.aspect = aspect;
      if (aspect < 0.85) {
        camera.position.set(0, 17.5, 14.5);
        camera.lookAt(0, 0, 2.55);
      } else if (aspect < 1.25) {
        camera.position.set(0, 14.8, 12.6);
        camera.lookAt(0, 0, 2.35);
      } else {
        camera.position.set(0, 13.4, 12.0);
        camera.lookAt(0, 0, 2.2);
      }
      camera.updateProjectionMatrix();
    };
    updateCamera();

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    container.appendChild(renderer.domElement);

    // Medieval twilight + sunlight lighting
    const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x2d3a24, 0.95);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffe9c2, 1.9);
    sun.position.set(9, 18, 11);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 48;
    sun.shadow.camera.left = -12;
    sun.shadow.camera.right = 12;
    sun.shadow.camera.top = 12;
    sun.shadow.camera.bottom = -12;
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    const coolRim = new THREE.DirectionalLight(0x6ea8fe, 0.72);
    coolRim.position.set(-10, 8, -9);
    scene.add(coolRim);

    // Surrounding Medieval Grass/Earth Courtyard Ground
    const groundTex = createMedievalGroundTexture();
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 80),
      new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.95, metalness: 0.02 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.78;
    ground.receiveShadow = true;
    scene.add(ground);

    // Raised Stone Castle Courtyard Platform
    const wallStone = createStoneTexture('#36393f', 'rgba(180,175,160,0.18)', true);
    const slabMat = new THREE.MeshStandardMaterial({
      map: wallStone.map,
      bumpMap: wallStone.bumpMap,
      bumpScale: 0.05,
      roughness: 0.88,
      metalness: 0.08,
    });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(BOARD_W + 2.8, 0.82, BOARD_H + 4.1), slabMat);
    slab.position.set(0, -0.4, 0.6);
    slab.receiveShadow = true;
    slab.castShadow = true;
    scene.add(slab);

    // Castle Rampart Border Stones / Battlements
    const parapetMat = new THREE.MeshStandardMaterial({
      map: wallStone.map,
      bumpMap: wallStone.bumpMap,
      bumpScale: 0.06,
      roughness: 0.84,
      color: 0x6b7280,
    });
    for (let side of [-1, 1]) {
      const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.45, BOARD_H + 2.6), parapetMat);
      sideWall.position.set(side * (BOARD_W / 2 + 1.0), 0.16, 0.1);
      sideWall.castShadow = true;
      sideWall.receiveShadow = true;
      scene.add(sideWall);
    }
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(BOARD_W + 2.4, 0.55, 0.5), parapetMat);
    backWall.position.set(0, 0.2, -(BOARD_H / 2 + 1.15));
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    scene.add(backWall);

    // Corner Medieval Braziers with flickering firelights
    const fireLights: THREE.PointLight[] = [];
    const fireMeshes: THREE.Mesh[] = [];
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.8, roughness: 0.35 });
    const flameMat = new THREE.MeshBasicMaterial({ color: 0xff8c2b });
    const brazierPos: Array<[number, number]> = [
      [-(BOARD_W / 2 + 1.0), -(BOARD_H / 2 + 1.1)],
      [BOARD_W / 2 + 1.0, -(BOARD_H / 2 + 1.1)],
      [-(BOARD_W / 2 + 1.0), BOARD_H / 2 + 1.2],
      [BOARD_W / 2 + 1.0, BOARD_H / 2 + 1.2],
    ];
    for (const [bx, bz] of brazierPos) {
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.85, 8), parapetMat);
      ped.position.set(bx, 0.35, bz);
      ped.castShadow = true;
      scene.add(ped);
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.18, 0.24, 10), ironMat);
      bowl.position.set(bx, 0.85, bz);
      scene.add(bowl);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.20, 0.52, 8), flameMat);
      flame.position.set(bx, 1.18, bz);
      scene.add(flame);
      fireMeshes.push(flame);
      const pt = new THREE.PointLight(0xff8c2b, 2.2, 8.5, 1.6);
      pt.position.set(bx, 1.45, bz);
      scene.add(pt);
      fireLights.push(pt);
    }

    // Drifting ambient torch embers for cinematic medieval atmosphere
    const emberCount = 48;
    const emberPositions = new Float32Array(emberCount * 3);
    const emberSpeeds = new Float32Array(emberCount);
    for (let i = 0; i < emberCount; i++) {
      const [bx, bz] = brazierPos[i % brazierPos.length];
      emberPositions[i * 3] = bx + (Math.random() - 0.5) * 0.9;
      emberPositions[i * 3 + 1] = 1.1 + Math.random() * 2.8;
      emberPositions[i * 3 + 2] = bz + (Math.random() - 0.5) * 0.9;
      emberSpeeds[i] = 0.008 + Math.random() * 0.012;
    }
    const emberGeo = new THREE.BufferGeometry();
    emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3));
    const emberPoints = new THREE.Points(
      emberGeo,
      new THREE.PointsMaterial({ color: 0xffb347, size: 0.09, transparent: true, opacity: 0.78 })
    );
    scene.add(emberPoints);

    // Medieval Flagstone Battlefield Tiles
    const homeLight = createStoneTexture('#3e4652', 'rgba(130,175,235,0.28)', true);
    const homeDark = createStoneTexture('#2f3742', 'rgba(90,130,190,0.25)', false);
    const awayLight = createStoneTexture('#4a3c3c', 'rgba(215,120,110,0.24)', true);
    const awayDark = createStoneTexture('#3a2e2e', 'rgba(175,90,85,0.22)', false);

    const pickTargets: THREE.Mesh[] = [];
    const boardTiles = new Map<string, THREE.Mesh>();
    const tileGeo = new THREE.BoxGeometry(TILE_SIZE - 0.06, 0.11, TILE_SIZE - 0.06);

    for (let r = 0; r < BOARD_ROWS_TOTAL; r++) {
      for (let c = 0; c < BOARD_COLS; c++) {
        const isDark = (r + c) % 2 === 0;
        const isEnemy = r < BOARD_ROWS_PER_PLAYER;
        const texSet = isEnemy ? (isDark ? awayDark : awayLight) : (isDark ? homeDark : homeLight);
        const mat = new THREE.MeshStandardMaterial({
          map: texSet.map,
          bumpMap: texSet.bumpMap,
          bumpScale: 0.045,
          roughness: 0.82,
          metalness: 0.06,
        });
        const tile = new THREE.Mesh(tileGeo, mat);
        const pos = gridToWorld(r, c);
        tile.position.set(pos.x, 0.055, pos.z);
        tile.receiveShadow = true;
        tile.userData = { kind: 'board', row: r, col: c };
        scene.add(tile);
        pickTargets.push(tile);
        boardTiles.set(`${r},${c}`, tile);
      }
    }

    // Gilded battlefront divider line
    const divider = new THREE.Mesh(
      new THREE.BoxGeometry(BOARD_W + 0.1, 0.125, 0.07),
      new THREE.MeshStandardMaterial({ color: 0xd99b26, metalness: 0.85, roughness: 0.28 })
    );
    divider.position.set(0, 0.06, 0);
    scene.add(divider);

    // Bench Stone Pedestals (all 9 clearly raised and framed!)
    const benchTex = createStoneTexture('#363b47', 'rgba(245,193,86,0.38)', false);
    const benchGeo = new THREE.BoxGeometry(0.98, 0.14, 0.98);
    const benchTiles = new Map<number, THREE.Mesh>();
    for (let i = 0; i < BENCH_SIZE; i++) {
      const mat = new THREE.MeshStandardMaterial({
        map: benchTex.map,
        bumpMap: benchTex.bumpMap,
        bumpScale: 0.04,
        roughness: 0.78,
        metalness: 0.14,
      });
      const bTile = new THREE.Mesh(benchGeo, mat);
      const pos = benchToWorld(i);
      bTile.position.set(pos.x, 0.06, pos.z);
      bTile.receiveShadow = true;
      bTile.userData = { kind: 'bench', benchIndex: i };
      scene.add(bTile);
      pickTargets.push(bTile);
      benchTiles.set(i, bTile);
    }

    // Model + Animation Clip Cache (Rigged & Animated GLBs from Blender!)
    interface CachedModel {
      scene: THREE.Group;
      animations: THREE.AnimationClip[];
    }
    const loader = new GLTFLoader();
    const modelCache = new Map<string, CachedModel>();
    const modelPromises = new Map<string, Promise<CachedModel | null>>();

    function getModel(defId: string): Promise<CachedModel | null> {
      if (modelCache.has(defId)) return Promise.resolve(modelCache.get(defId)!);
      if (modelPromises.has(defId)) return modelPromises.get(defId)!;
      const def = UNITS[defId as keyof typeof UNITS];
      if (!def) return Promise.resolve(null);
      const p = new Promise<CachedModel | null>((resolve) => {
        loader.load(
          def.modelFile,
          (gltf) => {
            const entry: CachedModel = { scene: gltf.scene, animations: gltf.animations || [] };
            modelCache.set(defId, entry);
            resolve(entry);
          },
          undefined,
          () => resolve(null)
        );
      });
      modelPromises.set(defId, p);
      return p;
    }
    Object.keys(UNITS).forEach((id) => getModel(id));

    interface ActiveMesh {
      id: string;
      defId: string;
      star: number;
      team: 'home' | 'away';
      group: THREE.Group;
      ring: THREE.Mesh;
      targetPos: THREE.Vector3;
      lungeOffset: THREE.Vector3;
      lungeTime: number;
      flashTime: number;
      alive: boolean;
      mixer?: THREE.AnimationMixer;
      actions: Record<string, THREE.AnimationAction>;
      currentAnim: string;
      oneShotUntil: number;
      deathStartedAt: number;
    }

    function playUnitAnim(
      m: ActiveMesh,
      name: 'Idle' | 'Walk' | 'Attack' | 'Cast' | 'Death',
      opts?: { once?: boolean; fade?: number; timeScale?: number; randomPhase?: boolean }
    ) {
      const next = m.actions[name];
      if (!next) return;
      const fade = opts?.fade ?? 0.14;
      const timeScale = opts?.timeScale ?? 1.0;

      if (!opts?.once && m.currentAnim === name) return;

      const prev = m.currentAnim ? m.actions[m.currentAnim] : undefined;
      next.enabled = true;
      next.setEffectiveTimeScale(timeScale);
      next.setEffectiveWeight(1.0);

      if (opts?.once) {
        next.setLoop(THREE.LoopOnce, 1);
        next.clampWhenFinished = name === 'Death';
        next.reset();
        if (prev && prev !== next) {
          next.crossFadeFrom(prev, fade, false);
        }
        next.play();
        if (name !== 'Death') {
          m.oneShotUntil = performance.now() + (next.getClip().duration * 1000) / timeScale;
        }
      } else {
        next.setLoop(THREE.LoopRepeat, Infinity);
        next.clampWhenFinished = false;
        next.reset();
        if (opts?.randomPhase) {
          next.time = Math.random() * next.getClip().duration;
        }
        if (prev && prev !== next) {
          next.crossFadeFrom(prev, fade, false);
        }
        next.play();
      }
      m.currentAnim = name;
    }

    // Lightweight 3D Combat VFX (ranged projectiles & spell shockwaves)
    const vfxGroup = new THREE.Group();
    scene.add(vfxGroup);
    const projGeo = new THREE.SphereGeometry(0.14, 10, 8);
    const shockGeo = new THREE.RingGeometry(0.28, 0.44, 24);
    const activeProjectiles: Array<{
      mesh: THREE.Mesh;
      from: THREE.Vector3;
      to: THREE.Vector3;
      born: number;
      dur: number;
    }> = [];
    const activeShockwaves: Array<{
      mesh: THREE.Mesh;
      born: number;
      dur: number;
      maxScale: number;
    }> = [];

    function spawnProjectile(from: THREE.Vector3, to: THREE.Vector3, colorHex: string, dur = 240) {
      const mat = new THREE.MeshBasicMaterial({ color: colorHex });
      const mesh = new THREE.Mesh(projGeo, mat);
      const start = from.clone().add(new THREE.Vector3(0, 0.85, 0));
      const end = to.clone().add(new THREE.Vector3(0, 0.78, 0));
      mesh.position.copy(start);
      vfxGroup.add(mesh);
      activeProjectiles.push({ mesh, from: start, to: end, born: performance.now(), dur });
    }

    function spawnShockwave(at: THREE.Vector3, colorHex: string, maxScale = 2.6, dur = 480) {
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      });
      const mesh = new THREE.Mesh(shockGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(at.x, 0.16, at.z);
      vfxGroup.add(mesh);
      activeShockwaves.push({ mesh, born: performance.now(), dur, maxScale });
    }

    const meshes = new Map<string, ActiveMesh>();
    const unitHitboxes: THREE.Mesh[] = [];
    const unitsGroup = new THREE.Group();
    scene.add(unitsGroup);

    const hitGeo = new THREE.CylinderGeometry(0.46, 0.46, 1.35, 8);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });

    function createUnitMesh(
      id: string,
      defId: string,
      star: number,
      team: 'home' | 'away',
      pos: THREE.Vector3
    ): ActiveMesh {
      const group = new THREE.Group();
      group.position.copy(pos);

      const hitbox = new THREE.Mesh(hitGeo, hitMat);
      hitbox.position.y = 0.72;
      hitbox.userData = { unitId: id, team };
      group.add(hitbox);
      unitHitboxes.push(hitbox);

      const scale = star === 3 ? 1.32 : star === 2 ? 1.15 : 1.0;
      const ringColor = team === 'away' ? 0xf87171 : star === 3 ? 0xfacc15 : star === 2 ? 0xe2e8f0 : 0x38bdf8;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.43, 0.52, 24),
        new THREE.MeshBasicMaterial({ color: ringColor, side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.035;
      group.add(ring);

      const def = UNITS[defId as keyof typeof UNITS];
      const placeholder = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.30, 0.75, 10),
        new THREE.MeshStandardMaterial({ color: def?.color || '#94a3b8' })
      );
      placeholder.position.y = 0.42;
      placeholder.name = 'placeholder';
      group.add(placeholder);

      const active: ActiveMesh = {
        id,
        defId,
        star,
        team,
        group,
        ring,
        targetPos: pos.clone(),
        lungeOffset: new THREE.Vector3(),
        lungeTime: 0,
        flashTime: 0,
        alive: true,
        actions: {},
        currentAnim: '',
        oneShotUntil: 0,
        deathStartedAt: 0,
      };

      getModel(defId).then((proto) => {
        if (!proto || !unitsGroup.children.includes(group)) return;
        const ph = group.getObjectByName('placeholder');
        if (ph) group.remove(ph);
        const clone = SkeletonUtils.clone(proto.scene) as THREE.Group;
        clone.scale.setScalar(scale * 0.98);
        clone.rotation.y = 0;

        let tiltedRig = false;
        clone.traverse((child: any) => {
          if (child.name && child.name.startsWith('Rig_')) {
            child.rotation.x = -0.14;
            tiltedRig = true;
          }
          if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
            if (child.isSkinnedMesh) {
              child.frustumCulled = false;
            }
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            for (const mat of mats) {
              if (mat && mat.name && mat.name.startsWith('relief_')) {
                mat.alphaTest = 0.42;
                mat.transparent = false;
                mat.depthWrite = true;
                mat.side = THREE.DoubleSide;
                mat.needsUpdate = true;
              }
            }
          }
        });
        if (!tiltedRig) {
          clone.traverse((child: any) => {
            if (child.isMesh) {
              const mats = Array.isArray(child.material) ? child.material : [child.material];
              if (mats.some((m: any) => m?.name?.startsWith('relief_'))) {
                child.rotation.x = -0.16;
              }
            }
          });
        }

        group.add(clone);

        if (proto.animations.length > 0) {
          const mixer = new THREE.AnimationMixer(clone);
          active.mixer = mixer;
          for (const clip of proto.animations) {
            active.actions[clip.name] = mixer.clipAction(clip);
          }
          if (active.alive) {
            playUnitAnim(active, 'Idle', { fade: 0.0, randomPhase: true });
          } else {
            playUnitAnim(active, 'Death', { once: true, fade: 0.0 });
          }
        }
      });

      unitsGroup.add(group);
      return active;
    }

    // Combat playback state
    let activeCombatKey = '';
    let combatStartMs = 0;
    let nextEventIdx = 0;
    const simUnits = new Map<string, CombatUnitState>();
    let localFloaters: Array<{ id: string; world: THREE.Vector3; text: string; color: string; born: number }> = [];

    function removeMeshById(id: string) {
      const m = meshes.get(id);
      if (!m) return;
      const hbIdx = unitHitboxes.findIndex((h) => h.userData?.unitId === id);
      if (hbIdx !== -1) unitHitboxes.splice(hbIdx, 1);
      unitsGroup.remove(m.group);
      meshes.delete(id);
    }

    function syncPrepMeshes() {
      const { boardUnits: bUnits, benchUnits: bnUnits } = stateRef.current;
      const desired = new Set<string>();
      const all: Array<{ u: OwnedUnit; pos: THREE.Vector3 }> = [];
      for (const u of bUnits) {
        if (u.row !== undefined && u.col !== undefined) all.push({ u, pos: gridToWorld(4 + u.row, u.col) });
      }
      for (const u of bnUnits) {
        if (u.benchIndex !== undefined) all.push({ u, pos: benchToWorld(u.benchIndex) });
      }
      for (const { u, pos } of all) {
        desired.add(u.instanceId);
        const existing = meshes.get(u.instanceId);
        if (!existing || existing.star !== u.star) {
          if (existing) removeMeshById(u.instanceId);
          meshes.set(u.instanceId, createUnitMesh(u.instanceId, u.defId, u.star, 'home', pos));
        } else {
          existing.targetPos.copy(pos);
          existing.alive = true;
          existing.group.visible = true;
        }
      }
      for (const [id] of Array.from(meshes.entries())) {
        if (!desired.has(id)) removeMeshById(id);
      }
    }

    // Keeps bench units 100% live during combat (newly bought, upgraded, sold, or dragged on bench!)
    function syncCombatBenchMeshes() {
      const { benchUnits: bnUnits } = stateRef.current;
      const desiredBench = new Set<string>();
      for (const u of bnUnits) {
        if (u.benchIndex === undefined) continue;
        desiredBench.add(u.instanceId);
        const pos = benchToWorld(u.benchIndex);
        const existing = meshes.get(u.instanceId);
        if (!existing || existing.star !== u.star) {
          if (existing) removeMeshById(u.instanceId);
          meshes.set(u.instanceId, createUnitMesh(u.instanceId, u.defId, u.star, 'home', pos));
        } else {
          existing.targetPos.copy(pos);
          existing.alive = true;
          existing.group.visible = true;
        }
      }
      for (const [id] of Array.from(meshes.entries())) {
        // Only clean up non-combat (bench) meshes that no longer exist on the bench
        if (!simUnits.has(id) && !desiredBench.has(id)) {
          removeMeshById(id);
        }
      }
    }

    function syncCombatInit(combatSnap: MatchCombatSnapshot) {
      for (const [, m] of meshes.entries()) unitsGroup.remove(m.group);
      meshes.clear();
      unitHitboxes.length = 0;
      simUnits.clear();
      nextEventIdx = 0;
      combatStartMs = performance.now();
      localFloaters = [];

      for (const cu of combatSnap.units) {
        simUnits.set(cu.instanceId, { ...cu });
        meshes.set(cu.instanceId, createUnitMesh(cu.instanceId, cu.defId, cu.star, cu.team, gridToWorld(cu.row, cu.col)));
      }
      syncCombatBenchMeshes();
    }

    function applyCombatEvent(ev: CombatEvent) {
      const actorMesh = meshes.get(ev.actorId);
      const targetMesh = ev.targetId ? meshes.get(ev.targetId) : undefined;
      const actorSim = simUnits.get(ev.actorId);
      const targetSim = ev.targetId ? simUnits.get(ev.targetId) : undefined;

      if (ev.type === 'move' && ev.row !== undefined && ev.col !== undefined && actorMesh && actorSim) {
        actorSim.row = ev.row;
        actorSim.col = ev.col;
        actorMesh.targetPos.copy(gridToWorld(ev.row, ev.col));
        if (performance.now() >= actorMesh.oneShotUntil) {
          playUnitAnim(actorMesh, 'Walk', { fade: 0.1 });
        }
      } else if (ev.type === 'attack' && actorMesh && targetMesh && targetSim) {
        const def = UNITS[actorMesh.defId as keyof typeof UNITS];
        const dir = new THREE.Vector3().subVectors(targetMesh.group.position, actorMesh.group.position).normalize();
        actorMesh.lungeOffset.copy(dir.multiplyScalar(def && def.stats.range >= 2 ? 0.12 : 0.34));
        actorMesh.lungeTime = 0.2;
        playUnitAnim(actorMesh, 'Attack', { once: true, fade: 0.06, timeScale: 1.25 });
        if (def && def.stats.range >= 2) {
          spawnProjectile(actorMesh.group.position, targetMesh.group.position, def.accentColor, 220);
        }
        if (actorSim) actorSim.mana = Math.min(actorSim.manaMax, actorSim.mana + 12);
        if (ev.value) {
          if (targetSim.shield > 0) targetSim.shield = Math.max(0, targetSim.shield - ev.value);
          targetSim.hp = Math.max(0, targetSim.hp - ev.value);
          targetSim.mana = Math.min(targetSim.manaMax, targetSim.mana + 6);
          localFloaters.push({
            id: `${Math.random()}`,
            world: targetMesh.group.position.clone().add(new THREE.Vector3(0, 1.5, 0)),
            text: `-${ev.value}`,
            color: '#f8fafc',
            born: performance.now(),
          });
        }
      } else if (ev.type === 'spell' && actorMesh) {
        const spellColor = ev.color || '#38bdf8';
        actorMesh.flashTime = 0.45;
        playUnitAnim(actorMesh, 'Cast', { once: true, fade: 0.08, timeScale: 1.1 });
        spawnShockwave(actorMesh.group.position, spellColor, 2.3, 460);
        if (targetMesh) {
          spawnProjectile(actorMesh.group.position, targetMesh.group.position, spellColor, 260);
          spawnShockwave(targetMesh.group.position, spellColor, 2.8, 520);
        }
        localFloaters.push({
          id: `${Math.random()}`,
          world: actorMesh.group.position.clone().add(new THREE.Vector3(0, 1.85, 0)),
          text: ev.label || '¡Hechizo!',
          color: spellColor,
          born: performance.now(),
        });
        if (actorSim) actorSim.mana = 0;
        if (targetSim && ev.value) targetSim.hp = Math.max(0, targetSim.hp - ev.value);
      } else if (ev.type === 'heal' && targetSim && targetMesh && ev.value) {
        targetSim.hp = Math.min(targetSim.maxHp, targetSim.hp + ev.value);
        spawnShockwave(targetMesh.group.position, '#34d399', 1.8, 420);
        localFloaters.push({
          id: `${Math.random()}`,
          world: targetMesh.group.position.clone().add(new THREE.Vector3(0, 1.6, 0)),
          text: `+${ev.value}`,
          color: '#34d399',
          born: performance.now(),
        });
      } else if (ev.type === 'shield' && targetSim && ev.value) {
        targetSim.shield += ev.value;
        if (targetMesh) spawnShockwave(targetMesh.group.position, '#fde047', 1.9, 440);
      } else if (ev.type === 'death' && actorMesh && actorSim) {
        actorSim.alive = false;
        actorMesh.alive = false;
        actorMesh.deathStartedAt = performance.now();
        playUnitAnim(actorMesh, 'Death', { once: true, fade: 0.08 });
      }
    }

    // === TRUE TFT DRAG-AND-DROP (MOUSE & TOUCH) + TAP-TO-PLACE + DRAG-DOWN-TO-SELL ===
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.15);
    const dragWorldPos = new THREE.Vector3();
    let draggingUnit: OwnedUnit | null = null;
    let dragStartX = 0;
    let dragStartY = 0;
    let isDraggingMoved = false;
    let dragHoverTile: any = null;
    let dragHoverPos: THREE.Vector3 | null = null;

    const getSellZoneY = () => window.innerHeight - 135;

    function updateRay(clientX: number, clientY: number) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
    }

    function pickTile(clientX: number, clientY: number) {
      updateRay(clientX, clientY);
      const hits = raycaster.intersectObjects(pickTargets, false);
      return hits.length > 0 ? hits[0].object.userData : null;
    }

    function pickAnyMeshId(clientX: number, clientY: number): string | null {
      updateRay(clientX, clientY);
      const uHits = raycaster.intersectObjects(unitHitboxes, false);
      if (uHits.length > 0) {
        const uid = uHits[0].object.userData?.unitId as string | undefined;
        if (uid && meshes.has(uid) && meshes.get(uid)!.group.visible) return uid;
      }
      return null;
    }

    function buildInspectInfoFromMeshId(uid: string): InspectedUnitInfo | null {
      const sim = simUnits.get(uid);
      if (sim && stateRef.current.phase === 'combat' && !stateRef.current.scouting) {
        return {
          instanceId: sim.instanceId,
          defId: sim.defId,
          star: sim.star,
          team: sim.team,
          location: 'combat',
          canSell: false,
          liveHp: sim.hp,
          liveMaxHp: sim.maxHp,
          liveShield: sim.shield,
          liveMana: sim.mana,
          liveManaMax: sim.manaMax,
          liveAttack: sim.attack,
          liveAttackSpeed: sim.attackSpeed,
          liveArmor: sim.armor,
          liveRange: sim.range,
        };
      }
      const owned =
        stateRef.current.benchUnits.find((u) => u.instanceId === uid) ||
        stateRef.current.boardUnits.find((u) => u.instanceId === uid);
      if (owned) {
        const canSell =
          !stateRef.current.scouting &&
          (owned.location === 'bench' || stateRef.current.phase === 'prep');
        return {
          instanceId: owned.instanceId,
          defId: owned.defId,
          star: owned.star,
          team: 'home',
          location: owned.location,
          canSell,
        };
      }
      return null;
    }

    function pickOwnedUnit(clientX: number, clientY: number): OwnedUnit | undefined {
      updateRay(clientX, clientY);
      // 1. Check invisible unit body hitboxes first (so grabbing wings/head/torso works!)
      const uHits = raycaster.intersectObjects(unitHitboxes, false);
      if (uHits.length > 0) {
        const uid = uHits[0].object.userData?.unitId;
        const found =
          stateRef.current.benchUnits.find((u) => u.instanceId === uid) ||
          (stateRef.current.phase === 'prep'
            ? stateRef.current.boardUnits.find((u) => u.instanceId === uid)
            : undefined);
        if (found) return found;
      }
      // 2. Fall back to tile underneath
      const tHits = raycaster.intersectObjects(pickTargets, false);
      return tHits.length > 0 ? findOwnedAtTile(tHits[0].object.userData) : undefined;
    }

    function findTileNearestPoint(pt: THREE.Vector3): any {
      let best: any = null;
      let bestDist = 0.95;
      for (const t of pickTargets) {
        const d = Math.hypot(t.position.x - pt.x, t.position.z - pt.z);
        if (d < bestDist) {
          bestDist = d;
          best = t.userData;
        }
      }
      return best;
    }

    function findOwnedAtTile(data: any): OwnedUnit | undefined {
      if (!data) return undefined;
      if (data.kind === 'bench') return stateRef.current.benchUnits.find((u) => u.benchIndex === data.benchIndex);
      if (data.kind === 'board' && data.row >= BOARD_ROWS_PER_PLAYER && stateRef.current.phase === 'prep') {
        return stateRef.current.boardUnits.find(
          (u) => u.row === data.row - BOARD_ROWS_PER_PLAYER && u.col === data.col
        );
      }
      return undefined;
    }

    function onPointerDown(e: PointerEvent) {
      const clickedMeshId = pickAnyMeshId(e.clientX, e.clientY);

      if (stateRef.current.scouting) {
        if (clickedMeshId) {
          callbacksRef.current.onInspectUnit?.(buildInspectInfoFromMeshId(clickedMeshId));
        } else {
          callbacksRef.current.onInspectUnit?.(null);
        }
        return;
      }

      const occupant = pickOwnedUnit(e.clientX, e.clientY);
      const data = pickTile(e.clientX, e.clientY);

      if (e.button === 2 && occupant && (occupant.location === 'bench' || stateRef.current.phase === 'prep')) {
        callbacksRef.current.onSellUnit(occupant.instanceId);
        callbacksRef.current.onSelectUnit(null);
        callbacksRef.current.onInspectUnit?.(null);
        return;
      }

      if (occupant && (stateRef.current.phase === 'prep' || occupant.location === 'bench')) {
        draggingUnit = occupant;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        isDraggingMoved = false;
        dragHoverTile = null;
        dragHoverPos = null;
        callbacksRef.current.onSelectUnit(occupant.instanceId);
        callbacksRef.current.onInspectUnit?.(buildInspectInfoFromMeshId(occupant.instanceId));
        return;
      }

      // Clicking any fighting combatant (ally or enemy) during battle opens its Inspector Card!
      if (clickedMeshId) {
        const info = buildInspectInfoFromMeshId(clickedMeshId);
        if (info) {
          callbacksRef.current.onInspectUnit?.(info);
          callbacksRef.current.onSelectUnit(null);
          return;
        }
      }

      // Tap-to-place if a unit was already selected (works bench->bench during combat too!)
      const selId = stateRef.current.selectedUnitId;
      if (selId && data) {
        if (data.kind === 'bench') {
          callbacksRef.current.onMoveUnit({ instanceId: selId, toLocation: 'bench', benchIndex: data.benchIndex });
        } else if (data.kind === 'board' && data.row >= BOARD_ROWS_PER_PLAYER && stateRef.current.phase === 'prep') {
          callbacksRef.current.onMoveUnit({
            instanceId: selId,
            toLocation: 'board',
            row: data.row - BOARD_ROWS_PER_PLAYER,
            col: data.col,
          });
        }
        callbacksRef.current.onSelectUnit(null);
        callbacksRef.current.onInspectUnit?.(null);
      } else {
        callbacksRef.current.onSelectUnit(null);
        callbacksRef.current.onInspectUnit?.(null);
      }
    }

    function onPointerMove(e: PointerEvent) {
      if (!draggingUnit) return;
      const dist = Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY);
      if (dist > 8) isDraggingMoved = true;
      if (isDraggingMoved) {
        const overSell = e.clientY >= getSellZoneY();
        callbacksRef.current.onDragSellState?.(draggingUnit, overSell);
        updateRay(e.clientX, e.clientY);
        if (raycaster.ray.intersectPlane(dragPlane, dragWorldPos)) {
          dragHoverPos = dragWorldPos.clone();
          dragHoverTile = overSell ? null : findTileNearestPoint(dragWorldPos);
        }
      }
    }

    function onPointerUp(e: PointerEvent) {
      if (!draggingUnit) return;
      const unit = draggingUnit;
      const moved = isDraggingMoved;
      const dropTile = dragHoverTile ?? pickTile(e.clientX, e.clientY);
      draggingUnit = null;
      isDraggingMoved = false;
      dragHoverTile = null;
      dragHoverPos = null;
      callbacksRef.current.onDragSellState?.(null, false);

      if (!moved) return; // keep selected for tap-to-place!

      if (e.clientY >= getSellZoneY()) {
        callbacksRef.current.onSellUnit(unit.instanceId);
        callbacksRef.current.onSelectUnit(null);
        callbacksRef.current.onInspectUnit?.(null);
        return;
      }

      if (dropTile) {
        if (dropTile.kind === 'bench') {
          callbacksRef.current.onMoveUnit({
            instanceId: unit.instanceId,
            toLocation: 'bench',
            benchIndex: dropTile.benchIndex,
          });
          callbacksRef.current.onSelectUnit(null);
        } else if (dropTile.kind === 'board' && dropTile.row >= BOARD_ROWS_PER_PLAYER && stateRef.current.phase === 'prep') {
          callbacksRef.current.onMoveUnit({
            instanceId: unit.instanceId,
            toLocation: 'board',
            row: dropTile.row - BOARD_ROWS_PER_PLAYER,
            col: dropTile.col,
          });
          callbacksRef.current.onSelectUnit(null);
        }
      }
    }

    const preventContext = (e: MouseEvent) => e.preventDefault();
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('contextmenu', preventContext);

    const onResize = () => {
      if (!container) return;
      renderer.setSize(container.clientWidth, container.clientHeight);
      updateCamera();
    };
    window.addEventListener('resize', onResize);

    // Animation loop
    let animId = 0;
    let lastFrameMs = performance.now();
    let lastOverlayPush = 0;
    const projVec = new THREE.Vector3();

    const animate = (now: number) => {
      animId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameMs) / 1000));
      lastFrameMs = now;
      const { phase: curPhase, combat: curCombat, selectedUnitId: selId } = stateRef.current;

      // Flickering medieval braziers & rising ember sparks
      for (let i = 0; i < fireLights.length; i++) {
        const flick = 2.0 + Math.sin(now * 0.011 + i * 2.1) * 0.35 + Math.cos(now * 0.019 + i) * 0.2;
        fireLights[i].intensity = flick;
        fireMeshes[i].scale.set(1, 0.9 + Math.sin(now * 0.015 + i) * 0.16, 1);
      }
      const ep = emberGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < emberCount; i++) {
        let ey = ep.getY(i) + emberSpeeds[i];
        if (ey > 4.2) {
          const [bx, bz] = brazierPos[i % brazierPos.length];
          ep.setXYZ(i, bx + (Math.random() - 0.5) * 0.65, 1.15, bz + (Math.random() - 0.5) * 0.65);
        } else {
          ep.setY(i, ey);
          ep.setX(i, ep.getX(i) + Math.sin(now * 0.002 + i) * 0.002);
        }
      }
      ep.needsUpdate = true;

      if (curPhase === 'combat' && curCombat && !stateRef.current.scouting) {
        const key = `${curCombat.homePlayerId}_${curCombat.awayPlayerId}_${curCombat.events.length}`;
        if (activeCombatKey !== key) {
          activeCombatKey = key;
          syncCombatInit(curCombat);
        }
        // Always sync bench during combat so newly bought/moved/sold bench units appear instantly!
        syncCombatBenchMeshes();
        const elapsed = now - combatStartMs;
        while (nextEventIdx < curCombat.events.length && curCombat.events[nextEventIdx].t <= elapsed) {
          applyCombatEvent(curCombat.events[nextEventIdx]);
          nextEventIdx++;
        }
      } else {
        if (activeCombatKey !== '') activeCombatKey = '';
        syncPrepMeshes();
      }

      for (const [k, tile] of boardTiles.entries()) {
        const [gr, gc] = k.split(',').map(Number);
        const mat = tile.material as THREE.MeshStandardMaterial;
        const isHovered =
          dragHoverTile?.kind === 'board' && dragHoverTile.row === gr && dragHoverTile.col === gc;
        if (isHovered && gr >= BOARD_ROWS_PER_PLAYER && curPhase === 'prep' && !stateRef.current.scouting) {
          mat.emissive.setHex(0xd99b26);
          mat.emissiveIntensity = 0.65;
        } else if (selId && gr >= BOARD_ROWS_PER_PLAYER && curPhase === 'prep' && !stateRef.current.scouting) {
          mat.emissive.setHex(0x8c6222);
          mat.emissiveIntensity = 0.28;
        } else {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
        }
      }

      for (const [bi, bTile] of benchTiles.entries()) {
        const mat = bTile.material as THREE.MeshStandardMaterial;
        if (dragHoverTile?.kind === 'bench' && dragHoverTile.benchIndex === bi) {
          mat.emissive.setHex(0xd99b26);
          mat.emissiveIntensity = 0.65;
        } else if (selId && !stateRef.current.scouting) {
          mat.emissive.setHex(0x8c6222);
          mat.emissiveIntensity = 0.22;
        } else {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 0;
        }
      }

      for (const [, m] of meshes.entries()) {
        if (m.mixer) m.mixer.update(dt);

        if (!m.alive) {
          const deadElapsed = m.deathStartedAt > 0 ? now - m.deathStartedAt : 1000;
          if (deadElapsed > 900) {
            m.group.scale.lerp(new THREE.Vector3(0.01, 0.01, 0.01), 0.14);
            if (m.group.scale.y < 0.05) m.group.visible = false;
          }
          continue;
        }
        const isBeingDragged = draggingUnit && isDraggingMoved && m.id === draggingUnit.instanceId && dragHoverPos;
        if (isBeingDragged && dragHoverPos) {
          m.group.position.lerp(new THREE.Vector3(dragHoverPos.x, 0.72, dragHoverPos.z), 0.45);
          if (m.mixer && m.currentAnim !== 'Walk') playUnitAnim(m, 'Walk', { fade: 0.12 });
        } else {
          const distToTarget = Math.hypot(m.targetPos.x - m.group.position.x, m.targetPos.z - m.group.position.z);
          m.group.position.lerp(m.targetPos, 0.16);
          if (m.lungeTime > 0) {
            m.lungeTime -= dt;
            m.group.position.addScaledVector(m.lungeOffset, Math.max(0, m.lungeTime / 0.2));
          }
          m.group.position.y = m.targetPos.y;

          if (m.mixer && now >= m.oneShotUntil) {
            if (distToTarget > 0.12) {
              playUnitAnim(m, 'Walk', { fade: 0.12 });
            } else {
              playUnitAnim(m, 'Idle', { fade: 0.18 });
            }
          }
        }

        const ringMat = m.ring.material as THREE.MeshBasicMaterial;
        if (m.id === selId) {
          ringMat.color.setHex(0xfde047);
          m.ring.scale.setScalar(1.18 + Math.sin(now * 0.008) * 0.08);
        } else if (m.flashTime > 0) {
          m.flashTime -= dt;
          ringMat.color.setHex(0xffffff);
          m.ring.scale.setScalar(1.4);
        } else {
          ringMat.color.setHex(m.team === 'away' ? 0xf87171 : m.star === 3 ? 0xfacc15 : m.star === 2 ? 0xe2e8f0 : 0x38bdf8);
          m.ring.scale.setScalar(1.0);
        }
      }

      // Update 3D Combat VFX (projectiles & spell shockwaves)
      for (let i = activeProjectiles.length - 1; i >= 0; i--) {
        const p = activeProjectiles[i];
        const t = (now - p.born) / p.dur;
        if (t >= 1) {
          vfxGroup.remove(p.mesh);
          (p.mesh.material as THREE.Material).dispose();
          activeProjectiles.splice(i, 1);
        } else {
          p.mesh.position.lerpVectors(p.from, p.to, t);
          p.mesh.position.y += Math.sin(t * Math.PI) * 0.42;
        }
      }
      for (let i = activeShockwaves.length - 1; i >= 0; i--) {
        const s = activeShockwaves[i];
        const t = (now - s.born) / s.dur;
        if (t >= 1) {
          vfxGroup.remove(s.mesh);
          (s.mesh.material as THREE.Material).dispose();
          activeShockwaves.splice(i, 1);
        } else {
          const sc = 0.6 + t * s.maxScale;
          s.mesh.scale.setScalar(sc);
          (s.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.85;
        }
      }

      renderer.render(scene, camera);

      if (now - lastOverlayPush > 48) {
        lastOverlayPush = now;
        const w = container.clientWidth;
        const h = container.clientHeight;
        const items: OverheadItem[] = [];
        for (const [, m] of meshes.entries()) {
          if (!m.alive || !m.group.visible) continue;
          const sim = simUnits.get(m.id);
          const isBench = curPhase === 'combat' && Boolean(curCombat) && !sim;
          projVec.copy(m.group.position).add(new THREE.Vector3(0, 1.48, 0)).project(camera);
          if (projVec.z > 1) continue;
          const def = UNITS[m.defId as keyof typeof UNITS];
          items.push({
            id: m.id,
            x: (projVec.x * 0.5 + 0.5) * w,
            y: (-projVec.y * 0.5 + 0.5) * h,
            hp: sim ? sim.hp : def.stats.hp,
            maxHp: sim ? sim.maxHp : def.stats.hp,
            shield: sim ? sim.shield : 0,
            mana: sim ? sim.mana : 0,
            manaMax: sim ? sim.manaMax : def.stats.manaMax,
            star: m.star,
            team: m.team,
            name: def.name,
            alive: m.alive,
            isBench,
          });
        }
        setOverheads(items);

        localFloaters = localFloaters.filter((f) => now - f.born < 950);
        setFloaters(
          localFloaters.map((f) => {
            const age = (now - f.born) / 950;
            projVec.copy(f.world).add(new THREE.Vector3(0, age * 0.9, 0)).project(camera);
            return {
              id: f.id,
              x: (projVec.x * 0.5 + 0.5) * w,
              y: (-projVec.y * 0.5 + 0.5) * h,
              text: f.text,
              color: f.color,
            };
          })
        );
      }
    };

    animId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('contextmenu', preventContext);
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, []);

  return (
    <div className="board-canvas-wrap" ref={mountRef}>
      <div className="overlay-bars">
        {overheads.map((it) => {
          const hpPct = Math.max(0, Math.min(100, (it.hp / Math.max(1, it.maxHp)) * 100));
          const manaPct = Math.max(0, Math.min(100, (it.mana / Math.max(1, it.manaMax)) * 100));
          return (
            <div key={it.id} className="unit-overhead" style={{ left: it.x, top: it.y }}>
              <span
                className="unit-stars"
                style={{ color: it.star === 3 ? '#facc15' : it.star === 2 ? '#e2e8f0' : '#94a3b8' }}
              >
                {'★'.repeat(it.star)}
              </span>
              {!it.isBench && (
                <>
                  <div className="overhead-hp">
                    <div
                      className="overhead-hp-fill"
                      style={{ width: `${hpPct}%`, background: it.team === 'away' ? '#ef4444' : '#22c55e' }}
                    />
                  </div>
                  {phase === 'combat' && (
                    <div className="overhead-mana">
                      <div className="overhead-mana-fill" style={{ width: `${manaPct}%` }} />
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
        {floaters.map((f) => (
          <div key={f.id} className="floating-text" style={{ left: f.x, top: f.y, color: f.color }}>
            {f.text}
          </div>
        ))}
      </div>
    </div>
  );
};
