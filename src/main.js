import * as THREE from 'three';
import './style.css';

const $ = (s) => document.querySelector(s);
const WORLD_SIZE = 30;
const blocks = new Map();
const meshes = new Map();
const names = {
  grass:'#73a94b', dirt:'#83562f', stone:'#85878a', sand:'#d8c17a',
  wood:'#76502e', leaves:'#3d7b38', plank:'#b98a50', glass:'#9ed8dc',
  brick:'#a85c4c', water:'#397ec8', bedrock:'#3b3b3b'
};
const inventory = { grass:12, dirt:8, stone:4, sand:4, wood:6, leaves:3, brick:2 };
const hotbarTypes = ['grass','dirt','stone','wood','plank','brick','glass','sand','leaves'];
let selected = 0;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#77b8df');
scene.fog = new THREE.Fog('#77b8df',24,48);
const camera = new THREE.PerspectiveCamera(75,innerWidth/innerHeight,.05,100);
camera.rotation.order='YXZ';
const renderer=new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.setSize(innerWidth,innerHeight);
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=THREE.PCFShadowMap;
$('#game').appendChild(renderer.domElement);

scene.add(new THREE.HemisphereLight('#dbefff','#5b4b32',1.5));
const sun=new THREE.DirectionalLight('#fff4cf',2.2);
sun.position.set(-15,28,10); sun.castShadow=true;
sun.shadow.mapSize.set(1024,1024);
scene.add(sun);

const boxGeo=new THREE.BoxGeometry(1,1,1);
const materials={};
function materialFor(type){
  if(!materials[type]){
    const transparent=type==='water'||type==='glass';
    materials[type]=new THREE.MeshLambertMaterial({color:names[type]||'#999',transparent,opacity:transparent?(type==='glass'?0.55:0.72):1});
  }
  return materials[type];
}
function key(x,y,z){ return `${x},${y},${z}`; }
function noise(x,z){ return Math.floor(4+Math.sin(x*.28+3)*2+Math.cos(z*.22)*1.5+Math.sin((x+z)*.11)); }
function addBlock(x,y,z,type){
  if(blocks.has(key(x,y,z)))return;
  blocks.set(key(x,y,z),type);
  const mesh=new THREE.Mesh(boxGeo,materialFor(type));
  mesh.position.set(x+.5,y+.5,z+.5);
  mesh.castShadow=type!=='water'; mesh.receiveShadow=true;
  mesh.userData.block={x,y,z,type};
  scene.add(mesh); meshes.set(key(x,y,z),mesh);
}
function removeBlock(x,y,z){
  const k=key(x,y,z), mesh=meshes.get(k), type=blocks.get(k);
  if(!mesh)return;
  scene.remove(mesh); meshes.delete(k); blocks.delete(k);
  inventory[type]=(inventory[type]||0)+1;
  renderHotbar(); saveWorld();
}
function generateWorld(saved){
  if(saved){
    saved.forEach(b=>addBlock(b.x,b.y,b.z,b.type)); return;
  }
  for(let x=-WORLD_SIZE/2;x<WORLD_SIZE/2;x++){
    for(let z=-WORLD_SIZE/2;z<WORLD_SIZE/2;z++){
      const h=noise(x,z);
      for(let y=-3;y<=h;y++){
        let type=y===-3?'bedrock':y===h?'grass':y>h-3?'dirt':'stone';
        if(y>h-3&&h<=4&&(x*z)%3===0)type='sand';
        addBlock(x,y,z,type);
      }
      if((x*17-z*11)%83===0){
        addBlock(x,h+1,z,'wood'); addBlock(x,h+2,z,'wood'); addBlock(x,h+3,z,'wood');
        for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++)if(dx||dz)addBlock(x+dx,h+3,z+dz,'leaves');
        addBlock(x,h+4,z,'leaves');
      }
    }
  }
}

const player={pos:new THREE.Vector3(0,9,7),vel:new THREE.Vector3(),yaw:0,pitch:0,grounded:false,health:10,hunger:10};
const keys={};
const raycaster=new THREE.Raycaster(); raycaster.far=6;
function renderHotbar(){
  $('#hotbar').innerHTML=hotbarTypes.map((type,i)=>`<div class="slot ${i===selected?'selected':''}"><span class="key">${i+1}</span><div class="block-icon" style="background:${names[type]}"></div><span class="count">${inventory[type]||0}</span></div>`).join('');
  $('#hearts').textContent='♥'.repeat(player.health)+'♡'.repeat(10-player.health);
  $('#hunger').textContent='◆'.repeat(player.hunger)+'◇'.repeat(10-player.hunger);
}
function solidAt(x,y,z){const type=blocks.get(key(Math.floor(x),Math.floor(y),Math.floor(z)));return type&&type!=='water';}
function playerCollides(pos){
  const points=[[-.28,-.9,-.28],[.28,-.9,-.28],[-.28,-.9,.28],[.28,-.9,.28],[-.28,.85,-.28],[.28,.85,-.28],[-.28,.85,.28],[.28,.85,.28]];
  return points.some(([dx,dy,dz])=>solidAt(pos.x+dx,pos.y+dy,pos.z+dz));
}
function updatePlayer(dt){
  const forward=new THREE.Vector3(-Math.sin(player.yaw),0,-Math.cos(player.yaw));
  const right=new THREE.Vector3(Math.cos(player.yaw),0,-Math.sin(player.yaw));
  const move=new THREE.Vector3();
  if(keys.KeyW)move.add(forward); if(keys.KeyS)move.sub(forward);
  if(keys.KeyD)move.add(right); if(keys.KeyA)move.sub(right);
  if(move.lengthSq())move.normalize();
  const speed=keys.ShiftLeft?7:5;
  player.vel.x=move.x*speed; player.vel.z=move.z*speed; player.vel.y-=18*dt;
  if(keys.Space&&player.grounded){player.vel.y=8;player.grounded=false;}
  const oldY=player.pos.y;
  player.pos.x+=player.vel.x*dt;if(playerCollides(player.pos))player.pos.x-=player.vel.x*dt;
  player.pos.z+=player.vel.z*dt;if(playerCollides(player.pos))player.pos.z-=player.vel.z*dt;
  player.pos.y+=player.vel.y*dt;
  if(playerCollides(player.pos)){player.pos.y=oldY;if(player.vel.y<0)player.grounded=true;player.vel.y=0;}else player.grounded=false;
  if(player.pos.y<-8){player.pos.set(0,10,7);player.health=Math.max(1,player.health-2);renderHotbar();}
  camera.position.copy(player.pos);camera.rotation.set(player.pitch,player.yaw,0);
}
function getTarget(){
  raycaster.setFromCamera(new THREE.Vector2(0,0),camera);
  const hits=raycaster.intersectObjects([...meshes.values()],false);
  return hits.find(h=>h.distance<=6)||null;
}
function toast(text){
  $('#toast').textContent=text;$('#toast').classList.add('show');
  clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#toast').classList.remove('show'),1400);
}
function useTarget(place){
  const hit=getTarget();if(!hit)return;
  const p=hit.object.position;
  if(place){
    const type=hotbarTypes[selected];
    if(!(inventory[type]>0)){toast('Nicht genug Vorrat');return;}
    const n=hit.face.normal.clone();
    const x=Math.round(p.x-.5+n.x),y=Math.round(p.y-.5+n.y),z=Math.round(p.z-.5+n.z);
    if(blocks.has(key(x,y,z)))return;
    if(Math.abs(x-player.pos.x)<.5&&Math.abs(z-player.pos.z)<.5&&y>=player.pos.y-1&&y<=player.pos.y+1)return;
    addBlock(x,y,z,type);inventory[type]--;renderHotbar();saveWorld();
  }else{
    const b=hit.object.userData.block;
    if(b.type==='bedrock'){toast('Grundgestein kann nicht abgebaut werden');return;}
    removeBlock(b.x,b.y,b.z);
  }
}
const recipes=[
  {name:'Holzbretter',cost:'Holz 2',result:'plank',needs:{wood:2}},
  {name:'Steinziegel',cost:'Stein 4',result:'brick',needs:{stone:4}},
  {name:'Glas',cost:'Sand 4',result:'glass',needs:{sand:4}},
];
function renderRecipes(){
  $('#recipes').innerHTML=recipes.map((r,i)=>`<div class="recipe" data-i="${i}"><strong>${r.name}</strong><br><span class="cost">${r.cost}</span></div>`).join('');
  [...document.querySelectorAll('.recipe')].forEach(el=>el.onclick=()=>{
    const r=recipes[+el.dataset.i];
    if(Object.entries(r.needs).every(([k,n])=>(inventory[k]||0)>=n)){
      Object.entries(r.needs).forEach(([k,n])=>inventory[k]-=n);
      inventory[r.result]=(inventory[r.result]||0)+1;toast(`${r.name} hergestellt`);renderHotbar();
    }else toast('Nicht genug Materialien');
  });
}
function saveWorld(){
  const data=[...blocks.entries()].map(([k,type])=>{const [x,y,z]=k.split(',').map(Number);return{x,y,z,type};});
  localStorage.setItem('voxelcraft-world',JSON.stringify({player:{x:player.pos.x,y:player.pos.y,z:player.pos.z},blocks:data,inventory}));
}
function loadWorld(){
  const raw=localStorage.getItem('voxelcraft-world');if(!raw)return false;
  try{
    const data=JSON.parse(raw);generateWorld(data.blocks);
    if(data.player)player.pos.set(data.player.x,data.player.y,data.player.z);
    Object.assign(inventory,data.inventory||{});return true;
  }catch{return false;}
}

$('#play').onclick=()=>{$('#start').style.display='none';renderer.domElement.requestPointerLock();};
$('#newWorld').onclick=()=>{localStorage.removeItem('voxelcraft-world');location.reload();};
$('#closeCrafting').onclick=()=>{$('#crafting').classList.add('hidden');renderer.domElement.requestPointerLock();};
document.addEventListener('pointerlockchange',()=>{if(!document.pointerLockElement&&$('#crafting').classList.contains('hidden'))$('#start').style.display='grid';});
document.addEventListener('mousemove',e=>{if(document.pointerLockElement!==renderer.domElement)return;player.yaw-=e.movementX*.0022;player.pitch-=e.movementY*.0022;player.pitch=Math.max(-Math.PI/2,Math.min(Math.PI/2,player.pitch));});
document.addEventListener('keydown',e=>{
  keys[e.code]=true;
  if(e.code.startsWith('Digit')){selected=(+e.code.slice(-1)-1+9)%9;renderHotbar();}
  if(e.code==='KeyE'){document.exitPointerLock();$('#crafting').classList.remove('hidden');renderRecipes();}
});
document.addEventListener('keyup',e=>keys[e.code]=false);
renderer.domElement.addEventListener('mousedown',e=>{if(document.pointerLockElement===renderer.domElement)useTarget(e.button===2);});
renderer.domElement.addEventListener('contextmenu',e=>e.preventDefault());
window.addEventListener('wheel',e=>{selected=(selected+(e.deltaY>0?1:-1)+9)%9;renderHotbar();},{passive:true});
window.addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});

if(!loadWorld())generateWorld();
renderHotbar();renderRecipes();camera.position.copy(player.pos);
let last=performance.now(),hungerTimer=0,time=.25;
function animate(now){
  requestAnimationFrame(animate);
  const dt=Math.min((now-last)/1000,.05);last=now;
  if(document.pointerLockElement===renderer.domElement)updatePlayer(dt);
  time=(time+dt/180)%1;
  sun.position.set(Math.cos(time*Math.PI*2)*18,Math.max(-2,Math.sin(time*Math.PI*2))*28,12);
  const night=time>.42&&time<.58;
  scene.background.set(night?'#081827':'#77b8df');scene.fog.color.copy(scene.background);
  const hit=getTarget();
  $('#targetName').textContent=hit?(hit.object.userData.block.type==='grass'?'Grasblock':hit.object.userData.block.type):'';
  hungerTimer+=dt;if(hungerTimer>60&&player.hunger>0){player.hunger--;hungerTimer=0;renderHotbar();saveWorld();}
  renderer.render(scene,camera);
}
requestAnimationFrame(animate);
