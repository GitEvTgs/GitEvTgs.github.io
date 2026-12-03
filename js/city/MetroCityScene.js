import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createOptimizationManager } from '../optimization/OptimizationManager.js';

export function createMetroCity(canvas, callbacks = {}) {
  try {
      // ---------------------------------------------------------------------
      // Renderer, scene and camera
      // ---------------------------------------------------------------------
      // MSAA is important here: the city is viewed from a high angle and contains
      // many thin, high-contrast edges (windows, road markings and sidewalks).
      // The previous renderer disabled AA and started at only 70% resolution,
      // which caused strong moire/shimmer whenever the camera moved.
      const renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        powerPreference: 'high-performance',
        precision: 'highp'
      });
      // Keep native resolution in normal conditions. Adaptive scaling is now a
      // small safety margin rather than a permanent blurry low-resolution mode.
      const MIN_RENDER_SCALE = 0.86;
      const MAX_RENDER_SCALE = 1.0;
      let renderScale = 1.0;
      let adaptiveFrameTime = 1 / 30;
      let adaptiveAccumulator = 0;
      const basePixelRatio = Math.min(window.devicePixelRatio || 1, 1.35);
      function applyRenderScale() {
        renderer.setPixelRatio(basePixelRatio * renderScale);
        renderer.setSize(window.innerWidth, window.innerHeight, false);
      }
      function updateAdaptiveRenderScale(frameDelta) {
        if (Number.isFinite(frameDelta) && frameDelta > 0 && frameDelta < 0.25) {
          adaptiveFrameTime += (frameDelta - adaptiveFrameTime) * 0.08;
          adaptiveAccumulator += frameDelta;
        }
        if (adaptiveAccumulator < 0.85) return;
        adaptiveAccumulator = 0;
        let nextScale = renderScale;
        if (adaptiveFrameTime > (1 / 30) * 1.10) {
          nextScale = Math.max(MIN_RENDER_SCALE, renderScale - 0.04);
        } else if (adaptiveFrameTime < (1 / 30) * 0.82) {
          nextScale = Math.min(MAX_RENDER_SCALE, renderScale + 0.02);
        }
        if (Math.abs(nextScale - renderScale) >= 0.01) {
          renderScale = nextScale;
          applyRenderScale();
        }
      }
      applyRenderScale();
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      // Static city geometry does not need its shadow map rebuilt every frame.
      renderer.shadowMap.autoUpdate = false;
      renderer.shadowMap.needsUpdate = true;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;

      const scene = new THREE.Scene();
      const daySky = new THREE.Color(0x86b4d1);
      const nightSky = new THREE.Color(0x07101d);
      const duskSky = new THREE.Color(0xe18d70);
      scene.background = daySky.clone();
      scene.fog = new THREE.Fog(daySky.clone(), 470, 1120);

      // A tighter clipping range improves depth precision and reduces depth
      // instability on large, nearly parallel city surfaces.
      const camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.5, 1600);
      // A closer overview makes the individual buildings large enough to read
      // and gives Frustum Culling a real off-screen region to reject.
      const initialCameraPosition = new THREE.Vector3(280, 240, 300);
      camera.position.copy(initialCameraPosition);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(0, 22, 0);
      controls.enableDamping = true;
      controls.dampingFactor = 0.065;
      controls.enablePan = false;
      controls.enableZoom = false;
      controls.enableRotate = true;
      controls.maxPolarAngle = Math.PI * 0.485;
      controls.minPolarAngle = 0.12;
      controls.screenSpacePanning = false;
      controls.update();
      renderer.domElement.addEventListener('contextmenu', event => event.preventDefault());

      // ---------------------------------------------------------------------
      // Deterministic random helpers and shared materials
      // ---------------------------------------------------------------------
      let seed = 741903;
      function random() {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      }
      const rand = (min, max) => min + random() * (max - min);
      const choose = (items) => items[Math.floor(random() * items.length)];
      const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
      const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

      // Most city surfaces are matte. Lambert shading is cheaper than full PBR and is sufficient at this overview scale.
      const mat = (color) => new THREE.MeshLambertMaterial({ color });
      const materials = {
        terrain: mat(0x344b3d), grass: mat(0x42634b), grassDark: mat(0x294736),
        concrete: mat(0x727d83), sidewalk: mat(0x9a9da0), asphalt: mat(0x252d34, 0.96),
        stripe: mat(0xd7dedf, 0.75), yellow: mat(0xd9b65f, 0.75),
        curb: mat(0xb9babb), parkPath: mat(0xc0b9a3), water: new THREE.MeshStandardMaterial({ color: 0x4d9ba5, roughness: 0.16, metalness: 0.35 }),
        trunk: mat(0x594438), leavesA: mat(0x315f49), leavesB: mat(0x477953),
        lampPole: mat(0x333d47, 0.58, 0.72), lampMetal: mat(0x53616d, 0.48, 0.72),
        glass: new THREE.MeshStandardMaterial({ color: 0x172b3b, roughness: 0.2, metalness: 0.4 }),
        roof: mat(0x59636c, 0.82), hvac: mat(0x858d91, 0.78),
        buildingTrim: mat(0x68747b, 0.78),
        canopy: mat(0x334b59, 0.45, 0.25),
      };

      // Reusable tileable facade textures. UVs are scaled in world units
      // per building below, so floors/windows keep their proportions on tall towers.
      const facadeBases = [
        ['#667985', '#9bb0bb'], ['#77736c', '#b9b1a3'], ['#536b7a', '#91a9b6'],
        ['#88877f', '#c5c0b4'], ['#5f6870', '#a4adb2'], ['#786b63', '#b8a79a'],
        ['#5b7180', '#9db1bc'], ['#747d82', '#b4bdc0'], ['#897f73', '#c4b9a9']
      ];
      const facadeMaterials = [];
      const FACADE_TILE_METERS = 20;

      function makeCanvasTexture(canvas, colorSpace = THREE.NoColorSpace) {
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = colorSpace;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        // Anisotropic filtering is especially valuable for roads and facade
        // textures seen at a shallow angle.
        texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        texture.generateMipmaps = true;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.magFilter = THREE.LinearFilter;
        return texture;
      }

      function makeSurfaceMaps(baseColor, kind) {
        const size = 512;
        const albedoCanvas = document.createElement('canvas');
        albedoCanvas.width = size;
        albedoCanvas.height = size;
        const ctx = albedoCanvas.getContext('2d');
        ctx.fillStyle = baseColor;
        ctx.fillRect(0, 0, size, size);

        if (kind === 'concrete') {
          // Larger, softer concrete slab joints avoid a dense one-metre grid
          // that shimmered when the sidewalk was minified on screen.
          for (let x = 0; x <= size; x += 256) {
            ctx.fillStyle = 'rgba(29,35,38,.16)';
            ctx.fillRect(x - 1.5, 0, 3, size);
          }
          for (let y = 0; y <= size; y += 256) {
            ctx.fillStyle = 'rgba(29,35,38,.16)';
            ctx.fillRect(0, y - 1.5, size, 3);
          }
        }
        if (kind === 'asphalt') {
          ctx.strokeStyle = 'rgba(8,12,15,.20)';
          ctx.lineWidth = 1;
          for (let i = 0; i < 4; i++) {
            const x = rand(0, size), y = rand(0, size);
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + rand(-45, 45), y + rand(10, 70));
            ctx.stroke();
          }
        }

        // Keep the same number and order of PRNG calls so the procedural city
        // layout remains deterministic. Draw only a fraction of the tiny marks:
        // high-frequency noise was aliasing into visible bands during rotation.
        const speckleCount = kind === 'asphalt' ? 3400 : 12500;
        const speckleStride = kind === 'asphalt' ? 4 : (kind === 'grass' ? 5 : 6);
        for (let i = 0; i < speckleCount; i++) {
          const x = random() * size;
          const y = random() * size;
          const r = kind === 'asphalt' ? rand(0.8, 2.4) : rand(0.35, kind === 'grass' ? 2.6 : 1.8);
          const light = random() > 0.5;
          const alpha = kind === 'asphalt' ? rand(0.018, 0.055) : rand(0.018, 0.075);
          if (i % speckleStride === 0) {
            ctx.fillStyle = light ? `rgba(235,239,232,${alpha})` : `rgba(9,14,15,${alpha})`;
            ctx.fillRect(x, y, r, r);
          }
          // Consume the same value as the previous bump-map generator.
          rand(90, 178);
        }
        if (kind === 'grass') {
          for (let i = 0; i < 1500; i++) {
            const x = random() * size, y = random() * size;
            const strokeStyle = random() > 0.5 ? 'rgba(143,171,111,.15)' : 'rgba(13,35,22,.13)';
            const lineWidth = rand(0.5, 1.4);
            const endX = x + rand(-2, 2);
            const endY = y - rand(2, 7);
            if (i % 3 === 0) {
              ctx.strokeStyle = strokeStyle;
              ctx.lineWidth = lineWidth;
              ctx.beginPath();
              ctx.moveTo(x, y);
              ctx.lineTo(endX, endY);
              ctx.stroke();
            }
          }
        }
        return {
          map: makeCanvasTexture(albedoCanvas, THREE.SRGBColorSpace),
          bumpMap: null,
          roughnessMap: null
        };
      }

      const asphaltMaps = makeSurfaceMaps('#292f34', 'asphalt');
      // Road micro-bump aliases heavily when the city is viewed from far away.
      // Keep the rich albedo texture, but remove high-frequency bump/roughness maps.
      Object.assign(materials.asphalt, {
        map: asphaltMaps.map,
        bumpMap: null,
        roughnessMap: null,
        color: new THREE.Color(0xffffff),
        bumpScale: 0,
        roughness: 1,
        metalness: 0
      });
      const concreteMaps = makeSurfaceMaps('#92999b', 'concrete');
      Object.assign(materials.sidewalk, concreteMaps, { color: new THREE.Color(0xffffff), bumpScale: 0.075, roughness: 0.9 });
      const grassMaps = makeSurfaceMaps('#34553e', 'grass');
      Object.assign(materials.grassDark, grassMaps, { color: new THREE.Color(0xffffff), bumpScale: 0.08, roughness: 0.98 });
      const parkGrassMaps = makeSurfaceMaps('#416847', 'grass');
      Object.assign(materials.grass, parkGrassMaps, { color: new THREE.Color(0xffffff), bumpScale: 0.07, roughness: 0.98 });
      const roofMaps = makeSurfaceMaps('#626a6d', 'concrete');
      Object.assign(materials.roof, roofMaps, { color: new THREE.Color(0xffffff), bumpScale: 0.09, roughness: 0.94 });
      // A tiny shared palette preserves the original roof tint variety without
      // cloning a unique material for each building.
      const roofMaterials = [0x8a9397, 0x9aa0a0, 0x7d888d].map(color => {
        const roofMaterial = materials.roof.clone();
        roofMaterial.color.setHex(color);
        return roofMaterial;
      });

      for (let variant = 0; variant < facadeBases.length; variant++) {
        const size = 512;
        const albedoCanvas = document.createElement('canvas');
        const emissiveCanvas = document.createElement('canvas');
        for (const c of [albedoCanvas, emissiveCanvas]) {
          c.width = size;
          c.height = size;
        }
        const ctx = albedoCanvas.getContext('2d');
        const emissive = emissiveCanvas.getContext('2d');
        const [baseA, baseB] = facadeBases[variant];
        const gradient = ctx.createLinearGradient(0, 0, size, 0);
        gradient.addColorStop(0, baseB);
        gradient.addColorStop(0.5, baseA);
        gradient.addColorStop(1, baseB);
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, size, size);
        emissive.fillStyle = '#000000'; emissive.fillRect(0, 0, size, size);

        // Retain the 5x5 floor rhythm, but soften panel seams and window
        // highlights so the facade does not collapse into alternating stripes
        // when a tower is only a few pixels wide.
        const cols = 5;
        const rows = 5;
        const cell = size / cols;
        const isCurtainWall = variant === 0 || variant === 2 || variant === 6;
        const isMasonry = variant === 1 || variant === 5 || variant === 8;

        // Structural floor slabs, panel joints, concrete seams and bolts.
        for (let row = 0; row <= rows; row++) {
          const y = row * cell;
          ctx.fillStyle = 'rgba(17,26,33,.23)'; ctx.fillRect(0, y - 2, size, 4);
          ctx.fillStyle = 'rgba(235,240,238,.14)'; ctx.fillRect(0, y + 2, size, 1);
        }
        for (let col = 0; col <= cols; col++) {
          const x = col * cell;
          ctx.fillStyle = 'rgba(16,25,32,.20)'; ctx.fillRect(x - 1, 0, 2, size);
        }

        for (let row = 0; row < rows; row++) {
          for (let col = 0; col < cols; col++) {
            const x = col * cell;
            const y = row * cell;
            const winW = isCurtainWall ? cell * 0.82 : cell * 0.68;
            const winH = isCurtainWall ? cell * 0.76 : cell * 0.64;
            const wx = x + (cell - winW) * 0.5;
            const wy = y + (cell - winH) * 0.43;

            // Raised frame and deep window reveal.
            ctx.fillStyle = variant % 3 === 0 ? '#394750' : '#485155';
            ctx.fillRect(wx - 3, wy - 3, winW + 6, winH + 6);
            ctx.fillStyle = '#172b38'; ctx.fillRect(wx, wy, winW, winH);

            const glass = ctx.createLinearGradient(wx, wy, wx + winW, wy + winH);
            glass.addColorStop(0, variant % 2 ? '#78919d' : '#91aebb');
            glass.addColorStop(0.42, '#304d5d');
            glass.addColorStop(1, '#172b39');
            ctx.fillStyle = glass; ctx.fillRect(wx + 3, wy + 3, winW - 6, winH - 6);
            ctx.fillStyle = 'rgba(225,242,247,.25)';
            ctx.beginPath(); ctx.moveTo(wx + 5, wy + winH - 4); ctx.lineTo(wx + winW * 0.39, wy + 4);
            ctx.lineTo(wx + winW * 0.50, wy + 4); ctx.lineTo(wx + winW * 0.16, wy + winH - 4); ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,.10)'; ctx.fillRect(wx + winW * 0.68, wy + 3, 2, winH - 6);
            ctx.fillStyle = 'rgba(7,17,25,.55)'; ctx.fillRect(wx + winW * 0.48, wy + 3, 2, winH - 6);
            if (isCurtainWall) {
              ctx.fillStyle = 'rgba(22,34,42,.58)'; ctx.fillRect(wx - 1, wy + winH * 0.5, winW + 2, 2);
              ctx.fillStyle = 'rgba(235,242,242,.15)'; ctx.fillRect(wx + winW * 0.5, wy - 1, 1, winH + 2);
            } else {
              ctx.fillStyle = 'rgba(19,28,32,.58)'; ctx.fillRect(wx - 2, wy + winH + 3, winW + 4, 3);
              ctx.fillStyle = 'rgba(215,222,219,.38)'; ctx.fillRect(wx - 3, wy - 3, winW + 6, 2);
            }

            // Randomly occupied rooms become physically emissive at night.
            if (random() > 0.70) {
              const glow = choose(['#f5c77d', '#f2d7a2', '#c4d9df']);
              emissive.fillStyle = glow;
              emissive.fillRect(wx + 4, wy + 4, winW - 8, winH - 8);
            }

            // Window ledges / balcony details on masonry and residential styles.
            if (isMasonry && variant % 2 === 1) {
              ctx.fillStyle = 'rgba(225,220,205,.30)'; ctx.fillRect(wx - 5, wy + winH + 6, winW + 10, 3);
            }
          }
        }

        // Keep the original PRNG call sequence but reduce the number of visible
        // micro-pixels and grime streaks. Mipmaps can then average the facade
        // cleanly instead of producing moire on distant towers.
        for (let i = 0; i < 4600; i++) {
          const x = random() * size;
          const y = random() * size;
          const alpha = random() * 0.055;
          const light = random() > 0.5;
          const grainW = random() * 2.2 + 0.4;
          const grainH = random() * 2.2 + 0.4;
          if (i % 4 === 0) {
            ctx.fillStyle = light ? `rgba(255,255,255,${alpha})` : `rgba(10,15,18,${alpha})`;
            ctx.fillRect(x, y, grainW, grainH);
          }
          // The original bump texture consumed one additional random value.
          rand(104, 164);
        }
        for (let streak = 0; streak < 16; streak++) {
          const x = rand(0, size);
          const y = rand(0, size * 0.85);
          const length = rand(25, 105);
          const alpha = rand(0.015, 0.045);
          const width = rand(1, 4);
          if (streak % 3 === 0) {
            ctx.fillStyle = `rgba(20,25,26,${alpha})`;
            ctx.fillRect(x, y, width, length);
          }
        }

        const map = makeCanvasTexture(albedoCanvas, THREE.SRGBColorSpace);
        // Bump and roughness maps were generated for the original close-up
        // material, but sampling both across hundreds of facades is expensive.
        // The facade albedo already contains the window and panel detail.
        const emissiveMap = makeCanvasTexture(emissiveCanvas, THREE.SRGBColorSpace);
        facadeMaterials.push(new THREE.MeshLambertMaterial({
          color: 0xffffff,
          map,
          emissive: 0xffffff,
          emissiveMap,
          emissiveIntensity: 0.0
        }));
      }

      function createTiledBoxGeometry(width, height, depth, tileMeters) {
        const geometry = new THREE.BoxGeometry(width, height, depth);
        const uv = geometry.attributes.uv;
        // BoxGeometry has six four-vertex face groups: +/-X, +/-Y, +/-Z.
        // Scale each facade UV by actual world dimensions / facade tile size.
        for (let face = 0; face < 6; face++) {
          const repeatU = (face === 0 || face === 1) ? depth / tileMeters : width / tileMeters;
          const repeatV = (face === 2 || face === 3) ? depth / tileMeters : height / tileMeters;
          for (let vertex = face * 4; vertex < face * 4 + 4; vertex++) {
            uv.setXY(vertex, uv.getX(vertex) * repeatU, uv.getY(vertex) * repeatV);
          }
        }
        uv.needsUpdate = true;
        return geometry;
      }

      // ---------------------------------------------------------------------
      // Lighting: sun, sky fill and night lighting
      // ---------------------------------------------------------------------
      const hemisphere = new THREE.HemisphereLight(0xd8edff, 0x344638, 1.6);
      scene.add(hemisphere);
      const ambient = new THREE.AmbientLight(0xffffff, 0.42);
      scene.add(ambient);

      const sun = new THREE.DirectionalLight(0xffe7c2, 3.15);
      sun.position.set(-150, 260, 170);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.camera.left = -390;
      sun.shadow.camera.right = 390;
      sun.shadow.camera.top = 390;
      sun.shadow.camera.bottom = -390;
      sun.shadow.camera.near = 1;
      sun.shadow.camera.far = 1450;
      sun.shadow.bias = -0.00018;
      sun.shadow.normalBias = 0.025;
      sun.shadow.radius = 1;
      scene.add(sun);

      const sunDisc = new THREE.Mesh(new THREE.SphereGeometry(8, 18, 14), new THREE.MeshBasicMaterial({ color: 0xffe5b2 }));
      scene.add(sunDisc);

      // ---------------------------------------------------------------------
      // World constants and reusable geometry
      // ---------------------------------------------------------------------
      const GRID_COUNT = 9;
      const GRID_STEP = 64;
      const ROAD_WIDTH = 15;
      const CITY_HALF = GRID_COUNT * GRID_STEP / 2;
      const ROAD_COORDS = Array.from({ length: GRID_COUNT + 1 }, (_, i) => -CITY_HALF + i * GRID_STEP);
      const BLOCK_COORDS = Array.from({ length: GRID_COUNT }, (_, i) => -CITY_HALF + GRID_STEP / 2 + i * GRID_STEP);
      const WORLD_SIZE = GRID_COUNT * GRID_STEP + 64;
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(1040, 1040), materials.terrain);
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = -0.16;
      ground.receiveShadow = true;
      scene.add(ground);

      const boxGeo = new THREE.BoxGeometry(1, 1, 1);
      const treeTrunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 2.8, 7);
      const treeCrownGeo = new THREE.IcosahedronGeometry(1.6, 1);
      const broadTreeCrownGeo = new THREE.DodecahedronGeometry(1.72, 1);
      const smallTreeCrownGeo = new THREE.ConeGeometry(1.55, 3.3, 7);
      const wheelGeo = new THREE.CylinderGeometry(0.39, 0.39, 0.27, 12);
      wheelGeo.rotateZ(Math.PI / 2);
      const nightPoints = [];
      const streetLampTransforms = [];
      const lampBulbMaterial = new THREE.MeshLambertMaterial({ color: 0xffd99b, emissive: 0xffc875, emissiveIntensity: 0.05 });
      const vehicles = [];
      const trafficRoutes = [];
      const treeRecords = [];
      const buildingLods = [];
      const occlusionTargets = [];
      const occlusionProxies = [];
      const dynamicBatchGroups = [];
      let lightBakingEnabled = false;
      let animationFrameId = 0;
      let isDisposed = false;
      // Repeated street props are batched into instanced meshes after the map is built.
      const streetDetailTransforms = { bollards: [], bins: [], hydrants: [], hydrantCaps: [] };

      function addBox(parent, geometry, material, position, scale, options = {}) {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(position[0], position[1], position[2]);
        mesh.scale.set(scale[0], scale[1], scale[2]);
        mesh.castShadow = options.castShadow !== false;
        mesh.receiveShadow = options.receiveShadow ?? mesh.castShadow;
        if (options.rotationY) mesh.rotation.y = options.rotationY;
        if (options.name) mesh.name = options.name;
        parent.add(mesh);
        return mesh;
      }

      function addTiledBox(parent, material, position, dimensions, tileMeters, options = {}) {
        const geometry = createTiledBoxGeometry(dimensions[0], dimensions[1], dimensions[2], tileMeters);
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(position[0], position[1], position[2]);
        mesh.castShadow = options.castShadow !== false;
        mesh.receiveShadow = options.receiveShadow ?? mesh.castShadow;
        parent.add(mesh);
        return mesh;
      }

      function addTree(x, z, scale = 1, variant = 0) {
        const group = new THREE.Group();
        group.position.set(x, 0, z);
        group.scale.setScalar(scale);
        const trunk = new THREE.Mesh(treeTrunkGeo, materials.trunk);
        trunk.position.y = 1.35;
        trunk.castShadow = false;
        trunk.receiveShadow = false;
        group.add(trunk);
        const crownMat = variant % 2 ? materials.leavesA : materials.leavesB;
        const crownGeometry = variant % 3 === 0 ? smallTreeCrownGeo : (variant % 3 === 1 ? treeCrownGeo : broadTreeCrownGeo);
        const crown = new THREE.Mesh(crownGeometry, crownMat);
        crown.position.y = variant % 3 === 0 ? 3.7 : 3.5;
        crown.scale.set(1, variant % 3 === 0 ? 1 : 0.92, 1);
        crown.castShadow = false;
        crown.receiveShadow = false;
        group.add(crown);
        group.userData.treeRoot = true;
        treeRecords.push({ x, z, scale, variant, group });
        scene.add(group);
        return group;
      }

      const benchWoodMaterial = mat(0x725b43, 0.86);
      const benchMetalMaterial = mat(0x3c474b, 0.68, 0.4);
      function addBench(x, z, rotation = 0) {
        const group = new THREE.Group();
        group.position.set(x, 0, z);
        group.rotation.y = rotation;
        const wood = benchWoodMaterial;
        const metal = benchMetalMaterial;
        const seat = new THREE.Mesh(boxGeo, wood);
        seat.scale.set(2.25, 0.16, 0.62);
        seat.position.y = 0.78;
        group.add(seat);
        const back = new THREE.Mesh(boxGeo, wood);
        back.scale.set(2.25, 0.78, 0.14);
        back.position.set(0, 1.18, -0.25);
        group.add(back);
        for (const side of [-1, 1]) {
          const leg = new THREE.Mesh(boxGeo, metal);
          leg.scale.set(0.13, 0.72, 0.48);
          leg.position.set(side * 0.82, 0.4, 0);
          group.add(leg);
          const backSupport = new THREE.Mesh(boxGeo, metal);
          backSupport.scale.set(0.12, 1.08, 0.12);
          backSupport.position.set(side * 0.82, 0.92, -0.24);
          group.add(backSupport);
        }
        group.traverse(object => { if (object.isMesh) { object.castShadow = false; object.receiveShadow = false; } });
        scene.add(group);
        return group;
      }

      function pushStreetDetail(kind, x, z, rotation = 0, scale = 1) {
        streetDetailTransforms[kind].push({ x, z, rotation, scale });
      }

      // ---------------------------------------------------------------------
      // Roads, sidewalks, lane markings and crosswalks
      // The complete road network is one watertight surface mesh. Individual
      // asphalt slabs previously met/intersected at junctions and their tiny
      // depth differences could shimmer at distance. A single mesh, continuous
      // world-space UVs and perimeter-only side walls remove that condition.
      // ---------------------------------------------------------------------
      const roadTopY = 0.072;
      const roadBottomY = -0.16;
      // Markings sit just above the asphalt (not 7-9 cm above it) and have
      // enough world-space width to remain stable at the overview camera angle.
      const roadMarkY = roadTopY + 0.016;
      const roadMarkHeight = 0.018;
      const roadHalf = WORLD_SIZE / 2;
      const whiteMarkTransforms = [];
      const yellowMarkTransforms = [];
      const pushMark = (target, position, scale) => target.push({ position, scale });

      function createUnifiedRoadGeometry() {
        const halfWidth = ROAD_WIDTH / 2;
        const xBreaks = [-roadHalf, ...ROAD_COORDS.flatMap(x => [x - halfWidth, x + halfWidth]), roadHalf]
          .sort((a, b) => a - b);
        const zBreaks = [-roadHalf, ...ROAD_COORDS.flatMap(z => [z - halfWidth, z + halfWidth]), roadHalf]
          .sort((a, b) => a - b);
        const unique = values => values.filter((v, i) => i === 0 || Math.abs(v - values[i - 1]) > 1e-6);
        const xs = unique(xBreaks);
        const zs = unique(zBreaks);
        const columns = xs.length - 1;
        const rows = zs.length - 1;
        const occupied = Array.from({ length: rows }, () => Array(columns).fill(false));

        for (let iz = 0; iz < rows; iz++) {
          const zMid = (zs[iz] + zs[iz + 1]) * 0.5;
          for (let ix = 0; ix < columns; ix++) {
            const xMid = (xs[ix] + xs[ix + 1]) * 0.5;
            const onVerticalRoad = ROAD_COORDS.some(x => Math.abs(xMid - x) < halfWidth);
            const onHorizontalRoad = ROAD_COORDS.some(z => Math.abs(zMid - z) < halfWidth);
            occupied[iz][ix] = onVerticalRoad || onHorizontalRoad;
          }
        }

        const positions = [];
        const uvs = [];
        const indices = [];
        const tileMeters = 24;
        function addQuad(a, b, c, d, uvA, uvB, uvC, uvD) {
          const base = positions.length / 3;
          positions.push(...a, ...b, ...c, ...d);
          uvs.push(...uvA, ...uvB, ...uvC, ...uvD);
          indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }

        for (let iz = 0; iz < rows; iz++) {
          for (let ix = 0; ix < columns; ix++) {
            if (!occupied[iz][ix]) continue;
            const x0 = xs[ix], x1 = xs[ix + 1];
            const z0 = zs[iz], z1 = zs[iz + 1];

            // Top face; all UVs are derived from absolute world coordinates,
            // so texture scale and pattern remain continuous across junctions.
            addQuad(
              [x0, roadTopY, z0], [x0, roadTopY, z1],
              [x1, roadTopY, z1], [x1, roadTopY, z0],
              [x0 / tileMeters, z0 / tileMeters], [x0 / tileMeters, z1 / tileMeters],
              [x1 / tileMeters, z1 / tileMeters], [x1 / tileMeters, z0 / tileMeters]
            );

            // Add side walls only on the outside edge of the road union.
            // Internal cell boundaries have no extra geometry and cannot fight.
            const hasNorth = iz > 0 && occupied[iz - 1][ix];
            const hasSouth = iz < rows - 1 && occupied[iz + 1][ix];
            const hasWest = ix > 0 && occupied[iz][ix - 1];
            const hasEast = ix < columns - 1 && occupied[iz][ix + 1];
            const vTop = roadTopY / tileMeters;
            const vBottom = roadBottomY / tileMeters;

            if (!hasWest) addQuad(
              [x0, roadBottomY, z0], [x0, roadBottomY, z1], [x0, roadTopY, z1], [x0, roadTopY, z0],
              [z0 / tileMeters, vBottom], [z1 / tileMeters, vBottom], [z1 / tileMeters, vTop], [z0 / tileMeters, vTop]
            );
            if (!hasEast) addQuad(
              [x1, roadBottomY, z1], [x1, roadBottomY, z0], [x1, roadTopY, z0], [x1, roadTopY, z1],
              [z1 / tileMeters, vBottom], [z0 / tileMeters, vBottom], [z0 / tileMeters, vTop], [z1 / tileMeters, vTop]
            );
            if (!hasNorth) addQuad(
              [x1, roadBottomY, z0], [x0, roadBottomY, z0], [x0, roadTopY, z0], [x1, roadTopY, z0],
              [x1 / tileMeters, vBottom], [x0 / tileMeters, vBottom], [x0 / tileMeters, vTop], [x1 / tileMeters, vTop]
            );
            if (!hasSouth) addQuad(
              [x0, roadBottomY, z1], [x1, roadBottomY, z1], [x1, roadTopY, z1], [x0, roadTopY, z1],
              [x0 / tileMeters, vBottom], [x1 / tileMeters, vBottom], [x1 / tileMeters, vTop], [x0 / tileMeters, vTop]
            );
          }
        }

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geometry.setIndex(indices);
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();
        return geometry;
      }

      const roadNetwork = new THREE.Mesh(createUnifiedRoadGeometry(), materials.asphalt);
      roadNetwork.name = 'UnifiedRoadNetwork';
      roadNetwork.castShadow = false;
      roadNetwork.receiveShadow = false;
      scene.add(roadNetwork);

      // Lane markings are visibly separated from the asphalt depth plane.
      // This avoids near-coplanar depth-buffer competition on distant pixels.
      function pushJunctionSegmentedCenterLine(axis, fixed, offset) {
        let cursor = -roadHalf;
        for (const junction of ROAD_COORDS) {
          const end = junction - 12.0;
          if (end - cursor > 0.4) {
            const length = end - cursor;
            if (axis === 'z') pushMark(yellowMarkTransforms, [fixed + offset, roadMarkY, (cursor + end) / 2], [0.20, roadMarkHeight, length]);
            else pushMark(yellowMarkTransforms, [(cursor + end) / 2, roadMarkY, fixed + offset], [length, roadMarkHeight, 0.20]);
          }
          cursor = junction + 12.0;
        }
        if (roadHalf - cursor > 0.4) {
          const length = roadHalf - cursor;
          if (axis === 'z') pushMark(yellowMarkTransforms, [fixed + offset, roadMarkY, (cursor + roadHalf) / 2], [0.20, roadMarkHeight, length]);
          else pushMark(yellowMarkTransforms, [(cursor + roadHalf) / 2, roadMarkY, fixed + offset], [length, roadMarkHeight, 0.20]);
        }
      }
      for (const r of ROAD_COORDS) {
        for (const dx of [-0.38, 0.38]) pushJunctionSegmentedCenterLine('z', r, dx);
        for (const dz of [-0.38, 0.38]) pushJunctionSegmentedCenterLine('x', r, dz);
        for (let z = -CITY_HALF - 24; z < CITY_HALF + 24; z += 10) {
          if (ROAD_COORDS.some(j => Math.abs(z - j) < 12.5)) continue;
          for (const dx of [-3.55, 3.55]) pushMark(whiteMarkTransforms, [r + dx, roadMarkY, z], [0.20, roadMarkHeight, 4.2]);
        }
        for (let x = -CITY_HALF - 24; x < CITY_HALF + 24; x += 10) {
          if (ROAD_COORDS.some(j => Math.abs(x - j) < 12.5)) continue;
          for (const dz of [-3.55, 3.55]) pushMark(whiteMarkTransforms, [x, roadMarkY, r + dz], [4.2, roadMarkHeight, 0.20]);
        }
      }

      for (const x of ROAD_COORDS) {
        for (const z of ROAD_COORDS) {
          for (const side of [-1, 1]) {
            const crossZ = z + side * 8.25;
            const crossX = x + side * 8.25;
            for (let i = -3; i <= 3; i++) {
              pushMark(whiteMarkTransforms, [x + i * 1.35, roadMarkY, crossZ], [0.88, roadMarkHeight, 5.9]);
              pushMark(whiteMarkTransforms, [crossX, roadMarkY, z + i * 1.35], [5.9, roadMarkHeight, 0.88]);
            }
          }
        }
      }

      function addMarkInstances(items, material) {
        if (!items.length) return;
        const instances = new THREE.InstancedMesh(boxGeo, material, items.length);
        const transform = new THREE.Object3D();
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          transform.position.set(item.position[0], item.position[1], item.position[2]);
          transform.scale.set(item.scale[0], item.scale[1], item.scale[2]);
          transform.updateMatrix();
          instances.setMatrixAt(i, transform.matrix);
        }
        instances.instanceMatrix.needsUpdate = true;
        instances.castShadow = false;
        instances.receiveShadow = false;
        scene.add(instances);
      }
      addMarkInstances(whiteMarkTransforms, materials.stripe);
      addMarkInstances(yellowMarkTransforms, materials.yellow);

      // ---------------------------------------------------------------------
      // Street furniture and lighting
      // ---------------------------------------------------------------------
      function addStreetLamp(x, z, rotation = 0, withLight = false) {
        // Save transforms only. Hundreds of separate lamp meshes caused a
        // large draw-call count and unique bulb materials in the old scene.
        streetLampTransforms.push({ x, z, rotation });
        // A small number of local lights preserve night-time accents without
        // compiling dozens of point-light contributions into every shader.
        if (withLight && nightPoints.length < 4) {
          const light = new THREE.PointLight(0xffc982, 0, 34, 2);
          light.position.set(x + Math.cos(rotation) * 1.1, 7.1, z - Math.sin(rotation) * 1.1);
          scene.add(light);
          nightPoints.push(light);
        }
      }

      function buildStreetLampInstances() {
        if (!streetLampTransforms.length) return;
        const root = new THREE.Object3D();
        const part = new THREE.Object3D();
        root.add(part);

        const parts = [
          { name: 'Lamp Poles', geometry: new THREE.CylinderGeometry(0.13, 0.18, 8.2, 8), material: materials.lampPole, position: [0, 4.1, 0], scale: [1, 1, 1] },
          { name: 'Lamp Arms', geometry: new THREE.BoxGeometry(1.45, 0.13, 0.16), material: materials.lampMetal, position: [0.58, 8.0, 0], scale: [1, 1, 1] },
          { name: 'Lamp Shades', geometry: new THREE.BoxGeometry(0.8, 0.22, 0.42), material: materials.lampPole, position: [1.12, 7.85, 0], scale: [1, 1, 1] },
          { name: 'Lamp Bulbs', geometry: new THREE.SphereGeometry(0.18, 10, 8), material: lampBulbMaterial, position: [1.1, 7.69, 0], scale: [1, 1, 1] }
        ];

        for (const definition of parts) {
          const instances = new THREE.InstancedMesh(definition.geometry, definition.material, streetLampTransforms.length);
          instances.name = `Street Lamps | ${definition.name}`;
          instances.castShadow = false;
          instances.receiveShadow = false;
          for (let i = 0; i < streetLampTransforms.length; i++) {
            const transform = streetLampTransforms[i];
            root.position.set(transform.x, 0, transform.z);
            root.rotation.set(0, transform.rotation, 0);
            part.position.set(...definition.position);
            part.scale.set(...definition.scale);
            root.updateMatrixWorld(true);
            instances.setMatrixAt(i, part.matrixWorld);
          }
          instances.instanceMatrix.needsUpdate = true;
          instances.computeBoundingSphere();
          scene.add(instances);
        }
      }

      for (let i = 0; i < ROAD_COORDS.length; i++) {
        for (let j = 0; j < ROAD_COORDS.length - 1; j++) {
          if ((i + j) % 2 !== 0) continue;
          const mid = (ROAD_COORDS[j] + ROAD_COORDS[j + 1]) / 2;
          addStreetLamp(ROAD_COORDS[i] - 8.6, mid, Math.PI / 2, (i + j) % 3 === 0);
          addStreetLamp(ROAD_COORDS[i] + 8.6, mid, -Math.PI / 2, (i + j) % 3 === 1);
          addStreetLamp(mid, ROAD_COORDS[i] - 8.6, 0, (i + j) % 4 === 0);
          addStreetLamp(mid, ROAD_COORDS[i] + 8.6, Math.PI, (i + j) % 4 === 1);
        }
      }

      // ---------------------------------------------------------------------
      // Buildings: textured facades, roof equipment and district variation
      // ---------------------------------------------------------------------
      // Merge the compatible pieces of one building by material and shadow flags.
      // This is a preparation step, not the optional cross-object Batching lesson:
      // it preserves one independent LOD/occlusion object per building.
      function mergeBuildingPieces(root) {
        root.updateMatrixWorld(true);
        const groups = new Map();
        root.traverse(object => {
          if (!object.isMesh || object.isInstancedMesh || object.isSkinnedMesh || Array.isArray(object.material)) return;
          const material = object.material;
          if (!material?.uuid || !object.geometry?.attributes?.position) return;
          const attributeKey = Object.keys(object.geometry.attributes).sort().map(key => {
            const attribute = object.geometry.attributes[key];
            return `${key}:${attribute.itemSize}:${attribute.normalized ? 1 : 0}`;
          }).join('|');
          const key = `${material.uuid}|${attributeKey}|${object.castShadow ? 1 : 0}|${object.receiveShadow ? 1 : 0}`;
          if (!groups.has(key)) groups.set(key, {
            material,
            castShadow: object.castShadow,
            receiveShadow: object.receiveShadow,
            meshes: []
          });
          groups.get(key).meshes.push(object);
        });

        for (const entry of groups.values()) {
          if (entry.meshes.length < 2) continue;
          const geometries = [];
          for (const mesh of entry.meshes) {
            mesh.updateMatrix();
            let geometry = mesh.geometry.clone();
            if (geometry.index) {
              const nonIndexed = geometry.toNonIndexed();
              if (nonIndexed !== geometry) geometry.dispose();
              geometry = nonIndexed;
            }
            geometry.clearGroups();
            geometry.applyMatrix4(mesh.matrix);
            geometries.push(geometry);
          }
          const merged = mergeGeometries(geometries, false);
          for (const geometry of geometries) geometry.dispose();
          if (!merged) continue;
          merged.computeBoundingSphere();
          const combined = new THREE.Mesh(merged, entry.material);
          combined.name = 'Merged Building Parts';
          combined.castShadow = entry.castShadow;
          combined.receiveShadow = entry.receiveShadow;
          for (const mesh of entry.meshes) root.remove(mesh);
          root.add(combined);
        }
      }

      function addBuilding(x, z, width, depth, height, district, variant = 0) {
        const group = new THREE.Group();
        const facadeIndex = Math.floor(random() * facadeMaterials.length);
        const facade = facadeMaterials[facadeIndex];
        const roofMaterial = district === 'industrial' ? materials.roof : choose(roofMaterials);

        // One facade material for the complete shell. The previous material
        // array assigned six material groups to BoxGeometry and generated six
        // draw calls per building even though most faces shared one material.
        const geometry = createTiledBoxGeometry(width, height, depth, FACADE_TILE_METERS);
        const building = new THREE.Mesh(geometry, facade);
        building.position.y = height / 2 + 0.34;
        building.castShadow = true;
        // Building bodies still cast onto the ground, but do not sample the
        // scene shadow map themselves. This avoids a large per-fragment cost.
        building.receiveShadow = false;
        group.add(building);

        // A thin roof plate keeps the roof material without splitting the
        // building shell into six material groups.
        const roofPlate = new THREE.Mesh(
          createTiledBoxGeometry(width + 0.18, 0.16, depth + 0.18, FACADE_TILE_METERS),
          roofMaterial
        );
        roofPlate.position.y = height + 0.43;
        roofPlate.castShadow = false;
        roofPlate.receiveShadow = false;
        group.add(roofPlate);

        // Base trim + parapet share one material and one merged geometry.
        // This keeps their silhouette but reduces two mesh submissions to one.
        const baseGeometry = new THREE.BoxGeometry(width + 0.55, 0.65, depth + 0.55);
        baseGeometry.translate(0, 0.66, 0);
        const parapetGeometry = new THREE.BoxGeometry(width + 0.28, 0.36, depth + 0.28);
        parapetGeometry.translate(0, height + 0.56, 0);
        const baseFlat = baseGeometry.toNonIndexed();
        const parapetFlat = parapetGeometry.toNonIndexed();
        baseFlat.clearGroups();
        parapetFlat.clearGroups();
        const trimGeometry = mergeGeometries([baseFlat, parapetFlat], false);
        baseGeometry.dispose();
        parapetGeometry.dispose();
        if (baseFlat !== baseGeometry) baseFlat.dispose();
        if (parapetFlat !== parapetGeometry) parapetFlat.dispose();
        if (trimGeometry) {
          const trim = new THREE.Mesh(trimGeometry, materials.buildingTrim);
          trim.castShadow = false;
          trim.receiveShadow = false;
          group.add(trim);
        }

        if (height > 28 && district !== 'industrial') {
          const capW = width * rand(0.22, 0.52);
          const capD = depth * rand(0.22, 0.52);
          const capH = rand(2.2, 5.5);
          addBox(group, boxGeo, materials.roof,
            [rand(-width * .16, width * .16), height + 0.36 + capH / 2, rand(-depth * .16, depth * .16)],
            [capW, capH, capD], { castShadow: false, receiveShadow: false });
          if (height > 48 && random() > 0.45) {
            const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.07, rand(5, 11), 6), materials.lampMetal);
            antenna.position.set(0, height + capH + 4.2, 0);
            antenna.castShadow = false;
            antenna.receiveShadow = false;
            group.add(antenna);
          }
        } else {
          const equipmentCount = district === 'industrial' ? 4 : (random() > 0.35 ? 3 : 2);
          for (let k = 0; k < equipmentCount; k++) {
            const hvac = new THREE.Mesh(boxGeo, materials.hvac);
            hvac.scale.set(rand(1.0, 2.0), rand(0.65, 1.25), rand(1.0, 1.9));
            hvac.position.set(rand(-width * .28, width * .28), height + 0.78, rand(-depth * .28, depth * .28));
            hvac.castShadow = false;
            hvac.receiveShadow = false;
            group.add(hvac);
            if (k === 0 && district === 'industrial') {
              const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, rand(2.0, 4.2), 9), materials.lampMetal);
              vent.position.set(hvac.position.x + 0.55, height + 1.7, hvac.position.z - 0.35);
              vent.castShadow = false;
              vent.receiveShadow = false;
              group.add(vent);
            }
          }
        }

        if (district !== 'industrial' && random() > 0.55) {
          const canopy = new THREE.Mesh(boxGeo, materials.canopy);
          canopy.scale.set(width * 0.5, 0.34, 1.2);
          canopy.position.set(0, 3.0, depth / 2 + 0.48);
          canopy.castShadow = false;
          canopy.receiveShadow = false;
          group.add(canopy);
          const door = new THREE.Mesh(boxGeo, materials.glass);
          door.scale.set(width * 0.17, 2.25, 0.12);
          door.position.set(0, 1.78, depth / 2 + 0.12);
          door.castShadow = false;
          door.receiveShadow = false;
          group.add(door);
        }

        mergeBuildingPieces(group);

        // High and low representations are switched explicitly by LOD.js.
        // A plain Group avoids renderer-owned THREE.LOD updates racing the
        // lesson controls and briefly hiding both representations.
        const lod = new THREE.Group();
        lod.name = 'City Building LOD';
        lod.userData.isBuildingLOD = true;
        group.position.set(0, 0, 0);
        group.name = 'Building | High Detail';
        lod.add(group);

        const lowGroup = new THREE.Group();
        const lowBody = new THREE.Mesh(
          createTiledBoxGeometry(width, height, depth, FACADE_TILE_METERS),
          facade
        );
        lowBody.position.y = height / 2 + 0.34;
        lowBody.castShadow = true;
        lowBody.receiveShadow = false;
        lowGroup.add(lowBody);

        const lowRoof = new THREE.Mesh(
          createTiledBoxGeometry(width + 0.25, 0.34, depth + 0.25, FACADE_TILE_METERS),
          materials.roof
        );
        lowRoof.position.y = height + 0.52;
        lowRoof.castShadow = false;
        lowRoof.receiveShadow = false;
        lowGroup.add(lowRoof);
        lowGroup.name = 'Building | Low Detail';
        lowGroup.visible = false;
        lod.add(lowGroup);
        lod.position.set(x, 0, z);
        lod.userData.optimizationLOD = {
          high: group,
          low: lowGroup,
          threshold: 560,
          hysteresis: 18
        };
        scene.add(lod);
        buildingLods.push(lod);

        const radius = Math.max(width, depth) * 0.72 + height * 0.18;
        occlusionTargets.push({ object: lod, x, z, width, depth, height, radius });
        const proxy = new THREE.Mesh(
          new THREE.BoxGeometry(width, height + 0.9, depth),
          new THREE.MeshBasicMaterial({ color: 0xffffff })
        );
        proxy.position.set(x, (height + 0.9) / 2 + 0.12, z);
        proxy.userData.occlusionOwner = lod;
        proxy.userData.occlusionBounds = {
          minX: x - width / 2, maxX: x + width / 2,
          minY: 0.12, maxY: height + 1.02,
          minZ: z - depth / 2, maxZ: z + depth / 2
        };
        proxy.updateMatrixWorld(true);
        occlusionProxies.push(proxy);
        return lod;
      }

      function addBlockBase(cx, cz) {
        addTiledBox(scene, materials.grassDark, [cx, 0.13, cz], [49, 0.24, 49], 9, { castShadow: false });
        // Concrete sidewalk bands around the inside of each block.
        addTiledBox(scene, materials.sidewalk, [cx, 0.29, cz - 22.7], [49, 0.22, 3.6], 4, { castShadow: false });
        addTiledBox(scene, materials.sidewalk, [cx, 0.29, cz + 22.7], [49, 0.22, 3.6], 4, { castShadow: false });
        // The north/south sidewalk strips already cover the four corners.
        // Shorten the east/west strips so their top faces meet the corner
        // strips edge-to-edge instead of overlapping coplanarly (Z-fighting).
        const sideWalkRun = 49 - 2 * 3.6;
        addTiledBox(scene, materials.sidewalk, [cx - 22.7, 0.29, cz], [3.6, 0.22, sideWalkRun], 4, { castShadow: false });
        addTiledBox(scene, materials.sidewalk, [cx + 22.7, 0.29, cz], [3.6, 0.22, sideWalkRun], 4, { castShadow: false });
      }

      function addPark(cx, cz) {
        addTiledBox(scene, materials.grass, [cx, 0.31, cz], [35.5, 0.2, 35.5], 8, { castShadow: false });
        // Cross-shaped walking paths.
        addBox(scene, boxGeo, materials.parkPath, [cx, 0.43, cz], [3.5, 0.12, 34], { castShadow: false });
        addBox(scene, boxGeo, materials.parkPath, [cx, 0.44, cz], [34, 0.12, 3.5], { castShadow: false });
        const pool = new THREE.Mesh(new THREE.CylinderGeometry(5.3, 5.3, 0.75, 32), materials.concrete);
        pool.position.set(cx, 0.83, cz); pool.castShadow = true; scene.add(pool);
        const water = new THREE.Mesh(new THREE.CylinderGeometry(4.65, 4.65, 0.12, 32), materials.water);
        water.position.set(cx, 1.25, cz); scene.add(water);
        const fountainCore = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.9, 3.1, 12), mat(0xaaa99b, 0.42, 0.28));
        fountainCore.position.set(cx, 2.78, cz); fountainCore.castShadow = true; scene.add(fountainCore);
        const fountainTop = new THREE.Mesh(new THREE.SphereGeometry(0.72, 14, 10), materials.water);
        fountainTop.position.set(cx, 4.35, cz); scene.add(fountainTop);
        for (const dx of [-12, 12]) for (const dz of [-12, 12]) addTree(cx + dx, cz + dz, rand(0.9, 1.15), Math.floor(random() * 3));
        for (let i = 0; i < 12; i++) {
          const angle = i / 12 * Math.PI * 2;
          const radius = i % 2 ? 16.8 : 14.8;
          addTree(cx + Math.cos(angle) * radius, cz + Math.sin(angle) * radius, rand(0.72, 1.02), i);
        }
        for (const [dx, dz] of [[-7,0],[7,0],[0,-7],[0,7]]) addStreetLamp(cx + dx, cz + dz, 0, true);
        for (const [dx, dz, rot] of [[-8,-8,0],[8,-8,Math.PI],[8,8,Math.PI],[ -8,8,0]]) addBench(cx + dx, cz + dz, rot);
      }

      function addPlaza(cx, cz) {
        addBox(scene, boxGeo, materials.concrete, [cx, 0.31, cz], [35.5, 0.22, 35.5], { castShadow: false });
        addBox(scene, boxGeo, materials.parkPath, [cx, 0.45, cz], [2.4, 0.08, 32], { castShadow: false });
        // Raise the crossing path slightly so the two coplanar top faces do
        // not compete in the depth buffer at the centre of the plaza.
        addBox(scene, boxGeo, materials.parkPath, [cx, 0.461, cz], [32, 0.08, 2.4], { castShadow: false });
        const plinth = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 4.2, 1.4, 8), mat(0x777e82, 0.48, 0.2));
        plinth.position.set(cx, 1.2, cz); plinth.castShadow = true; scene.add(plinth);
        const monument = new THREE.Mesh(new THREE.ConeGeometry(1.5, 8, 6), mat(0x9caaad, 0.35, 0.45));
        monument.position.set(cx, 5.7, cz); monument.castShadow = true; scene.add(monument);
        for (let i = 0; i < 12; i++) {
          const a = i * Math.PI / 6;
          addTree(cx + Math.cos(a) * 15.5, cz + Math.sin(a) * 15.5, rand(0.68, 0.9), i);
        }
        for (const [dx, dz, rot] of [[-9,-9,0],[9,-9,Math.PI / 2],[9,9,Math.PI],[-9,9,-Math.PI / 2]]) addBench(cx + dx, cz + dz, rot);
      }

      // Fill the city blocks. The center is a park; other cells vary by district.
      const CITY_CENTER_INDEX = Math.floor(GRID_COUNT / 2);
      for (let ix = 0; ix < GRID_COUNT; ix++) {
        for (let iz = 0; iz < GRID_COUNT; iz++) {
          const cx = BLOCK_COORDS[ix];
          const cz = BLOCK_COORDS[iz];
          addBlockBase(cx, cz);
          const dx = Math.abs(ix - CITY_CENTER_INDEX);
          const dz = Math.abs(iz - CITY_CENTER_INDEX);
          const radius = Math.max(dx, dz);
          if (ix === CITY_CENTER_INDEX && iz === CITY_CENTER_INDEX) {
            addPark(cx, cz);
            continue;
          }
          if (ix === 1 && iz === GRID_COUNT - 2) {
            addPlaza(cx, cz);
            continue;
          }

          let district = radius <= 1 ? 'downtown' : radius >= 4 && (ix <= 2 || iz >= GRID_COUNT - 3) ? 'industrial' : 'residential';
          // Repeated street furniture: bollards protect corners, while bins and hydrants
          // provide recognizable scale cues throughout the whole urban grid.
          for (const [bx, bz] of [[-22.6,-22.6],[22.6,-22.6],[-22.6,22.6],[22.6,22.6]]) {
            pushStreetDetail('bollards', cx + bx, cz + bz, 0, 1);
          }
          pushStreetDetail('bins', cx + rand(-10, 10), cz + 22.4, 0, 1);
          const hydrantX = cx + rand(-12, 12);
          pushStreetDetail('hydrants', hydrantX, cz - 22.25, 0, 1);
          pushStreetDetail('hydrantCaps', hydrantX, cz - 22.25, 0, 1);

          if (district === 'industrial') {
            for (let n = 0; n < 4; n++) {
              const w = rand(9.5, 17), d = rand(10, 17), h = rand(8, 22);
              const ox = [-15, -5, 5, 15][n];
              addBuilding(cx + ox + rand(-1.0, 1.0), cz + rand(-10, 10), w, d, h, district);
            }
            // Warehouse yards contain repeated utility cabinets and storage tanks.
            for (let n = 0; n < 3; n++) {
              const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, rand(2.8, 4.8), 12), materials.hvac);
              tank.position.set(cx + rand(-15, 15), 1.8, cz + rand(-15, 15));
              tank.castShadow = true; scene.add(tank);
            }
          } else {
            const slots = [
              [-13.2,-13.2], [0,-13.2], [13.2,-13.2],
              [-13.2,0], [0,0], [13.2,0],
              [-13.2,13.2], [0,13.2], [13.2,13.2]
            ];
            const count = district === 'downtown' ? (random() > 0.3 ? 7 : 6) : (random() > 0.42 ? 7 : 5);
            for (let n = 0; n < count; n++) {
              const [ox, oz] = slots[n];
              const w = district === 'downtown' ? rand(8.5, 12.3) : rand(8.2, 11.8);
              const d = district === 'downtown' ? rand(8.5, 12.3) : rand(8.2, 11.8);
              let h;
              if (district === 'downtown') {
                h = rand(35, 118) * (radius === 0 ? 1.08 : 0.9);
                if (radius === 1 && random() > 0.80) h = rand(135, 205);
              } else {
                h = rand(14, 36);
                if (random() > 0.88) h = rand(39, 52);
              }
              addBuilding(cx + ox + rand(-0.55, 0.55), cz + oz + rand(-0.55, 0.55), w, d, h, district);
            }
            if (district === 'residential') {
              // Empty building lots become leafy courtyards instead of dead space.
              for (let n = count; n < slots.length; n++) {
                const [tx, tz] = slots[n];
                addTree(cx + tx, cz + tz, rand(0.68, 0.9), Math.floor(random() * 3));
              }
              // Small benches are repeated along the sidewalk edge.
              if (random() > 0.16) addBench(cx + 22.55, cz + rand(-9, 9), Math.PI / 2);
              if (random() > 0.50) addBench(cx - 22.55, cz + rand(-9, 9), -Math.PI / 2);
            }
          }
        }
      }

      // ---------------------------------------------------------------------
      // Roadside trees, traffic signs and district marker structures
      // ---------------------------------------------------------------------
      for (const coord of BLOCK_COORDS) {
        for (const block of BLOCK_COORDS) {
          // Four recurring street-tree positions per block create a denser boulevard rhythm.
          if (random() > 0.16) addTree(coord - 20.5, block - 20.5, rand(0.58, 0.72), 1);
          if (random() > 0.16) addTree(coord + 20.5, block + 20.5, rand(0.58, 0.72), 2);
          if (random() > 0.28) addTree(coord - 20.5, block + 20.5, rand(0.56, 0.7), 0);
          if (random() > 0.28) addTree(coord + 20.5, block - 20.5, rand(0.56, 0.7), 1);
        }
      }

      // All lamp transforms are now collected, including lamps inside parks.
      buildStreetLampInstances();

      // Batch hundreds of identical street details into four draw calls.
      function makeStreetDetailInstances(kind, geometry, material, yOffset, castShadow = true) {
        const items = streetDetailTransforms[kind];
        if (!items.length) return null;
        const instances = new THREE.InstancedMesh(geometry, material, items.length);
        const object = new THREE.Object3D();
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          object.position.set(item.x, yOffset, item.z);
          object.rotation.y = item.rotation;
          object.scale.setScalar(item.scale);
          object.updateMatrix();
          instances.setMatrixAt(i, object.matrix);
        }
        instances.instanceMatrix.needsUpdate = true;
        instances.castShadow = castShadow;
        instances.receiveShadow = false;
        scene.add(instances);
        return instances;
      }
      makeStreetDetailInstances('bollards', new THREE.CylinderGeometry(0.10, 0.13, 0.86, 8), mat(0x414c50, 0.62, 0.48), 0.43, false);
      makeStreetDetailInstances('bins', new THREE.CylinderGeometry(0.30, 0.34, 0.92, 10), mat(0x344a46, 0.82), 0.46, false);
      makeStreetDetailInstances('hydrants', new THREE.CylinderGeometry(0.23, 0.27, 0.82, 9), mat(0xb44732, 0.58), 0.41, false);
      makeStreetDetailInstances('hydrantCaps', new THREE.SphereGeometry(0.25, 9, 7), mat(0xc45a3c, 0.54), 0.91, false);


      // ---------------------------------------------------------------------
      // Vehicles and continuous traffic routes
      // ---------------------------------------------------------------------
      const carColors = [0xe6e9e8, 0x263d59, 0xb74737, 0xc6a25b, 0x2b3439, 0x537e83, 0x8b8e99, 0x315b43];
      const carPaintCache = new Map();
      const getCarPaint = color => {
        const key = Number(color).toString(16);
        if (!carPaintCache.has(key)) carPaintCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.34, metalness: 0.42 }));
        return carPaintCache.get(key);
      };
      const sharedCarMaterials = {
        cabin: new THREE.MeshStandardMaterial({ color: 0x203342, roughness: 0.18, metalness: 0.3 }),
        windshield: new THREE.MeshStandardMaterial({ color: 0x76929d, roughness: 0.16, metalness: 0.28, transparent: true, opacity: 0.62 }),
        wheel: mat(0x15191d, 0.93),
        head: new THREE.MeshStandardMaterial({ color: 0xffefc4, emissive: 0xffd889, emissiveIntensity: 0.12 }),
        tail: new THREE.MeshStandardMaterial({ color: 0x7e1715, emissive: 0xd3231c, emissiveIntensity: 0.55 })
      };
      function createCar(color) {
        const group = new THREE.Group();
        group.userData.dynamicTraffic = true;
        const paint = getCarPaint(color);
        const body = new THREE.Mesh(new THREE.BoxGeometry(2.25, 0.82, 4.35), paint);
        body.position.y = 0.77; body.castShadow = false; body.receiveShadow = false; group.add(body);
        const hood = new THREE.Mesh(new THREE.BoxGeometry(2.13, 0.25, 1.25), paint);
        hood.position.set(0, 1.13, 1.25); hood.castShadow = false; hood.receiveShadow = false; group.add(hood);
        const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.88, 2.18), sharedCarMaterials.cabin);
        cabin.position.set(0, 1.48, -0.32); cabin.castShadow = false; cabin.receiveShadow = false; group.add(cabin);
        // Window reflections on the cabin.
        const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.63, 0.66, 0.08), sharedCarMaterials.windshield);
        windshield.position.set(0, 1.5, 0.79); group.add(windshield);
        const wheelMat = sharedCarMaterials.wheel;
        for (const x of [-1.12, 1.12]) for (const z of [-1.35, 1.35]) {
          const wheel = new THREE.Mesh(wheelGeo, wheelMat);
          wheel.position.set(x, 0.43, z); wheel.castShadow = false; wheel.receiveShadow = false; group.add(wheel);
        }
        const headMat = sharedCarMaterials.head;
        const tailMat = sharedCarMaterials.tail;
        for (const x of [-0.77, 0.77]) {
          const head = new THREE.Mesh(boxGeo, headMat); head.scale.set(0.34, 0.18, 0.08); head.position.set(x, 0.86, 2.19); group.add(head);
          const tail = new THREE.Mesh(boxGeo, tailMat); tail.scale.set(0.34, 0.19, 0.08); tail.position.set(x, 0.83, -2.19); group.add(tail);
        }
        group.userData.headMaterial = headMat;
        body.userData.dynamicBatchMember = true;
        hood.userData.dynamicBatchMember = true;
        dynamicBatchGroups.push({ group, meshes: [body, hood] });
        scene.add(group);
        return group;
      }

      function buildRoute(x1, x2, z1, z2, lane = 3.0) {
        const points = [
          new THREE.Vector3(x1 + lane, 0, z1 + lane),
          new THREE.Vector3(x2 - lane, 0, z1 + lane),
          new THREE.Vector3(x2 - lane, 0, z2 - lane),
          new THREE.Vector3(x1 + lane, 0, z2 - lane),
        ];
        const lengths = [];
        let total = 0;
        for (let i = 0; i < points.length; i++) {
          const len = points[i].distanceTo(points[(i + 1) % points.length]);
          lengths.push(len); total += len;
        }
        return { points, lengths, total };
      }

      function routePosition(route, distance) {
        let d = ((distance % route.total) + route.total) % route.total;
        for (let i = 0; i < route.points.length; i++) {
          const len = route.lengths[i];
          if (d <= len) {
            const a = route.points[i];
            const b = route.points[(i + 1) % route.points.length];
            const t = d / len;
            const x = THREE.MathUtils.lerp(a.x, b.x, t);
            const z = THREE.MathUtils.lerp(a.z, b.z, t);
            const yaw = Math.atan2(b.x - a.x, b.z - a.z);
            return { x, z, yaw };
          }
          d -= len;
        }
        return { x: route.points[0].x, z: route.points[0].z, yaw: 0 };
      }

      const routeConfigs = [
        [-224, -96, -224, -96],
        [-160, 160, -160, 160],
        [96, 224, 96, 224],
        [-288, -160, 32, 224],
        [-224, 224, -32, 224],
        [-288, 288, -288, 288],
        [-96, 288, -224, 96]
      ];
      routeConfigs.forEach((args, routeIndex) => {
        const route = buildRoute(...args, routeIndex % 2 ? -3.2 : 3.2);
        trafficRoutes.push(route);
        const count = routeIndex === 5 ? 10 : routeIndex === 1 ? 8 : 5;
        for (let i = 0; i < count; i++) {
          const car = createCar(choose(carColors));
          const spacing = route.total / count;
          const start = i * spacing + rand(0, spacing * 0.32);
          const vehicle = { group: car, route, distance: start, speed: rand(7.5, 12.5), phase: rand(0, Math.PI * 2) };
          const p = routePosition(route, start);
          car.position.set(p.x, 0.08, p.z);
          car.rotation.y = p.yaw;
          vehicles.push(vehicle);
        }
      });

      // ---------------------------------------------------------------------
      // Scene atmosphere and distant low-rise skyline
      // ---------------------------------------------------------------------
      const distantMat = mat(0x536777, 0.95);
      for (let i = 0; i < 76; i++) {
        const angle = i / 76 * Math.PI * 2;
        const radius = rand(380, 465);
        const h = rand(24, 92);
        const w = rand(14, 32);
        const d = rand(14, 32);
        const b = new THREE.Mesh(boxGeo, distantMat);
        b.scale.set(w, h, d);
        b.position.set(Math.cos(angle) * radius, h / 2 - 0.1, Math.sin(angle) * radius);
        b.receiveShadow = true; scene.add(b);
      }

      // ---------------------------------------------------------------------
      // Fixed daytime lighting
      // ---------------------------------------------------------------------
      let worldTime = 14.0; // По умолчанию день; смена времени суток доступна вручную.
      let isNightMode = false;
      const trafficSpeed = 1;
      function updateTimeOfDay() {
        const daylight = Math.pow(Math.max(0, Math.sin((worldTime - 6) / 12 * Math.PI)), 0.72);
        const night = 1 - smoothstep(0.04, 0.48, daylight);
        const dusk = Math.max(0, 1 - Math.abs(worldTime - 18.2) / 2.5) * 0.65 + Math.max(0, 1 - Math.abs(worldTime - 5.5) / 2.4) * 0.42;
        const sky = daySky.clone().lerp(duskSky, clamp(dusk, 0, 0.72)).lerp(nightSky, night * 0.96);
        scene.background.copy(sky);
        scene.fog.color.copy(sky);
        // Light Baking отключает только динамическую карту теней.
        // Яркость солнца и общего освещения остаётся такой же, как без запекания.
        sun.intensity = 0.08 + daylight * 3.2;
        sun.castShadow = !lightBakingEnabled;
        renderer.shadowMap.enabled = !lightBakingEnabled;
        hemisphere.intensity = 0.22 + daylight * 1.36;
        ambient.intensity = 0.18 + daylight * 0.35;
        sun.color.setRGB(1, 0.82 + daylight * 0.14, 0.68 + daylight * 0.30);
        const angle = (worldTime - 6) / 24 * Math.PI * 2;
        sun.position.set(Math.cos(angle) * 360, 24 + daylight * 300, Math.sin(angle) * 360);
        sunDisc.position.copy(sun.position).normalize().multiplyScalar(520);
        sunDisc.visible = daylight > 0.04;
        sunDisc.material.color.setHex(dusk > 0.1 ? 0xffa66f : 0xffe5b2);
        for (const light of nightPoints) light.intensity = night * 2.1;
        lampBulbMaterial.emissiveIntensity = 0.08 + night * 2.0;
        for (const vehicle of vehicles) vehicle.group.userData.headMaterial.emissiveIntensity = 0.1 + night * 2.1;
        for (const facade of facadeMaterials) facade.emissiveIntensity = night * 0.72;
        renderer.shadowMap.needsUpdate = true;
      }
      updateTimeOfDay();

      // ---------------------------------------------------------------------
      // Main animation loop
      // ---------------------------------------------------------------------
      const clock = new THREE.Clock();

      const renderMeshes = [];
      const staticMeshes = [];
      scene.updateMatrixWorld(true);
      scene.traverse(object => {
        if (object.isMesh) {
          renderMeshes.push(object);
          let dynamicAncestor = false;
          let parent = object;
          while (parent) {
            if (parent.userData?.dynamicTraffic) { dynamicAncestor = true; break; }
            parent = parent.parent;
          }
          if (!object.isInstancedMesh && !dynamicAncestor && !object.userData.dynamicBatchMember) staticMeshes.push(object);
        }
      });

      function setDynamicLighting(enabled) {
        lightBakingEnabled = Boolean(enabled);
        sun.castShadow = !lightBakingEnabled;
        renderer.shadowMap.enabled = !lightBakingEnabled;
        renderer.shadowMap.needsUpdate = true;
      }

      function setTimeOfDay(mode) {
        isNightMode = mode === 'night';
        worldTime = isNightMode ? 0 : 14;
        updateTimeOfDay();
        return isNightMode ? 'night' : 'day';
      }

      function toggleTimeOfDay() {
        return setTimeOfDay(isNightMode ? 'day' : 'night');
      }

      const optimizationManager = createOptimizationManager({
        scene, camera, renderer, sun,
        buildingLods, occlusionTargets, occlusionProxies, renderMeshes,
        treeRecords,
        geometries: { trunk: treeTrunkGeo, crown: treeCrownGeo, broadCrown: broadTreeCrownGeo, smallCrown: smallTreeCrownGeo },
        materials: { trunk: materials.trunk, leavesA: materials.leavesA, leavesB: materials.leavesB },
        facadeMaterials,
        staticMeshes,
        dynamicBatchGroups,
        setDynamicLighting
      });

      // Main animation loop: traffic with a fixed daytime lighting setup.
      function animate() {
        if (isDisposed) return;
        animationFrameId = requestAnimationFrame(animate);
        const frameDelta = Math.max(clock.getDelta(), 0.000001);
        updateAdaptiveRenderScale(frameDelta);
        const delta = Math.min(frameDelta, 0.05);
        const elapsed = clock.elapsedTime;
        for (const vehicle of vehicles) {
          vehicle.distance += vehicle.speed * trafficSpeed * delta;
          const p = routePosition(vehicle.route, vehicle.distance);
          vehicle.group.position.set(p.x, 0.08 + Math.sin(elapsed * 7 + vehicle.phase) * 0.012, p.z);
          vehicle.group.rotation.y = p.yaw;
        }
        controls.update();
        optimizationManager.update(delta);
        renderer.render(scene, camera);
        callbacks.onFrame?.({
          delta: frameDelta,
          renderInfo: renderer.info,
          optimizationStats: optimizationManager.getStats(),
          optimizationState: optimizationManager.getState(),
          buildingCount: buildingLods.length,
          treeCount: treeRecords.length,
          renderer,
          renderScale
        });
      }

      const handleResize = () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        applyRenderScale();
      };
      window.addEventListener('resize', handleResize);

      function resetCamera() {
        camera.position.copy(initialCameraPosition);
        controls.target.set(0, 22, 0);
        controls.update();
      }

      const api = {
        scene, camera, renderer, controls,
        optimizations: optimizationManager,
        resetCamera,
        setTimeOfDay,
        toggleTimeOfDay,
        getTimeOfDay() { return isNightMode ? 'night' : 'day'; },
        getSceneStats() {
          return { buildings: buildingLods.length, trees: treeRecords.length, meshCount: renderMeshes.length };
        },
        dispose() {
          isDisposed = true;
          cancelAnimationFrame(animationFrameId);
          window.removeEventListener('resize', handleResize);
          optimizationManager.reset();
          controls.dispose();
          renderer.dispose();
        }
      };

      renderer.render(scene, camera);
      animate();
      callbacks.onReady?.(api);
      return api;
  } catch (error) {
    console.error('Не удалось создать 3D-сцену METRO CITY:', error);
    callbacks.onError?.(error);
    throw error;
  }
}
