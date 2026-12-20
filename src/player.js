import * as THREE from '../vendor/three.module.js';
import { clamp, lerp, damp, dampAngle, PHYS } from './util.js';
import { audio } from './audio.js';
import { skillEffect } from './profile.js';

/* =========================================================================
   玩家控制器 —— 镜之边缘风格第一人称跑酷
   ------------------------------------------------------------------------
   状态机：normal / crouch / slide / roll / mantle / vault / wallrun /
           climb / zipline / turn / dead
   连贯性设计：
   · 蹬墙跑冷却 + 连锁，墙面跳后仍可接住下一面墙
   · 落地保留全部水平动量；高冲击自动翻滚提速
   · 翻越 / 攀抓 / 滑铲 / 滑索全程不打断速度
   · 冲刺 180° 急转（S），像 Faith 一样贴地掉头
   ========================================================================= */

/* 射线过滤谓词提到模块级，避免每次调用都新建闭包（物理子步每帧会调用多次） */
const notZone = (b) => b.kind !== 'zone';
const isVaultable = (b) => b.kind === 'solid' && !b.street && !b.building;
const isMantleable = (b) => b.kind === 'solid' && b.mantle === true;

const TWO_PI = Math.PI * 2;
const HALF_PI = Math.PI * 0.5;
const THREE_HALF_PI = Math.PI * 1.5;

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function createPlayer(world, hooks) {
  const P = {
    pos: new THREE.Vector3(world.spawnPoint.x, world.spawnPoint.y + 0.06, world.spawnPoint.z),
    vel: new THREE.Vector3(),
    yaw: world.spawnPoint.yaw,
    pitch: 0,
    roll: 0,
    rollAnim: 0,
    height: PHYS.PLAYER_HEIGHT,
    eye: PHYS.EYE_HEIGHT,
    grounded: false,
    coyote: 0,
    jumpBuffer: 0,
    stamina: 100,
    exhausted: false,
    momentum: 0,
    moveState: 'normal',
    stateTime: 0,
    slide: null,
    mantle: null,
    vault: null,
    wallrun: null,
    climb: null,
    zipline: null,
    turn: null,
    deadTimer: 0,
    fallStartY: world.spawnPoint.y,
    airTime: 0,
    impact: 0,
    stepTimer: 0,
    stepPhase: 0,      /* 0..1 步幅相位（向后兼容），每次落脚归零 */
    stridePhase: 0,    /* [0, 2π) 连续完整步态相位：π/2 左脚落脚，3π/2 右脚落脚 */
    stepKick: 0,       /* 落脚冲击（0..1），供摄影机做短促的下沉 + 侧倾脉冲 */
    foot: 0,
    bobTime: 0,
    bobY: 0,
    bobX: 0,
    landDip: 0,
    landVel: 0,        /* 落地缓冲弹簧速度 */
    fovKick: 0,
    trauma: 0,
    damageFlash: 0,
    /* 镜头调度遥测 & 事件队列 */
    speedNorm: 0,
    localVelX: 0,
    localVelZ: 0,
    accelZ: 0,
    yawRate: 0,
    wallSide: 0,       /* +1 墙在右侧，-1 墙在左侧，0 非蹬墙跑 */
    wallNormal: new THREE.Vector3(),
    slideSide: 1,      /* -1 | +1 滑铲倾侧方向 */
    vaultSide: 1,      /* -1 | +1 翻越/攀抓撑手侧 */
    turnDir: 1,        /* -1 | +1 180° 急转方向 */
    lastFallSpeed: 0,
    stateProgress: 0,  /* 0..1 动作归一化进度（vault/mantle/slide/roll/turn/climb/zipline/wallrun） */
    camEvents: [],
    climbStepAcc: 0,
    climbFoot: 0,
    slideSoundAcc: 0,
    wallCooldown: 0,
    onBounce: false,
    boostCd: 0,
    climbCooldown: 0,
    updraftSoundCd: 0,
    surface: 'concrete',
    lastSafe: { pos: new THREE.Vector3(world.spawnPoint.x, world.spawnPoint.y + 0.06, world.spawnPoint.z), yaw: world.spawnPoint.yaw },
    safeTimer: 0,
    deathReason: '',
    dashCd: 0,
    perfectRollWindow: 0,
  };

  let jumpQueued = false;
  let interactTimer = 0;
  let vaultBoostWindow = 0;
  let lastYaw = P.yaw;
  let lastVelX = 0;
  let lastVelZ = 0;
  P.physSteps = 0;

  function pushCamEvent(type, data = null) {
    if (P.camEvents.length >= 32) P.camEvents.shift();
    P.camEvents.push(data ? Object.assign({ type }, data) : { type });
  }
  P.pushCamEvent = pushCamEvent;

  /* 零分配热路径：所有逐帧运算复用同一批临时向量 */
  const _fwd = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _probe = new THREE.Vector3();
  const _wish = new THREE.Vector3();
  const _zipDir = new THREE.Vector3();
  const _zipTmp = new THREE.Vector3();
  const forwardVec = () => { _fwd.set(-Math.sin(P.yaw), 0, -Math.cos(P.yaw)); return _fwd; };
  const rightVec = () => { _right.set(Math.cos(P.yaw), 0, -Math.sin(P.yaw)); return _right; };
  const horizSpeed = () => Math.hypot(P.vel.x, P.vel.z);

  // 统一键鼠、手柄和触屏。返回值为临时向量，不写回共享的地图数据。
  const _heading = new THREE.Vector3();
  function heading(move, coast = true) {
    if (move.len > 0.1) {
      return _heading.copy(rightVec()).multiplyScalar(move.x)
        .addScaledVector(forwardVec(), move.y).normalize();
    }
    if (coast && horizSpeed() > 0.4) return _heading.set(P.vel.x, 0, P.vel.z).normalize();
    return _heading.copy(forwardVec());
  }

  /* 计算墙面位于玩家左侧(-1)还是右侧(+1)：
     wallNormal 从墙面指向开放空间（远离墙面），
     若 wallNormal · right > 0，法线指向右侧 → 墙在左侧(-1)；
     若 wallNormal · right < 0，法线指向左侧 → 墙在右侧(+1)。 */
  function computeWallSide(normal, tangent) {
    if (!normal) return 0;
    const rv = rightVec();
    let d = normal.x * rv.x + normal.z * rv.z;
    if (Math.abs(d) < 0.15 && tangent) {
      /* 若玩家视线短暂偏向墙内，用跑道切向推导出的右向量 (-tz, 0, tx) 兜底 */
      d = normal.x * (-tangent.z) + normal.z * tangent.x;
    }
    if (d > 0) return -1;
    if (d < 0) return 1;
    return -1;
  }

  /* 步态相位推进：连续 [0, 2π) 生物力学时钟，π/2 触发左脚，3π/2 触发右脚 */
  function advanceStrideClock(dt, hs, isWallrun = false) {
    const speedNorm = clamp(hs / PHYS.SPRINT_SPEED, 0, 1.3);
    const baseHz = lerp(1.65, 2.85, smoothstep(0.08, 1.0, speedNorm));
    const stepHz = isWallrun ? Math.max(baseHz, 3.05) : (P.moveState === 'crouch' ? baseHz * 0.86 : baseHz);
    const omega = Math.PI * stepHz;
    const prev = P.stridePhase;
    const rawNext = prev + omega * dt;
    const next = rawNext % TWO_PI;
    const crossedLeft = (prev < HALF_PI && rawNext >= HALF_PI) || rawNext >= TWO_PI + HALF_PI;
    const crossedRight = (prev < THREE_HALF_PI && rawNext >= THREE_HALF_PI) || rawNext >= TWO_PI + THREE_HALF_PI;
    P.stridePhase = next;
    /* 向后兼容字段：stepPhase 在每次落脚 trough 处归零并在 [0, 1) 推进，bobTime 同步步频 */
    const sinceTrough = ((next - HALF_PI) % Math.PI + Math.PI) % Math.PI;
    P.stepPhase = sinceTrough / Math.PI;
    P.bobTime += omega * dt * 0.87;
    P.stepTimer = (1 - P.stepPhase) / Math.max(0.5, stepHz);

    if (crossedLeft) {
      P.foot = 0;
      P.stepKick = clamp(speedNorm, 0.25, 1);
      audio.footstep(isWallrun ? 'metal' : P.surface, isWallrun ? hs * 0.72 : hs, 0);
      pushCamEvent('footstep', { side: -1, speedNorm, wall: isWallrun });
    }
    if (crossedRight) {
      P.foot = 1;
      P.stepKick = clamp(speedNorm, 0.25, 1);
      audio.footstep(isWallrun ? 'metal' : P.surface, isWallrun ? hs * 0.72 : hs, 1);
      pushCamEvent('footstep', { side: 1, speedNorm, wall: isWallrun });
    }
  }

  function queueJump() { jumpQueued = true; }
  function queueInteract() { interactTimer = 0.32; P.interactTimer = 0.32; }

  function setState(s) {
    P.moveState = s;
    P.stateTime = 0;
  }

  function gain(base, label) {
    if (P.moveState === 'dead') return;
    hooks.onFlow(base, label);
  }
  function stat(key, n = 1) { hooks.onStat(key, n); }

  /* ------------------------------------------------------ 碰撞 */
  const sweepMin = new THREE.Vector3();
  const sweepMax = new THREE.Vector3();
  const sweepOut = [];

  function resolveCollisions() {
    let bounceBox = null;
    const height = P.height;
    for (let iter = 0; iter < 3; iter++) {
      sweepMin.set(P.pos.x - PHYS.PLAYER_RADIUS - 0.05, P.pos.y - 0.02, P.pos.z - PHYS.PLAYER_RADIUS - 0.05);
      sweepMax.set(P.pos.x + PHYS.PLAYER_RADIUS + 0.05, P.pos.y + height + 0.02, P.pos.z + PHYS.PLAYER_RADIUS + 0.05);
      world.queryAABB(sweepMin, sweepMax, sweepOut);
      for (const b of sweepOut) {
        const pminx = P.pos.x - PHYS.PLAYER_RADIUS, pmaxx = P.pos.x + PHYS.PLAYER_RADIUS;
        const pminy = P.pos.y, pmaxy = P.pos.y + height;
        const pminz = P.pos.z - PHYS.PLAYER_RADIUS, pmaxz = P.pos.z + PHYS.PLAYER_RADIUS;
        const ox = Math.min(pmaxx, b.max.x) - Math.max(pminx, b.min.x);
        const oy = Math.min(pmaxy, b.max.y) - Math.max(pminy, b.min.y);
        const oz = Math.min(pmaxz, b.max.z) - Math.max(pminz, b.min.z);
        if (ox <= 0 || oy <= 0 || oz <= 0) continue;
        const cy = P.pos.y + height * 0.5;
        const bcy = (b.min.y + b.max.y) * 0.5;
        const stepUp = b.max.y - P.pos.y;
        if (oy <= PHYS.AUTO_STEP_MAX + 0.06 && stepUp >= 0.02 && stepUp <= PHYS.AUTO_STEP_MAX && P.vel.y <= 0.01) {
          if (P.vel.y < 0) P.vel.y = 0;
          P.pos.y = b.max.y;
          P.surface = b.surface || 'concrete';
          if (b.kind === 'bounce') bounceBox = b;
          continue;
        }
        if (oy < ox && oy < oz) {
          if (cy > bcy) {
            if (P.vel.y < 0) P.vel.y = 0;
            P.pos.y = b.max.y;
            P.surface = b.surface || 'concrete';
            if (b.kind === 'bounce') bounceBox = b;
          } else {
            if (P.vel.y > 0) P.vel.y = 0;
            P.pos.y = b.min.y - height;
          }
        } else if (ox <= oz) {
          if (P.pos.x < (b.min.x + b.max.x) * 0.5) P.pos.x = b.min.x - PHYS.PLAYER_RADIUS;
          else P.pos.x = b.max.x + PHYS.PLAYER_RADIUS;
          P.vel.x = 0;
        } else {
          if (P.pos.z < (b.min.z + b.max.z) * 0.5) P.pos.z = b.min.z - PHYS.PLAYER_RADIUS;
          else P.pos.z = b.max.z + PHYS.PLAYER_RADIUS;
          P.vel.z = 0;
        }
      }
    }
    return bounceBox;
  }

  const downDir = new THREE.Vector3(0, -1, 0);
  const groundOut = [];

  function findGround() {
    if (P.vel.y > 0.6) { P.grounded = false; return null; }
    _probe.set(P.pos.x, P.pos.y + 0.5, P.pos.z);
    const hit = world.rayCast(_probe, downDir, 0.96, notZone);
    if (hit) {
      const gy = _probe.y - hit.t;
      if (gy >= P.pos.y - 0.36 && gy <= P.pos.y + 0.07) {
        if (gy < P.pos.y) P.pos.y = gy;
        P.vel.y = Math.min(P.vel.y, 0);
        P.grounded = true;
        P.surface = hit.box.surface || 'concrete';
        return hit.box;
      }
    }
    groundOut.length = 0;
    world.queryAABB(
      sweepMin.set(P.pos.x - PHYS.PLAYER_RADIUS, P.pos.y - 0.4, P.pos.z - PHYS.PLAYER_RADIUS),
      sweepMax.set(P.pos.x + PHYS.PLAYER_RADIUS, P.pos.y + 0.08, P.pos.z + PHYS.PLAYER_RADIUS),
      groundOut,
    );
    let best = null, bestScore = Infinity;
    for (const b of groundOut) {
      if (b.kind === 'zone') continue;
      const top = b.max.y;
      if (top < P.pos.y - 0.4 || top > P.pos.y + 0.07) continue;
      const score = (P.pos.x - (b.min.x + b.max.x) / 2) ** 2 + (P.pos.z - (b.min.z + b.max.z) / 2) ** 2;
      if (score < bestScore) { bestScore = score; best = b; }
    }
    if (best) {
      if (best.max.y < P.pos.y) P.pos.y = best.max.y;
      P.vel.y = Math.min(P.vel.y, 0);
      P.grounded = true;
      P.surface = best.surface || 'concrete';
      return best;
    }
    P.grounded = false;
    return null;
  }

  function findVaultObstacle() {
    const fwd = forwardVec();
    for (const probeY of [0.95, 0.6, 0.35, 1.25]) {
      _probe.set(P.pos.x, P.pos.y + probeY, P.pos.z);
      const hit = world.rayCast(_probe, fwd, 1.6, isVaultable);
      if (!hit) continue;
      const top = hit.box.max.y;
      const d = top - P.pos.y;
      if (d < 0.3 || d > 1.5) continue;
      if (hit.box.min.y > P.pos.y + probeY + 0.15) continue;
      return { hit, top };
    }
    return null;
  }

  function findLedge() {
    const fwd = forwardVec();
    let hit = null;
    for (const probeY of [0.95, 1.5]) {
      _probe.set(P.pos.x, P.pos.y + probeY, P.pos.z);
      const h = world.rayCast(_probe, fwd, 1.35, isMantleable);
      if (h) { hit = h; break; }
    }
    if (!hit) return null;
    const top = hit.box.max.y;
    const d = top - P.pos.y;
    if (d < 0.35 || d > 2.7) return null;
    if (Math.abs(hit.normal.y) > 0.4) return null;
    let tx = P.pos.x, tz = P.pos.z;
    if (Math.abs(hit.normal.x) > 0.5) tx = hit.normal.x < 0 ? hit.box.min.x + PHYS.PLAYER_RADIUS : hit.box.max.x - PHYS.PLAYER_RADIUS;
    if (Math.abs(hit.normal.z) > 0.5) tz = hit.normal.z < 0 ? hit.box.min.z + PHYS.PLAYER_RADIUS : hit.box.max.z - PHYS.PLAYER_RADIUS;
    return { start: P.pos.clone(), end: new THREE.Vector3(tx, top, tz), top, normal: hit.normal.clone() };
  }

  /* ------------------------------------------------------ 动作 */
  function triggerDash() {
    if (P.moveState === 'dead' || P.moveState === 'climb' || P.moveState === 'zipline' || P.moveState === 'mantle') return false;
    if (P.dashCd > 0 || P.stamina < 24) return false;
    const fwd = forwardVec();
    const boost = Math.max(15.2, horizSpeed() + 4.4) * skillEffect.sprintMult();
    P.vel.x = fwd.x * boost;
    P.vel.z = fwd.z * boost;
    if (!P.grounded) P.vel.y = Math.max(P.vel.y, 4.2);
    P.stamina = Math.max(0, P.stamina - 24 * skillEffect.staminaMult());
    P.dashCd = skillEffect.dashCd();
    P.momentum = 1.0;
    P.fovKick = Math.max(P.fovKick, 8.5);
    P.trauma = Math.max(P.trauma, 0.22);
    pushCamEvent('dash', { pad: false });
    audio.dash();
    gain(75, 'FOCUS DASH');
    world.burst(new THREE.Vector3(P.pos.x, P.pos.y + 1.0, P.pos.z), 0x5ad7ff, 18, { life: 0.45, spread: 2.6, upBias: 0.3, gravity: 2, additive: true, size: 0.14 });
    return true;
  }

  function queuePerfectRoll() {
    P.perfectRollWindow = 0.28;
  }

  function doJump() {
    const wasSlide = P.moveState === 'slide';
    const fromVault = vaultBoostWindow > 0;
    vaultBoostWindow = 0;
    if (P.moveState === 'crouch' || wasSlide) {
      P.moveState = 'normal';
      P.slide = null;
      audio.stopLoop('slide');
    }
    P.vel.y = wasSlide ? PHYS.JUMP_VEL * 1.06 : PHYS.JUMP_VEL;
    if (wasSlide) {
      const hs0 = horizSpeed();
      if (hs0 > 4) {
        const scale = Math.min(1.16, (hs0 + 1.8) / hs0);
        P.vel.x *= scale;
        P.vel.z *= scale;
      }
      P.fovKick = Math.max(P.fovKick, 5.5);
      gain(65, 'SLIDE-HOP');
      audio.slideHop();
    } else {
      if (horizSpeed() > 8.5) gain(25, 'JUMP');
      audio.jump();
    }
    P.grounded = false;
    P.coyote = 0;
    P.jumpBuffer = 0;
    P.fallStartY = P.pos.y;
    pushCamEvent('jump', { fromWall: false, fromSlide: wasSlide, fromVault });
    stat('jumps');
    world.burst(new THREE.Vector3(P.pos.x, P.pos.y + 0.08, P.pos.z), wasSlide ? 0x5ad7ff : 0xd8dee2, 12, { life: 0.4, spread: 1.2, upBias: 0.4, gravity: 3 });
  }

  function startVault(v) {
    const sp0 = horizSpeed();
    const mv = hooks.getMoveInput();
    P.vaultSide = Math.abs(mv.x) > 0.2 ? (mv.x > 0 ? 1 : -1) : (P.foot ? -1 : 1);
    setState('vault');
    P.vel.set(0, 0, 0);
    const n = v.hit.normal;
    const box = v.hit.box;
    let tx = P.pos.x, tz = P.pos.z;
    if (Math.abs(n.x) > 0.5) tx = n.x < 0 ? box.max.x + PHYS.PLAYER_RADIUS + 0.05 : box.min.x - PHYS.PLAYER_RADIUS - 0.05;
    if (Math.abs(n.z) > 0.5) tz = n.z < 0 ? box.max.z + PHYS.PLAYER_RADIUS + 0.05 : box.min.z - PHYS.PLAYER_RADIUS - 0.05;
    P.vault = { start: P.pos.clone(), end: new THREE.Vector3(tx, P.pos.y, tz), top: v.top, t: 0, dur: 0.5, enterSpeed: sp0 };
    pushCamEvent('vaultStart', { side: P.vaultSide });
    stat('vaults');
    gain(60, 'VAULT');
    audio.vault();
    world.burst(new THREE.Vector3(P.pos.x, P.pos.y + 0.3, P.pos.z), 0xcfd8dc, 10, { life: 0.35, spread: 1.4, upBias: 0.8 });
  }

  function startMantle(ledge) {
    P.vaultSide = P.foot ? -1 : 1;
    setState('mantle');
    P.vel.set(0, 0, 0);
    P.mantle = { start: ledge.start.clone(), end: ledge.end.clone(), t: 0, dur: 0.52, normal: ledge.normal };
    pushCamEvent('mantleStart', { side: P.vaultSide });
    stat('mantles');
    gain(70, 'MANTLE');
    audio.mantle();
    world.burst(new THREE.Vector3(P.pos.x, P.pos.y + 1.2, P.pos.z), 0xff5544, 9, { life: 0.4, spread: 1.5, upBias: 0.7 });
  }

  function enterSlide() {
    const mv = hooks.getMoveInput();
    P.slideSide = Math.abs(mv.x) > 0.2 ? (mv.x > 0 ? 1 : -1)
      : (Math.abs(P.localVelX) > 0.8 ? (P.localVelX > 0 ? 1 : -1) : (P.foot ? 1 : -1));
    setState('slide');
    /* 不再凭空提速：滑铲只保留进入时的真实速度（原为 clamp(hs,8.2,14.2)，会白送速度） */
    const sp = clamp(horizSpeed(), 7.2, 14.2);
    const dir = new THREE.Vector3(P.vel.x, 0, P.vel.z);
    if (dir.lengthSq() < 1e-6) dir.copy(forwardVec());
    else dir.normalize();
    P.slide = { dir, time: 1.0, dur: 1.0, speed: sp };
    P.vel.x = P.slide.dir.x * sp;
    P.vel.z = P.slide.dir.z * sp;
    pushCamEvent('slideStart', { side: P.slideSide });
    stat('slides');
    gain(40, 'SLIDE');
    audio.startLoop('slide', 0.05);
    audio.setLoop('slide', { gain: 0.07, freq: 800 }, 0.08);
    world.burst(new THREE.Vector3(P.pos.x, P.pos.y + 0.1, P.pos.z), 0xd8dee2, 14, { life: 0.5, spread: 2.5, upBias: 0.5, gravity: 4 });
    P.fovKick = 3.5;
  }

  // 墙跑会跨过常规碰撞分支。移动前检查整段包围盒，包含吸附位移、
  // 头顶和脚下。仅容忍接触面的浮点误差，不能忽略相交的其他跑墙。
  const wallTarget = new THREE.Vector3();
  function wallPathClear(target) {
    const skin = 1e-5;
    const r = PHYS.PLAYER_RADIUS - skin;
    sweepMin.set(Math.min(P.pos.x, target.x) - r, Math.min(P.pos.y, target.y) + skin,
      Math.min(P.pos.z, target.z) - r);
    sweepMax.set(Math.max(P.pos.x, target.x) + r, Math.max(P.pos.y, target.y) + Math.max(P.height, PHYS.PLAYER_HEIGHT) - skin,
      Math.max(P.pos.z, target.z) + r);
    world.queryAABB(sweepMin, sweepMax, sweepOut);
    return sweepOut.length === 0;
  }

  function canAttach(zone) {
    const dist = P.pos.dot(zone.wallNormal) - zone.face.dot(zone.wallNormal);
    if (dist < 0) return false;
    wallTarget.copy(P.pos).addScaledVector(zone.wallNormal, PHYS.PLAYER_RADIUS - dist);
    return wallPathClear(wallTarget);
  }

  function leaveWall() {
    P.moveState = 'normal';
    P.wallrun = null;
    P.wallSide = 0;
    P.wallNormal.set(0, 0, 0);
    P.wallCooldown = PHYS.WALLRUN_COOLDOWN;
    audio.stopLoop('wall', 0.12);
  }

  function enterWallrun(zone) {
    setState('wallrun');
    const reverse = P.vel.dot(zone.tangent) < 0;
    const tangent = zone.tangent.clone().multiplyScalar(reverse ? -1 : 1);
    P.wallrun = { zone, tangent, endT: reverse ? -zone.startT : zone.endT, time: 0 };
    P.wallNormal.copy(zone.wallNormal);
    P.wallSide = computeWallSide(zone.wallNormal, tangent);
    const sp = Math.max(PHYS.SPRINT_SPEED, horizSpeed() * 0.95);
    P.vel.set(tangent.x * sp, Math.min(P.vel.y, 1.2), tangent.z * sp);
    P.fallStartY = P.pos.y;
    P.wallCooldown = 0;
    pushCamEvent('wallrunStart', { side: P.wallSide });
    stat('wallruns');
    gain(120, 'WALLRUN');
    audio.startLoop('wall', 0.05);
    const side = zone.wallNormal.clone().multiplyScalar(-PHYS.PLAYER_RADIUS);
    world.burst(new THREE.Vector3(P.pos.x + side.x, P.pos.y + 0.4, P.pos.z + side.z), 0xff5544, 14, { life: 0.5, spread: 1.8, upBias: 0.5 });
  }

  function wallJump(auto) {
    const z = P.wallrun ? P.wallrun.zone : null;
    const prevWallSide = P.wallSide || (z ? computeWallSide(z.wallNormal, P.wallrun.tangent) : -1);
    const normal = z ? z.wallNormal : forwardVec().negate();
    const tangent = z ? P.wallrun.tangent : new THREE.Vector3(P.vel.x, 0, P.vel.z).normalize();
    const speed = Math.max(11.2, horizSpeed());
    P.vel.set(
      tangent.x * speed + normal.x * 4.8,
      7.3,
      tangent.z * speed + normal.z * 4.8,
    );
    leaveWall();
    P.grounded = false;
    P.coyote = 0;
    P.fallStartY = P.pos.y;
    P.fovKick = 4.5;
    P.trauma = Math.max(P.trauma, 0.16);
    pushCamEvent('wallJump', { side: prevWallSide, auto: !!auto });
    if (!auto) gain(100, 'WALL-JUMP');
    audio.walljump();
    const side = normal.clone().multiplyScalar(-PHYS.PLAYER_RADIUS);
    world.burst(new THREE.Vector3(P.pos.x + side.x, P.pos.y + 1.0, P.pos.z + side.z), 0xff5544, 16, { life: 0.5, spread: 2.4, upBias: 0.6 });
    if (auto) hooks.onToast('↯ 蹬墙跳 · WALL-JUMP', 1200);
  }

  function startTurn(dirSign) {
    const dir = dirSign >= 0 ? 1 : -1;
    P.turnDir = dir;
    P.turn = { t: 0, dur: 0.24, from: P.yaw, to: P.yaw + Math.PI * dir };
    P.stateTime = 0;
    P.moveState = 'turn';
    P.fovKick = 2.5;
    pushCamEvent('quickTurn', { dir });
  }

  /* ------------------------------------------------------ 更新子状态 */
  function updateMantle(dt) {
    const m = P.mantle;
    m.t += dt;
    const t = clamp(m.t / m.dur, 0, 1);
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    P.pos.lerpVectors(m.start, m.end, e);
    P.pos.y += Math.sin(t * Math.PI) * 0.34;
    if (t >= 1) {
      P.pos.copy(m.end);
      P.mantle = null;
      P.moveState = 'normal';
      P.grounded = true;
      const f = forwardVec();
      P.vel.set(f.x * 4.2, 0, f.z * 4.2);
      P.fallStartY = P.pos.y;
    }
  }
  function updateVault(dt) {
    const v = P.vault;
    v.t += dt;
    const t = clamp(v.t / v.dur, 0, 1);
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    P.pos.lerpVectors(v.start, v.end, e);
    P.pos.y = v.start.y + Math.sin(t * Math.PI) * Math.max(0.55, (v.top - v.start.y) + 0.44);
    P.rollAnim = Math.sin(t * Math.PI) * 0.14 * P.vaultSide;
    if (t >= 1) {
      P.pos.copy(v.end);
      P.vault = null;
      P.moveState = 'normal';
      P.grounded = true;
      vaultBoostWindow = 0.28;
      const sp = clamp(Math.max(v.enterSpeed * 0.96, 7.0), 7.0, 13.2);
      const f = forwardVec();
      P.vel.set(f.x * sp, 0, f.z * sp);
      P.rollAnim = 0;
    }
  }
  // 先试玩家指定的一侧。跨楼管道或没有净空时，回到设计好的平台附近。
  function climbExit(cd, top, direction) {
    const anchor = top ? cd.dismount : cd.exitBottom;
    const y = top ? cd.topY : cd.baseY;
    const speed = top ? 3.8 : 3.2;
    let spot;
    for (const distance of [1.35, 2.1, 2.9]) {
      spot = world.findLanding(cd.x + direction.x * distance, y, cd.z + direction.z * distance, 0, 0.35);
      if (spot) break;
    }
    if (!spot) spot = world.findLanding(anchor.x, y, anchor.z, 8, 0.4);
    if (spot) P.pos.fromArray(spot);
    else P.pos.copy(anchor);
    const clear = world.findLanding(P.pos.x + direction.x * 0.65, y, P.pos.z + direction.z * 0.65, 0, 0.4);
    P.vel.copy(direction).multiplyScalar(clear ? speed : 0);
    P.fallStartY = P.pos.y;
  }

  function updateClimb(dt) {
    const cd = P.climb.data;
    const side = P.climb.side;
    P.roll = damp(P.roll, 0, 8, dt);
    const mv = hooks.getMoveInput();
    const up = hooks.keys.has('KeyW') || hooks.keys.has('ArrowUp') || mv.y > 0.25;
    const down = hooks.keys.has('KeyS') || hooks.keys.has('ArrowDown') || mv.y < -0.25;
    const speed = (up ? 4.4 : 0) + (down ? -3.3 : 0);
    P.pos.y += speed * dt;
    P.pos.x = cd.x + side.x * 0.54;
    P.pos.z = cd.z + side.z * 0.54;
    P.vel.set(0, speed, 0);
    P.climbStepAcc += Math.abs(speed) * dt;
    if (P.climbStepAcc > 1.5) {
      P.climbStepAcc = 0;
      P.climbFoot ^= 1;
      audio.climbStep();
      pushCamEvent('climbStep', { side: P.climbFoot ? 1 : -1, dir: speed >= 0 ? 1 : -1 });
    }
    if (P.pos.y >= cd.topY - 0.12 && up) {
      climbExit(cd, true, heading(mv, false));
      P.climb = null;
      P.moveState = 'normal';
      P.grounded = false;
      P.fallStartY = P.pos.y;
      jumpQueued = false;
      gain(60, 'CLIMB');
      audio.stopLoop('wall', 0.15);
      audio.mantle();
    } else if (P.pos.y <= cd.baseY + 0.12 && down) {
      climbExit(cd, false, heading(mv, false));
      P.climb = null;
      P.moveState = 'normal';
      P.grounded = false;
      jumpQueued = false;
      audio.stopLoop('wall', 0.15);
    } else if (jumpQueued) {
      jumpQueued = false;
      P.pos.y -= 0.1;
      P.climb = null;
      P.moveState = 'normal';
      P.grounded = false;
      P.vel.copy(heading(mv, false)).multiplyScalar(4.6);
      P.vel.y = 4.6;
      P.fallStartY = P.pos.y;
      pushCamEvent('jump', { fromWall: true, fromSlide: false, fromVault: false });
      audio.stopLoop('wall', 0.15);
    }
    if (!P.climb) {
      P.climbCooldown = 0.38;
      interactTimer = 0;
    } else P.pos.y = clamp(P.pos.y, cd.baseY - 0.1, cd.topY + 0.4);
  }
  /* 滑索出口：down=滑到低端；top=爬到高端；bottom=回滑到底端；mid=中途跳离 */
  function exitZipline(mode) {
    const z = P.zipline;
    const zd = z.data;
    const dir = _zipDir.subVectors(zd.to, zd.from).normalize();
    const dh = _zipTmp.set(dir.x, 0, dir.z);
    if (dh.lengthSq() < 1e-6) dh.set(0, 0, 1);
    dh.normalize();
    const up = _fwd.set(-dh.x, 0, -dh.z);
    let vx, vy, vz, gainPts = 0, label = '';
    if (mode === 'top') {
      vx = up.x * 5.2; vy = 2.6; vz = up.z * 5.2;
      gainPts = 120; label = 'ZIP-TOP';
      hooks.onToast('🔝 登上滑索高点', 1300);
    } else if (mode === 'bottom') {
      vx = dh.x * 2.4; vy = 1.2; vz = dh.z * 2.4;
    } else if (mode === 'mid') {
      const climbing = z.v < -0.2;
      const f = heading(hooks.getMoveInput());
      vx = f.x * (climbing ? 4.6 : 8.6);
      vy = climbing ? 3.4 : 2.4;
      vz = f.z * (climbing ? 4.6 : 8.6);
      gainPts = 40; label = 'ZIP-OFF';
    } else {
      vx = dh.x * 9.0; vy = 2.4; vz = dh.z * 9.0;
      gainPts = 90; label = 'ZIP-RELEASE';
    }
    P.zipline = null;
    P.moveState = 'normal';
    P.grounded = false;
    if (mode !== 'mid') P.yaw = Math.atan2(-vx, -vz);
    P.vel.set(vx, vy, vz);
    P.fallStartY = P.pos.y;
    P.fovKick = 4;
    pushCamEvent('jump', { fromWall: false, fromSlide: false, fromVault: false, fromZip: true });
    if (gainPts) gain(gainPts, label);
    audio.stopLoop('zip', 0.25);
    audio.walljump();
    interactTimer = 0;
  }

  function updateZipline(dt) {
    P.physSteps++;
    const z = P.zipline;
    const zd = z.data;
    const dir = _zipDir.subVectors(zd.to, zd.from).normalize();
    if (z.mode === 'down') {
      /* 下滑：自动匀速 */
      z.s += 14.5 * skillEffect.zipSpeed() * dt;
      if (z.s >= z.len * zd.releaseT) {
        P.pos.lerpVectors(zd.from, zd.to, zd.releaseT);
        exitZipline('down');
        return;
      }
      const t = clamp(z.s / z.len, 0, 1);
      P.pos.lerpVectors(zd.from, zd.to, t);

      P.roll = Math.sin(t * Math.PI * 6) * 0.04;
      P.vel.copy(dir).multiplyScalar(14.5 * skillEffect.zipSpeed());
      audio.setLoop('zip', { gain: 0.1, freq: 1900 }, 0.1);
    } else {
      /* 上爬：按住 W / 上推摇杆才前进；松开沿索回滑；S / 下拉摇杆主动下滑 */
      const mv = hooks.getMoveInput();
      const w = hooks.keys.has('KeyW') || hooks.keys.has('ArrowUp') || mv.y > 0.25;
      const dn = hooks.keys.has('KeyS') || hooks.keys.has('ArrowDown') || mv.y < -0.25;
      const slope = Math.max(0.08, (zd.from.y - zd.to.y) / Math.max(1, z.len));
      const gravityAlong = PHYS.GRAVITY * Math.min(1, slope);
      /* 爬升力始终比重力分量大 10 m/s²，陡索只是更慢，不会爬不动 */
      const accel = (w && !dn) ? -(gravityAlong + 10) : (gravityAlong + (dn ? 6 : 0));
      z.v = clamp(z.v + accel * dt, -z.climbSpeed, 9.5);
      z.s += z.v * dt;
      if (z.s <= 0.3 && z.v < 0) { P.pos.copy(zd.from); exitZipline('top'); return; }
      if (z.s >= z.len) {
        /* 滑回底端：先悬停片刻（可继续按 W 再爬），不按才落到屋顶 */
        z.s = z.len;
        z.v = 0;
        z.bottomHold = (z.bottomHold || 0) + dt;
        if (z.bottomHold > 0.5) { P.pos.copy(zd.to); exitZipline('bottom'); return; }
      } else {
        z.bottomHold = 0;
      }
      const t = clamp(z.s / z.len, 0, 1);
      P.pos.lerpVectors(zd.from, zd.to, t);

      P.roll = Math.sin(z.s * 0.4) * 0.05 * clamp(Math.abs(z.v) / 6, 0.25, 1);
      P.vel.copy(dir).multiplyScalar(z.v);
      audio.setLoop('zip', { gain: 0.06 + Math.min(0.06, Math.abs(z.v) * 0.006), freq: 1150 + Math.abs(z.v) * 90 }, 0.1);
    }
    P.pitch = damp(P.pitch, -0.05, 6, dt);
    if (jumpQueued || interactTimer > 0) {
      if (jumpQueued) jumpQueued = false;
      exitZipline('mid');
    }
  }
  function updateTurn(dt) {
    const t = P.turn;
    t.t += dt;
    const k = clamp(t.t / t.dur, 0, 1);
    const e = 1 - Math.pow(1 - k, 4);
    const yaw = t.from + (t.to - t.from) * e;
    _zipTmp.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    const sp = Math.max(6.5, horizSpeed());
    P.yaw = yaw;
    P.vel.x = _zipTmp.x * sp;
    P.vel.z = _zipTmp.z * sp;
    P.vel.y -= PHYS.GRAVITY * dt;
    P.pos.addScaledVector(P.vel, dt);
    resolveCollisions();
    findGround();
    if (k >= 1) {
      P.turn = null;
      P.moveState = 'normal';
      P.yaw = t.to;
    }
  }
  function updateDead(dt) {
    P.deadTimer -= dt;
    P.pos.y -= dt * 0.4;
    if (P.deadTimer <= 0) {
      P.deadTimer = 0;
      respawn();
    }
  }

  function die(reason = '') {
    if (P.moveState === 'dead') return;
    P.deathReason = reason;
    P.moveState = 'dead';
    P.deadTimer = 1.1;
    P.vel.set(0, 0, 0);
    P.trauma = 1;
    P.damageFlash = 1;
    stopLoops();
    audio.die();
    hooks.onDie(reason);
  }

  function stopLoops() {
    audio.stopLoop('slide', 0.2);
    audio.stopLoop('wall', 0.2);
    audio.stopLoop('zip', 0.3);
  }

  function quickTurn() {
    if (P.moveState === 'dead' || P.moveState === 'turn' || P.camTurn) return;
    if (P.moveState === 'wallrun') {
      const z = P.wallrun ? P.wallrun.zone : null;
      const n = z ? z.wallNormal : null;
      const prevSide = P.wallSide || 1;
      wallJump(false);
      const targetYaw = n ? Math.atan2(-n.x, -n.z) : P.yaw + Math.PI;
      let delta = (targetYaw - P.yaw) % TWO_PI;
      if (delta > Math.PI) delta -= TWO_PI;
      if (delta < -Math.PI) delta += TWO_PI;
      const dir = delta !== 0 ? (delta > 0 ? 1 : -1) : prevSide;
      P.turnDir = dir;
      P.camTurn = { t: 0, dur: 0.22, from: P.yaw, to: P.yaw + delta };
      pushCamEvent('quickTurn', { dir });
      return;
    }
    if (P.moveState === 'normal' && P.grounded && horizSpeed() > 7.5) {
      startTurn(1);
      audio.whoosh();
      return;
    }
    if (P.moveState === 'normal' || P.moveState === 'crouch') {
      P.turnDir = 1;
      P.camTurn = { t: 0, dur: 0.22, from: P.yaw, to: P.yaw + Math.PI };
      P.fovKick = Math.max(P.fovKick, 1.8);
      pushCamEvent('quickTurn', { dir: 1 });
      audio.whoosh();
    }
  }

  function respawn() {
    const safe = P.lastSafe;
    P.pos.copy(safe.pos);
    P.vel.set(0, 0, 0);
    P.yaw = safe.yaw;
    P.pitch = 0;
    P.roll = 0; P.rollAnim = 0;
    P.height = PHYS.PLAYER_HEIGHT;
    P.eye = PHYS.EYE_HEIGHT;
    P.moveState = 'normal';
    P.climbCooldown = P.boostCd = 0;
    P.onBounce = false;
    P.slide = P.mantle = P.vault = P.wallrun = P.climb = P.zipline = P.turn = P.camTurn = null;
    P.grounded = false;
    P.stamina = 100;
    P.exhausted = false;
    P.trauma = 0;
    P.deadTimer = 0;
    P.perfectRollWindow = 0;
    P.stepPhase = 0;
    P.stridePhase = 0;
    P.stepKick = 0;
    P.landDip = 0;
    P.landVel = 0;
    P.speedNorm = 0;
    P.localVelX = 0;
    P.localVelZ = 0;
    P.accelZ = 0;
    P.yawRate = 0;
    P.wallSide = 0;
    P.wallNormal.set(0, 0, 0);
    P.lastFallSpeed = 0;
    P.stateProgress = 0;
    P.camEvents.length = 0;
    vaultBoostWindow = 0;
    lastYaw = P.yaw;
    lastVelX = 0;
    lastVelZ = 0;
    jumpQueued = false;
    interactTimer = 0;
    stopLoops();
  }

  function reset() {
    P.lastSafe = { pos: new THREE.Vector3(world.spawnPoint.x, world.spawnPoint.y + 0.06, world.spawnPoint.z), yaw: world.spawnPoint.yaw };
    respawn();
    P.lastSafe.pos.copy(P.pos);
    P.lastSafe.yaw = P.yaw;
  }

  function teleport(x, y, z, yaw) {
    P.pos.set(x, y, z);
    P.vel.set(0, 0, 0);
    P.yaw = yaw;
    P.pitch = 0;
    P.roll = 0;
    P.rollAnim = 0;
    P.moveState = 'normal';
    P.climbCooldown = P.boostCd = 0;
    P.onBounce = false;
    P.slide = P.mantle = P.vault = P.wallrun = P.climb = P.zipline = P.turn = P.camTurn = null;
    P.grounded = false;
    P.fallStartY = y;
    P.perfectRollWindow = 0;
    P.stridePhase = 0;
    P.stepPhase = 0;
    P.stepKick = 0;
    P.speedNorm = 0;
    P.localVelX = 0;
    P.localVelZ = 0;
    P.accelZ = 0;
    P.yawRate = 0;
    P.wallSide = 0;
    P.wallNormal.set(0, 0, 0);
    P.lastFallSpeed = 0;
    P.stateProgress = 0;
    P.camEvents.length = 0;
    vaultBoostWindow = 0;
    lastYaw = yaw;
    lastVelX = 0;
    lastVelZ = 0;
    stopLoops();
    P.lastSafe.pos.set(x, y + 0.02, z);
    P.lastSafe.yaw = yaw;
  }

  /* ------------------------------------------------------ 主更新 */
  function stepPhysics(dt) {
    P.physSteps++;
    if (P.wallCooldown > 0) P.wallCooldown -= dt;
    if (P.dashCd > 0) P.dashCd = Math.max(0, P.dashCd - dt);
    if (P.climbCooldown > 0) P.climbCooldown -= dt;
    if (P.boostCd > 0) P.boostCd = Math.max(0, P.boostCd - dt);
    if (P.updraftSoundCd > 0) P.updraftSoundCd = Math.max(0, P.updraftSoundCd - dt);
    if (P.perfectRollWindow > 0) P.perfectRollWindow = Math.max(0, P.perfectRollWindow - dt);
    if (vaultBoostWindow > 0) vaultBoostWindow = Math.max(0, vaultBoostWindow - dt);
    if (interactTimer > 0) interactTimer -= dt;
    P.interactTimer = interactTimer;
    if (P.camTurn) {
      P.camTurn.t += dt;
      const k = clamp(P.camTurn.t / P.camTurn.dur, 0, 1);
      const e = 1 - Math.pow(1 - k, 4);
      P.yaw = P.camTurn.from + (P.camTurn.to - P.camTurn.from) * e;
      if (k >= 1) P.camTurn = null;
    }
    if (P.moveState === 'dead') { updateDead(dt); return; }
    if (P.moveState === 'mantle') { updateMantle(dt); return; }
    if (P.moveState === 'vault') { updateVault(dt); return; }
    if (P.moveState === 'climb') { updateClimb(dt); return; }
    if (P.moveState === 'zipline') { updateZipline(dt); return; }
    if (P.moveState === 'turn') { updateTurn(dt); return; }

    const move = hooks.getMoveInput();
    const wishDir = _wish;
    wishDir.set(0, 0, 0);
    wishDir.addScaledVector(rightVec(), move.x).addScaledVector(forwardVec(), move.y);
    if (wishDir.lengthSq() > 1e-6) wishDir.normalize();
    const hs = horizSpeed();

    /* 攀爬管道 / 滑索交互 */
    let climbNear = null, cd = 2.0;
    for (const c of world.climbs) {
      const dxc = P.pos.x - c.x, dzc = P.pos.z - c.z;
      if (dxc > 2.0 || dxc < -2.0 || dzc > 2.0 || dzc < -2.0) continue;
      const d = Math.hypot(dxc, dzc);
      if (P.pos.y <= c.baseY - 1.2 || P.pos.y >= c.topY - 0.5) continue;
      if (d < cd) { cd = d; climbNear = c; }
    }
    const zipPick = interactTimer > 0 && world.zipHandle(P);
    if (!zipPick && P.moveState === 'normal' && climbNear && cd < 0.95 && P.climbCooldown <= 0 &&
        (interactTimer > 0 || (move.y > 0.2 && (cd < 0.08 ||
          (climbNear.x - P.pos.x) * wishDir.x + (climbNear.z - P.pos.z) * wishDir.z > cd * 0.15)))) {
      P.moveState = 'climb';
      const side = new THREE.Vector3(P.pos.x - climbNear.x, 0, P.pos.z - climbNear.z);
      if (cd < 0.08) side.copy(heading(move)).negate();
      P.climb = { data: climbNear, side: side.normalize() };
      P.grounded = false;
      P.pos.y = Math.max(P.pos.y, climbNear.baseY);
      P.vel.set(0, 0, 0);
      P.pitch = damp(P.pitch, -0.08, 12, dt);
      interactTimer = 0;
      audio.startLoop('wall', 0.05);
      return;
    }
    if (zipPick) {
      const zdz = zipPick.zd;
      const len = zdz.from.distanceTo(zdz.to);
      const slope = Math.max(0.08, (zdz.from.y - zdz.to.y) / Math.max(1, len));
      P.moveState = 'zipline';
      if (zipPick.end === 'from') {
        P.zipline = { mode: 'down', s: 0, v: 14.5, len, climbSpeed: 0, data: zdz };
        hooks.onToast('⚡ 滑索下滑 · SPACE 跳离', 1300);
      } else {
        const climbSpeed = clamp((6.0 - slope * 3.0) * (len > 40 ? 1.5 : 1), 2.4, 10);
        P.zipline = { mode: 'up', s: len, v: 0, len, climbSpeed, data: zdz };
        hooks.onToast('⚡ 抓住滑索 · 按住 W 上爬（松开回滑）', 2000);
      }
      const axis = _zipDir.subVectors(zdz.to, zdz.from);
      if (zipPick.end !== 'from') axis.negate();
      P.yaw = Math.atan2(-axis.x, -axis.z);
      stat('ziplines');
      P.vel.set(0, 0, 0);
      P.grounded = false;
      interactTimer = 0;
      gain(90, 'ZIPLINE');
      audio.startLoop('zip');
      return;
    }

    /* 体力 */
    const wantsSprint = hooks.sprintHeld() && !hooks.crouchHeld() && move.y > 0 && P.stamina > 0 && !P.exhausted;
    const flowRelief = hooks.flow.timer > 0 ? Math.min(2, (hooks.flow.mult - 1) * 0.5) : 0;
    if (wantsSprint && hs > 2) {
      P.stamina = Math.max(0, P.stamina - (6.2 - flowRelief * 1.1) * skillEffect.staminaMult() * dt);
      if (P.stamina <= 0) P.exhausted = true;
    } else {
      P.stamina = Math.min(100, P.stamina + (P.grounded ? 17 : 7.5) * (1 + flowRelief * 0.3) * dt);
      if (P.stamina > 22) P.exhausted = false;
    }

    /* 蹲伏 */
    if (P.moveState === 'normal' && hooks.crouchHeld() && P.grounded && hs <= 7.4) P.moveState = 'crouch';
    else if (P.moveState === 'crouch' && !hooks.crouchHeld()) P.moveState = 'normal';

    const flowBoost = hooks.flow.timer > 0 ? (hooks.flow.mult - 1) * 0.42 : 0;
    /* 惯性动量：持续冲刺会小幅提升极速，停跑 / 撞墙后衰减 */
    const sprinting = wantsSprint && P.grounded && hs > 5.5 && move.y > 0.2;
    P.momentum = clamp(P.momentum + (sprinting ? dt * 0.55 : -dt * 0.9), 0, 1);
    const sprintSpeed = PHYS.SPRINT_SPEED * skillEffect.sprintMult() + P.momentum * 0.85;
    const maxSpeed = (wantsSprint ? sprintSpeed : (hooks.crouchHeld() ? PHYS.CROUCH_SPEED : PHYS.WALK_SPEED)) + flowBoost;

    /* 滑铲 */
    if ((P.moveState === 'normal' || P.moveState === 'crouch') && hooks.crouchHeld() && P.grounded && hs > 7.2 && move.y > -0.2) {
      enterSlide();
    }

    /* 180° 急转（冲刺中按下 S，Faith 式掉头） */
    if (P.moveState === 'normal' && P.grounded && hs > 8.5 && move.y < -0.6 && Math.abs(move.x) < 0.35 && hooks.sprintHeld()) {
      startTurn(hooks.keys.has('KeyD') || hooks.keys.has('ArrowRight') ? -1 : 1);
      return;
    }

    /* 水平运动 */
    if (P.moveState === 'slide') {
      const sd = P.slide.dir;
      P.slide.speed = Math.max(6.2, P.slide.speed - 2.2 * dt);
      P.vel.x = damp(P.vel.x, sd.x * P.slide.speed, 3.4, dt);
      P.vel.z = damp(P.vel.z, sd.z * P.slide.speed, 3.4, dt);
      P.slide.time -= dt;
      audio.setLoop('slide', { gain: 0.075, freq: 780 + P.slide.speed * 24 }, 0.1);
      if (P.slide.time <= 0 || hs < 3.8) {
        P.moveState = hooks.crouchHeld() ? 'crouch' : 'normal';
        P.slide = null;
        audio.stopLoop('slide', 0.15);
      }
    } else if (P.moveState === 'roll') {
      P.stateTime += dt;
      const keep = Math.max(0.94, 1 - 0.42 * dt);
      P.vel.x *= keep;
      P.vel.z *= keep;
      if (P.stateTime >= PHYS.ROLL_DURATION) {
        P.moveState = 'normal';
        P.rollAnim = 0;
      }
    } else {
      if (move.len > 0) {
        const analog = Math.min(1, move.len);
        const targetX = wishDir.x * maxSpeed * analog, targetZ = wishDir.z * maxSpeed * analog;
        const lam = P.grounded ? 11.5 : 3.2;
        P.vel.x = damp(P.vel.x, targetX, lam, dt);
        P.vel.z = damp(P.vel.z, targetZ, lam, dt);
      } else if (P.grounded) {
        const lam = hooks.crouchHeld() ? 12 : 2.4;
        P.vel.x = damp(P.vel.x, 0, lam, dt);
        P.vel.z = damp(P.vel.z, 0, lam, dt);
      }
    }

    /* 跳跃 / 翻越 */
    if (P.moveState === 'normal' || P.moveState === 'crouch' || P.moveState === 'slide') {
      if (P.grounded) P.coyote = PHYS.COYOTE; else P.coyote -= dt;
      if (jumpQueued) {
        if (P.grounded || P.coyote > 0) {
          const vault = P.grounded ? findVaultObstacle() : null;
          if (vault) { startVault(vault); jumpQueued = false; }
          else { doJump(); jumpQueued = false; }
        } else {
          P.jumpBuffer = PHYS.JUMP_BUFFER;
          jumpQueued = false;
        }
      }
      if (P.jumpBuffer > 0) {
        P.jumpBuffer -= dt;
        if (P.grounded) { doJump(); P.jumpBuffer = 0; }
      }
    } else if (P.moveState !== 'wallrun') {
      jumpQueued = false;
    }

    /* 特殊地形区域：上升气流井（Updraft） & 蹬墙跑检测 */
    if (P.moveState === 'normal' || P.moveState === 'slide') {
      for (const b of world.zones) {
        if (P.pos.x < b.min.x || P.pos.x > b.max.x || P.pos.y < b.min.y || P.pos.y > b.max.y || P.pos.z < b.min.z || P.pos.z > b.max.z) continue;
        if (b.name === 'updraftZone') {
          P.grounded = false;
          P.vel.y = Math.min(18.5, P.vel.y + (b.lift || 46) * dt);
          P.fallStartY = Math.max(P.fallStartY, P.pos.y);
          P.fovKick = Math.max(P.fovKick, 3.2);
          if (P.updraftSoundCd <= 0) {
            P.updraftSoundCd = 0.85;
            audio.whoosh();
            gain(85, 'UPDRAFT');
            world.burst(new THREE.Vector3(P.pos.x, P.pos.y + 0.4, P.pos.z), 0x5ad7ff, 12, { life: 0.55, spread: 1.8, upBias: 2.2, gravity: -4, additive: true, size: 0.16 });
          }
        } else if (b.name === 'wallrunZone' && P.moveState === 'normal' && !P.grounded && P.wallCooldown <= 0 && Math.abs(P.vel.y) < 7.2) {
          if (b.tangent && Math.abs(P.vel.dot(b.tangent)) > 5.8 && canAttach(b)) {
            enterWallrun(b);
            break;
          }
        }
      }
    }

    if (P.moveState === 'wallrun') {
      const { zone, tangent } = P.wallrun;
      const normal = zone.wallNormal;
      const dist = P.pos.dot(normal) - zone.face.dot(normal);
      wallTarget.copy(P.pos).addScaledVector(normal, PHYS.PLAYER_RADIUS - dist)
        .addScaledVector(tangent, PHYS.SPRINT_SPEED * dt);
      wallTarget.y += (P.vel.y - PHYS.WALLRUN_GRAVITY * dt) * dt;
      if (!wallPathClear(wallTarget)) {
        // 撞楼角才刹停。纯落地或顶头时保留沿墙惯性，交回普通碰撞处理。
        wallTarget.copy(P.pos).addScaledVector(tangent, PHYS.SPRINT_SPEED * dt);
        const speed = wallPathClear(wallTarget) ? PHYS.SPRINT_SPEED : 0;
        P.vel.x = tangent.x * speed;
        P.vel.z = tangent.z * speed;
        leaveWall();
        if (jumpQueued) { jumpQueued = false; P.jumpBuffer = PHYS.JUMP_BUFFER; }
      }
    }

    /* 重力 + 积分 */
    if (P.moveState !== 'wallrun') {
      const g = P.moveState === 'slide' ? PHYS.GRAVITY * 0.92 : PHYS.GRAVITY;
      P.vel.y -= g * dt;
      P.pos.x += P.vel.x * dt;
      P.pos.y += P.vel.y * dt;
      P.pos.z += P.vel.z * dt;
    }

    /* 蹬墙跑更新 */
    if (P.moveState === 'wallrun') {
      const wz = P.wallrun.zone;
      P.wallrun.time += dt;
      const tangent = P.wallrun.tangent;
      const normal = wz.wallNormal;
      P.wallNormal.copy(normal);
      P.wallSide = computeWallSide(normal, tangent);
      P.yaw = dampAngle(P.yaw, Math.atan2(-tangent.x, -tangent.z), 9.5, dt);
      P.pitch = damp(P.pitch, -0.03, 8, dt);
      /* 始终远离墙面倾斜：墙在右(+1)→+roll(头向左倾)；墙在左(-1)→-roll(头向右倾) */
      P.roll = damp(P.roll, P.wallSide * 0.18, 8, dt);
      P.vel.x = tangent.x * PHYS.SPRINT_SPEED;
      P.vel.z = tangent.z * PHYS.SPRINT_SPEED;
      P.vel.y -= PHYS.WALLRUN_GRAVITY * dt;
      P.pos.copy(wallTarget);
      P.grounded = false;
      advanceStrideClock(dt, PHYS.SPRINT_SPEED, true);
      audio.setLoop('wall', { gain: 0.1, freq: 340 }, 0.08);
      const progress = P.pos.dot(tangent);
      if (jumpQueued) { jumpQueued = false; wallJump(false); }
      else if (progress >= P.wallrun.endT - 0.6 || P.wallrun.time > skillEffect.wallrunTime()) wallJump(true);
      return;
    }

    /* 碰撞 / 地面 */
    const wasGrounded = P.grounded;
    const prevVy = P.vel.y;
    resolveCollisions();
    const groundBox = findGround();

    /* 弹簧板 */
    if (P.grounded && groundBox && groundBox.kind === 'bounce' && !P.onBounce) {
      P.onBounce = true;
      P.grounded = false;
      P.vel.copy(heading(move)).multiplyScalar(groundBox.launchSpeed);
      P.vel.y = groundBox.launchLift;
      if (P.slide) {
        P.slide = null;
        P.moveState = 'normal';
        audio.stopLoop('slide', 0.15);
      }
      P.pos.y = groundBox.max.y + 0.02;
      P.fallStartY = P.pos.y;
      P.fovKick = 6;
      P.trauma = Math.max(P.trauma, 0.38);
      pushCamEvent('jump', { fromWall: false, fromSlide: false, fromVault: false, fromSpring: true });
      stat('springs');
      gain(110, 'SPRING');
      audio.spring();
      world.burst(new THREE.Vector3(P.pos.x, P.pos.y, P.pos.z), 0xff5544, 20, { life: 0.6, spread: 3.2, upBias: 1.1, gravity: 6, additive: true, size: 0.16 });
      hooks.onToast('◎ 弹簧板 · SPRINGBOARD', 1300);
      return;
    }
    /* 动能加速带（Kinetic Boost Pad） */
    if (P.grounded && groundBox && groundBox.kind === 'boost' && P.boostCd <= 0) {
      P.boostCd = 0.65;
      const bd = heading(move);
      const boostSpd = Math.max(18.2, horizSpeed() + 5.2) * skillEffect.sprintMult();
      P.vel.x = bd.x * boostSpd;
      P.vel.z = bd.z * boostSpd;
      if (P.slide) {
        P.slide.dir.copy(bd);
        P.slide.speed = boostSpd;
      }
      P.momentum = 1.0;
      P.fovKick = Math.max(P.fovKick, 8.0);
      P.trauma = Math.max(P.trauma, 0.2);
      pushCamEvent('dash', { pad: true });
      audio.dash();
      gain(95, 'BOOST PAD');
      world.burst(new THREE.Vector3(P.pos.x, P.pos.y + 0.15, P.pos.z), 0x4ef0ff, 18, { life: 0.45, spread: 2.2, upBias: 0.5, gravity: 2, additive: true, size: 0.15 });
      hooks.onToast('⚡ 动能加速带 · KINETIC BOOST', 1100);
    }
    if (!groundBox || groundBox.kind !== 'bounce') P.onBounce = false;

    /* 落地结算 */
    if (P.grounded && !wasGrounded) {
      P.impact = Math.max(0, -prevVy);
      P.lastFallSpeed = P.impact;
      const fallDist = Math.max(0, P.fallStartY - P.pos.y);
      const air = P.airTime;
      P.airTime = 0;
      if (air > 1.1) gain(Math.round(30 + air * 42), `AIR ${air.toFixed(1)}s`);
      const perfect = P.perfectRollWindow > 0 && horizSpeed() > 5.8;
      if (P.impact > PHYS.FATAL_IMPACT + (perfect ? 4 : 0)) { die('fall'); return; }
      if (fallDist > 9.5) {
        P.trauma = Math.max(P.trauma, clamp(fallDist / 22, 0.2, 0.7));
        P.fovKick = 5;
      }
      /* 落地对齐步态最低谷（trough + ε），无缝衔接下一拍蹬伸且不重复触发脚步音效 */
      P.foot ^= 1;
      P.stridePhase = (P.foot ? THREE_HALF_PI : HALF_PI) + 0.03;
      P.stepPhase = 0;
      P.stepKick = Math.max(P.stepKick, clamp(P.impact / 12, 0, 1));
      if (P.impact > 4) {
        P.landDip = -Math.min(0.11, P.impact * 0.005);
        P.landVel = -Math.min(1.8, P.impact * 0.09);
        audio.land(P.impact, P.surface);
        hooks.onLand(P.impact, P.surface);
        world.burst(new THREE.Vector3(P.pos.x, P.pos.y + 0.06, P.pos.z), 0xd8dee2, Math.min(24, 7 + P.impact), { life: 0.5, spread: 2.4 + P.impact * 0.08, upBias: 0.5, gravity: 5 });
      }
      const willRoll = P.impact > 8.5 && horizSpeed() > 5.8 && (P.perfectRollWindow > 0 || hooks.crouchHeld() || hooks.sprintHeld() || P.impact > 14);
      const hardLand = P.impact > 10.5 && !willRoll;
      pushCamEvent('land', { fallSpeed: P.impact, hard: hardLand, rolled: willRoll });
      if (willRoll) {
        const mvRoll = hooks.getMoveInput();
        P.slideSide = Math.abs(mvRoll.x) > 0.2 ? (mvRoll.x > 0 ? 1 : -1) : (P.foot ? 1 : -1);
        P.perfectRollWindow = 0;
        P.moveState = 'roll';
        P.stateTime = 0;
        P.rollAnim = 0;
        P.fovKick = perfect ? 6.5 : 4;
        pushCamEvent('rollStart', { side: P.slideSide, perfect });
        if (perfect) {
          gain(135, 'PERFECT ROLL');
          audio.perfectRoll();
          P.stamina = Math.min(100, P.stamina + 16);
          P.vel.x *= 1.12;
          P.vel.z *= 1.12;
        } else {
          gain(80, 'ROLL');
          audio.roll();
          const keep = skillEffect.rollKeep();
          P.vel.x *= 1.05 * keep;
          P.vel.z *= 1.05 * keep;
        }
      } else if (P.impact > 15) {
        P.trauma = Math.max(P.trauma, 0.55);
        P.damageFlash = Math.max(P.damageFlash, 0.5);
        P.fovKick = 6;
        audio.hurt();
      }
    }
    if (P.grounded) P.airTime = 0; else P.airTime += dt;

    /* 自动攀抓窗台 */
    if (P.moveState === 'normal' && !P.grounded && P.vel.y < 3.6 && (move.y > 0.25 || P.vel.y < -2.0) && !jumpQueued) {
      const ledge = findLedge();
      if (ledge) startMantle(ledge);
    }

    if (!P.grounded && wasGrounded) P.fallStartY = P.pos.y;

    /* 脚步：连续生物力学步态相位 [0, 2π)，π/2 左脚 / 3π/2 右脚，声画完全同相 */
    if (P.grounded && P.moveState !== 'slide' && P.moveState !== 'roll' && P.moveState !== 'dead') {
      if (hs > 0.35) {
        advanceStrideClock(dt, hs, false);
      } else {
        P.stepKick = Math.max(0, P.stepKick - dt * 6);
      }
    } else if (!P.grounded) {
      /* 空中不推进步频，落地时从落脚谷底重新起拍（见落地结算） */
      P.stepKick = Math.max(0, P.stepKick - dt * 8);
    }

    /* 安全点 */
    P.safeTimer -= dt;
    if (P.grounded && P.pos.y > 1.2 && P.safeTimer <= 0) {
      P.safeTimer = 0.5;
      P.lastSafe.pos.set(P.pos.x, P.pos.y + 0.04, P.pos.z);
      P.lastSafe.yaw = P.yaw;
    }

    /* 空中风感 */
    if (P.pos.y < -25) die('void');
  }

  /* 每步必跑：更新所有镜头调度遥测与归一化状态进度 */
  function updateTelemetry(dt) {
    if (P.moveState !== 'wallrun') {
      P.wallSide = 0;
      P.wallNormal.set(0, 0, 0);
    }
    const fwd = forwardVec();
    const rgt = rightVec();
    const hs = horizSpeed();
    P.speedNorm = clamp(hs / PHYS.SPRINT_SPEED, 0, 1.3);
    P.localVelX = P.vel.x * rgt.x + P.vel.z * rgt.z;
    P.localVelZ = P.vel.x * fwd.x + P.vel.z * fwd.z;

    /* 真实世界水平加速度投影到当前朝向，避免单纯转头产生假加减速俯仰 */
    const invDt = 1 / Math.max(dt, 1e-4);
    const rawAccelZ = clamp(((P.vel.x - lastVelX) * fwd.x + (P.vel.z - lastVelZ) * fwd.z) * invDt, -35, 35);
    lastVelX = P.vel.x;
    lastVelZ = P.vel.z;
    P.accelZ = damp(P.accelZ, rawAccelZ, 10, dt);

    /* 跨帧追踪 yaw 变化率（完整捕获鼠标转向与程序转向） */
    let dYaw = (P.yaw - lastYaw) % TWO_PI;
    if (dYaw > Math.PI) dYaw -= TWO_PI;
    if (dYaw < -Math.PI) dYaw += TWO_PI;
    lastYaw = P.yaw;
    P.yawRate = damp(P.yawRate, clamp(dYaw * invDt, -14, 14), 12, dt);

    /* 各跑酷状态的 0..1 归一化进度 */
    switch (P.moveState) {
      case 'vault':
        P.stateProgress = P.vault ? clamp(P.vault.t / Math.max(0.01, P.vault.dur), 0, 1) : 0;
        break;
      case 'mantle':
        P.stateProgress = P.mantle ? clamp(P.mantle.t / Math.max(0.01, P.mantle.dur), 0, 1) : 0;
        break;
      case 'slide':
        P.stateProgress = P.slide ? clamp(1 - P.slide.time / Math.max(0.01, P.slide.dur || 1.0), 0, 1) : 0;
        break;
      case 'roll':
        P.stateProgress = clamp(P.stateTime / PHYS.ROLL_DURATION, 0, 1);
        break;
      case 'turn':
        P.stateProgress = P.turn ? clamp(P.turn.t / Math.max(0.01, P.turn.dur), 0, 1) : 0;
        break;
      case 'climb':
        P.stateProgress = P.climb
          ? clamp((P.pos.y - P.climb.data.baseY) / Math.max(0.1, P.climb.data.topY - P.climb.data.baseY), 0, 1)
          : 0;
        break;
      case 'zipline':
        P.stateProgress = P.zipline ? clamp(P.zipline.s / Math.max(0.1, P.zipline.len), 0, 1) : 0;
        break;
      case 'wallrun':
        P.stateProgress = P.wallrun ? clamp(P.wallrun.time / Math.max(0.1, skillEffect.wallrunTime()), 0, 1) : 0;
        break;
      default:
        P.stateProgress = 0;
        break;
    }
  }

  function update(dt) {
    const safeDt = Math.min(Math.max(dt || 0, 1e-5), 0.05);
    stepPhysics(safeDt);
    updateTelemetry(safeDt);
    const dir = heading(hooks.getMoveInput());
    world.setPadHeading(Math.atan2(-dir.z, dir.x));
  }

  return { P, update, respawn, reset, die, teleport, queueJump, queueInteract, quickTurn, triggerDash, queuePerfectRoll, pushCamEvent };
}
