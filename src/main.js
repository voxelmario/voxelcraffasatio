import * as THREE from 'three';
import './style.css';

const $ = (selector) => document.querySelector(selector);
const CHUNK_SIZE = 16;
const VIEW_DISTANCE = 2;
const PLAYER_HEIGHT = 2;
const EYE_HEIGHT = 1.62;
const blockNames = {
  grass: '#73a94b', dirt: '#83562f', stone: '#85878a', sand: '#d8c17a',
  wood: '#76502e', leaves: '#3d7b38', plank: '#b98a50', glass: '#9ed8dc',
  brick: '#a85c4c', water: '#397ec8', bedrock: '#3b3b3b', snow: '#e5f1f5',
  netherrack: '#8f3937', soulstone: '#51485f', glowstone: '#e5a84c',
  cloudstone: '#d6e8ed', crystal: '#71d5ed', endstone: '#c4bb83',
  obsidian: '#352b4c', lava: '#ff672e'
};
const blockTypes = new Set(Object.keys(blockNames));
const inventory = {
  grass: 12, dirt: 8, stone: 4, sand: 4, wood: 6, leaves: 3,
  plank: 0, brick: 2, glass: 0, sword: 1, apple: 3, raw_meat: 0, wool: 0
};
const hotbarTypes = ['grass', 'dirt', 'stone', 'wood', 'plank', 'brick', 'glass', 'sand', 'sword', 'apple'];
const itemIcons = { sword: '⚔', apple: '🍎' };
const dimensions = ['Oberwelt', 'Nether', 'Äther', 'Ende'];
const dimensionColors = { Oberwelt: '#77b8df', Nether: '#4b171e', Äther: '#a8d7e8', Ende: '#171323' };
const blocks = new Map();
const chunkMeshes = new Map();
const overrides = new Map();
const loadedChunks = new Set();
const entities = [];
const entityChunks = new Set();
let entityId = 0;
let selected = 0;
let currentDimension = 'Oberwelt';
let lastChunk = '';
let attackCooldown = 0;
let gameStarted = false;
let pointerLockRequested = false;

const scene = new THREE.Scene();
scene.background = new THREE.Color(dimensionColors[currentDimension]);
scene.fog = new THREE.Fog(dimensionColors[currentDimension], 38, 92);
const camera = new THREE.PerspectiveCamera(74, innerWidth / innerHeight, 0.05, 180);
camera.rotation.order = 'YXZ';
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
$('#game').appendChild(renderer.domElement);

scene.add(new THREE.HemisphereLight('#dbefff', '#5b4b32', 1.65));
const sun = new THREE.DirectionalLight('#fff0ce', 2.4);
sun.position.set(-15, 28, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(1536, 1536);
sun.shadow.camera.left = -38;
sun.shadow.camera.right = 38;
sun.shadow.camera.top = 38;
sun.shadow.camera.bottom = -38;
scene.add(sun);

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const materials = {};
function materialFor(type) {
  if (!materials[type]) {
    const transparent = type === 'water' || type === 'glass';
    materials[type] = new THREE.MeshLambertMaterial({
      color: blockNames[type] || '#999',
      transparent,
      opacity: transparent ? (type === 'glass' ? 0.58 : 0.7) : 1,
      emissive: type === 'glowstone' || type === 'lava' ? blockNames[type] : '#000',
      emissiveIntensity: type === 'glowstone' || type === 'lava' ? 0.4 : 0
    });
  }
  return materials[type];
}
function key(x, y, z) { return `${x},${y},${z}`; }
function overrideKey(dimension, x, y, z) { return `${dimension}|${key(x, y, z)}`; }
function chunkKey(cx, cz) { return `${cx},${cz}`; }
function chunkAt(x, z) { return chunkKey(Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE)); }
function hash(x, z, salt = 0) {
  const value = Math.sin(x * 127.1 + z * 311.7 + salt * 74.7) * 43758.5453;
  return value - Math.floor(value);
}
function biomeAt(x, z) {
  const climate = Math.sin(x * 0.027) + Math.cos(z * 0.023);
  if (climate > 0.92) return 'desert';
  if (climate < -0.95) return 'tundra';
  return 'forest';
}
function terrainHeight(x, z, dimension = currentDimension) {
  const rolling = Math.sin(x * 0.12) * 2 + Math.cos(z * 0.1) * 2 + Math.sin((x + z) * 0.052) * 2;
  if (dimension === 'Nether') return Math.floor(12 + rolling * 1.8 + Math.sin(z * 0.035) * 3);
  if (dimension === 'Äther') return Math.floor(15 + rolling * 0.9 + Math.cos((x - z) * 0.06) * 2);
  if (dimension === 'Ende') return Math.floor(7 + Math.sin(x * 0.07) * 1.5 + Math.cos(z * 0.07) * 1.5);
  return Math.floor(6 + rolling);
}
function addBlock(x, y, z, type) {
  const blockKey = key(x, y, z);
  if (blocks.has(blockKey)) return;
  blocks.set(blockKey, type);
}
function setBlock(x, y, z, type) {
  overrides.set(overrideKey(currentDimension, x, y, z), type);
  addBlock(x, y, z, type);
  rebuildChunkMeshes(Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE));
}
function removeBlock(x, y, z) {
  const blockKey = key(x, y, z);
  const type = blocks.get(blockKey);
  if (!type || type === 'bedrock') return;
  blocks.delete(blockKey);
  overrides.set(overrideKey(currentDimension, x, y, z), null);
  rebuildChunkMeshes(Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE));
  inventory[type] = (inventory[type] || 0) + 1;
  renderHotbar();
  saveWorld();
}
function rebuildChunkMeshes(cx, cz) {
  const chunk = chunkKey(cx, cz);
  for (const mesh of chunkMeshes.get(chunk) || []) scene.remove(mesh);
  const byType = new Map();
  for (const [blockKey, type] of blocks) {
    const [x, y, z] = blockKey.split(',').map(Number);
    if (chunkAt(x, z) !== chunk) continue;
    if (!byType.has(type)) byType.set(type, []);
    byType.get(type).push({ x, y, z, type });
  }
  const chunkMeshesForTypes = [];
  for (const [type, positions] of byType) {
    const mesh = new THREE.InstancedMesh(boxGeo, materialFor(type), positions.length);
    mesh.castShadow = type !== 'water' && type !== 'lava';
    mesh.receiveShadow = true;
    const matrix = new THREE.Matrix4();
    positions.forEach((block, index) => {
      matrix.makeTranslation(block.x + 0.5, block.y + 0.5, block.z + 0.5);
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.userData.blockInstances = positions;
    mesh.computeBoundingSphere();
    scene.add(mesh);
    chunkMeshesForTypes.push(mesh);
  }
  chunkMeshes.set(chunk, chunkMeshesForTypes);
}
function putGenerated(x, y, z, type) {
  const edit = overrides.get(overrideKey(currentDimension, x, y, z));
  if (edit === null) return;
  addBlock(x, y, z, edit || type);
}
function generateTree(x, z, height, chunkX, chunkZ, type = 'wood') {
  const leaves = currentDimension === 'Äther' ? 'cloudstone' : 'leaves';
  for (let y = height + 1; y <= height + 4; y++) putGenerated(x, y, z, type);
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    const bx = x + dx;
    const bz = z + dz;
    if (Math.floor(bx / CHUNK_SIZE) !== chunkX || Math.floor(bz / CHUNK_SIZE) !== chunkZ) continue;
    if (Math.abs(dx) + Math.abs(dz) < 4) putGenerated(bx, height + 3, bz, leaves);
    if (Math.abs(dx) + Math.abs(dz) < 3) putGenerated(bx, height + 4, bz, leaves);
  }
}
function generateChunk(cx, cz) {
  const minX = cx * CHUNK_SIZE;
  const minZ = cz * CHUNK_SIZE;
  for (let x = minX; x < minX + CHUNK_SIZE; x++) for (let z = minZ; z < minZ + CHUNK_SIZE; z++) {
    const height = terrainHeight(x, z);
    const biome = biomeAt(x, z);
    for (let y = currentDimension === 'Ende' ? 0 : -3; y <= height; y++) {
      if (currentDimension === 'Oberwelt' && y < height - 2 && hash(x + y * 3, z - y * 7, 4) < 0.045) continue;
      let type;
      if (currentDimension === 'Oberwelt') {
        type = y === -3 ? 'bedrock' : y === height
          ? (biome === 'desert' ? 'sand' : biome === 'tundra' ? 'snow' : 'grass')
          : y > height - 3 ? (biome === 'desert' ? 'sand' : 'dirt') : 'stone';
      } else if (currentDimension === 'Nether') {
        type = y === -3 ? 'bedrock' : y === height ? 'soulstone' : y < 1 ? 'lava' : 'netherrack';
      } else if (currentDimension === 'Äther') {
        type = y === height ? 'cloudstone' : y > height - 3 ? 'cloudstone' : 'crystal';
      } else {
        type = y === height ? 'endstone' : y > height - 2 ? 'endstone' : 'obsidian';
      }
      putGenerated(x, y, z, type);
    }
    if (currentDimension === 'Oberwelt' && biome === 'forest' && hash(x, z, 2) < 0.018) {
      generateTree(x, z, height, cx, cz);
    } else if (currentDimension === 'Äther' && hash(x, z, 8) < 0.012) {
      generateTree(x, z, height, cx, cz, 'crystal');
    }
    if (currentDimension === 'Nether' && hash(x, z, 11) < 0.012) {
      putGenerated(x, height + 1, z, 'glowstone');
    }
    if (currentDimension === 'Ende' && hash(x, z, 15) < 0.009) {
      putGenerated(x, height + 1, z, 'obsidian');
      putGenerated(x, height + 2, z, 'obsidian');
    }
  }
  rebuildChunkMeshes(cx, cz);
  spawnChunkEntities(cx, cz);
}
function disposeChunk(cx, cz) {
  const chunk = chunkKey(cx, cz);
  for (const mesh of chunkMeshes.get(chunk) || []) scene.remove(mesh);
  chunkMeshes.delete(chunk);
  for (const [blockKey] of blocks) {
    const [x, , z] = blockKey.split(',').map(Number);
    if (chunkAt(x, z) !== chunk) continue;
    blocks.delete(blockKey);
  }
  for (let i = entities.length - 1; i >= 0; i--) {
    if (entities[i].chunk !== chunk) continue;
    scene.remove(entities[i].group);
    entities.splice(i, 1);
  }
  loadedChunks.delete(chunk);
  entityChunks.delete(chunk);
}
function updateChunks(force = false) {
  const cx = Math.floor(player.pos.x / CHUNK_SIZE);
  const cz = Math.floor(player.pos.z / CHUNK_SIZE);
  const center = chunkKey(cx, cz);
  if (!force && center === lastChunk) return;
  lastChunk = center;
  for (const chunk of [...loadedChunks]) {
    const [x, z] = chunk.split(',').map(Number);
    if (Math.abs(x - cx) > VIEW_DISTANCE || Math.abs(z - cz) > VIEW_DISTANCE) disposeChunk(x, z);
  }
  for (let x = cx - VIEW_DISTANCE; x <= cx + VIEW_DISTANCE; x++) {
    for (let z = cz - VIEW_DISTANCE; z <= cz + VIEW_DISTANCE; z++) {
      const chunk = chunkKey(x, z);
      if (loadedChunks.has(chunk)) continue;
      loadedChunks.add(chunk);
      generateChunk(x, z);
    }
  }
}

const player = {
  pos: new THREE.Vector3(0, terrainHeight(0, 7) + 1.02, 7),
  vel: new THREE.Vector3(), yaw: 0, pitch: 0, grounded: false, health: 10, hunger: 10
};
const keys = {};
const raycaster = new THREE.Raycaster();
raycaster.far = 7;
function renderHotbar() {
  $('#hotbar').innerHTML = hotbarTypes.map((type, i) => {
    const icon = itemIcons[type]
      ? `<span class="item-icon">${itemIcons[type]}</span>`
      : `<div class="block-icon" style="background:${blockNames[type]}"></div>`;
    return `<div class="slot ${i === selected ? 'selected' : ''}"><span class="key">${i === 9 ? '0' : i + 1}</span>${icon}<span class="count">${inventory[type] || 0}</span></div>`;
  }).join('');
  $('#hearts').textContent = '♥'.repeat(player.health) + '♡'.repeat(10 - player.health);
  $('#hunger').textContent = '◆'.repeat(player.hunger) + '◇'.repeat(10 - player.hunger);
  $('#resources').textContent = `Fleisch ${inventory.raw_meat || 0} · Wolle ${inventory.wool || 0}`;
}
function solidAt(x, y, z) {
  const type = blocks.get(key(x, y, z));
  return type && !['water', 'lava', 'glass'].includes(type);
}
function collides(position) {
  const minX = Math.floor(position.x - 0.29);
  const maxX = Math.floor(position.x + 0.29);
  const minY = Math.floor(position.y + 0.02);
  const maxY = Math.floor(position.y + PLAYER_HEIGHT - 0.025);
  const minZ = Math.floor(position.z - 0.29);
  const maxZ = Math.floor(position.z + 0.29);
  for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) for (let z = minZ; z <= maxZ; z++) {
    if (solidAt(x, y, z)) return true;
  }
  return false;
}
function updatePlayer(dt) {
  const forward = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const right = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  const move = new THREE.Vector3();
  if (keys.KeyW) move.add(forward);
  if (keys.KeyS) move.sub(forward);
  if (keys.KeyD) move.add(right);
  if (keys.KeyA) move.sub(right);
  if (move.lengthSq()) move.normalize();
  const speed = keys.ShiftLeft ? 7 : 5;
  player.vel.x = move.x * speed;
  player.vel.z = move.z * speed;
  player.vel.y -= 20 * dt;
  if (keys.Space && player.grounded) {
    player.vel.y = 8.5;
    player.grounded = false;
  }
  player.pos.x += player.vel.x * dt;
  if (collides(player.pos)) player.pos.x -= player.vel.x * dt;
  player.pos.z += player.vel.z * dt;
  if (collides(player.pos)) player.pos.z -= player.vel.z * dt;
  const oldY = player.pos.y;
  player.pos.y += player.vel.y * dt;
  if (collides(player.pos)) {
    player.pos.y = oldY;
    if (player.vel.y < 0) player.grounded = true;
    player.vel.y = 0;
  } else player.grounded = false;
  if (player.pos.y < -35) {
    player.pos.set(0, terrainHeight(0, 0) + 1.02, 0);
    player.vel.set(0, 0, 0);
    player.health = Math.max(1, player.health - 2);
    toast('Du bist in die Tiefe gefallen');
    renderHotbar();
  }
  updateChunks();
  camera.position.set(player.pos.x, player.pos.y + EYE_HEIGHT, player.pos.z);
  camera.rotation.set(player.pitch, player.yaw, 0);
}
function getTarget() {
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  const terrainMeshes = [...chunkMeshes.values()].flat();
  const hits = raycaster.intersectObjects([...terrainMeshes, ...entities.map((entity) => entity.group)], true);
  const hit = hits.find((item) => item.distance <= raycaster.far);
  if (!hit) return null;
  let object = hit.object;
  while (object && !object.userData.blockInstances && !object.userData.entity) object = object.parent;
  if (!object) return null;
  return object.userData.entity
    ? { kind: 'entity', entity: object.userData.entity, distance: hit.distance }
    : { kind: 'block', object, block: object.userData.blockInstances[hit.instanceId], hit, distance: hit.distance };
}
function toast(text) {
  $('#toast').textContent = text;
  $('#toast').classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $('#toast').classList.remove('show'), 1700);
}
function attack(entity) {
  if (!entity || entity.health <= 0 || attackCooldown > 0) return;
  attackCooldown = 0.38;
  entity.health -= hotbarTypes[selected] === 'sword' ? 4 : 1;
  entity.group.position.x += Math.sign(entity.group.position.x - player.pos.x) * 0.35;
  if (entity.health <= 0) {
    scene.remove(entity.group);
    entities.splice(entities.indexOf(entity), 1);
    if (entity.kind === 'sheep') inventory.wool = (inventory.wool || 0) + 1;
    if (entity.kind === 'cow' || entity.kind === 'pig') inventory.raw_meat = (inventory.raw_meat || 0) + 2;
    if (entity.kind === 'zombie') {
      inventory.raw_meat = (inventory.raw_meat || 0) + 1;
      if (Math.random() < 0.25) inventory.apple++;
    }
    toast(`${entity.kindLabel} besiegt`);
    renderHotbar();
    saveWorld();
  }
}
function useTarget(place) {
  const target = getTarget();
  const held = hotbarTypes[selected];
  if (target?.kind === 'entity' && !place) {
    attack(target.entity);
    return;
  }
  if (held === 'apple' && place) {
    if (!(inventory.apple > 0)) { toast('Keine Äpfel mehr'); return; }
    if (player.hunger >= 10) { toast('Du bist satt'); return; }
    inventory.apple--;
    player.hunger = Math.min(10, player.hunger + 4);
    toast('Apfel gegessen');
    renderHotbar();
    saveWorld();
    return;
  }
  if (!target || target.kind !== 'block') return;
  const block = target.block;
  if (place) {
    if (!blockTypes.has(held)) return;
    if (!(inventory[held] > 0)) { toast('Nicht genug Vorrat'); return; }
    const normal = target.hit.face.normal.clone();
    const x = block.x + Math.round(normal.x);
    const y = block.y + Math.round(normal.y);
    const z = block.z + Math.round(normal.z);
    if (blocks.has(key(x, y, z))) return;
    const insidePlayer = x + 1 > player.pos.x - 0.29 && x < player.pos.x + 0.29
      && z + 1 > player.pos.z - 0.29 && z < player.pos.z + 0.29
      && y + 1 > player.pos.y && y < player.pos.y + PLAYER_HEIGHT;
    if (insidePlayer) return;
    setBlock(x, y, z, held);
    inventory[held]--;
    renderHotbar();
    saveWorld();
  } else removeBlock(block.x, block.y, block.z);
}

const recipes = [
  { name: 'Holzbretter', cost: 'Holz × 2', result: 'plank', count: 4, needs: { wood: 2 } },
  { name: 'Steinziegel', cost: 'Stein × 4', result: 'brick', count: 4, needs: { stone: 4 } },
  { name: 'Glas', cost: 'Sand × 4', result: 'glass', count: 2, needs: { sand: 4 } },
  { name: 'Holzschwert', cost: 'Bretter × 3', result: 'sword', count: 1, needs: { plank: 3 } },
  { name: 'Apfelkuchen', cost: 'Fleisch × 2', result: 'apple', count: 2, needs: { raw_meat: 2 } }
];
function renderRecipes() {
  $('#recipes').innerHTML = recipes.map((recipe, i) =>
    `<button class="recipe" data-i="${i}"><strong>${recipe.name}</strong><span class="cost">${recipe.cost} → ${recipe.count}×</span></button>`
  ).join('');
  document.querySelectorAll('.recipe').forEach((element) => {
    element.onclick = () => {
      const recipe = recipes[Number(element.dataset.i)];
      if (!Object.entries(recipe.needs).every(([type, count]) => (inventory[type] || 0) >= count)) {
        toast('Nicht genug Materialien');
        return;
      }
      Object.entries(recipe.needs).forEach(([type, count]) => inventory[type] -= count);
      inventory[recipe.result] = (inventory[recipe.result] || 0) + recipe.count;
      toast(`${recipe.name} hergestellt`);
      renderHotbar();
      saveWorld();
    };
  });
  $('#dimensionButton').textContent = `Dimension wechseln · ${currentDimension}`;
}
function changeDimension() {
  const index = dimensions.indexOf(currentDimension);
  currentDimension = dimensions[(index + 1) % dimensions.length];
  for (const chunk of [...loadedChunks]) {
    const [x, z] = chunk.split(',').map(Number);
    disposeChunk(x, z);
  }
  player.pos.y = terrainHeight(Math.floor(player.pos.x), Math.floor(player.pos.z)) + 1.02;
  player.vel.set(0, 0, 0);
  player.grounded = false;
  scene.background.set(dimensionColors[currentDimension]);
  scene.fog.color.set(dimensionColors[currentDimension]);
  updateChunks(true);
  toast(`Dimension: ${currentDimension}`);
  saveWorld();
}
function saveWorld() {
  const data = {
    player: { x: player.pos.x, y: player.pos.y, z: player.pos.z, dimension: currentDimension },
    inventory, overrides: [...overrides.entries()]
  };
  localStorage.setItem('voxelcraft-world', JSON.stringify(data));
}
function loadWorld() {
  const raw = localStorage.getItem('voxelcraft-world');
  if (!raw) return false;
  try {
    const data = JSON.parse(raw);
    const legacySave = !Array.isArray(data.overrides) && Array.isArray(data.blocks);
    if (Array.isArray(data.overrides)) data.overrides.forEach(([editKey, type]) => overrides.set(editKey, type));
    if (Array.isArray(data.blocks)) {
      data.blocks.forEach((block) => overrides.set(overrideKey('Oberwelt', block.x, block.y, block.z), block.type));
    }
    if (data.player) {
      player.pos.set(data.player.x, data.player.y - (legacySave ? EYE_HEIGHT : 0), data.player.z);
      if (dimensions.includes(data.player.dimension)) currentDimension = data.player.dimension;
    }
    Object.assign(inventory, data.inventory || {});
    return true;
  } catch (error) {
    console.warn('Spielstand konnte nicht geladen werden:', error);
    return false;
  }
}

function createCritter(kind, x, z, chunk) {
  const group = new THREE.Group();
  const config = {
    sheep: { body: '#f0eee3', head: '#e6dfd0', legs: '#4c4a48', label: 'Schaf' },
    cow: { body: '#76543d', head: '#f0e5d1', legs: '#43352d', label: 'Kuh' },
    pig: { body: '#e99a9b', head: '#f2b0ad', legs: '#b86c73', label: 'Schwein' },
    zombie: { body: '#456b4e', head: '#72a36c', legs: '#353e54', label: 'Zombie' }
  }[kind];
  const bodyMat = new THREE.MeshLambertMaterial({ color: config.body });
  const headMat = new THREE.MeshLambertMaterial({ color: config.head });
  const legMat = new THREE.MeshLambertMaterial({ color: config.legs });
  function part(width, height, depth, material, px, py, pz) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(px, py, pz);
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  }
  const tall = kind === 'zombie';
  part(tall ? 0.55 : 0.7, tall ? 0.78 : 0.48, tall ? 0.36 : 0.42, bodyMat, 0, tall ? 0.98 : 0.68, 0);
  part(0.38, 0.38, 0.38, headMat, 0, tall ? 1.58 : 1.12, tall ? -0.02 : -0.24);
  if (kind === 'cow') {
    const spotMat = new THREE.MeshLambertMaterial({ color: '#eee8d8' });
    part(0.22, 0.2, 0.03, spotMat, -0.2, 0.73, -0.218);
    part(0.16, 0.19, 0.03, spotMat, 0.18, 0.55, -0.218);
  }
  if (kind === 'sheep') part(0.8, 0.57, 0.54, headMat, 0, 0.73, 0.02);
  if (kind === 'zombie') {
    const eyeMat = new THREE.MeshBasicMaterial({ color: '#ff493b' });
    part(0.055, 0.055, 0.02, eyeMat, -0.09, 1.63, -0.218);
    part(0.055, 0.055, 0.02, eyeMat, 0.09, 1.63, -0.218);
  }
  const legs = [];
  for (const lx of [-0.22, 0.22]) for (const lz of [-0.14, 0.14]) {
    legs.push(part(0.16, tall ? 0.62 : 0.42, 0.16, legMat, lx, tall ? 0.31 : 0.25, lz));
  }
  const entity = {
    id: entityId++, kind, kindLabel: config.label, group, legs, chunk,
    health: kind === 'zombie' ? 8 : 4, speed: kind === 'zombie' ? 1.45 : 0.65,
    direction: hash(x, z, 20) * Math.PI * 2, think: 1 + hash(z, x, 21) * 4, hitTimer: 0,
    baseY: terrainHeight(Math.floor(x), Math.floor(z)) + 1
  };
  group.userData.entity = entity;
  group.position.set(x + 0.5, entity.baseY, z + 0.5);
  group.rotation.y = entity.direction;
  scene.add(group);
  entities.push(entity);
}
function spawnChunkEntities(cx, cz) {
  const chunk = chunkKey(cx, cz);
  if (entityChunks.has(chunk)) return;
  entityChunks.add(chunk);
  const x = cx * CHUNK_SIZE + Math.floor(hash(cx, cz, 30) * CHUNK_SIZE);
  const z = cz * CHUNK_SIZE + Math.floor(hash(cz, cx, 31) * CHUNK_SIZE);
  if (currentDimension === 'Oberwelt' && hash(cx, cz, 32) < 0.7) {
    const kinds = ['sheep', 'cow', 'pig'];
    const count = 1 + Math.floor(hash(cx, cz, 33) * 3);
    for (let i = 0; i < count; i++) {
      const ox = Math.floor(hash(cx + i, cz, 34) * 10) - 5;
      const oz = Math.floor(hash(cx, cz + i, 35) * 10) - 5;
      const px = x + ox;
      const pz = z + oz;
      if (biomeAt(px, pz) !== 'desert') createCritter(kinds[Math.floor(hash(cx, cz, 36 + i) * kinds.length)], px, pz, chunk);
    }
  } else if (currentDimension !== 'Äther' && hash(cx, cz, 37) < (currentDimension === 'Nether' ? 0.7 : 0.32)) {
    createCritter('zombie', x, z, chunk);
  }
}
function updateEntities(dt, time) {
  for (const entity of entities) {
    if (entity.health <= 0) continue;
    entity.think -= dt;
    entity.hitTimer = Math.max(0, entity.hitTimer - dt);
    const dx = player.pos.x - entity.group.position.x;
    const dz = player.pos.z - entity.group.position.z;
    const distance = Math.hypot(dx, dz);
    const isNight = time > 0.42 && time < 0.58;
    const aggressive = entity.kind === 'zombie' && (currentDimension !== 'Oberwelt' || isNight) && distance < 13;
    if (entity.think <= 0) {
      entity.think = 2 + Math.random() * 4;
      if (!aggressive) entity.direction += (Math.random() - 0.5) * 2.4;
    }
    if (aggressive && distance < 1.5) {
      if (entity.hitTimer <= 0) {
        entity.hitTimer = 1.2;
        player.health = Math.max(0, player.health - 1);
        toast('Ein Zombie hat dich getroffen!');
        if (player.health === 0) {
          player.health = 10;
          player.pos.set(0, terrainHeight(0, 0) + 1.02, 0);
          player.hunger = Math.max(2, player.hunger - 2);
          toast('Du wurdest besiegt und bist zurückgekehrt');
        }
        renderHotbar();
        saveWorld();
      }
    } else {
      if (aggressive) entity.direction = Math.atan2(dx, dz);
      const speed = entity.speed * (aggressive ? 1.5 : 1);
      entity.group.position.x += Math.sin(entity.direction) * speed * dt;
      entity.group.position.z += Math.cos(entity.direction) * speed * dt;
      const ground = terrainHeight(Math.floor(entity.group.position.x), Math.floor(entity.group.position.z)) + 1;
      entity.group.position.y += (ground - entity.group.position.y) * Math.min(1, dt * 7);
      entity.group.rotation.y = entity.direction;
      const moving = aggressive || entity.think > 0;
      entity.legs.forEach((leg, index) => {
        leg.rotation.x = moving ? Math.sin(performance.now() * 0.009 + index * Math.PI) * 0.38 : 0;
      });
    }
  }
}

$('#play').onclick = () => {
  gameStarted = true;
  $('#start').style.display = 'none';
  if (typeof renderer.domElement.requestPointerLock === 'function') {
    pointerLockRequested = true;
    try {
      const result = renderer.domElement.requestPointerLock();
      if (result?.catch) result.catch(() => { pointerLockRequested = false; });
    } catch {
      pointerLockRequested = false;
    }
  }
};
$('#newWorld').onclick = () => {
  localStorage.removeItem('voxelcraft-world');
  location.reload();
};
$('#closeCrafting').onclick = () => {
  $('#crafting').classList.add('hidden');
  if (typeof renderer.domElement.requestPointerLock === 'function') {
    pointerLockRequested = true;
    try {
      const result = renderer.domElement.requestPointerLock();
      if (result?.catch) result.catch(() => { pointerLockRequested = false; });
    } catch {
      pointerLockRequested = false;
    }
  }
};
$('#dimensionButton').onclick = changeDimension;
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement) {
    pointerLockRequested = false;
  } else if (pointerLockRequested) {
    pointerLockRequested = false;
  } else if (gameStarted && $('#crafting').classList.contains('hidden')) {
    gameStarted = false;
    $('#start').style.display = 'grid';
  }
});
document.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement !== renderer.domElement) return;
  player.yaw -= event.movementX * 0.0022;
  player.pitch -= event.movementY * 0.0022;
  player.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, player.pitch));
});
document.addEventListener('keydown', (event) => {
  keys[event.code] = true;
  if (event.repeat) return;
  if (event.code.startsWith('Digit')) {
    selected = (+event.code.slice(-1) - 1 + hotbarTypes.length) % hotbarTypes.length;
    renderHotbar();
  }
  if (event.code === 'Digit0') { selected = 9; renderHotbar(); }
  if (event.code === 'KeyE' && gameStarted) {
    if (document.exitPointerLock) document.exitPointerLock();
    $('#crafting').classList.remove('hidden');
    renderRecipes();
  }
  if (event.code === 'KeyG' && gameStarted) changeDimension();
});
document.addEventListener('keyup', (event) => { keys[event.code] = false; });
renderer.domElement.addEventListener('mousedown', (event) => {
  if (gameStarted) useTarget(event.button === 2);
});
renderer.domElement.addEventListener('contextmenu', (event) => event.preventDefault());
window.addEventListener('wheel', (event) => {
  selected = (selected + (event.deltaY > 0 ? 1 : -1) + hotbarTypes.length) % hotbarTypes.length;
  renderHotbar();
}, { passive: true });
window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

loadWorld();
scene.background.set(dimensionColors[currentDimension]);
scene.fog.color.set(dimensionColors[currentDimension]);
updateChunks(true);
renderHotbar();
renderRecipes();
camera.position.set(player.pos.x, player.pos.y + EYE_HEIGHT, player.pos.z);
let last = performance.now();
let hungerTimer = 0;
let time = 0.28;
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  attackCooldown = Math.max(0, attackCooldown - dt);
  if (gameStarted) updatePlayer(dt);
  time = (time + dt / 240) % 1;
  sun.position.set(Math.cos(time * Math.PI * 2) * 24, Math.max(-2, Math.sin(time * Math.PI * 2)) * 30, 12);
  sun.intensity = time > 0.42 && time < 0.58 ? 0.28 : 2.4;
  updateEntities(dt, time);
  hungerTimer += dt;
  if (hungerTimer > 55) {
    hungerTimer = 0;
    if (player.hunger > 0) player.hunger--;
    else player.health = Math.max(1, player.health - 1);
    renderHotbar();
    saveWorld();
  }
  const background = currentDimension === 'Oberwelt'
    ? (time > 0.42 && time < 0.58 ? '#081827' : dimensionColors.Oberwelt)
    : dimensionColors[currentDimension];
  scene.background.set(background);
  scene.fog.color.set(background);
  const target = getTarget();
  $('#targetName').textContent = target
    ? target.kind === 'entity' ? target.entity.kindLabel : (target.block.type === 'grass' ? 'Grasblock' : target.block.type)
    : '';
  renderer.render(scene, camera);
}
requestAnimationFrame(animate);
