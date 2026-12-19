import * as THREE from '../vendor/three.module.js';
import { clamp, rand, pick, PHYS } from './util.js';
import { audio } from './audio.js';

/* =========================================================================
   City Protection Force (CPF) & Pirandello Kruger / Project Icarus Combat
   -------------------------------------------------------------------------
   · 4 种差异化敌对单位：
     1. patrol  — CPF 巡逻警 / Blues（蓝衣白盔、手枪点射、近身挥枪硬直）
     2. swat    — CPF 特警 / SWAT（炭黑战术甲、激光瞄准预警 0.55s + 突击步枪连射）
     3. heavy   — 重装防暴 / Heavy Riot（防暴盾+霰弹枪、正面格挡轻拳 0.35x、怕滑铲/飞踢/背袭）
     4. pursuit — 伊卡洛斯追捕警 / Pursuit Cop（黑红跑酷战术服、电击棍、跨楼高速追击、反推站桩正拳）
   · 动量近战与红闪缴械（Flow-Preserving Combat）：
     - 滑铲扫踢 (Slide-Kick) / 墙跑飞踢 (Wallrun-Kick 180°回旋) / 凌空飞踢 (Jump-Kick) / 冲刺快拳
     - 贴近敌方正面触发 0.30s 挥击蓄力 → 0.40s 武器红闪窗口 → 按 F 触发红闪缴械（慢动作 + 飞枪特效）
     - 绕后或敌方硬直/回旋/倒地时按 F 直接触发背袭缴械 / 顺势终结
   · 速度闪避：玩家水平速度越高、滞空或蹬墙跑时，敌方火力命中率动态下降
   · 剧情小队 API：spawnMissionSquad / clearMissionSquad / getMissionAliveCount
   ========================================================================= */

const NOT_ZONE = (b) => b.kind !== 'zone';
const EYE_Y = 1.62;

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _vLOS = new THREE.Vector3();
const _pc = new THREE.Vector3(); /* 玩家胸口：单帧只写一次，禁止被复用覆盖 */
const _q1 = new THREE.Quaternion();
const _upZ = new THREE.Vector3(0, 0, 1);
const _upY = new THREE.Vector3(0, 1, 0);

export const ARCHETYPES = {
  patrol: {
    id: 'patrol',
    name: 'CPF 巡逻警',
    code: 'CPF BLUE',
    hp: 70,
    speed: 4.5,
    patrolSpeed: 1.6,
    sight: 46,
    crouchSight: 22,
    engageRange: 44,
    preferredDist: 14,
    minDist: 6,
    loseSightTime: 6.5,
    telegraphDur: 0.36,
    burstCount: [2, 3],
    burstInterval: 0.16,
    fireCd: [1.55, 2.25],
    baseSpread: 0.046,
    bulletDmg: 7,
    windupDur: 0.30,
    flashDur: 0.40,
    bashDmg: 10,
    pellets: 1,
    hasLaser: false,
    hasShield: false,
    canVaultChase: false,
    scale: 1.0,
    badgeColor: '#4fa8ff',
  },
  swat: {
    id: 'swat',
    name: 'CPF 特警',
    code: 'CPF SWAT',
    hp: 110,
    speed: 4.8,
    patrolSpeed: 1.5,
    sight: 56,
    crouchSight: 28,
    engageRange: 60,
    preferredDist: 21,
    minDist: 11,
    loseSightTime: 7.5,
    telegraphDur: 0.55,
    burstCount: [3, 4],
    burstInterval: 0.11,
    fireCd: [1.65, 2.35],
    baseSpread: 0.025,
    bulletDmg: 8,
    windupDur: 0.30,
    flashDur: 0.40,
    bashDmg: 12,
    pellets: 1,
    hasLaser: true,
    hasShield: false,
    canVaultChase: false,
    scale: 1.03,
    badgeColor: '#00d4ff',
  },
  heavy: {
    id: 'heavy',
    name: '重装防暴',
    code: 'PK RIOT HEAVY',
    hp: 165,
    speed: 3.6,
    patrolSpeed: 1.2,
    sight: 44,
    crouchSight: 22,
    engageRange: 30,
    preferredDist: 10.5,
    minDist: 5.5,
    loseSightTime: 7.0,
    telegraphDur: 0.50,
    burstCount: [1, 1],
    burstInterval: 0.25,
    fireCd: [1.95, 2.65],
    baseSpread: 0.068,
    bulletDmg: 12,
    windupDur: 0.32,
    flashDur: 0.42,
    bashDmg: 15,
    pellets: 4,
    hasLaser: false,
    hasShield: true,
    canVaultChase: false,
    scale: 1.12,
    badgeColor: '#ff9d2e',
  },
  pursuit: {
    id: 'pursuit',
    name: '伊卡洛斯追捕警',
    code: 'ICARUS PURSUIT',
    hp: 120,
    speed: 7.4,
    patrolSpeed: 2.2,
    sight: 58,
    crouchSight: 32,
    engageRange: 48,
    preferredDist: 2.1,
    minDist: 1.4,
    loseSightTime: 9.0,
    telegraphDur: 0.42,
    burstCount: [1, 2],
    burstInterval: 0.18,
    fireCd: [2.2, 3.0],
    baseSpread: 0.04,
    bulletDmg: 7,
    windupDur: 0.28,
    flashDur: 0.38,
    bashDmg: 13,
    pellets: 1,
    hasLaser: false,
    hasShield: false,
    canVaultChase: true,
    scale: 1.0,
    badgeColor: '#ff2a3c',
  },
};

function createOverheadIndicator(shared) {
  const root = new THREE.Group();
  root.position.set(0, 2.18, 0);

  const chevMat = new THREE.MeshBasicMaterial({
    color: 0x5ad7ff,
    side: THREE.DoubleSide,
    depthTest: false,
    transparent: true,
    opacity: 0.92,
    fog: false,
  });
  const chevron = new THREE.Mesh(shared.chevGeo, chevMat);
  chevron.position.set(0, 0.16, 0);
  chevron.layers.set(1);

  const hpBg = new THREE.Mesh(shared.hpBgGeo, shared.hpBgMat);
  hpBg.position.set(0, 0, 0);
  hpBg.layers.set(1);

  const hpFillMat = new THREE.MeshBasicMaterial({
    color: 0xff3b47,
    side: THREE.DoubleSide,
    depthTest: false,
    transparent: true,
    opacity: 0.95,
    fog: false,
  });
  const hpFill = new THREE.Mesh(shared.hpFillGeo, hpFillMat);
  hpFill.position.set(0, 0, 0.005);
  hpFill.layers.set(1);

  root.add(chevron, hpBg, hpFill);
  root.visible = false;
  return { root, chevron, chevMat, hpBg, hpFill, hpFillMat };
}

class Guard {
  constructor(id, roof, scene, shared, opts = {}) {
    const archetype = ARCHETYPES[opts.archetype] ? opts.archetype : 'patrol';
    const def = ARCHETYPES[archetype];
    this.id = id;
    this.archetype = archetype;
    this.def = def;
    this.tag = opts.tag || null;
    this.isMission = !!opts.isMission;
    this.roof = roof;

    const baseTop = roof ? roof.top : (opts.y !== undefined ? opts.y : 16);
    this.y = (opts.y !== undefined ? opts.y : baseTop) + 0.02;

    if (roof) {
      const margin = Math.min(1.5, Math.max(0.6, Math.min(roof.w, roof.d) * 0.15));
      this.x0 = roof.x0 + margin;
      this.x1 = roof.x1 - margin;
      this.z0 = roof.z0 + margin;
      this.z1 = roof.z1 - margin;
    } else {
      const r = opts.patrolRadius || 8;
      const ox = opts.x || 0;
      const oz = opts.z || 0;
      this.x0 = ox - r; this.x1 = ox + r;
      this.z0 = oz - r; this.z1 = oz + r;
    }

    if (opts.x !== undefined && opts.z !== undefined) {
      const rad = opts.patrolRadius || 6;
      const ax = clamp(opts.x - rad * 0.65, this.x0, this.x1);
      const bx = clamp(opts.x + rad * 0.65, this.x0, this.x1);
      const az = clamp(opts.z - rad * 0.35, this.z0, this.z1);
      const bz = clamp(opts.z + rad * 0.35, this.z0, this.z1);
      this.a = new THREE.Vector3(ax, this.y, az);
      this.b = new THREE.Vector3(bx, this.y, bz);
      this.pos = new THREE.Vector3(clamp(opts.x, this.x0, this.x1), this.y, clamp(opts.z, this.z0, this.z1));
    } else {
      const alongX = (this.x1 - this.x0) >= (this.z1 - this.z0);
      const midX = (this.x0 + this.x1) / 2;
      const midZ = (this.z0 + this.z1) / 2;
      if (alongX) {
        this.a = new THREE.Vector3(this.x0, this.y, midZ);
        this.b = new THREE.Vector3(this.x1, this.y, midZ);
      } else {
        this.a = new THREE.Vector3(midX, this.y, this.z0);
        this.b = new THREE.Vector3(midX, this.y, this.z1);
      }
      this.pos = this.a.clone().lerp(this.b, rand(0.15, 0.85));
    }

    this.spawnPos = this.pos.clone();
    this.spawnY = this.y;
    this.dir = 1;
    this.yaw = Math.atan2(-(this.b.x - this.a.x), -(this.b.z - this.a.z));

    /* AI 状态字段 */
    this.state = 'patrol'; // patrol | suspicious | combat | windup | redFlash | staggered | spun | knockdown | down
    this.stateT = 0;
    this.suspicion = 0;
    this.fireCd = rand(0.45, 1.1);
    this.aimT = 0;
    this.aimingTelegraph = 0;
    this.burstLeft = 0;
    this.burstCd = 0;
    this.windupT = 0;
    this.disarmWindow = 0;
    this.bashCd = 0;
    this.spunTimer = 0;
    this.hitFlinchT = 0;
    this.shieldBraceT = 0;
    this.walkPhase = rand(6.28);
    this.hopT = 0;
    this.leap = null;
    this.strafeDir = Math.random() < 0.5 ? -1 : 1;
    this.strafeT = rand(1.2, 2.8);

    this.maxHp = def.hp;
    this.hp = def.hp;
    this.dead = false;
    this.down = false;
    this.lastSeen = -99;
    this.weaponUp = false;

    this._buildModel(scene, shared);
  }

  _buildModel(scene, shared) {
    const a = this.archetype;
    const mat = shared.mats[a];
    const g = new THREE.Group();

    const torsoGeo = a === 'heavy' ? shared.heavyTorsoGeo : (a === 'pursuit' ? shared.slimTorsoGeo : shared.torsoGeo);
    const torso = new THREE.Mesh(torsoGeo, mat.armor);
    torso.position.y = 1.15;

    const headGeo = a === 'heavy' ? shared.heavyHeadGeo : shared.headGeo;
    const head = new THREE.Mesh(headGeo, mat.helmet);
    head.position.y = 1.62;

    const visorGeo = a === 'pursuit' ? shared.pursuitVisorGeo : shared.visorGeo;
    const visor = new THREE.Mesh(visorGeo, mat.visor);
    visor.position.set(0, 1.63, a === 'heavy' ? -0.145 : -0.125);

    const armL = new THREE.Mesh(shared.armGeo, mat.suit);
    armL.position.set(a === 'heavy' ? -0.34 : -0.27, 1.38, 0);
    const armR = new THREE.Mesh(shared.armGeo, mat.suit);
    armR.position.set(a === 'heavy' ? 0.34 : 0.27, 1.38, 0);

    const legL = new THREE.Mesh(shared.legGeo, mat.pants);
    legL.position.set(a === 'heavy' ? -0.13 : -0.11, 0.86, 0);
    const legR = new THREE.Mesh(shared.legGeo, mat.pants);
    legR.position.set(a === 'heavy' ? 0.13 : 0.11, 0.86, 0);

    /* 差异化配件（肩甲、护领、防暴盾、专属武器） */
    const extras = [];
    if (a === 'swat' || a === 'heavy') {
      const pGeo = a === 'heavy' ? shared.heavyPauldronGeo : shared.pauldronGeo;
      const pL = new THREE.Mesh(pGeo, mat.accent);
      pL.position.set(a === 'heavy' ? -0.34 : -0.27, 1.40, 0);
      const pR = new THREE.Mesh(pGeo, mat.accent);
      pR.position.set(a === 'heavy' ? 0.34 : 0.27, 1.40, 0);
      g.add(pL, pR);
      extras.push(pL, pR);
    }
    if (a === 'patrol') {
      const vest = new THREE.Mesh(shared.vestGeo, mat.accent);
      vest.position.set(0, 1.18, 0);
      g.add(vest);
      extras.push(vest);
    }
    if (a === 'pursuit') {
      /* 标志性黑红跑者肩条 + 背包 */
      const trimL = new THREE.Mesh(shared.runnerTrimGeo, mat.accent);
      trimL.position.set(-0.24, 1.38, 0);
      const trimR = new THREE.Mesh(shared.runnerTrimGeo, mat.accent);
      trimR.position.set(0.24, 1.38, 0);
      const pack = new THREE.Mesh(shared.packGeo, mat.helmet);
      pack.position.set(0, 1.22, 0.17);
      g.add(trimL, trimR, pack);
      extras.push(trimL, trimR, pack);
    }

    let shield = null;
    if (a === 'heavy') {
      shield = new THREE.Group();
      const body = new THREE.Mesh(shared.shieldGeo, shared.shieldMat);
      const glass = new THREE.Mesh(shared.shieldWinGeo, shared.shieldWinMat);
      glass.position.set(0, 0.24, -0.042);
      const stripe = new THREE.Mesh(shared.shieldStripeGeo, mat.accent);
      stripe.position.set(0, -0.04, -0.043);
      shield.add(body, glass, stripe);
      shield.position.set(-0.34, 1.12, -0.32);
      g.add(shield);
    }

    /* 武器 + 红闪高亮外壳 */
    const gunGeo = a === 'swat' ? shared.rifleGeo
      : a === 'heavy' ? shared.shotgunGeo
      : a === 'pursuit' ? shared.batonGeo
      : shared.pistolGeo;
    const gun = new THREE.Mesh(gunGeo, mat.weapon);
    gun.position.set(a === 'heavy' ? 0.34 : 0.29, 1.30, a === 'swat' || a === 'heavy' ? -0.42 : -0.34);

    const flashGeo = a === 'swat' ? shared.rifleFlashGeo
      : a === 'heavy' ? shared.shotgunFlashGeo
      : a === 'pursuit' ? shared.batonFlashGeo
      : shared.pistolFlashGeo;
    const gunFlashMat = new THREE.MeshBasicMaterial({
      color: 0xff1f33,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const gunFlash = new THREE.Mesh(flashGeo, gunFlashMat);
    gunFlash.visible = false;
    gunFlash.layers.set(1);
    gun.add(gunFlash);

    if (a === 'pursuit') {
      const tip = new THREE.Mesh(shared.batonTipGeo, shared.batonTipMat);
      tip.position.set(0, 0, -0.26);
      tip.layers.set(1);
      gun.add(tip);
    }

    g.add(torso, head, visor, armL, armR, legL, legR, gun);
    g.scale.setScalar(this.def.scale);
    g.traverse((o) => {
      if (o.isMesh && o !== gunFlash) {
        o.castShadow = true;
        o.receiveShadow = false;
      }
    });

    /* 头顶战术菱形 + 血条指示器 */
    const hud = createOverheadIndicator(shared);
    g.add(hud.root);

    /* 独立世界空间的激光瞄准线 + 瞄准闪光（特警 / 远程预警） */
    const laserMat = new THREE.MeshBasicMaterial({
      color: a === 'swat' ? 0xff2a3c : 0x5ad7ff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const laser = new THREE.Mesh(shared.laserGeo, laserMat);
    laser.visible = false;
    laser.layers.set(1);
    laser.frustumCulled = false;
    scene.add(laser);

    const glintMat = new THREE.SpriteMaterial({
      map: shared.glintTex,
      color: a === 'swat' ? 0xff3b4d : 0x6ae8ff,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      fog: false,
    });
    const glint = new THREE.Sprite(glintMat);
    glint.scale.setScalar(0.95);
    glint.visible = false;
    glint.layers.set(1);
    scene.add(glint);

    g.position.set(this.pos.x, this.y, this.pos.z);
    g.rotation.y = this.yaw;
    g.visible = false;
    scene.add(g);

    this.group = g;
    this.baseWeaponMat = mat.weapon;
    this.parts = {
      torso, head, visor, armL, armR, legL, legR, gun, gunFlash, gunFlashMat, shield,
    };
    this.hud = hud;
    this.laser = laser;
    this.laserMat = laserMat;
    this.glint = glint;
    this.glintMat = glintMat;
  }

  alert(now = 0) {
    if (this.dead) return false;
    if (this.state === 'combat' || this.state === 'windup' || this.state === 'redFlash') return false;
    if (this.state === 'staggered' || this.state === 'spun' || this.state === 'knockdown') return false;
    this.state = 'combat';
    this.stateT = 0;
    this.suspicion = 1.2;
    this.aimT = 0;
    this.aimingTelegraph = 0;
    this.burstLeft = 0;
    this.fireCd = rand(0.45, 0.95);
    this.lastSeen = now;
    return true;
  }

  stagger(dur = 1.5) {
    if (this.dead) return;
    this.state = 'staggered';
    this.stateT = dur;
    this.aimT = 0;
    this.aimingTelegraph = 0;
    this.burstLeft = 0;
    this.disarmWindow = 0;
    this.windupT = 0;
    this.leap = null;
    this.hideAimFx();
  }

  spin180(dur = 1.6) {
    if (this.dead) return;
    this.yaw += Math.PI;
    this.state = 'spun';
    this.spunTimer = dur;
    this.stateT = dur;
    this.aimT = 0;
    this.aimingTelegraph = 0;
    this.burstLeft = 0;
    this.disarmWindow = 0;
    this.windupT = 0;
    this.leap = null;
    this.hideAimFx();
  }

  knockdown(dur = 1.8) {
    if (this.dead) return;
    this.state = 'knockdown';
    this.stateT = dur;
    this.aimT = 0;
    this.aimingTelegraph = 0;
    this.burstLeft = 0;
    this.disarmWindow = 0;
    this.windupT = 0;
    this.leap = null;
    this.hideAimFx();
  }

  stun(t) {
    this.stagger(t);
  }

  disarm() {
    this.dead = true;
    this.down = true;
    this.hp = 0;
    this.state = 'down';
    this.disarmWindow = 0;
    this.windupT = 0;
    this.aimingTelegraph = 0;
    this.burstLeft = 0;
    this.leap = null;
    this.parts.gun.visible = false;
    this.parts.gunFlash.visible = false;
    this.parts.gun.material = this.baseWeaponMat;
    if (this.parts.shield) this.parts.shield.visible = false;
    this.parts.armL.rotation.x = -1.9;
    this.parts.armR.rotation.x = -1.7;
    this.hud.root.visible = false;
    this.hideAimFx();
  }

  hideAimFx() {
    this.laser.visible = false;
    this.glint.visible = false;
    this.parts.gunFlash.visible = false;
    this.parts.gun.material = this.baseWeaponMat;
  }

  resetState() {
    this.dead = false;
    this.down = false;
    this.hp = this.maxHp;
    this.state = 'patrol';
    this.stateT = 0;
    this.suspicion = 0;
    this.aimT = 0;
    this.aimingTelegraph = 0;
    this.burstLeft = 0;
    this.disarmWindow = 0;
    this.windupT = 0;
    this.bashCd = 0;
    this.spunTimer = 0;
    this.hitFlinchT = 0;
    this.shieldBraceT = 0;
    this.leap = null;
    this.lastSeen = -99;
    this.pos.copy(this.spawnPos);
    this.y = this.spawnY;
    this.group.visible = false;
    this.group.rotation.set(0, this.yaw, 0);
    this.parts.gun.visible = true;
    this.parts.gun.material = this.baseWeaponMat;
    if (this.parts.shield) this.parts.shield.visible = true;
    this.hud.root.visible = false;
    this.hideAimFx();
  }

  dispose(scene) {
    scene.remove(this.group);
    scene.remove(this.laser);
    scene.remove(this.glint);
    this.parts.gunFlashMat.dispose();
    this.hud.chevMat.dispose();
    this.hud.hpFillMat.dispose();
    this.laserMat.dispose();
    this.glintMat.dispose();
  }

  /* 屋顶内移动（带道具避障；追捕警可跨楼移动） */
  moveToward(tx, tz, speed, dt, world, freeChase = false) {
    const dx = tx - this.pos.x;
    const dz = tz - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.06) return 0;
    const step = Math.min(speed * dt, d);
    const ux = dx / d;
    const uz = dz / d;
    let nx = this.pos.x + ux * step;
    let nz = this.pos.z + uz * step;

    if (!freeChase) {
      nx = clamp(nx, this.x0, this.x1);
      nz = clamp(nz, this.z0, this.z1);
      if (world && world.pointInsideProp && world.pointInsideProp(nx, this.y + 1.0, nz, 0.52)) {
        /* 尝试单轴滑动绕开屋顶空调/箱体 */
        if (!world.pointInsideProp(nx, this.y + 1.0, this.pos.z, 0.52)) {
          nz = this.pos.z;
        } else if (!world.pointInsideProp(this.pos.x, this.y + 1.0, nz, 0.52)) {
          nx = this.pos.x;
        } else {
          return 0;
        }
      }
      const moved = Math.hypot(nx - this.pos.x, nz - this.pos.z);
      this.pos.x = nx;
      this.pos.z = nz;
      if (moved > 0.002) {
        this.yaw = Math.atan2(-dx, -dz);
        this.walkPhase += moved * 3.4;
      }
      return moved;
    }

    /* 伊卡洛斯追捕警：真实跨屋顶奔跑 + 自动跨小缝跳跃 */
    if (!world || !world.rayDown) {
      this.pos.x = nx;
      this.pos.z = nz;
      this.yaw = Math.atan2(-dx, -dz);
      this.walkPhase += step * 3.6;
      return step;
    }

    const trySpot = (cx, cz) => {
      if (world.pointInsideProp && world.pointInsideProp(cx, this.y + 1.0, cz, 0.48)) return null;
      const fy = world.rayDown(cx, cz, this.y + 2.0, 7.2);
      if (fy === null || fy <= PHYS.STREET_Y + 0.4) return null;
      const diff = fy - this.y;
      if (diff <= 1.75 && diff >= -5.2) return fy;
      return null;
    };

    let floorY = trySpot(nx, nz);
    if (floorY !== null) {
      const moved = Math.hypot(nx - this.pos.x, nz - this.pos.z);
      if (Math.abs(floorY - this.y) > 0.42) this.hopT = 0.24;
      this.pos.x = nx;
      this.pos.z = nz;
      this.y = floorY + 0.02;
      this.pos.y = this.y;
      this.yaw = Math.atan2(-dx, -dz);
      this.walkPhase += moved * 3.6;
      return moved;
    }

    /* 遇到楼沿：尝试向前探测 2.6m ~ 4.4m 跨楼跳跃 */
    for (const jumpDist of [2.6, 3.5, 4.4]) {
      const lx = this.pos.x + ux * jumpDist;
      const lz = this.pos.z + uz * jumpDist;
      const landY = world.rayDown(lx, lz, this.y + 2.4, 8.0);
      if (landY !== null && landY > PHYS.STREET_Y + 0.4 && landY - this.y <= 2.0 && this.y - landY <= 5.5) {
        if (!world.pointInsideProp || !world.pointInsideProp(lx, landY + 1.0, lz, 0.5)) {
          this.leap = {
            fromX: this.pos.x, fromY: this.y, fromZ: this.pos.z,
            toX: lx, toY: landY + 0.02, toZ: lz,
            t: 0, dur: clamp(jumpDist / 8.5, 0.32, 0.52),
          };
          this.yaw = Math.atan2(-dx, -dz);
          return step;
        }
      }
    }

    /* 否则沿楼沿单轴滑步 */
    const fyX = trySpot(nx, this.pos.z);
    if (fyX !== null) {
      const moved = Math.abs(nx - this.pos.x);
      this.pos.x = nx;
      this.y = fyX + 0.02;
      this.pos.y = this.y;
      this.yaw = Math.atan2(-dx, -dz);
      this.walkPhase += moved * 3.6;
      return moved;
    }
    const fyZ = trySpot(this.pos.x, nz);
    if (fyZ !== null) {
      const moved = Math.abs(nz - this.pos.z);
      this.pos.z = nz;
      this.y = fyZ + 0.02;
      this.pos.y = this.y;
      this.yaw = Math.atan2(-dx, -dz);
      this.walkPhase += moved * 3.6;
      return moved;
    }

    this.yaw = Math.atan2(-dx, -dz);
    return 0;
  }
}

export class CombatSystem {
  constructor(world, scene, camera, hooks) {
    this.world = world;
    this.scene = scene;
    this.camera = camera;
    this.hooks = hooks || {};
    this.getRegenMult = typeof this.hooks.getRegenMult === 'function' ? this.hooks.getRegenMult : () => 1;
    this.guards = [];
    this.hp = 100;
    this.maxHp = 100;
    this.lastDamage = -99;
    this._lastHit = -99;
    this.alarm = 0;
    this.alarmCooldown = 0;
    this.slowmo = 0;
    this.downed = false;
    this.kills = 0;
    this.disarms = 0;
    this.counterDisarms = 0;
    this.shots = 0;
    this.time = 0;
    this._nextGuardId = 1;
    this._lastPlayer = null;
    this._alarmWasActive = false;

    this.initShared();
    this.spawnGuards();
    this.initFx();
  }

  setRegenMult(fn) {
    this.getRegenMult = typeof fn === 'function' ? fn : () => 1;
  }

  getGuards() {
    return this.guards;
  }

  _emit(evt) {
    if (this.hooks && typeof this.hooks.onCombatEvent === 'function') {
      this.hooks.onCombatEvent(evt);
    }
  }

  initShared() {
    /* 4 种原型独立配色与质感 */
    const mats = {
      patrol: {
        armor: new THREE.MeshStandardMaterial({ color: 0x1a3352, roughness: 0.62, metalness: 0.16 }),
        suit: new THREE.MeshStandardMaterial({ color: 0x203c5e, roughness: 0.78 }),
        pants: new THREE.MeshStandardMaterial({ color: 0x142438, roughness: 0.85 }),
        helmet: new THREE.MeshStandardMaterial({ color: 0xedf2f6, roughness: 0.32, metalness: 0.18 }),
        visor: new THREE.MeshBasicMaterial({ color: 0x62e5ff }),
        accent: new THREE.MeshStandardMaterial({ color: 0x111a26, roughness: 0.55, metalness: 0.25 }),
        weapon: new THREE.MeshStandardMaterial({ color: 0x181c22, roughness: 0.4, metalness: 0.6 }),
      },
      swat: {
        armor: new THREE.MeshStandardMaterial({ color: 0x1b2128, roughness: 0.5, metalness: 0.32 }),
        suit: new THREE.MeshStandardMaterial({ color: 0x2a323b, roughness: 0.75 }),
        pants: new THREE.MeshStandardMaterial({ color: 0x181d24, roughness: 0.82 }),
        helmet: new THREE.MeshStandardMaterial({ color: 0x222933, roughness: 0.42, metalness: 0.35 }),
        visor: new THREE.MeshBasicMaterial({ color: 0x00d8ff }),
        accent: new THREE.MeshStandardMaterial({ color: 0x2f4358, roughness: 0.45, metalness: 0.35 }),
        weapon: new THREE.MeshStandardMaterial({ color: 0x111519, roughness: 0.38, metalness: 0.68 }),
      },
      heavy: {
        armor: new THREE.MeshStandardMaterial({ color: 0x181b20, roughness: 0.48, metalness: 0.42 }),
        suit: new THREE.MeshStandardMaterial({ color: 0x282d35, roughness: 0.72 }),
        pants: new THREE.MeshStandardMaterial({ color: 0x16191e, roughness: 0.8 }),
        helmet: new THREE.MeshStandardMaterial({ color: 0x1f2329, roughness: 0.36, metalness: 0.46 }),
        visor: new THREE.MeshBasicMaterial({ color: 0xff9e2c }),
        accent: new THREE.MeshStandardMaterial({ color: 0xd9801e, roughness: 0.45, metalness: 0.3 }),
        weapon: new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.35, metalness: 0.72 }),
      },
      pursuit: {
        armor: new THREE.MeshStandardMaterial({ color: 0x101318, roughness: 0.42, metalness: 0.28 }),
        suit: new THREE.MeshStandardMaterial({ color: 0x181c22, roughness: 0.6 }),
        pants: new THREE.MeshStandardMaterial({ color: 0x101216, roughness: 0.68 }),
        helmet: new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.28, metalness: 0.4 }),
        visor: new THREE.MeshBasicMaterial({ color: 0xff2838 }),
        accent: new THREE.MeshStandardMaterial({ color: 0xe61e2a, roughness: 0.4, metalness: 0.2, emissive: 0x450509, emissiveIntensity: 0.5 }),
        weapon: new THREE.MeshStandardMaterial({ color: 0x141820, roughness: 0.35, metalness: 0.6 }),
      },
    };

    const disarmWeaponMat = new THREE.MeshBasicMaterial({ color: 0xff1f33, fog: false });
    const shieldMat = new THREE.MeshStandardMaterial({ color: 0x161c24, roughness: 0.35, metalness: 0.55 });
    const shieldWinMat = new THREE.MeshStandardMaterial({ color: 0x67b6d8, roughness: 0.15, metalness: 0.3, transparent: true, opacity: 0.78 });
    const batonTipMat = new THREE.MeshBasicMaterial({ color: 0x5aeaff, fog: false });

    const torsoGeo = new THREE.BoxGeometry(0.44, 0.58, 0.27);
    const heavyTorsoGeo = new THREE.BoxGeometry(0.58, 0.64, 0.36);
    const slimTorsoGeo = new THREE.BoxGeometry(0.39, 0.57, 0.24);
    const vestGeo = new THREE.BoxGeometry(0.47, 0.40, 0.30);
    const pauldronGeo = new THREE.BoxGeometry(0.18, 0.16, 0.22);
    const heavyPauldronGeo = new THREE.BoxGeometry(0.24, 0.22, 0.29);
    const runnerTrimGeo = new THREE.BoxGeometry(0.14, 0.10, 0.16);
    const packGeo = new THREE.BoxGeometry(0.26, 0.34, 0.12);

    const headGeo = new THREE.BoxGeometry(0.25, 0.26, 0.25);
    const heavyHeadGeo = new THREE.BoxGeometry(0.29, 0.28, 0.29);
    const visorGeo = new THREE.BoxGeometry(0.19, 0.07, 0.03);
    const pursuitVisorGeo = new THREE.BoxGeometry(0.22, 0.085, 0.04);

    const armGeo = new THREE.BoxGeometry(0.12, 0.56, 0.13);
    armGeo.translate(0, -0.28, 0);
    const legGeo = new THREE.BoxGeometry(0.15, 0.8, 0.17);
    legGeo.translate(0, -0.4, 0);

    /* 4 种差异化武器几何 + 红闪外光环 */
    const pistolGeo = new THREE.BoxGeometry(0.065, 0.11, 0.26);
    const rifleGeo = new THREE.BoxGeometry(0.075, 0.12, 0.66);
    const shotgunGeo = new THREE.BoxGeometry(0.095, 0.13, 0.60);
    const batonGeo = new THREE.CylinderGeometry(0.032, 0.036, 0.54, 8);
    batonGeo.rotateX(Math.PI / 2);
    const batonTipGeo = new THREE.SphereGeometry(0.05, 8, 6);

    const pistolFlashGeo = new THREE.BoxGeometry(0.16, 0.20, 0.36);
    const rifleFlashGeo = new THREE.BoxGeometry(0.18, 0.22, 0.78);
    const shotgunFlashGeo = new THREE.BoxGeometry(0.21, 0.24, 0.74);
    const batonFlashGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.66, 8);
    batonFlashGeo.rotateX(Math.PI / 2);

    /* 防暴盾 */
    const shieldGeo = new THREE.BoxGeometry(0.54, 0.90, 0.07);
    const shieldWinGeo = new THREE.BoxGeometry(0.36, 0.18, 0.02);
    const shieldStripeGeo = new THREE.BoxGeometry(0.46, 0.09, 0.02);

    /* 头顶战术指示器与激光 */
    const chevGeo = new THREE.PlaneGeometry(0.24, 0.24);
    chevGeo.rotateZ(Math.PI / 4);
    const hpBgGeo = new THREE.PlaneGeometry(0.68, 0.085);
    const hpFillGeo = new THREE.PlaneGeometry(0.64, 0.055);
    const hpBgMat = new THREE.MeshBasicMaterial({
      color: 0x070a10,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthTest: false,
      fog: false,
    });
    const laserGeo = new THREE.BoxGeometry(0.018, 0.018, 1);

    const glintTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.28, 'rgba(255,100,110,0.9)');
      grd.addColorStop(0.6, 'rgba(255,30,50,0.28)');
      grd.addColorStop(1, 'rgba(255,20,40,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 64, 64);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();

    this.shared = {
      mats, disarmWeaponMat, shieldMat, shieldWinMat, batonTipMat,
      torsoGeo, heavyTorsoGeo, slimTorsoGeo, vestGeo, pauldronGeo, heavyPauldronGeo, runnerTrimGeo, packGeo,
      headGeo, heavyHeadGeo, visorGeo, pursuitVisorGeo, armGeo, legGeo,
      pistolGeo, rifleGeo, shotgunGeo, batonGeo, batonTipGeo,
      pistolFlashGeo, rifleFlashGeo, shotgunFlashGeo, batonFlashGeo,
      shieldGeo, shieldWinGeo, shieldStripeGeo,
      chevGeo, hpBgGeo, hpFillGeo, hpBgMat, laserGeo, glintTex,
    };
  }

  spawnGuards() {
    const bs = this.world.openCity.buildings.filter((b) => b.top > 7 && b.top < 52 && b.w > 11 && b.d > 11);
    if (!bs.length) return;
    const near = bs.filter((b) => b.cz > -120 && b.cz < 120 && b.cx > -40 && b.cx < 200);
    const pool = near.length > 10 ? near : bs;
    const used = new Set();

    const roofClear = (b) => {
      const y = b.top + 1.1;
      const mx = (b.x0 + b.x1) / 2;
      const mz = (b.z0 + b.z1) / 2;
      const pts = [[b.x0 + 1.6, mz], [b.x1 - 1.6, mz], [mx, b.z0 + 1.6], [mx, b.z1 - 1.6], [mx, mz]];
      for (const [x, z] of pts) {
        if (this.world.pointInsideProp(x, y, z, 1.2)) return false;
      }
      return true;
    };
    const take = (arr) => {
      for (let i = 0; i < 80; i++) {
        const b = arr[Math.floor(Math.random() * arr.length)];
        if (!b || used.has(b)) continue;
        if (!roofClear(b)) { used.add(b); continue; }
        used.add(b);
        return b;
      }
      return null;
    };

    /* 混合刷出 4 类 CPF / PK 屋顶巡逻单位：前期巡逻警居多，高区与金融城出现特警/防暴/追捕警 */
    const roster = ['patrol', 'patrol', 'patrol', 'patrol', 'patrol', 'swat', 'swat', 'swat', 'heavy', 'heavy', 'pursuit', 'pursuit'];
    for (let i = 0; i < roster.length; i++) {
      const b = take(pool) || take(bs);
      if (!b) break;
      this.guards.push(new Guard(this._nextGuardId++, b, this.scene, this.shared, { archetype: roster[i] }));
    }
    for (const b of bs) {
      if (b.top > 36 && Math.abs(b.cx) < 260 && this.guards.length < 16 && !used.has(b)) {
        used.add(b);
        const arch = this.guards.length % 2 === 0 ? 'swat' : 'pursuit';
        this.guards.push(new Guard(this._nextGuardId++, b, this.scene, this.shared, { archetype: arch }));
      }
    }
  }

  /* ------------------------------------------------------------- 剧情小队生成 API */
  spawnMissionSquad(specs = []) {
    if (!Array.isArray(specs) || !specs.length) return [];
    const created = [];
    for (const raw of specs) {
      if (!raw) continue;
      const archetype = ARCHETYPES[raw.archetype] ? raw.archetype : 'patrol';
      let roof = raw.roof || null;
      let sx = raw.x;
      let sz = raw.z;
      let sy = raw.y;

      /* 若未提供 roof，尝试反查所在建筑 */
      if (!roof && this.world?.openCity?.buildings && sx !== undefined && sz !== undefined) {
        roof = this.world.openCity.buildings.find((b) => sx >= b.x0 && sx <= b.x1 && sz >= b.z0 && sz <= b.z1) || null;
      }

      if (roof) {
        sx = clamp(sx !== undefined ? sx : roof.cx, roof.x0 + 1.2, roof.x1 - 1.2);
        sz = clamp(sz !== undefined ? sz : roof.cz, roof.z0 + 1.2, roof.z1 - 1.2);
        sy = roof.top;
      }

      /* 避开屋顶障碍并安全落脚 */
      if (sx !== undefined && sz !== undefined) {
        let safeY = sy !== undefined ? sy : 16;
        if (this.world?.findLanding) {
          const spot = this.world.findLanding(sx, safeY, sz, 6, 3.5);
          if (spot) {
            sx = spot[0];
            safeY = spot[1] - 0.06;
            sz = spot[2];
          } else if (this.world.rayDown) {
            const ry = this.world.rayDown(sx, sz, safeY + 8, 28);
            if (ry !== null && ry > PHYS.STREET_Y) safeY = ry;
          }
        }
        sy = safeY;
      } else {
        continue;
      }

      const g = new Guard(this._nextGuardId++, roof, this.scene, this.shared, {
        x: sx,
        y: sy,
        z: sz,
        archetype,
        tag: raw.tag || 'mission',
        patrolRadius: raw.patrolRadius || 6.5,
        isMission: true,
      });
      if (raw.alertImmediate) {
        g.alert(this.time);
        g.lastSeen = this.time;
      }
      this.guards.push(g);
      created.push(g);
    }
    return created;
  }

  clearMissionSquad(tag) {
    for (let i = this.guards.length - 1; i >= 0; i--) {
      const g = this.guards[i];
      if (tag ? g.tag === tag : g.isMission) {
        g.dispose(this.scene);
        this.guards.splice(i, 1);
      }
    }
  }

  getMissionAliveCount(tag) {
    let n = 0;
    for (const g of this.guards) {
      if (g.dead || g.state === 'down') continue;
      if (tag ? g.tag === tag : g.isMission) n++;
    }
    return n;
  }

  getMissionGuards(tag) {
    const out = [];
    for (const g of this.guards) {
      if (g.dead || g.state === 'down') continue;
      if (tag ? g.tag === tag : g.isMission) out.push(g);
    }
    return out;
  }

  initFx() {
    /* 曳光弹池 */
    this.tracers = [];
    const geo = new THREE.BoxGeometry(0.036, 0.036, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffd27a,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(geo, mat.clone());
      m.visible = false;
      m.layers.set(1);
      m.frustumCulled = false;
      this.scene.add(m);
      this.tracers.push({ mesh: m, life: 0, maxLife: 0.12 });
    }

    /* 枪口闪光 */
    const flashTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.35, 'rgba(255,220,150,0.85)');
      grd.addColorStop(1, 'rgba(255,160,60,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 64, 64);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    this.flashes = [];
    for (let i = 0; i < 6; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: flashTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        fog: false,
      }));
      sp.scale.setScalar(1.15);
      sp.visible = false;
      sp.layers.set(1);
      this.scene.add(sp);
      this.flashes.push({ sp, life: 0 });
    }

    /* 缴械飞出的武器模型池 */
    this.droppedWeapons = [];
    const dropMat = new THREE.MeshStandardMaterial({ color: 0x1a1f26, roughness: 0.35, metalness: 0.65, emissive: 0xff2434, emissiveIntensity: 0.35 });
    const dropGeo = new THREE.BoxGeometry(0.08, 0.12, 0.46);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(dropGeo, dropMat);
      m.visible = false;
      this.scene.add(m);
      this.droppedWeapons.push({ mesh: m, vel: new THREE.Vector3(), spin: new THREE.Vector3(), life: 0 });
    }
  }

  _spawnDroppedWeapon(g, P) {
    const dw = this.droppedWeapons.find((w) => w.life <= 0) || this.droppedWeapons[0];
    dw.life = 2.0;
    dw.mesh.visible = true;
    dw.mesh.position.set(g.pos.x, g.y + 1.32, g.pos.z);
    dw.mesh.rotation.set(rand(3), g.yaw, rand(3));
    const dx = g.pos.x - P.pos.x;
    const dz = g.pos.z - P.pos.z;
    const d = Math.max(0.1, Math.hypot(dx, dz));
    dw.vel.set((dx / d) * 4.5 + rand(-1.8, 1.8), rand(3.6, 5.2), (dz / d) * 4.5 + rand(-1.8, 1.8));
    dw.spin.set(rand(-11, 11), rand(-9, 9), rand(-11, 11));
  }

  /* 玩家被击倒 / 死亡后：解除追捕、恢复状态，守卫回到巡逻 */
  onPlayerDeath() {
    this.hp = this.maxHp;
    this.downed = false;
    this.alarm = 0;
    this.slowmo = 0;
    this.lastDamage = this.time + 3;
    for (const g of this.guards) {
      if (g.dead) continue;
      g.state = 'patrol';
      g.suspicion = 0;
      g.aimT = 0;
      g.aimingTelegraph = 0;
      g.burstLeft = 0;
      g.disarmWindow = 0;
      g.windupT = 0;
      g.leap = null;
      g.hideAimFx();
      g.hud.root.visible = false;
      g.group.visible = false;
    }
  }

  reset() {
    this.hp = this.maxHp;
    this.downed = false;
    this.alarm = 0;
    this.lastDamage = -99;
    this.slowmo = 0;
    this.clearMissionSquad();
    for (const g of this.guards) g.resetState();
  }

  get alerted() { return this.alarm > 0; }

  raiseAlarm(seconds = 14, source) {
    const wasOff = this.alarm <= 0;
    this.alarm = Math.max(this.alarm, seconds);
    for (const g of this.guards) {
      if (g.dead) continue;
      if (source && g.pos.distanceToSquared(source) > 74 * 74) continue;
      if (g.alert(this.time)) {
        this.hooks.onAlert && this.hooks.onAlert(g);
        this._emit({ type: 'alert', archetype: g.archetype, label: g.def.name + ' 发现目标', guard: g });
      }
    }
    if (wasOff) {
      this._emit({ type: 'alarm', label: 'CPF 警戒升级' });
    }
  }

  /* ------------------------------------------------------------ 射线 / 视线 */
  losClear(from, to) {
    _vLOS.subVectors(to, from);
    const dist = _vLOS.length();
    if (dist < 0.4) return true;
    _vLOS.divideScalar(dist);
    const hit = this.world.rayCast(from, _vLOS, dist - 0.35, NOT_ZONE);
    return !hit;
  }

  _relativeDirAngle(P, fromPos) {
    if (!P || !fromPos) return 0;
    const dx = fromPos.x - P.pos.x;
    const dz = fromPos.z - P.pos.z;
    const fwd = dx * (-Math.sin(P.yaw)) + dz * (-Math.cos(P.yaw));
    const rgt = dx * Math.cos(P.yaw) + dz * (-Math.sin(P.yaw));
    return Math.atan2(rgt, fwd);
  }

  /* ------------------------------------------------------------ 最近目标战术信息 */
  getNearestTargetInfo(P, maxDist = 16) {
    if (!P) return null;
    const fwdX = -Math.sin(P.yaw);
    const fwdZ = -Math.cos(P.yaw);
    let best = null;
    let bestScore = 1e9;

    for (const g of this.guards) {
      if (g.dead || g.state === 'down') continue;
      const dx = g.pos.x - P.pos.x;
      const dz = g.pos.z - P.pos.z;
      const dy = g.y - P.pos.y;
      const dist = Math.hypot(dx, dz);
      if (dist > maxDist || Math.abs(dy) > 9.5) continue;

      const inv = 1 / Math.max(0.001, dist);
      const lookDot = (dx * fwdX + dz * fwdZ) * inv;
      /* 优先红闪中的近距离敌人，其次是视线前方较近的敌人 */
      let score = dist - lookDot * 4.5;
      if (g.disarmWindow > 0 && dist < 4.0) score -= 20;
      if (g.state === 'combat' || g.state === 'windup' || g.state === 'redFlash') score -= 2.2;
      if (score < bestScore) {
        bestScore = score;
        best = { g, dist, dx, dz, inv };
      }
    }
    if (!best) return null;

    const { g, dist, dx, dz, inv } = best;
    const efX = -Math.sin(g.yaw);
    const efZ = -Math.cos(g.yaw);
    /* 敌方朝向 vs 敌人指向玩家的向量 */
    const toPlayerDot = efX * (-dx * inv) + efZ * (-dz * inv);
    const inFront = toPlayerDot > 0.15;
    const behindEnemy = toPlayerDot < -0.15;
    const vulnerableState = g.state === 'staggered' || g.state === 'spun' || g.state === 'knockdown';
    const canRearDisarm = (behindEnemy && dist < 3.4) || (vulnerableState && dist < 3.75);
    const canCounterDisarm = g.disarmWindow > 0 && dist < 3.6;

    return {
      guard: g,
      id: g.id,
      archetype: g.archetype,
      name: g.def.name,
      code: g.def.code,
      badgeColor: g.def.badgeColor,
      dist,
      hp: Math.max(0, Math.round(g.hp)),
      maxHp: g.maxHp,
      state: g.state,
      disarmWindow: g.disarmWindow,
      windup: g.state === 'windup',
      aiming: g.aimingTelegraph > 0,
      canRearDisarm,
      canCounterDisarm,
      canMelee: dist < 3.25,
      inFront,
      needsHeavyBreak: g.archetype === 'heavy' && inFront && !vulnerableState && g.disarmWindow <= 0,
      isPursuit: g.archetype === 'pursuit',
    };
  }

  /* ------------------------------------------------------------ 动量近战 & 红闪缴械 */
  melee(P) {
    const fwd = _v3.set(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
    const origin = _v1.set(P.pos.x, P.pos.y + 1.15, P.pos.z);

    /* 自动识别招式类型 */
    const hs = Math.hypot(P.vel.x, P.vel.z);
    const speedMult = 1 + clamp(hs / PHYS.SPRINT_SPEED, 0, 1.4) * 0.85;
    let moveType = 'jab';
    if (P.moveState === 'slide') moveType = 'slideKick';
    else if (P.moveState === 'wallrun') moveType = 'wallrunKick';
    else if (!P.grounded) moveType = 'jumpKick';

    const baseReach = moveType === 'jab' ? 3.15 : 3.45;
    let hit = null;
    let bestScore = 1e9;

    for (const g of this.guards) {
      if (g.dead || g.state === 'down') continue;
      _v2.set(g.pos.x - origin.x, g.y + 1.05 - origin.y, g.pos.z - origin.z);
      const d = _v2.length();
      const isVuln = g.disarmWindow > 0 || g.state === 'staggered' || g.state === 'spun' || g.state === 'knockdown';
      const maxReach = isVuln ? 3.75 : baseReach;
      if (d > maxReach) continue;
      _v4.copy(_v2).divideScalar(Math.max(0.001, d));
      const dot = _v4.x * fwd.x + _v4.z * fwd.z;
      if (dot < (g.disarmWindow > 0 ? 0.1 : 0.22)) continue;
      _v4.set(g.pos.x, g.y + 1.15, g.pos.z);
      if (!this.losClear(origin, _v4)) continue;
      const sc = d - (g.disarmWindow > 0 ? 2.5 : 0);
      if (sc < bestScore) { bestScore = sc; hit = g; }
    }

    if (!hit) {
      audio.whoosh();
      return { hit: false, moveType };
    }

    /* 判定前后方位 */
    const toPX = P.pos.x - hit.pos.x;
    const toPZ = P.pos.z - hit.pos.z;
    const toPLen = Math.max(0.001, Math.hypot(toPX, toPZ));
    const efX = -Math.sin(hit.yaw);
    const efZ = -Math.cos(hit.yaw);
    const faceDot = (efX * toPX + efZ * toPZ) / toPLen;
    const inFront = faceDot > 0.15;
    const behindEnemy = faceDot < -0.15;
    const vulnerableState = hit.state === 'staggered' || hit.state === 'spun' || hit.state === 'knockdown';

    /* 1. 红闪反击缴械（最高优先级：瞬间缴械 + 慢动作 + 飞枪） */
    if (hit.disarmWindow > 0) {
      const dmg = hit.hp;
      hit.disarm();
      this.kills++;
      this.disarms++;
      this.counterDisarms++;
      this.slowmo = 0.38;
      this._spawnDroppedWeapon(hit, P);
      if (this.world.burst) {
        this.world.burst(new THREE.Vector3(hit.pos.x, hit.y + 1.3, hit.pos.z), 0xff2a3c, 22, { life: 0.6, spread: 3.4, upBias: 0.7, additive: true, size: 0.13 });
      }
      audio.kick();
      audio.fleshHit();
      if (audio.lockOn) audio.lockOn();
      this.raiseAlarm(14, hit.pos);

      const res = {
        hit: true,
        ko: true,
        blocked: false,
        type: 'counterDisarm',
        moveType: 'counterDisarm',
        label: '红闪缴械!',
        archetype: hit.archetype,
        guard: hit,
        damage: dmg,
        bonusFlow: 260,
        bonusXp: 45,
        hitPos: hit.pos.clone(),
      };
      this.hooks.onMelee && this.hooks.onMelee(hit, res);
      this._emit(res);
      return res;
    }

    /* 2. 背袭缴械 / 硬直·回旋·倒地顺势终结 */
    if (behindEnemy || vulnerableState) {
      const dmg = hit.hp;
      const label = behindEnemy ? '背袭缴械!' : hit.state === 'spun' ? '回旋缴械!' : '顺势终结!';
      hit.disarm();
      this.kills++;
      this.disarms++;
      this.slowmo = 0.30;
      this._spawnDroppedWeapon(hit, P);
      if (this.world.burst) {
        this.world.burst(new THREE.Vector3(hit.pos.x, hit.y + 1.25, hit.pos.z), 0x5ad7ff, 18, { life: 0.55, spread: 3.0, upBias: 0.6, additive: true, size: 0.12 });
      }
      audio.kick();
      audio.fleshHit();
      this.raiseAlarm(12, hit.pos);

      const res = {
        hit: true,
        ko: true,
        blocked: false,
        type: 'disarm',
        moveType: 'disarm',
        label,
        archetype: hit.archetype,
        guard: hit,
        damage: dmg,
        bonusFlow: 210,
        bonusXp: 35,
        hitPos: hit.pos.clone(),
      };
      this.hooks.onMelee && this.hooks.onMelee(hit, res);
      this._emit(res);
      return res;
    }

    /* 3. 重装防暴正面格挡站桩快拳 */
    if (hit.archetype === 'heavy' && moveType === 'jab' && inFront) {
      const dmg = Math.max(4, Math.round(24 * speedMult * 0.35));
      hit.hp = Math.max(1, hit.hp - dmg);
      hit.shieldBraceT = 0.35;
      hit.alert(this.time);
      /* 轻推玩家 + 盾牌火花 */
      P.vel.x += (toPX / toPLen) * 3.8;
      P.vel.z += (toPZ / toPLen) * 3.8;
      if (this.world.burst) {
        this.world.burst(new THREE.Vector3(hit.pos.x, hit.y + 1.2, hit.pos.z), 0xffb84d, 14, { life: 0.35, spread: 2.8, upBias: 0.4, additive: true, size: 0.1 });
      }
      audio.tone({ f0: 420, f1: 180, type: 'triangle', dur: 0.12, gain: 0.12 });
      audio.noise({ dur: 0.08, gain: 0.1, type: 'highpass', freq: 1800, q: 1.2 });

      const res = {
        hit: true,
        ko: false,
        blocked: true,
        type: 'blocked',
        moveType: 'jab',
        label: '防暴格挡 · 用滑铲/飞踢破防!',
        archetype: 'heavy',
        guard: hit,
        damage: dmg,
        bonusFlow: 0,
        hitPos: hit.pos.clone(),
      };
      this._emit(res);
      return res;
    }

    /* 4. 伊卡洛斯追捕警反推低速正面轻拳 */
    if (hit.archetype === 'pursuit' && moveType === 'jab' && inFront && hs < 7.2) {
      const dmg = 10;
      hit.hp = Math.max(1, hit.hp - dmg);
      hit.alert(this.time);
      hit.bashCd = Math.max(hit.bashCd, 0.55);
      /* 追捕警推开玩家 */
      P.vel.x += (toPX / toPLen) * 6.5;
      P.vel.z += (toPZ / toPLen) * 6.5;
      this.damage(6, hit.pos, hit);
      if (this.world.burst) {
        this.world.burst(new THREE.Vector3(hit.pos.x, hit.y + 1.25, hit.pos.z), 0xff4550, 14, { life: 0.35, spread: 3.0, upBias: 0.4, additive: true, size: 0.1 });
      }
      audio.fleshHit();

      const res = {
        hit: true,
        ko: false,
        blocked: true,
        type: 'blocked',
        moveType: 'jab',
        label: '追捕警格反 · 等红闪或滑铲/飞踢!',
        archetype: 'pursuit',
        guard: hit,
        damage: dmg,
        bonusFlow: 0,
        hitPos: hit.pos.clone(),
      };
      this._emit(res);
      return res;
    }

    /* 5. 动量近战招式结算 */
    let dmg = 0;
    let label = '冲刺快拳';
    let knock = 0.8;
    if (moveType === 'slideKick') {
      dmg = Math.round(40 * speedMult);
      label = hit.archetype === 'heavy' ? '滑铲破防!' : '滑铲扫踢!';
      knock = 0.75;
      /* 保持滑铲动量 */
      if (hs > 2) {
        P.vel.x += fwd.x * 1.4;
        P.vel.z += fwd.z * 1.4;
      }
    } else if (moveType === 'wallrunKick') {
      dmg = Math.round(70 * speedMult);
      label = '墙跑飞踢 · 180°回旋!';
      knock = 0.95;
    } else if (moveType === 'jumpKick') {
      const dropBonus = clamp(Math.max(0, -P.vel.y) * 2.5, 0, 28);
      dmg = Math.round(55 * speedMult + dropBonus);
      label = dropBonus > 10 ? '高空坠踢!' : '凌空飞踢!';
      knock = 1.1;
    } else {
      dmg = Math.round(24 * speedMult);
      label = hs > 7 ? '冲刺连击!' : '快拳!';
      knock = 0.6;
    }

    hit.hp -= dmg;
    hit.hitFlinchT = 0.24;
    hit.alert(this.time);

    /* 安全击退（不推出屋顶坠入虚空） */
    const kbX = -toPX / toPLen * knock;
    const kbZ = -toPZ / toPLen * knock;
    const tx = clamp(hit.pos.x + kbX, hit.x0, hit.x1);
    const tz = clamp(hit.pos.z + kbZ, hit.z0, hit.z1);
    if (!this.world.pointInsideProp || !this.world.pointInsideProp(tx, hit.y + 1.0, tz, 0.5)) {
      hit.pos.x = tx;
      hit.pos.z = tz;
    }

    const ko = hit.hp <= 0 || (moveType === 'jab' && hit.hp <= 14);
    if (ko) {
      hit.disarm();
      this.kills++;
      this.slowmo = Math.max(this.slowmo, 0.26);
      this._spawnDroppedWeapon(hit, P);
      if (this.world.burst) {
        this.world.burst(new THREE.Vector3(hit.pos.x, hit.y + 1.2, hit.pos.z), 0xff5a3c, 20, { life: 0.55, spread: 3.4, upBias: 0.7, additive: true, size: 0.13 });
      }
    } else {
      if (moveType === 'slideKick') {
        hit.stagger(1.55);
      } else if (moveType === 'wallrunKick') {
        hit.spin180(1.65);
      } else if (moveType === 'jumpKick') {
        if (hit.archetype === 'patrol' || hit.archetype === 'swat') hit.knockdown(1.8);
        else hit.stagger(1.5);
      }
      if (this.world.burst) {
        this.world.burst(new THREE.Vector3(hit.pos.x, hit.y + 1.15, hit.pos.z), 0xffffff, 10, { life: 0.35, spread: 2.4, upBias: 0.4, additive: true, size: 0.09 });
      }
    }

    audio.fleshHit();
    if (moveType !== 'jab' || ko) audio.kick();
    this.raiseAlarm(12, hit.pos);

    const res = {
      hit: true,
      ko,
      blocked: false,
      type: ko ? 'ko' : 'melee',
      moveType,
      label: ko ? `${label} KO` : label,
      archetype: hit.archetype,
      guard: hit,
      damage: dmg,
      bonusFlow: ko ? 190 : (moveType === 'jab' ? 55 : 110),
      bonusXp: ko ? 32 : 12,
      hitPos: hit.pos.clone(),
    };
    if (ko) this.hooks.onMelee && this.hooks.onMelee(hit, res);
    this._emit(res);
    return res;
  }

  /* ------------------------------------------------------------ 伤害 */
  damage(n, fromPos, attacker = null) {
    if (this.downed) return;
    if (this.time - this._lastHit < 0.36) return;
    this._lastHit = this.time;
    this.hp = Math.max(0, this.hp - n);
    this.lastDamage = this.time;

    const dirAngle = this._relativeDirAngle(this._lastPlayer, fromPos);
    const meta = {
      type: 'damage',
      damage: n,
      fromPos: fromPos ? fromPos.clone() : null,
      dirAngle,
      archetype: attacker ? attacker.archetype : null,
      guard: attacker,
    };
    this.hooks.onDamage && this.hooks.onDamage(n, fromPos, meta);
    this._emit(meta);

    if (this.hp <= 0) {
      this.downed = true;
      this.hooks.onDown && this.hooks.onDown();
    }
  }

  /* ------------------------------------------------------------ 守卫 AI 主更新 */
  update(dt, P) {
    this.time += dt;
    this._lastPlayer = P;
    if (this.alarm > 0) this.alarm = Math.max(0, this.alarm - dt);
    if (this.slowmo > 0) this.slowmo = Math.max(0, this.slowmo - dt);
    if (this.downed) return;

    /* 生命回复：脱离交火 4.8 秒后按 vitality 技能倍率恢复 */
    if (this.time - this.lastDamage > 4.8 && this.hp < this.maxHp) {
      const regenMult = Math.max(0.25, Number(this.getRegenMult()) || 1);
      this.hp = Math.min(this.maxHp, this.hp + 20 * regenMult * dt);
    }

    const playerCenter = _pc.set(P.pos.x, P.pos.y + 1.15, P.pos.z);
    const crouch = P.moveState === 'crouch' || P.moveState === 'slide';
    const speed = Math.hypot(P.vel.x, P.vel.z);
    let seenNow = false;

    for (const g of this.guards) {
      const dx = g.pos.x - P.pos.x;
      const dz = g.pos.z - P.pos.z;
      const d2 = dx * dx + dz * dz;
      const near = d2 < 175 * 175;
      g.group.visible = near;
      if (!near) {
        g.hideAimFx();
        g.hud.root.visible = false;
        continue;
      }

      if (g.bashCd > 0) g.bashCd = Math.max(0, g.bashCd - dt);
      if (g.hitFlinchT > 0) g.hitFlinchT = Math.max(0, g.hitFlinchT - dt);
      if (g.shieldBraceT > 0) g.shieldBraceT = Math.max(0, g.shieldBraceT - dt);
      if (g.hopT > 0) g.hopT = Math.max(0, g.hopT - dt);

      /* 倒地 / 缴械完结 */
      if (g.state === 'down') {
        g.group.rotation.set(1.52, g.yaw, 0);
        g.group.position.set(g.pos.x, g.y + 0.24, g.pos.z);
        g.hud.root.visible = false;
        g.hideAimFx();
        continue;
      }

      /* 追捕警跨楼飞跃动画 */
      if (g.leap) {
        g.leap.t += dt;
        const u = clamp(g.leap.t / g.leap.dur, 0, 1);
        g.pos.x = g.leap.fromX + (g.leap.toX - g.leap.fromX) * u;
        g.pos.z = g.leap.fromZ + (g.leap.toZ - g.leap.fromZ) * u;
        g.y = g.leap.fromY + (g.leap.toY - g.leap.fromY) * u + Math.sin(u * Math.PI) * 1.15;
        g.parts.legL.rotation.x = 0.7;
        g.parts.legR.rotation.x = -0.6;
        g.parts.armL.rotation.x = -0.7;
        g.parts.armR.rotation.x = -0.9;
        if (u >= 1) {
          g.y = g.leap.toY;
          g.leap = null;
        }
        this._syncGuardTransform(g, dt, Math.sqrt(d2));
        continue;
      }

      const dist = Math.sqrt(d2);
      const dyAbs = Math.abs(P.pos.y - g.y);

      /* 硬直 / 180°回旋 / 击倒 状态 */
      if (g.state === 'staggered' || g.state === 'spun' || g.state === 'knockdown') {
        g.stateT -= dt;
        if (g.spunTimer > 0) g.spunTimer = Math.max(0, g.spunTimer - dt);
        g.hideAimFx();
        if (g.state === 'knockdown') {
          g.parts.torso.rotation.x = 0.75;
          g.parts.armL.rotation.x = -1.2;
          g.parts.armR.rotation.x = -1.1;
          g.parts.legL.rotation.x = -0.6;
          g.parts.legR.rotation.x = 0.4;
        } else {
          /* 弯腰踉跄，敞开缴械窗口 */
          g.parts.torso.rotation.x = 0.38;
          g.parts.torso.rotation.z = Math.sin(this.time * 14) * 0.12;
          g.parts.armL.rotation.x = -0.3;
          g.parts.armR.rotation.x = 0.35;
          if (g.parts.shield) g.parts.shield.rotation.y = 0.75;
        }
        if (g.stateT <= 0) {
          g.state = 'combat';
          g.lastSeen = this.time;
          g.fireCd = 0.75;
          g.parts.torso.rotation.set(0, 0, 0);
          if (g.parts.shield) g.parts.shield.rotation.set(0, 0, 0);
        }
        this._syncGuardTransform(g, dt, dist);
        continue;
      }

      /* 近战挥击蓄力 → 红闪缴械窗口 */
      if (g.state === 'windup' || g.state === 'redFlash') {
        g.yaw = Math.atan2(-(P.pos.x - g.pos.x), -(P.pos.z - g.pos.z));
        g.laser.visible = false;
        g.glint.visible = false;
        g.parts.legL.rotation.x = 0;
        g.parts.legR.rotation.x = 0;

        if (g.state === 'windup') {
          g.windupT -= dt;
          /* 蓄力向后扬枪/警棍 */
          g.parts.armR.rotation.x = -2.25;
          g.parts.armL.rotation.x = -0.4;
          g.parts.torso.rotation.y = -0.28;
          g.parts.gun.material = g.baseWeaponMat;
          g.parts.gunFlash.visible = false;
          if (g.windupT <= 0) {
            g.state = 'redFlash';
            g.disarmWindow = g.def.flashDur;
            if (audio.lockOn) audio.lockOn();
            this._emit({
              type: 'redFlash',
              archetype: g.archetype,
              label: '红闪缴械窗口!',
              guard: g,
            });
          }
        } else {
          /* RED WEAPON FLASH：武器剧烈闪红，按 F 反制缴械 */
          g.disarmWindow -= dt;
          const pulse = 0.85 + Math.sin(this.time * 36) * 0.35;
          g.parts.armR.rotation.x = -1.65;
          g.parts.torso.rotation.y = 0.15;
          g.parts.gun.material = this.shared.disarmWeaponMat;
          g.parts.gunFlash.visible = true;
          g.parts.gunFlash.scale.setScalar(pulse);
          g.parts.gunFlashMat.opacity = 0.65 + Math.sin(this.time * 36) * 0.3;

          if (g.disarmWindow <= 0) {
            /* 玩家未及时按 F → 挥击命中 */
            g.hideAimFx();
            g.parts.torso.rotation.y = 0;
            g.state = 'combat';
            g.bashCd = 1.45;
            g.lastSeen = this.time;
            if (dist < 3.1 && dyAbs < 2.2) {
              this.damage(g.def.bashDmg, g.pos, g);
              const inv = 1 / Math.max(0.01, dist);
              P.vel.x += ((P.pos.x - g.pos.x) * inv) * 5.2;
              P.vel.z += ((P.pos.z - g.pos.z) * inv) * 5.2;
              audio.fleshHit();
            } else {
              audio.whoosh();
            }
          }
        }
        this._syncGuardTransform(g, dt, dist);
        continue;
      }

      /* 巡逻 / 起疑 */
      if (g.state === 'patrol' || g.state === 'suspicious') {
        g.hideAimFx();
        g.parts.torso.rotation.set(0, 0, 0);
        if (g.parts.shield) g.parts.shield.rotation.set(0, 0, 0);
        const target = g.dir > 0 ? g.b : g.a;
        const moved = g.moveToward(target.x, target.z, g.def.patrolSpeed, dt, this.world, false);
        if (Math.hypot(target.x - g.pos.x, target.z - g.pos.z) < 0.6) g.dir = -g.dir;

        const sw = Math.sin(g.walkPhase) * 0.45 * Math.min(1, moved / Math.max(0.001, g.def.patrolSpeed * dt));
        g.parts.legL.rotation.x = sw;
        g.parts.legR.rotation.x = -sw;
        g.parts.armL.rotation.x = -sw * 0.6;
        g.parts.armR.rotation.x = sw * 0.6 - 0.18;

        const sight = crouch ? g.def.crouchSight : g.def.sight;
        if (dist < sight) {
          _v2.set(P.pos.x - g.pos.x, (P.pos.y + 1.2) - (g.y + EYE_Y), P.pos.z - g.pos.z).normalize();
          const facing = _v3.set(-Math.sin(g.yaw), 0, -Math.cos(g.yaw));
          const dot = _v2.x * facing.x + _v2.z * facing.z;
          const aware = g.state === 'suspicious' ? -0.25 : (speed > 8.5 || dist < 7 ? 0.15 : 0.42);
          if (dot > aware && this.losClear(_v4.set(g.pos.x, g.y + EYE_Y, g.pos.z), playerCenter)) {
            g.suspicion = Math.min(1.4, g.suspicion + dt * (crouch ? 1.15 : 2.5));
            if (g.suspicion > 0.5) {
              g.yaw = Math.atan2(-(P.pos.x - g.pos.x), -(P.pos.z - g.pos.z));
              if (g.state !== 'suspicious') {
                g.state = 'suspicious';
                audio.guardAlert();
              }
            }
            if (g.suspicion >= 1.18) {
              g.alert(this.time);
              this.raiseAlarm(14, g.pos);
              this.hooks.onSpotted && this.hooks.onSpotted(g);
              seenNow = true;
            }
          } else {
            g.suspicion = Math.max(0, g.suspicion - dt * 0.5);
            if (g.state === 'suspicious' && g.suspicion <= 0) g.state = 'patrol';
          }
        } else {
          g.suspicion = Math.max(0, g.suspicion - dt * 0.4);
          if (g.state === 'suspicious' && g.suspicion <= 0) g.state = 'patrol';
        }
      } else if (g.state === 'combat') {
        g.stateT += dt;
        g.yaw = Math.atan2(-(P.pos.x - g.pos.x), -(P.pos.z - g.pos.z));

        const canSee = dist < g.def.engageRange + 6 && this.losClear(_v4.set(g.pos.x, g.y + EYE_Y, g.pos.z), playerCenter);
        if (canSee) g.lastSeen = this.time;

        /* 修复历史 bug：按单个守卫独立的 g.lastSeen 判定脱战 */
        if (this.time - g.lastSeen > g.def.loseSightTime && !canSee) {
          g.state = 'suspicious';
          g.suspicion = 0.35;
          g.hideAimFx();
          this._syncGuardTransform(g, dt, dist);
          continue;
        }

        /* 贴近正面 → 触发近身挥击蓄力 + 红闪缴械窗口 */
        if (dist < 2.75 && dyAbs < 2.2 && g.bashCd <= 0 && canSee) {
          g.state = 'windup';
          g.windupT = g.def.windupDur;
          g.aimingTelegraph = 0;
          g.burstLeft = 0;
          g.hideAimFx();
          this._emit({ type: 'windup', archetype: g.archetype, label: g.def.name + ' 近身蓄力', guard: g });
          this._syncGuardTransform(g, dt, dist);
          continue;
        }

        /* 差异化战术走位 */
        let moved = 0;
        if (g.archetype === 'pursuit') {
          /* 伊卡洛斯追捕警：跨屋顶全速猛追玩家 */
          if (dist > 1.85) {
            moved = g.moveToward(P.pos.x, P.pos.z, g.def.speed, dt, this.world, true);
          }
        } else if (g.archetype === 'swat') {
          /* 特警：维持中距离压制，太近时微退，中距横向拉枪线 */
          g.strafeT -= dt;
          if (g.strafeT <= 0) { g.strafeDir = -g.strafeDir; g.strafeT = rand(1.3, 2.6); }
          if (dist > g.def.preferredDist + 3) {
            moved = g.moveToward(clamp(P.pos.x, g.x0, g.x1), clamp(P.pos.z, g.z0, g.z1), g.def.speed, dt, this.world, false);
          } else if (dist < g.def.minDist) {
            const awayX = clamp(g.pos.x + (g.pos.x - P.pos.x), g.x0, g.x1);
            const awayZ = clamp(g.pos.z + (g.pos.z - P.pos.z), g.z0, g.z1);
            moved = g.moveToward(awayX, awayZ, g.def.speed * 0.72, dt, this.world, false);
          } else if (g.aimingTelegraph <= 0) {
            const sx = clamp(g.pos.x + Math.cos(g.yaw) * g.strafeDir * 3.5, g.x0, g.x1);
            const sz = clamp(g.pos.z - Math.sin(g.yaw) * g.strafeDir * 3.5, g.z0, g.z1);
            moved = g.moveToward(sx, sz, g.def.speed * 0.55, dt, this.world, false);
          }
        } else {
          /* 巡逻警 / 重装防暴：推进至理想射程 */
          if (dist > g.def.preferredDist) {
            moved = g.moveToward(clamp(P.pos.x, g.x0, g.x1), clamp(P.pos.z, g.z0, g.z1), g.def.speed, dt, this.world, false);
          }
        }

        /* 姿态动画 */
        if (moved > 0.005) {
          const sw = Math.sin(g.walkPhase) * (g.archetype === 'pursuit' ? 0.72 : 0.52);
          g.parts.legL.rotation.x = sw;
          g.parts.legR.rotation.x = -sw;
          g.parts.armL.rotation.x = g.archetype === 'pursuit' ? -sw * 0.85 : (g.def.hasShield ? -0.35 : 0.25);
          g.parts.armR.rotation.x = g.archetype === 'pursuit' ? sw * 0.6 - 0.55 : -0.95;
          g.parts.torso.rotation.x = g.archetype === 'pursuit' ? -0.18 : 0;
        } else {
          g.parts.legL.rotation.x = 0;
          g.parts.legR.rotation.x = 0;
          g.parts.armL.rotation.x = g.def.hasShield ? -0.35 : -0.5;
          g.parts.armR.rotation.x = g.archetype === 'pursuit' ? -0.65 : -1.35;
          g.parts.torso.rotation.x = 0;
        }
        g.parts.torso.rotation.z = g.hitFlinchT > 0 ? Math.sin(this.time * 40) * 0.14 : 0;
        if (g.parts.shield) {
          g.parts.shield.rotation.y = g.shieldBraceT > 0 ? -0.25 : 0;
        }

        /* 远程点射 / 激光瞄准预警（追捕警仅在中远距 10~32m 偶发泰瑟压制） */
        const wantsRanged = g.archetype !== 'pursuit' || (dist > 10 && dist < 32);
        if (canSee && dist < g.def.engageRange && wantsRanged) {
          if (g.burstLeft > 0) {
            g.burstCd -= dt;
            if (g.burstCd <= 0) {
              this.fire(g, P, playerCenter);
              g.burstLeft--;
              g.burstCd = g.def.burstInterval;
              if (g.burstLeft <= 0) {
                g.fireCd = rand(g.def.fireCd[0], g.def.fireCd[1]);
              }
            }
            this._updateAimLaser(g, playerCenter, false);
          } else if (g.aimingTelegraph > 0) {
            g.aimingTelegraph -= dt;
            this._updateAimLaser(g, playerCenter, true);
            if (g.aimingTelegraph <= 0) {
              g.laser.visible = false;
              g.glint.visible = false;
              g.burstLeft = Math.floor(rand(g.def.burstCount[0], g.def.burstCount[1] + 0.99));
              g.burstCd = 0;
            }
          } else {
            g.fireCd -= dt;
            g.laser.visible = false;
            g.glint.visible = false;
            if (g.fireCd <= 0) {
              g.aimingTelegraph = g.def.telegraphDur;
              if (g.def.hasLaser && audio.lockOn) audio.lockOn();
            }
          }
        } else {
          g.aimingTelegraph = 0;
          g.burstLeft = 0;
          g.laser.visible = false;
          g.glint.visible = false;
        }
      }

      this._syncGuardTransform(g, dt, dist);
    }

    /* 玩家与守卫的软防重叠推开 */
    for (const g of this.guards) {
      if (g.dead || !g.group.visible) continue;
      const dx = P.pos.x - g.pos.x;
      const dz = P.pos.z - g.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.001 && d < 0.88 && Math.abs(P.pos.y - g.y) < 1.9) {
        const push = 0.88 - d;
        P.pos.x += (dx / d) * push * 0.55;
        P.pos.z += (dz / d) * push * 0.55;
      }
    }

    /* 曳光弹 / 枪口闪光 / 飞出武器更新 */
    for (const t of this.tracers) {
      if (t.life > 0) {
        t.life -= dt;
        t.mesh.material.opacity = Math.max(0, t.life / t.maxLife) * 0.92;
        if (t.life <= 0) t.mesh.visible = false;
      }
    }
    for (const f of this.flashes) {
      if (f.life > 0) {
        f.life -= dt;
        f.sp.material.opacity = Math.max(0, f.life / 0.075);
        if (f.life <= 0) f.sp.visible = false;
      }
    }
    for (const dw of this.droppedWeapons) {
      if (dw.life > 0) {
        dw.life -= dt;
        dw.vel.y -= 16 * dt;
        dw.mesh.position.addScaledVector(dw.vel, dt);
        dw.mesh.rotation.x += dw.spin.x * dt;
        dw.mesh.rotation.y += dw.spin.y * dt;
        dw.mesh.rotation.z += dw.spin.z * dt;
        if (dw.life <= 0) dw.mesh.visible = false;
      }
    }

    /* 警报开始 / 解除回调 */
    let anyCombat = false;
    for (const g of this.guards) {
      if (!g.dead && (g.state === 'combat' || g.state === 'windup' || g.state === 'redFlash')) {
        anyCombat = true;
        break;
      }
    }
    if (seenNow && this.hooks.onAlarmStart) this.hooks.onAlarmStart();
    if (this.alarm <= 0 && !anyCombat && this._alarmWasActive) {
      this._alarmWasActive = false;
      this.hooks.onAlarmEnd && this.hooks.onAlarmEnd();
    } else if (this.alarm > 0 || anyCombat) {
      this._alarmWasActive = true;
    }
  }

  _updateAimLaser(g, playerCenter, showTelegraph) {
    if (!showTelegraph) {
      g.laser.visible = false;
      g.glint.visible = false;
      return;
    }
    const muzzle = _v1.set(g.pos.x, g.y + 1.36, g.pos.z);
    _v2.subVectors(playerCenter, muzzle);
    const dist = _v2.length();
    if (dist < 0.8) { g.laser.visible = false; g.glint.visible = false; return; }
    _v2.divideScalar(dist);

    /* 特警显示完整红色瞄准激光 + 镜面反光；其他远程单位显示清晰枪口反光预警 */
    const prog = 1 - clamp(g.aimingTelegraph / Math.max(0.05, g.def.telegraphDur), 0, 1);
    const pulse = 0.6 + Math.sin(this.time * 32) * 0.35;

    g.glint.visible = true;
    g.glint.position.copy(muzzle).addScaledVector(_v2, 0.45);
    g.glint.scale.setScalar((g.def.hasLaser ? 1.15 : 0.72) * (0.65 + prog * 0.75));
    g.glintMat.opacity = clamp(0.45 + prog * 0.55, 0, 1) * pulse;

    if (g.def.hasLaser) {
      const wall = this.world.rayCast(muzzle, _v2, Math.min(dist, 64), NOT_ZONE);
      const beamLen = wall ? Math.min(wall.t, dist) : Math.min(dist, 64);
      g.laser.visible = true;
      g.laser.position.copy(muzzle).addScaledVector(_v2, beamLen * 0.5);
      g.laser.scale.set(1 + prog * 0.7, 1 + prog * 0.7, Math.max(0.4, beamLen));
      _q1.setFromUnitVectors(_upZ, _v2);
      g.laser.quaternion.copy(_q1);
      g.laserMat.opacity = 0.38 + prog * 0.55;
    } else {
      g.laser.visible = false;
    }
  }

  _syncGuardTransform(g, dt, dist) {
    const hopOffset = g.hopT > 0 ? Math.sin((g.hopT / 0.24) * Math.PI) * 0.42 : 0;
    g.group.position.set(g.pos.x, g.y + hopOffset, g.pos.z);
    g.group.rotation.y = g.yaw;
    g.group.rotation.x = 0;

    /* 更新头顶战术指示器（面向摄影机，按状态与距离显示） */
    const showHud = !g.dead && (
      dist < 26 || g.state === 'combat' || g.state === 'windup' || g.state === 'redFlash'
      || g.state === 'staggered' || g.state === 'spun' || g.state === 'knockdown'
      || g.hp < g.maxHp || g.isMission
    );
    g.hud.root.visible = showHud && dist < 72;
    if (g.hud.root.visible) {
      if (this.camera) {
        g.hud.root.quaternion.copy(this.camera.quaternion);
        /* 抵消父级 group.rotation.y 旋转使牌面正对摄影机 */
        _q1.setFromAxisAngle(_upY, -g.yaw);
        g.hud.root.quaternion.premultiply(_q1);
      }
      const ratio = clamp(g.hp / g.maxHp, 0.01, 1);
      g.hud.hpFill.scale.x = ratio;
      g.hud.hpFill.position.x = -(1 - ratio) * 0.32;

      const isDmgOrAlert = g.hp < g.maxHp || g.state !== 'patrol';
      g.hud.hpBg.visible = isDmgOrAlert && dist < 42;
      g.hud.hpFill.visible = isDmgOrAlert && dist < 42;

      if (g.state === 'redFlash') {
        g.hud.chevMat.color.setHex(0xff1f33);
        const s = 1.45 + Math.sin(this.time * 34) * 0.35;
        g.hud.chevron.scale.setScalar(s);
        g.hud.hpFillMat.color.setHex(0xff1f33);
      } else if (g.state === 'staggered' || g.state === 'spun' || g.state === 'knockdown') {
        g.hud.chevMat.color.setHex(0xffd75e);
        g.hud.chevron.scale.setScalar(1.2);
        g.hud.hpFillMat.color.setHex(0xffd75e);
      } else if (g.state === 'combat' || g.state === 'windup') {
        g.hud.chevMat.color.setHex(g.aimingTelegraph > 0 ? 0xff2a3c : 0xff5a3c);
        g.hud.chevron.scale.setScalar(g.aimingTelegraph > 0 ? 1.25 : 1.0);
        g.hud.hpFillMat.color.setHex(0xff3b47);
      } else if (g.state === 'suspicious') {
        g.hud.chevMat.color.setHex(0xffb02e);
        g.hud.chevron.scale.setScalar(0.95);
      } else {
        g.hud.chevMat.color.set(g.def.badgeColor);
        g.hud.chevron.scale.setScalar(g.isMission ? 0.95 : 0.72);
      }
    }
  }

  fire(g, P, playerCenter) {
    const muzzle = _v1.set(g.pos.x, g.y + 1.34, g.pos.z);
    _v2.subVectors(playerCenter, muzzle);
    const dist = _v2.length();
    if (dist < 0.4) return;
    _v2.divideScalar(dist);

    /* Flow-Scaled Enemy Accuracy：速度越快/滞空/墙跑越难命中，站桩必挨打 */
    const hs = Math.hypot(P.vel.x, P.vel.z);
    const speedNorm = clamp(hs / PHYS.SPRINT_SPEED, 0, 1.35);
    const agileMult = (!P.grounded ? 0.58 : 1.0)
      * (P.moveState === 'wallrun' ? 0.52 : 1.0)
      * (P.moveState === 'slide' || P.moveState === 'roll' ? 0.68 : 1.0);
    const hitChance = clamp((0.86 - speedNorm * 0.52) * agileMult, 0.14, 0.90);
    const spread = g.def.baseSpread + speedNorm * 0.055 + (P.grounded ? 0 : 0.028);

    const pellets = g.def.pellets || 1;
    let landedDamage = 0;

    for (let p = 0; p < pellets; p++) {
      _v3.copy(_v2);
      _v3.x += rand(-spread, spread);
      _v3.y += rand(-spread * 0.8, spread * 0.8);
      _v3.z += rand(-spread, spread);
      _v3.normalize();

      const wall = this.world.rayCast(muzzle, _v3, Math.min(dist, 72), NOT_ZONE);
      const hitDist = wall ? Math.min(wall.t, dist) : Math.min(dist, 72);
      const losOk = (!wall || wall.t > dist - 0.45) && dist < g.def.engageRange + 4;

      /* 曳光弹 */
      const tr = this.tracers.find((t) => t.life <= 0) || this.tracers[0];
      tr.maxLife = g.archetype === 'pursuit' ? 0.16 : 0.11;
      tr.life = tr.maxLife;
      tr.mesh.visible = true;
      tr.mesh.material.color.setHex(g.archetype === 'pursuit' ? 0x5aeaff : (g.archetype === 'swat' ? 0xff7855 : 0xffd27a));
      tr.mesh.material.opacity = 0.92;
      tr.mesh.position.copy(muzzle).addScaledVector(_v3, hitDist * 0.5);
      tr.mesh.scale.set(1, 1, Math.max(0.4, hitDist));
      _q1.setFromUnitVectors(_upZ, _v3);
      tr.mesh.quaternion.copy(_q1);

      if (losOk && Math.random() < hitChance) {
        const distFalloff = g.archetype === 'heavy' ? clamp(1.15 - dist / 28, 0.35, 1.1) : 1.0;
        landedDamage += g.def.bulletDmg * distFalloff / (pellets > 1 ? 1.8 : 1);
      }
    }

    /* 枪口闪光 */
    const fl = this.flashes.find((f) => f.life <= 0) || this.flashes[0];
    fl.life = 0.075;
    fl.sp.visible = true;
    fl.sp.position.copy(muzzle).addScaledVector(_v2, 0.52);
    fl.sp.material.opacity = 1;

    this.shots++;
    audio.gunshot();

    if (landedDamage > 0) {
      this.damage(Math.max(4, Math.round(landedDamage)), g.pos, g);
      this.hooks.onHitMarker && this.hooks.onHitMarker(g);
    }
  }

  /* 给 HUD 用的状态 */
  status() {
    let combatCount = 0;
    for (const g of this.guards) {
      if (!g.dead && (g.state === 'combat' || g.state === 'windup' || g.state === 'redFlash')) combatCount++;
    }
    return {
      hp: this.hp,
      maxHp: this.maxHp,
      alarm: this.alarm,
      combatCount,
      kills: this.kills,
      disarms: this.disarms,
      counterDisarms: this.counterDisarms,
    };
  }
}
