// Run with Node 22+ from the repository root: node tests/direction.mjs
import assert from 'node:assert/strict';
import { Vector3 as V } from '../vendor/three.module.js';
import { createPlayer } from '../src/player.js';

const noop = () => {};
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-6, `${a} != ${b}`);
function fixture() {
  const input = { x:0, y:0, len:0 };
  const world = {
    spawnPoint:{ x:0, y:0, z:0, yaw:0 }, climbs:[], zones:[],
    queryAABB:noop, burst:noop, zipHandle:noop,
    rayCast:()=>null, findLanding:(x,y,z)=>[x,y+0.06,z],
    setPadHeading:angle=>{world.angle=angle},
  };
  const player = createPlayer(world, {
    getMoveInput:()=>input, keys:new Set(), flow:{timer:0}, sprintHeld:()=>false,
    crouchHeld:()=>false, onStat:noop, onToast:noop, onFlow:noop, onLand:noop,
  });
  return {world, input, ...player, tick:()=>player.update(1/120)};
}

for (const kind of ['bounce','boost']) {
  for (let i=0;i<10;i++) {
    const {P,world,input,tick}=fixture();
    P.yaw=0.71;
    const a=i*Math.PI/4;
    if(i<8) Object.assign(input,{x:Math.sin(a),y:Math.cos(a),len:1});
    if(i===8) P.vel.set(-6,0,0);
    const box={kind,max:new V(),launchSpeed:13,launchLift:15};
    world.rayCast=()=>({t:P.pos.y+0.5,box});
    tick();
    const x=i===8?-1:Math.sin((i===9?0:a)-0.71);
    const z=i===8?0:-Math.cos((i===9?0:a)-0.71);
    const speed=kind==='boost'?18.2:13;
    close(P.vel.x,speed*x); close(P.vel.z,speed*z);
    close(Math.cos(world.angle),x); close(-Math.sin(world.angle),z);
    close(P.yaw,0.71);
    if(kind==='bounce') close(P.vel.y,15);
  }
}

for(const sign of [-1,1]) for(const axis of ['x','z']) {
  const {P,world,tick,queueJump}=fixture();
  const tangent=new V(), wallNormal=new V();
  tangent[axis]=1;
  wallNormal[axis==='x'?'z':'x']=1;
  world.zones.push({name:'wallrunZone', tangent, wallNormal, face:new V(),
    min:new V(-10,-10,-10),max:new V(10,10,10),startT:-10,endT:10});
  P.vel[axis]=9*sign;
  tick();
  assert.equal(P.moveState,'wallrun');
  assert.equal(Math.sign(P.vel[axis]),sign);
  queueJump(); tick();
  assert.equal(P.moveState,'normal');
  assert.ok(P.vel.y>0 && P.vel[axis]*sign>0);
  close(tangent[axis],1);
}

for(const [x,z] of [[0,1],[1,0],[0,-1],[-1,0]]) {
  for(const mode of ['jump','top','bottom','fallback']) {
    const {P,world,input,tick,queueJump}=fixture();
    world.climbs.push({x:0,z:0,baseY:0,topY:5,dismount:new V(4,5.06,0),exitBottom:new V(-4,0.06,0)});
    P.pos.set(x*0.7,2,z*0.7);
    P.yaw=Math.atan2(x,z);
    Object.assign(input,{len:1,y:1});
    tick(); tick();
    assert.equal(P.moveState,'climb');
    close(P.pos.x,0.54*x); close(P.pos.z,0.54*z);
    if(mode==='jump') {
      P.yaw+=Math.PI/2;
      queueJump(); tick();
      close(P.vel.x,-4.6*z); close(P.vel.z,4.6*x);
      tick(); assert.equal(P.moveState,'normal');
    } else if(mode==='bottom') {
      input.y=-1; P.pos.y=0.1; tick();
      close(P.vel.x,3.2*x); close(P.vel.z,3.2*z);
    } else {
      if(mode==='fallback') world.findLanding=(x,y,z)=>x===4 && z===0?[4,5.06,0]:null;
      P.pos.y=4.9; tick();
      if(mode==='fallback') {close(P.pos.x,4);close(P.vel.length(),0);}
      else {close(P.vel.x,-3.8*x);close(P.vel.z,-3.8*z);}
    }
    assert.equal(P.moveState,'normal');
  }
}

{
  const {P,world,input,tick,queueInteract,queueJump}=fixture();
  world.zipHandle=()=>({end:'from',zd:{from:new V(0,5,0),to:new V(0,0,-20),releaseT:0.95}});
  queueInteract();tick();
  assert.equal(P.moveState,'zipline');
  Object.assign(input,{x:1,len:1});
  queueJump();tick();
  close(P.vel.x,8.6);close(P.vel.z,0);
}
console.log('Direction checks passed: pads, walls, pipes, zip release');
