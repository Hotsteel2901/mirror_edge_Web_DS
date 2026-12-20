import * as THREE from '../vendor/three.module.js';
import { clamp, lerp, damp, PHYS } from './util.js';

/* =========================================================================
   CameraDirector —— 镜之边缘 (DICE GDC) + GDC 2016 Trauma 分层第一人称镜头导演
   -------------------------------------------------------------------------
   核心哲学（Tobias Dahl & Mikael Lagré, EA DICE）：
   · "Animate what your eyes perceive, not how the skull moves."
   · 纯叠加分层管线（每帧严格钳制 dt <= 1/30，绝不发散 / NaN）：
       finalPos = eyeAnchor + springPos + bobPos + choreoPos + shakePos
       finalRot = playerLook(yaw, pitch) + bobRot + choreoRot + springRot + shakeRot
       finalFov = baseFov + speedFov + stateFov + punchFov
   · Layer 1: VOR 衰减 1:2 李萨如 8 字跑步晃动（步态相位全连续无尖点）+ 静止呼吸 + 加速/横移/转向倾侧
   · Layer 2: 二阶弹簧-质量-阻尼器（落地压缩 + 俯仰点头 + 起跳提拉 + 蹬墙侧推）
   · Layer 3: 跑酷镜头调度（蹬墙跑离墙倾侧 / 翻越攀抓三段曲线 / 滑铲贴地荷倾与柏林微振 /
              翻滚肩部斜卷回平 / 180° 急转钟形反倾 / 攀爬节律 / 滑索风振）
   · Layer 4: 近战动作编排（预备→出招→收招、前冲、单帧 FOV 缩放冲击、45-65ms 顿帧）+ 受击方向击退
   · Layer 5: 确定性平滑 1D 梯度/柏林噪声 Trauma² 抖动（零 Math.random 白噪）
   · 三档防晕动预设（realistic / mild / off）+ 硬安全限幅（附加滚转 <= 15°、俯仰 ±78°、防穿地）
   ========================================================================= */

const DEG2RAD = Math.PI / 180;
const MAX_PITCH_RAD = 78 * DEG2RAD;
const MIN_EYE_HEIGHT = 0.32;

export const CAMERA_PRESETS = {
  realistic: {
    id: 'realistic',
    label: '真实 · Realistic',
    bobScale: 1.0,
    idleScale: 1.0,
    locoScale: 1.0,
    springScale: 1.0,
    choreoScale: 1.0,
    wallrunRollDeg: 13.5,
    slideRollDeg: 8.5,
    rollPitchDeg: -42.0,
    rollBankDeg: 13.5,
    vaultRollDeg: 5.5,
    turnRollDeg: 4.0,
    combatScale: 1.0,
    shakeScale: 1.0,
    shakeRotScale: 1.0,
    fovScale: 1.0,
    maxAddRollDeg: 15.0,
  },
  mild: {
    id: 'mild',
    label: '柔和 · Mild',
    bobScale: 0.45,
    idleScale: 0.5,
    locoScale: 0.55,
    springScale: 0.65,
    choreoScale: 0.65,
    wallrunRollDeg: 8.0,
    slideRollDeg: 5.0,
    rollPitchDeg: -18.0,
    rollBankDeg: 7.5,
    vaultRollDeg: 3.2,
    turnRollDeg: 2.2,
    combatScale: 0.6,
    shakeScale: 0.5,
    shakeRotScale: 0.45,
    fovScale: 0.75,
    maxAddRollDeg: 10.0,
  },
  off: {
    id: 'off',
    label: '稳定 · Off',
    bobScale: 0.0,
    idleScale: 0.0,
    locoScale: 0.0,
    springScale: 0.3,     /* 仅保留极轻垂直落地缓冲提示，零俯仰/滚转倾斜 */
    choreoScale: 0.0,
    wallrunRollDeg: 0.0,
    slideRollDeg: 0.0,
    rollPitchDeg: 0.0,    /* 关闭模式下翻滚只保留柔和下蹲垂直位移 */
    rollBankDeg: 0.0,
    vaultRollDeg: 0.0,
    turnRollDeg: 0.0,
    combatScale: 0.25,
    shakeScale: 0.0,
    shakeRotScale: 0.0,
    fovScale: 0.6,        /* 仅保留速度 FOV 提示 */
    maxAddRollDeg: 0.0,
  },
};

/* -------------------------------------------------------------------------
   确定性平滑 1D Perlin 梯度噪声（Squirrel Eiserloh GDC 2016）
   绝不使用 Math.random() 白噪声；每个轴独立 seed 保证完全去相关且 C² 连续
   ------------------------------------------------------------------------- */
function hash1D(n) {
  let x = Math.imul(n | 0, 374761393);
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  x = x ^ (x >>> 16);
  return ((x >>> 0) / 2147483647.5) - 1.0;
}

function quinticFade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function noise1D(x, seed = 0) {
  const xi = Math.floor(x);
  const xf = x - xi;
  const s = (seed | 0) * 1013;
  const g0 = hash1D(xi + s);
  const g1 = hash1D(xi + 1 + s);
  const d0 = g0 * xf;
  const d1 = g1 * (xf - 1.0);
  const u = quinticFade(xf);
  return clamp((d0 + (d1 - d0) * u) * 1.95, -1, 1);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function evalSmoothCurve(keys, u) {
  if (u <= keys[0][0]) return keys[0][1];
  const last = keys.length - 1;
  if (u >= keys[last][0]) return keys[last][1];
  for (let i = 0; i < last; i++) {
    const k0 = keys[i];
    const k1 = keys[i + 1];
    if (u <= k1[0]) {
      const t = (u - k0[0]) / Math.max(1e-5, k1[0] - k0[0]);
      const s = t * t * (3 - 2 * t);
      return k0[1] + (k1[1] - k0[1]) * s;
    }
  }
  return keys[last][1];
}

/* -------------------------------------------------------------------------
   二阶欠阻尼弹簧-质量-阻尼器（半隐式欧拉 + 子步护栏，k=140..180 在 30fps 下绝对稳定）
   ------------------------------------------------------------------------- */
class Spring1D {
  constructor(k = 160, zeta = 0.8, min = -Infinity, max = Infinity) {
    this.k = k;
    this.zeta = zeta;
    this.min = min;
    this.max = max;
    this.x = 0;
    this.v = 0;
    this.target = 0;
  }

  impulse(dv) {
    if (!Number.isFinite(dv)) return;
    this.v += dv;
  }

  step(dt, target = this.target) {
    this.target = Number.isFinite(target) ? target : 0;
    if (dt <= 0) return this.x;
    /* 高频子步（h <= 8ms）保证 k=140..180 弹簧在 30fps 与 120fps 下峰值响应完全一致 */
    const sub = Math.max(2, Math.ceil(dt / 0.008));
    const h = dt / sub;
    const c = 2 * this.zeta * Math.sqrt(this.k);
    for (let i = 0; i < sub; i++) {
      const a = -this.k * (this.x - this.target) - c * this.v;
      this.v += a * h;
      this.x += this.v * h;
      if (this.x < this.min) {
        this.x = this.min;
        if (this.v < 0) this.v = 0;
      } else if (this.x > this.max) {
        this.x = this.max;
        if (this.v > 0) this.v = 0;
      }
    }
    if (!Number.isFinite(this.x) || !Number.isFinite(this.v)) {
      this.x = 0;
      this.v = 0;
    }
    return this.x;
  }

  reset(val = 0) {
    this.x = val;
    this.v = 0;
    this.target = val;
  }
}

/* -------------------------------------------------------------------------
   手工调校三段跑酷调度曲线（0..1 归一化进度，两端严格归零、C¹ 光滑）
   Phase 1 预备下沉 (0..0.20) → Phase 2 顶点抬升/撑手倾侧 (0.20..0.60) → Phase 3 回落收尾 (0.60..1.0)
   ------------------------------------------------------------------------- */
const VAULT_Y_KEYS = [[0, 0], [0.20, -0.08], [0.54, 0.13], [0.86, -0.018], [1.0, 0]];
const VAULT_PITCH_DEG = [[0, 0], [0.20, -3.0], [0.52, 3.8], [0.85, -0.6], [1.0, 0]];
const VAULT_ROLL_UNIT = [[0, 0], [0.18, -0.22], [0.50, 1.0], [0.82, 0.14], [1.0, 0]];

const MANTLE_Y_KEYS = [[0, 0], [0.22, -0.09], [0.58, 0.145], [0.88, -0.025], [1.0, 0]];
const MANTLE_PITCH_DEG = [[0, 0], [0.22, 4.8], [0.56, -2.8], [0.86, 0.8], [1.0, 0]];
const MANTLE_ROLL_UNIT = [[0, 0], [0.24, 0.72], [0.62, -0.52], [1.0, 0]];

/* -------------------------------------------------------------------------
   近战镜头编排配置表
   ------------------------------------------------------------------------- */
const MELEE_PROFILES = {
  jab: {
    dur: 0.22, lunge: 0.055, rollAnticDeg: -2.0, rollStrikeDeg: 4.8,
    pitchKickDeg: 2.2, pitchReleaseDeg: 0, fovHit: -2.2, fovMiss: -0.9, fovRelease: 0,
    traumaHit: 0.24, traumaMiss: 0.06, hitstop: 0.048,
  },
  slideKick: {
    dur: 0.28, lunge: 0.078, rollAnticDeg: -2.6, rollStrikeDeg: 6.5,
    pitchKickDeg: 4.2, pitchReleaseDeg: 0, fovHit: -3.0, fovMiss: -1.2, fovRelease: 1.2,
    traumaHit: 0.34, traumaMiss: 0.10, hitstop: 0.055,
  },
  jumpKick: {
    dur: 0.30, lunge: 0.088, rollAnticDeg: -2.6, rollStrikeDeg: 7.0,
    pitchKickDeg: 4.8, pitchReleaseDeg: 0, fovHit: -3.4, fovMiss: -1.4, fovRelease: 1.5,
    traumaHit: 0.38, traumaMiss: 0.10, hitstop: 0.060,
  },
  wallKick: {
    dur: 0.30, lunge: 0.088, rollAnticDeg: -3.0, rollStrikeDeg: 7.4,
    pitchKickDeg: 4.5, pitchReleaseDeg: 0, fovHit: -3.6, fovMiss: -1.5, fovRelease: 1.8,
    traumaHit: 0.40, traumaMiss: 0.12, hitstop: 0.062,
  },
  disarm: {
    dur: 0.44, lunge: 0.095, rollAnticDeg: -4.2, rollStrikeDeg: 8.6,
    pitchKickDeg: -4.6, pitchReleaseDeg: 3.0, fovHit: -4.0, fovMiss: -2.0, fovRelease: 3.8,
    traumaHit: 0.36, traumaMiss: 0.15, hitstop: 0.062,
  },
  counterDisarm: {
    dur: 0.48, lunge: 0.11, rollAnticDeg: -5.0, rollStrikeDeg: 9.8,
    pitchKickDeg: -5.2, pitchReleaseDeg: 3.6, fovHit: -4.8, fovMiss: -2.4, fovRelease: 4.4,
    traumaHit: 0.44, traumaMiss: 0.18, hitstop: 0.065,
  },
  blocked: {
    dur: 0.26, lunge: -0.055, rollAnticDeg: 3.0, rollStrikeDeg: -5.6,
    pitchKickDeg: 3.6, pitchReleaseDeg: 0, fovHit: 2.2, fovMiss: 1.5, fovRelease: 0,
    traumaHit: 0.32, traumaMiss: 0.24, hitstop: 0.048,
  },
};

function normalizeMeleeKind(moveType) {
  if (!moveType) return 'jab';
  if (MELEE_PROFILES[moveType]) return moveType;
  const k = String(moveType).toLowerCase();
  if (k.includes('counter')) return 'counterDisarm';
  if (k.includes('disarm') || k.includes('rear')) return 'disarm';
  if (k.includes('block') || k.includes('shield')) return 'blocked';
  if (k.includes('wall')) return 'wallKick';
  if (k.includes('slide')) return 'slideKick';
  if (k.includes('jump') || k.includes('air') || k.includes('drop')) return 'jumpKick';
  return 'jab';
}

/* =========================================================================
   CameraDirector 类
   ========================================================================= */
export class CameraDirector {
  constructor(opts = {}) {
    this.time = 0;
    this.fov = Number.isFinite(opts.baseFov) ? opts.baseFov : 82;
    this.trauma = 0;
    this.punchFov = 0;
    this.hitstopTimer = 0;
    this.hitstopScale = opts.hitstopScale ?? 0.15;

    /* Layer 1 缓动状态 */
    this.bobAmp = 0;
    this.idleAmp = 0;
    this.leanFwd = 0;
    this.dashPunch = 0;
    this.accelPitch = 0;
    this.strafeRoll = 0;
    this.turnRoll = 0;
    this.airPitch = 0;

    /* Layer 2 二阶弹簧组 */
    this.landYSpring = new Spring1D(160, 0.80, -0.30, 0.06);
    this.landPitchSpring = new Spring1D(140, 0.85, -8 * DEG2RAD, 4 * DEG2RAD);
    this.kickRollSpring = new Spring1D(150, 0.78, -10 * DEG2RAD, 10 * DEG2RAD);
    this.kickLatSpring = new Spring1D(160, 0.82, -0.14, 0.14);

    /* Layer 3 跑酷调度缓动状态 */
    this.wallRoll = 0;
    this.wallLat = 0;
    this.wallPitch = 0;
    this.slideRoll = 0;
    this.slidePitch = 0;
    this.slideRumble = 0;
    this.vaultY = 0;
    this.vaultPitch = 0;
    this.vaultRoll = 0;
    this.vaultFov = 0;
    this.rollDipY = 0;
    this.rollPitch = 0;
    this.rollBank = 0;
    this.rollSide = 1;
    this.rollPerfect = false;
    this.turnDir = 1;
    this.quickTurnTimer = 0;
    this.quickTurnDur = 0.24;
    this.climbPhase = 0;
    this.climbAmp = 0;
    this.zipBlend = 0;
    this.zipPitch = 0;
    this.deadRoll = 0;

    /* Layer 4 近战编排状态 */
    this.melee = null;
    this._meleeSign = 1;

    /* 缓存上一帧预设供事件触发函数（triggerMelee / triggerDamage）参考 */
    this._preset = CAMERA_PRESETS.realistic;
    this._userBob = 1.0;

    /* 零分配临时向量与手臂同步对象 */
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._armSync = {
      stridePhase: 0,
      bobX: 0,
      bobY: 0,
      landDip: 0,
      speedNorm: 0,
      wallSide: 0,
      roll: 0,
      pitch: 0,
      meleePunch: 0,
      meleeKind: null,
    };
  }

  reset(baseFov) {
    this.trauma = 0;
    this.punchFov = 0;
    this.hitstopTimer = 0;
    this.bobAmp = 0;
    this.idleAmp = 0;
    this.leanFwd = 0;
    this.dashPunch = 0;
    this.accelPitch = 0;
    this.strafeRoll = 0;
    this.turnRoll = 0;
    this.airPitch = 0;
    this.landYSpring.reset(0);
    this.landPitchSpring.reset(0);
    this.kickRollSpring.reset(0);
    this.kickLatSpring.reset(0);
    this.wallRoll = 0;
    this.wallLat = 0;
    this.wallPitch = 0;
    this.slideRoll = 0;
    this.slidePitch = 0;
    this.slideRumble = 0;
    this.vaultY = 0;
    this.vaultPitch = 0;
    this.vaultRoll = 0;
    this.vaultFov = 0;
    this.rollDipY = 0;
    this.rollPitch = 0;
    this.rollBank = 0;
    this.quickTurnTimer = 0;
    this.climbPhase = 0;
    this.climbAmp = 0;
    this.zipBlend = 0;
    this.zipPitch = 0;
    this.deadRoll = 0;
    this.melee = null;
    if (Number.isFinite(baseFov)) this.fov = baseFov;
    const a = this._armSync;
    a.stridePhase = 0;
    a.bobX = 0;
    a.bobY = 0;
    a.landDip = 0;
    a.speedNorm = 0;
    a.wallSide = 0;
    a.roll = 0;
    a.pitch = 0;
    a.meleePunch = 0;
    a.meleeKind = null;
  }

  addTrauma(amount) {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  /**
   * 触发近战镜头编排 + 顿帧
   * @param {'jab'|'slideKick'|'jumpKick'|'wallKick'|'disarm'|'counterDisarm'|'blocked'} moveType
   * @param {boolean} hit 是否命中目标
   */
  triggerMelee(moveType = 'jab', hit = false) {
    const kind = normalizeMeleeKind(moveType);
    const prof = MELEE_PROFILES[kind] || MELEE_PROFILES.jab;
    const isHit = !!hit || kind === 'disarm' || kind === 'counterDisarm' || kind === 'blocked';
    const side = kind === 'jab' ? (this._meleeSign = -this._meleeSign) : 1;
    this.melee = {
      kind,
      prof,
      hit: isHit,
      side,
      t: 0,
      dur: prof.dur,
    };
    const traumaAmt = isHit ? prof.traumaHit : prof.traumaMiss;
    this.addTrauma(traumaAmt * (this._preset.shakeScale > 0 ? 1 : 0.35));
    if (isHit && prof.hitstop > 0) {
      this.hitstopTimer = Math.max(this.hitstopTimer, prof.hitstop);
    }
    if (isHit && prof.fovRelease > 0) {
      this.punchFov = Math.max(this.punchFov, prof.fovRelease * 0.4);
    }
  }

  /**
   * 受击方向击退镜头冲量
   * @param {number} dmg 伤害量
   * @param {number} dirAngle 来袭方向相对玩家前向的角度（rad：0 正前，+π/2 右侧，-π/2 左侧，±π 背后）
   */
  triggerDamage(dmg = 10, dirAngle = 0) {
    const damage = Math.max(0, Number.isFinite(dmg) ? dmg : 10);
    const ang = Number.isFinite(dirAngle) ? dirAngle : 0;
    const mag = clamp(damage / 22, 0.35, 1.35);
    const rotOn = this._preset.choreoScale > 0 ? this._preset.combatScale : 0;
    /* 正面来袭抬头(+pitch)，背后来袭低头(-pitch)；右侧来袭向左滚转(+roll)，左侧来袭向右滚转(-roll) */
    this.landPitchSpring.impulse(Math.cos(ang) * 1.65 * mag * rotOn);
    this.kickRollSpring.impulse(Math.sin(ang) * 2.10 * mag * rotOn);
    this.kickLatSpring.impulse(-Math.sin(ang) * 0.80 * mag * this._preset.springScale);
    this.addTrauma(clamp(0.18 + damage * 0.014, 0.20, 0.65));
    this.punchFov = clamp(this.punchFov - 1.8 * mag, -8, 12);
  }

  /** 当前顿帧时间缩放（命中/缴械瞬间返回 0.15，其余返回 1.0） */
  getHitstopScale() {
    return this.hitstopTimer > 0 ? this.hitstopScale : 1.0;
  }

  /** 在主循环开头推进顿帧计时器并返回当前时间缩放 */
  consumeHitstop(dt) {
    const scale = this.hitstopTimer > 0 ? this.hitstopScale : 1.0;
    if (this.hitstopTimer > 0 && dt > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - Math.min(dt, 0.05));
    }
    return scale;
  }

  /** 返回与镜头严格锁相的第一人称手臂同步数据（零分配复用对象） */
  getArmSync() {
    return this._armSync;
  }

  /* 内部：消费 player.js 推送的精确状态切换事件 */
  _consumeEvents(P, preset, bobMult, rotScale) {
    const events = P && Array.isArray(P.camEvents) ? P.camEvents : null;
    if (!events || events.length === 0) return;

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev || !ev.type) continue;
      switch (ev.type) {
        case 'footstep': {
          const sn = clamp(ev.speedNorm ?? P.speedNorm ?? 0.6, 0, 1.3);
          const side = ev.side || (P.foot ? 1 : -1);
          const scale = (0.35 + 0.65 * clamp(sn, 0, 1.15)) * bobMult;
          /* 落脚瞬间柔和的跟触压缩(~6mm) + 极轻点头(~0.22°) + 支撑脚侧倾脉冲(~0.25°) */
          this.landYSpring.impulse(-0.20 * scale);
          this.landPitchSpring.impulse(-0.11 * scale * rotScale);
          this.kickRollSpring.impulse(-side * 0.12 * scale * rotScale);
          break;
        }
        case 'land': {
          const fs = Math.max(0, ev.fallSpeed ?? P.lastFallSpeed ?? 0);
          const rolled = !!ev.rolled;
          const hard = !!ev.hard || (fs > 10.5 && !rolled);
          if (fs > 2.0) {
            /* k=160,ζ=0.80 峰值系数 ≈0.0335s：普通落地 ~-0.11m，重落地 ~-0.22m（限幅 -0.30m） */
            const dropImp = clamp((fs - 2.0) * 0.46, 0, 7.2) * (rolled ? 0.52 : 1.0) * preset.springScale;
            this.landYSpring.impulse(-dropImp);
            if (rotScale > 0) {
              /* k=140,ζ=0.85 峰值系数 ≈0.0345s：普通落地 ~-2.6°，重落地 ~-5.8°（限幅 -8°） */
              const pitchImp = clamp((fs - 2.8) * 12.0, 0, 175.0) * DEG2RAD * (rolled ? 0.42 : 1.0) * preset.springScale;
              this.landPitchSpring.impulse(-pitchImp);
            }
          }
          if (hard) {
            this.addTrauma(clamp(0.40 + (fs - 10.5) * 0.022, 0.40, 0.65));
            this.punchFov = Math.max(this.punchFov, 3.2);
          }
          break;
        }
        case 'jump': {
          const lift = ev.fromSpring ? 1.35 : (ev.fromSlide ? 0.95 : (ev.fromVault ? 0.85 : 0.68));
          this.landYSpring.impulse(lift * preset.springScale);
          if (rotScale > 0) {
            const pk = ev.fromSpring ? 1.15 : (ev.fromSlide ? 0.85 : 0.62);
            this.landPitchSpring.impulse(pk * preset.springScale);
          }
          if (ev.fromSlide) this.punchFov = Math.max(this.punchFov, 4.0);
          else if (ev.fromVault) this.punchFov = Math.max(this.punchFov, 2.8);
          else if (ev.fromSpring) {
            this.addTrauma(0.30);
            this.punchFov = Math.max(this.punchFov, 5.5);
          }
          break;
        }
        case 'wallrunStart': {
          const ws = ev.side || P.wallSide || -1;
          if (rotScale > 0) {
            this.landPitchSpring.impulse(0.75 * preset.choreoScale);
            this.kickRollSpring.impulse(ws * 0.55 * preset.choreoScale);
          }
          break;
        }
        case 'wallJump': {
          const ws = ev.side || -1;
          /* 远离墙面横向蹬出：墙在右(+1)→向左(-X)推；墙在左(-1)→向右(+X)推 */
          this.kickLatSpring.impulse(-ws * 1.40 * preset.springScale);
          if (rotScale > 0) {
            this.kickRollSpring.impulse(ws * 1.55 * preset.choreoScale);
            this.landPitchSpring.impulse(0.72 * preset.springScale);
          }
          this.punchFov = Math.max(this.punchFov, 3.8);
          this.addTrauma(0.14);
          break;
        }
        case 'vaultStart': {
          this.landYSpring.impulse(-0.35 * preset.springScale);
          break;
        }
        case 'mantleStart': {
          this.landYSpring.impulse(-0.45 * preset.springScale);
          if (rotScale > 0) this.landPitchSpring.impulse(0.55 * preset.choreoScale);
          break;
        }
        case 'slideStart': {
          this.landYSpring.impulse(-1.05 * preset.springScale);
          this.punchFov = Math.max(this.punchFov, 3.2);
          break;
        }
        case 'rollStart': {
          this.rollSide = ev.side || P.slideSide || 1;
          this.rollPerfect = !!ev.perfect;
          if (this.rollPerfect) this.punchFov = Math.max(this.punchFov, 5.0);
          break;
        }
        case 'quickTurn': {
          this.turnDir = ev.dir >= 0 ? 1 : -1;
          this.quickTurnDur = 0.24;
          this.quickTurnTimer = 0.24;
          break;
        }
        case 'dash': {
          this.dashPunch = 1.0;
          this.punchFov = Math.max(this.punchFov, ev.pad ? 6.5 : 7.5);
          this.addTrauma(0.18);
          break;
        }
        case 'climbStep': {
          const dir = ev.dir >= 0 ? 1 : -1;
          const side = ev.side || 1;
          this.landYSpring.impulse((dir > 0 ? -0.36 : 0.26) * preset.springScale);
          if (rotScale > 0) this.kickRollSpring.impulse(-side * 0.45 * preset.choreoScale);
          break;
        }
        default:
          break;
      }
    }
    events.length = 0;
  }

  /**
   * 每帧主更新：推进 5 层镜头管线并将结果写入 camera 与 P 同步字段
   * @param {number} rawDt 帧间隔（秒）
   * @param {object} P 玩家状态对象
   * @param {THREE.PerspectiveCamera|object} camera Three.js 相机
   * @param {object} [opts] { settings, focusActive, flowRatio, slideRumble, touchActive, paused }
   */
  update(rawDt, P, camera, opts = {}) {
    if (!P || !camera) return;
    const dt = clamp(Number.isFinite(rawDt) ? rawDt : 0, 0, 1 / 30);
    const paused = !!opts.paused;
    const cfg = opts.settings || {};

    /* 解析预设与用户舒适度系数（同时兼容 settings.headBob 与 settings.headbob） */
    const presetKey = (cfg.cameraPreset && CAMERA_PRESETS[cfg.cameraPreset]) ? cfg.cameraPreset : 'realistic';
    const preset = CAMERA_PRESETS[presetKey];
    const rawUserBob = cfg.headBob !== undefined ? cfg.headBob : (cfg.headbob !== undefined ? cfg.headbob : 1.0);
    const userBob = clamp(Number.isFinite(rawUserBob) ? rawUserBob : 1.0, 0, 1.5);
    const rawDynFov = cfg.dynFov !== undefined ? cfg.dynFov : 1.0;
    const userDynFov = clamp(Number.isFinite(rawDynFov) ? rawDynFov : 1.0, 0, 1.5);
    const touchFactor = opts.touchActive ? 0.75 : 1.0;

    this._preset = preset;
    this._userBob = userBob;

    /* 当用户将 headBob 滑块拖到 0 时同样柔和归零晃动与倾斜 */
    const bobMult = preset.bobScale * userBob * touchFactor;
    const idleMult = preset.idleScale * Math.min(1, userBob);
    const locoMult = preset.locoScale * Math.min(1.2, userBob) * touchFactor;
    const rotUserScale = userBob <= 0.001 ? 0 : clamp(0.35 + 0.65 * Math.min(userBob, 1.15), 0, 1.15);
    const choreoRotScale = preset.choreoScale * rotUserScale * touchFactor;

    if (!paused) this.time += dt;

    /* 同步外部代码直接写入的 P.trauma / P.fovKick */
    if (Number.isFinite(P.trauma) && P.trauma > this.trauma) {
      this.trauma = clamp(P.trauma, 0, 1);
    }
    if (Number.isFinite(P.fovKick) && P.fovKick > 0.001) {
      this.punchFov = Math.max(this.punchFov, P.fovKick);
      if (!paused) P.fovKick = damp(P.fovKick, 0, 6, dt);
    }

    /* 0. 消费精准状态事件 */
    if (!paused) {
      this._consumeEvents(P, preset, bobMult, choreoRotScale);
    }

    /* 基础运动量 */
    const vx = Number.isFinite(P.vel?.x) ? P.vel.x : 0;
    const vy = Number.isFinite(P.vel?.y) ? P.vel.y : 0;
    const vz = Number.isFinite(P.vel?.z) ? P.vel.z : 0;
    const hs = Math.hypot(vx, vz);
    const speedNorm = Number.isFinite(P.speedNorm) ? clamp(P.speedNorm, 0, 1.3) : clamp(hs / PHYS.SPRINT_SPEED, 0, 1.3);
    const st = P.moveState || 'normal';

    /* 1. 眼高基准（Eye Anchor） */
    let targetH = PHYS.PLAYER_HEIGHT;
    let targetEye = PHYS.EYE_HEIGHT;
    if (st === 'slide') { targetH = 0.90; targetEye = 0.74; }
    else if (st === 'crouch') { targetH = 1.05; targetEye = 0.82; }
    else if (st === 'climb') { targetH = 1.70; targetEye = 1.50; }
    else if (st === 'zipline') { targetH = 1.50; targetEye = 1.32; }
    else if (st === 'dead') { targetH = 0.70; targetEye = 0.42; }
    const eyeLam = st === 'slide' ? 16 : 12;
    if (!paused) {
      P.height = damp(Number.isFinite(P.height) ? P.height : PHYS.PLAYER_HEIGHT, targetH, eyeLam, dt);
      P.eye = damp(Number.isFinite(P.eye) ? P.eye : PHYS.EYE_HEIGHT, targetEye, eyeLam, dt);
    }

    /* =====================================================================
       LAYER 1 —— VOR 衰减 1:2 李萨如跑步晃动 + 静止呼吸 + 动感倾侧
       ===================================================================== */
    const onGroundRun = !!P.grounded && (st === 'normal' || st === 'crouch');
    const isWallrun = st === 'wallrun';
    let targetBobAmp = 0;
    if (onGroundRun) {
      targetBobAmp = smoothstep(0.05, 0.90, speedNorm) * (st === 'crouch' ? 0.65 : 1.0);
    } else if (isWallrun) {
      targetBobAmp = 0.78;
    }
    if (!paused) {
      this.bobAmp = damp(this.bobAmp, targetBobAmp, targetBobAmp > this.bobAmp ? 9 : 11, dt);
    }

    const phi = Number.isFinite(P.stridePhase) ? P.stridePhase : 0;
    const s1 = Math.sin(phi);              /* π/2 左脚=+1，3π/2 右脚=-1 */
    const c2 = Math.cos(2 * phi);          /* π/2 & 3π/2 落脚谷底=-1，腾空顶点=+1 */
    const c4 = Math.cos(4 * phi);
    /* 非对称跑姿竖直波形：腾空弧平缓(+0.72)，落脚压地干脆(-1.0)，均值严格为 0 */
    const vertWave = 0.86 * c2 - 0.14 * c4;

    const amp = this.bobAmp * bobMult;
    const speedAmpScale = 0.65 + 0.35 * clamp(speedNorm, 0, 1.15);
    const bobLocalY = amp * 0.040 * speedAmpScale * vertWave;
    const bobLocalX = amp * 0.020 * speedAmpScale * (-s1);        /* 左脚向左(-X)，右脚向右(+X)，零尖点 */
    const bobRoll = amp * (0.95 * DEG2RAD) * (+s1);               /* 重心随支撑脚自然微倾 */
    const bobPitch = amp * (0.38 * DEG2RAD) * c2;                 /* 落脚极轻点头 */

    /* 静止呼吸微摆（0.24 Hz = 14.4 次/分：±5mm 竖直、±0.20° 俯仰、±2mm 横向） */
    const targetIdle = onGroundRun ? (1 - smoothstep(0.03, 0.14, speedNorm)) : 0;
    if (!paused) this.idleAmp = damp(this.idleAmp, targetIdle, 4.5, dt);
    const breathRad = this.time * Math.PI * 2 * 0.24;
    const iScale = this.idleAmp * idleMult;
    const idleY = iScale * 0.005 * Math.sin(breathRad);
    const idleX = iScale * 0.002 * Math.sin(breathRad * 0.5);
    const idlePitch = iScale * (0.20 * DEG2RAD) * Math.sin(breathRad - 0.4);

    /* 运动惯性倾侧：冲刺前倾 + 加减速俯仰 + 横移压弯 + 鼠标转向倾侧 + 空中垂直俯仰 */
    const freeMove = (st === 'normal' || st === 'crouch');
    const freeLook = freeMove && !P.turn && !P.camTurn && this.quickTurnTimer <= 0;
    const sprint01 = smoothstep(0.45, 1.05, speedNorm);
    const targetLeanFwd = ((P.grounded && st === 'normal') ? sprint01 * 0.052 : 0) + this.dashPunch * 0.085;
    const accelZ = Number.isFinite(P.accelZ) ? P.accelZ : 0;
    const targetAccelPitch = (freeMove && P.grounded) ? clamp(-accelZ / 18, -1, 1) * (1.25 * DEG2RAD) : 0;
    const localVelX = Number.isFinite(P.localVelX) ? P.localVelX : 0;
    const targetStrafeRoll = freeMove ? (-clamp(localVelX / PHYS.SPRINT_SPEED, -1, 1) * (2.4 * DEG2RAD)) : 0;
    const yawRate = Number.isFinite(P.yawRate) ? P.yawRate : 0;
    const targetTurnRoll = freeLook ? (clamp(yawRate / 5.5, -1, 1) * (1.6 * DEG2RAD)) : 0;
    const airK = (!P.grounded && freeMove) ? 1 : 0;
    const targetAirPitch = clamp(vy * 0.0026, -0.028, 0.028) * airK;

    if (!paused) {
      this.dashPunch = damp(this.dashPunch, 0, 10, dt);
      this.leanFwd = damp(this.leanFwd, targetLeanFwd, 7.5, dt);
      this.accelPitch = damp(this.accelPitch, targetAccelPitch, 7.5, dt);
      this.strafeRoll = damp(this.strafeRoll, targetStrafeRoll, 9.5, dt);
      this.turnRoll = damp(this.turnRoll, targetTurnRoll, 10.5, dt);
      this.airPitch = damp(this.airPitch, targetAirPitch, 4.5, dt);
    }

    const locoFwd = this.leanFwd * Math.max(locoMult, preset.id === 'off' ? 0 : 0.25);
    const locoPitch = (this.accelPitch + this.airPitch) * locoMult;
    const locoRoll = (this.strafeRoll + this.turnRoll) * locoMult;

    /* =====================================================================
       LAYER 2 —— 二阶弹簧-质量-阻尼器
       ===================================================================== */
    const springY = paused ? this.landYSpring.x : this.landYSpring.step(dt, 0);
    const springPitch = paused ? this.landPitchSpring.x : this.landPitchSpring.step(dt, 0);
    const springRoll = paused ? this.kickRollSpring.x : this.kickRollSpring.step(dt, 0);
    const springLat = paused ? this.kickLatSpring.x : this.kickLatSpring.step(dt, 0);

    /* =====================================================================
       LAYER 3 —— 全套跑酷镜头调度（"镜头调度"）
       ===================================================================== */
    /* 3a. 蹬墙跑 Wallrun：远离 wallSide 倾侧 + 0.08m 离墙位移 + +2° 进入抬升 */
    const ws = isWallrun ? (P.wallSide || -1) : 0;
    const wallRollTarget = isWallrun ? (ws * preset.wallrunRollDeg * DEG2RAD * rotUserScale * touchFactor) : 0;
    const wallLatTarget = isWallrun ? (-ws * 0.08 * (preset.choreoScale > 0 ? 1 : 0)) : 0;
    const wallPitchTarget = isWallrun ? (2.0 * DEG2RAD * choreoRotScale) : 0;
    if (!paused) {
      const wLam = isWallrun ? 10 : 8;
      this.wallRoll = damp(this.wallRoll, wallRollTarget, wLam, dt);
      this.wallLat = damp(this.wallLat, wallLatTarget, wLam, dt);
      this.wallPitch = damp(this.wallPitch, wallPitchTarget, wLam, dt);
    }

    /* 将跑步 8 字晃动随蹬墙倾角旋转，贴合斜向墙面步态 */
    const cr = Math.cos(this.wallRoll);
    const sr = Math.sin(this.wallRoll);
    const tiltedBobX = bobLocalX * cr - bobLocalY * sr;
    const tiltedBobY = bobLocalX * sr + bobLocalY * cr;

    /* 3b. 翻越 Vault / 攀抓 Mantle：三段手工平滑曲线 */
    const prog = clamp(Number.isFinite(P.stateProgress) ? P.stateProgress : 0, 0, 1);
    if (st === 'vault' || st === 'mantle') {
      const vSide = P.vaultSide || 1;
      const isVault = st === 'vault';
      const yVal = evalSmoothCurve(isVault ? VAULT_Y_KEYS : MANTLE_Y_KEYS, prog) * (preset.id === 'off' ? 0.35 : Math.max(0.55, preset.choreoScale));
      const pVal = evalSmoothCurve(isVault ? VAULT_PITCH_DEG : MANTLE_PITCH_DEG, prog) * DEG2RAD * choreoRotScale;
      const rVal = evalSmoothCurve(isVault ? VAULT_ROLL_UNIT : MANTLE_ROLL_UNIT, prog) * vSide * preset.vaultRollDeg * DEG2RAD * rotUserScale * touchFactor;
      const fVal = Math.sin(Math.PI * prog) * 3.0;
      this.vaultY = yVal;
      this.vaultPitch = pVal;
      this.vaultRoll = rVal;
      this.vaultFov = fVal;
    } else if (!paused) {
      this.vaultY = damp(this.vaultY, 0, 14, dt);
      this.vaultPitch = damp(this.vaultPitch, 0, 14, dt);
      this.vaultRoll = damp(this.vaultRoll, 0, 14, dt);
      this.vaultFov = damp(this.vaultFov, 0, 12, dt);
    }

    /* 3c. 滑铲 Slide：荷倾 + 仰视地平线 + 平滑 1D Perlin 地表微振 */
    const isSlide = st === 'slide';
    const sSide = P.slideSide || 1;
    const slideRollTarget = isSlide ? (-sSide * preset.slideRollDeg * DEG2RAD * rotUserScale * touchFactor) : 0;
    const slidePitchTarget = isSlide ? (4.0 * DEG2RAD * choreoRotScale) : 0;
    const slideRumbleScale = opts.slideRumble !== undefined ? clamp(opts.slideRumble, 0, 2) : 1.0;
    const slideRumbleTarget = isSlide ? clamp(hs / PHYS.SPRINT_SPEED, 0.25, 1.0) * slideRumbleScale : 0;
    if (!paused) {
      const sLam = isSlide ? 14 : 10;
      this.slideRoll = damp(this.slideRoll, slideRollTarget, sLam, dt);
      this.slidePitch = damp(this.slidePitch, slidePitchTarget, sLam, dt);
      this.slideRumble = damp(this.slideRumble, slideRumbleTarget, 10, dt);
    }
    const rumbleMult = this.slideRumble * preset.choreoScale * Math.min(1, userBob);
    const slideRumbleY = rumbleMult > 0.001
      ? (noise1D(this.time * 19.5, 11) * 0.0034 + noise1D(this.time * 34.0, 12) * 0.0016) * rumbleMult
      : 0;
    const slideRumbleX = rumbleMult > 0.001
      ? noise1D(this.time * 16.0, 13) * 0.0020 * rumbleMult
      : 0;

    /* 3d. 翻滚 Combat / Landing Roll：肩部斜卷 + 可控俯仰低头 + 深下沉，结束时绝对归零回平 */
    let rollFovDelta = 0;
    if (st === 'roll') {
      const u = prog;
      const rSide = this.rollSide || P.slideSide || 1;
      const sinPi = Math.sin(Math.PI * u);
      const dipDepth = preset.id === 'off' ? 0.26 : (preset.id === 'mild' ? 0.44 : 0.58);
      this.rollDipY = -(sinPi * sinPi) * dipDepth;
      /* 肩部斜卷：平滑圆顶钟形，u=0 与 u=1 严格为 0 */
      const bankEnv = Math.pow(Math.max(0, sinPi), 0.85);
      this.rollBank = -rSide * (preset.rollBankDeg * DEG2RAD) * bankEnv * rotUserScale * touchFactor;
      /* 可控低头曲线：前段利落下探、后段干净回正至地平线（u=1 严格 0） */
      const pitchEnv = (sinPi * (1.25 - 0.5 * u)) / 1.009;
      this.rollPitch = (preset.rollPitchDeg * DEG2RAD) * pitchEnv * rotUserScale * touchFactor;
      /* 翻滚前段略收紧 FOV(-2.5°)，出滚提速绽放(+4.5°) */
      rollFovDelta = u < 0.45
        ? -2.5 * Math.sin((u / 0.45) * Math.PI)
        : 4.5 * Math.sin(((u - 0.45) / 0.55) * Math.PI);
    } else if (!paused) {
      this.rollDipY = damp(this.rollDipY, 0, 16, dt);
      this.rollBank = damp(this.rollBank, 0, 14, dt);
      this.rollPitch = damp(this.rollPitch, 0, 16, dt);
    }

    /* 3e. 180° 急转 Quick-Turn：钟形反倾 ±4° + +3° FOV 微爆，零俯仰漂移 */
    let quickTurnRoll = 0;
    let quickTurnFov = 0;
    let qtU = -1;
    if (st === 'turn') {
      qtU = prog;
    } else if (P.camTurn && P.camTurn.dur > 0) {
      qtU = clamp(P.camTurn.t / P.camTurn.dur, 0, 1);
    } else if (this.quickTurnTimer > 0) {
      if (!paused) this.quickTurnTimer = Math.max(0, this.quickTurnTimer - dt);
      qtU = clamp(1 - this.quickTurnTimer / Math.max(0.01, this.quickTurnDur), 0, 1);
    }
    if (qtU >= 0 && qtU <= 1) {
      const bell = Math.sin(Math.PI * qtU);
      const dir = P.turnDir || this.turnDir || 1;
      quickTurnRoll = -dir * (preset.turnRollDeg * DEG2RAD) * bell * rotUserScale * touchFactor;
      quickTurnFov = 3.0 * bell;
    }

    /* 3f. 攀爬 Climb：与攀爬速度同相的交替手拉微俯仰/微倾 */
    const isClimb = st === 'climb';
    const climbMoving = isClimb && Math.abs(vy) > 0.2;
    if (!paused) {
      if (climbMoving) this.climbPhase = (this.climbPhase + Math.abs(vy) * dt * 2.15) % (Math.PI * 2);
      this.climbAmp = damp(this.climbAmp, climbMoving ? 1 : 0, 8, dt);
    }
    const cScale = this.climbAmp * choreoRotScale;
    const climbY = Math.sin(this.climbPhase * 2) * 0.022 * cScale;
    const climbX = Math.sin(this.climbPhase) * 0.018 * cScale;
    const climbRoll = -Math.sin(this.climbPhase) * (1.8 * DEG2RAD) * cScale;
    const climbPitch = Math.cos(this.climbPhase * 2) * (0.9 * DEG2RAD) * cScale;

    /* 3g. 滑索 Zipline：前倾 + 平滑风振 1D Perlin 噪声 + 钢缆微摆 */
    const isZip = st === 'zipline';
    const zipTarget = isZip ? clamp(hs / 14.5, 0.25, 1.2) : 0;
    if (!paused) this.zipBlend = damp(this.zipBlend, zipTarget, 7, dt);
    const zScale = this.zipBlend * preset.choreoScale * Math.min(1, userBob);
    // Follow the slope subtly while leaving the player free to look around.
    const slopePitch = isZip ? clamp(Math.atan2(vy, Math.max(1, hs)), -0.55, 0.55) : 0;
    if (!paused) this.zipPitch = damp(this.zipPitch, slopePitch * zScale * 0.24, 6, dt);
    const zipFwd = this.zipBlend * 0.055 * (preset.id === 'off' ? 0 : 1);
    const zipRoll = zScale > 0.001 ? noise1D(this.time * 2.4, 21) * (2.8 * DEG2RAD) * zScale : 0;
    const zipNoiseY = zScale > 0.001 ? noise1D(this.time * 13.5, 22) * 0.0042 * zScale : 0;
    const zipNoiseX = zScale > 0.001 ? noise1D(this.time * 21.0, 23) * 0.0032 * zScale : 0;

    /* 死亡倒地柔倾 */
    if (!paused) {
      this.deadRoll = damp(this.deadRoll, st === 'dead' ? (12.0 * DEG2RAD * rotUserScale) : 0, 5, dt);
    }

    /* =====================================================================
       LAYER 4 —— 近战镜头编排（预备 → 爆发冲击 → 收招）
       ===================================================================== */
    let meleeFwd = 0;
    let meleeRoll = 0;
    let meleePitch = 0;
    let meleeFov = 0;
    let meleePunch01 = 0;
    let meleeKind = null;

    if (this.melee) {
      const m = this.melee;
      if (!paused) m.t += dt;
      const u = clamp(m.t / Math.max(0.01, m.dur), 0, 1);
      const p = m.prof;
      const cMult = preset.combatScale;
      const cRotMult = preset.choreoScale > 0 ? cMult * rotUserScale * touchFactor : 0;
      meleeKind = m.kind;

      if (u < 0.22) {
        /* 预备蓄力阶段 */
        const a = Math.sin((u / 0.22) * Math.PI * 0.5);
        meleeFwd = -p.lunge * 0.25 * a * cMult;
        meleeRoll = p.rollAnticDeg * DEG2RAD * m.side * a * cRotMult;
        meleePitch = -0.6 * DEG2RAD * a * cRotMult;
        meleePunch01 = a * 0.35;
      } else if (u < 0.50) {
        /* 出招爆发 + 命中接触单帧 FOV 缩放冲击 */
        const b = (u - 0.22) / 0.28;
        const strike = Math.sin(b * Math.PI);
        const crest = smoothstep(0.0, 0.45, b);
        meleeFwd = p.lunge * (0.35 + 0.65 * strike) * cMult;
        meleeRoll = lerp(p.rollAnticDeg, p.rollStrikeDeg, crest) * DEG2RAD * m.side * cRotMult;
        meleePitch = p.pitchKickDeg * DEG2RAD * strike * cRotMult;
        const fovPeak = m.hit ? p.fovHit : p.fovMiss;
        meleeFov = fovPeak * Math.pow(strike, 1.4);
        meleePunch01 = clamp(0.35 + 0.65 * strike, 0, 1);
      } else {
        /* 收招释放（缴械在释放段有 +FOV 释压与回正微抬头） */
        const c = (u - 0.50) / 0.50;
        const decay = Math.pow(1 - c, 2);
        const rel = Math.sin(c * Math.PI);
        meleeFwd = p.lunge * 0.35 * decay * cMult;
        meleeRoll = p.rollStrikeDeg * DEG2RAD * m.side * decay * cRotMult;
        meleePitch = (p.pitchKickDeg * 0.2 * decay + p.pitchReleaseDeg * rel) * DEG2RAD * cRotMult;
        meleeFov = p.fovRelease * rel;
        meleePunch01 = 0.35 * decay;
      }

      if (u >= 1) {
        this.melee = null;
        meleeKind = null;
        meleePunch01 = 0;
      }
    }

    /* =====================================================================
       LAYER 5 —— 1D 平滑梯度/柏林噪声 Trauma² 抖动（GDC 2016）
       ===================================================================== */
    const shake = this.trauma * this.trauma;
    let shakePosX = 0;
    let shakePosY = 0;
    let shakePitch = 0;
    let shakeYaw = 0;
    let shakeRoll = 0;

    if (shake > 1e-5 && (preset.shakeScale > 0 || preset.shakeRotScale > 0)) {
      const tFreq = this.time * 16.5;
      const sPos = shake * preset.shakeScale * Math.min(1.2, userBob > 0 ? Math.max(0.4, userBob) : 0.4);
      const sRot = shake * preset.shakeRotScale * rotUserScale * touchFactor;
      shakePitch = (3.5 * DEG2RAD) * sRot * noise1D(tFreq, 31);
      shakeYaw = (2.5 * DEG2RAD) * sRot * noise1D(tFreq, 47);
      shakeRoll = (4.5 * DEG2RAD) * sRot * noise1D(tFreq, 67);
      shakePosX = 0.028 * sPos * noise1D(tFreq, 89);
      shakePosY = 0.028 * sPos * noise1D(tFreq, 113);
    }

    if (!paused) {
      this.trauma = Math.max(0, this.trauma - 2.1 * dt);
    }

    /* =====================================================================
       动态 FOV 合成：baseFov + speedFov + stateFov + punchFov
       ===================================================================== */
    const baseFov = Number.isFinite(cfg.fov) ? clamp(cfg.fov, 60, 115) : 82;
    const df = userDynFov * preset.fovScale;
    const speedFov = 8.5 * smoothstep(0.42, 1.12, speedNorm);
    let stateFov = 0;
    if (isWallrun) stateFov += 6.5;
    if (isSlide) stateFov += 6.5;
    if (isZip) stateFov += 5.0 * clamp(this.zipBlend, 0, 1);
    if (st === 'crouch') stateFov -= 3.0;
    stateFov += this.vaultFov + rollFovDelta + quickTurnFov;
    const flowRatio = clamp(Number.isFinite(opts.flowRatio) ? opts.flowRatio : 0, 0, 1);
    if (flowRatio > 0.01) stateFov += 3.0 * flowRatio;
    if (opts.focusActive) stateFov -= 5.5;

    if (!paused) {
      this.punchFov = damp(this.punchFov, 0, 7, dt);
    }
    const fovTarget = clamp(baseFov + (speedFov + stateFov + this.punchFov + meleeFov) * df, 56, 118);
    this.fov = paused ? this.fov : damp(this.fov, fovTarget, 10, dt);
    if (!Number.isFinite(this.fov)) this.fov = baseFov;

    if (Math.abs((camera.fov || baseFov) - this.fov) > 0.01) {
      camera.fov = this.fov;
      if (typeof camera.updateProjectionMatrix === 'function') {
        camera.updateProjectionMatrix();
      }
    }

    /* =====================================================================
       纯叠加最终变换合成 + 硬安全舒适度限幅
       ===================================================================== */
    const yaw = Number.isFinite(P.yaw) ? P.yaw : 0;
    const basePitch = Number.isFinite(P.pitch) ? P.pitch : 0;
    this._fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    this._right.set(Math.cos(yaw), 0, -Math.sin(yaw));

    const choreoLat = this.wallLat + climbX + slideRumbleX + zipNoiseX;
    const choreoY = this.vaultY + this.rollDipY + climbY + slideRumbleY + zipNoiseY;
    const choreoFwd = zipFwd;

    const totalRight = tiltedBobX + idleX + springLat + choreoLat + shakePosX;
    const totalUp = springY + tiltedBobY + idleY + choreoY + shakePosY;
    const totalFwd = locoFwd + choreoFwd + meleeFwd;

    /* 防穿地安全钳制：相机眼高永远不低于地面上方 MIN_EYE_HEIGHT (0.32m) */
    const eyeBase = Number.isFinite(P.eye) ? P.eye : PHYS.EYE_HEIGHT;
    const safeEyeY = Math.max(MIN_EYE_HEIGHT, eyeBase + totalUp);

    const px = Number.isFinite(P.pos?.x) ? P.pos.x : 0;
    const py = Number.isFinite(P.pos?.y) ? P.pos.y : 0;
    const pz = Number.isFinite(P.pos?.z) ? P.pos.z : 0;

    camera.position.set(px, py + safeEyeY, pz);
    camera.position.addScaledVector(this._right, totalRight);
    camera.position.addScaledVector(this._fwd, totalFwd);

    const choreoRoll = this.wallRoll + this.vaultRoll + this.slideRoll + this.rollBank + quickTurnRoll + climbRoll + zipRoll + this.deadRoll;
    const choreoPitch = this.wallPitch + this.vaultPitch + this.slidePitch + this.rollPitch + climbPitch;

    /* 硬安全限幅：附加滚转严格 <= 预设上限（Realistic <= 15°，Mild <= 10°，Off = 0°），俯仰 [-78°, +78°] */
    const maxAddRoll = preset.maxAddRollDeg * DEG2RAD;
    const rawAddRoll = bobRoll + locoRoll + springRoll + choreoRoll + meleeRoll + shakeRoll;
    const finalRoll = maxAddRoll <= 0 ? 0 : clamp(rawAddRoll, -maxAddRoll, maxAddRoll);

    const addPitch = this.zipPitch + bobPitch + idlePitch + locoPitch + springPitch + choreoPitch + meleePitch + shakePitch;
    const finalPitch = clamp(basePitch + addPitch, -MAX_PITCH_RAD, MAX_PITCH_RAD);
    const finalYaw = yaw + shakeYaw;

    /* NaN 兜底守卫 */
    if (!Number.isFinite(camera.position.x) || !Number.isFinite(camera.position.y) || !Number.isFinite(camera.position.z)) {
      camera.position.set(px, py + Math.max(MIN_EYE_HEIGHT, eyeBase), pz);
    }
    camera.rotation.set(
      Number.isFinite(finalPitch) ? finalPitch : clamp(basePitch, -MAX_PITCH_RAD, MAX_PITCH_RAD),
      Number.isFinite(finalYaw) ? finalYaw : yaw,
      Number.isFinite(finalRoll) ? finalRoll : 0,
      'YXZ',
    );

    /* 回写玩家状态同步字段，保证 HUD / 速度线 / 调试探针一致 */
    P.bobX = tiltedBobX;
    P.bobY = tiltedBobY;
    P.landDip = springY;
    P.landVel = this.landYSpring.v;
    P.fov = this.fov;
    P.trauma = this.trauma;

    /* 更新第一人称手臂同步输出 */
    const arm = this._armSync;
    arm.stridePhase = phi;
    arm.bobX = tiltedBobX;
    arm.bobY = tiltedBobY;
    arm.landDip = springY;
    arm.speedNorm = speedNorm;
    arm.wallSide = P.wallSide || 0;
    arm.roll = finalRoll;
    arm.pitch = addPitch;
    arm.meleePunch = meleePunch01;
    arm.meleeKind = meleeKind;
  }
}

export function createCameraDirector(opts = {}) {
  return new CameraDirector(opts);
}
