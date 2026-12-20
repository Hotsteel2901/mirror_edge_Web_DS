import { audio } from './audio.js';
import { addCredits, addXp, profile, saveProfile } from './profile.js';
import { fmtTime, haptic } from './util.js';

const LIMIT = 150;
const PENALTY = 8;
const EXIT = 6;
const REQUIRED = [[], [0], [0], [1, 2], [3], [4], [5]];
const HINTS = [
  '先接通主柜，给两条支路送电',
  '西南角 · 绕过门架或从下方滑过',
  '东南角 · 穿过双墙后右转',
  '北侧二层 · 上推攀爬红管，或跳入风井',
  '沿二层向西，避开红色弹板',
  '沿玻璃栈道向南，抵达并网柜',
  '沿滑索下行，落在金色撤离区',
];

const distance = (p, s) => Math.hypot(p.x - s.x, p.y - s.y, p.z - s.z);

export class PowerRun {
  constructor(course, { teleport, onToast, onFinish, onPower }) {
    this.course = course;
    this.teleport = teleport;
    this.onToast = onToast;
    this.onFinish = onFinish;
    this.onPower = onPower;
    this.hud = document.getElementById('power-hud');
    this.timer = document.getElementById('power-clock');
    this.label = document.getElementById('power-stage');
    this.hint = document.getElementById('power-hint');
    this.meter = document.getElementById('power-charge');
    const line = document.getElementById('power-line');
    this.pips = course.stations.map(s => {
      const pip = document.createElement('i');
      pip.title = s.name;
      return pip;
    });
    line.replaceChildren(...this.pips);
    this.active = false;
  }

  start() {
    this.active = true;
    this.online = new Set();
    this.splits = [];
    this.index = 0;
    this.remaining = LIMIT;
    this.started = false;
    this.resets = this.perfect = this.charge = 0;
    this.charging = false;
    this.teleport(...this.course.start);
    this.hud.classList.remove('hidden');
    this.syncStations();
    this.render();
    audio.trialStart();
    this.onToast('旧港停电 · 接近金色节点互动，绿色区间再按一次可快速合闸', 4600);
  }

  get target() { return this.active ? this.course.stations[this.index] : null; }
  get duration() { return this.index === 5 ? 2.4 : 1.8; }
  get canSync() { return this.charging && this.charge >= 0.42 && this.charge <= 0.76; }

  inRange(player, station = this.target) {
    return !!station && player.grounded && player.moveState !== 'dead'
      && Math.abs(station.y - player.pos.y) < 0.8
      && (station.x - player.pos.x) ** 2 + (station.z - player.pos.z) ** 2 <= 2.25 ** 2;
  }

  // Both feeders are live until the first one closes. Pin selection while charging.
  selectBranch(player) {
    if (this.charging || this.ready.length !== 2) return;
    const other = this.index === 1 ? 2 : 1;
    if (distance(player.pos, this.course.stations[other]) + 0.45 < distance(player.pos, this.target)) {
      this.index = other;
    }
  }

  interact(player) {
    if (!this.active) return false;
    this.selectBranch(player);
    if (!this.inRange(player)) return false;
    if (this.index === EXIT) return true;
    this.started = true;
    if (this.canSync) {
      this.perfect++;
      this.connect(player, true);
    } else if (!this.charging) {
      this.charging = true;
      this.charge = 0;
      player.vel.x = player.vel.z = 0;
      audio.uiClick();
    }
    return true;
  }

  connect(player, perfect = false) {
    const station = this.target;
    this.online.add(this.index);
    this.splits.push({ station, elapsed: LIMIT - this.remaining, perfect });
    this.charging = false;
    this.charge = 0;
    this.onPower?.(station, perfect);
    if (this.index === EXIT) { this.finish(true); return; }
    this.syncStations();
    this.index = this.ready[0];
    this.selectBranch(player);
    audio.gate(this.online.size);
    haptic(perfect ? 24 : 12);
    const next = this.ready.length === 2 ? '两路任选顺序 · 逆变器与冷却泵' : HINTS[this.index];
    this.onToast((perfect ? '精准合闸！' : '已保存检查点 · ') + next, 2800);
  }

  checkpoint() {
    const s = this.splits.at(-1)?.station;
    return s ? [s.x, s.y + 0.06, s.z, s.yaw] : this.course.start;
  }

  recover(player) {
    if (!this.active) return false;
    this.started = true;
    this.resets++;
    this.remaining = Math.max(0, this.remaining - PENALTY);
    this.charging = false;
    this.charge = 0;
    const [x, y, z, yaw] = this.checkpoint();
    player.lastSafe.pos.set(x, y, z);
    player.lastSafe.yaw = yaw;
    this.onToast('返回最近合闸点 · −' + PENALTY + ' 秒', 1800);
    return true;
  }

  update(dt, player) {
    if (!this.active) return;
    if (!this.started) {
      const [x, y, z] = this.course.start;
      if (Math.hypot(player.pos.x - x, player.pos.y - y, player.pos.z - z) < 0.25) return;
      // The first rendered frame can include shader compilation time.
      this.started = true;
      dt = 0;
    }
    this.remaining = Math.max(0, this.remaining - dt);
    if (!this.remaining) { this.finish(false); return; }
    this.selectBranch(player);
    if (this.index === EXIT && this.inRange(player)) { this.connect(player); return; }
    if (this.charging) {
      if (!this.inRange(player)) {
        this.charging = false;
        this.charge = 0;
        this.onToast('连接中断 · 回到金色环内重新互动', 1700);
      } else {
        this.charge += dt / this.duration;
        if (this.charge >= 1) this.connect(player);
      }
    }
    this.render(player);
  }

  render(player) {
    const meters = player ? Math.round(distance(player.pos, this.target)) : 0;
    const label = this.online.size + '/6 · ' + this.target.name + (meters ? '  ' + meters + ' m' : '');
    const time = fmtTime(Math.ceil(this.remaining)).slice(0, 5);
    const hint = !this.started ? '移动后开始计时 · 金色环内互动接通'
      : this.charging ? (this.canSync ? '现在再次互动 · 精准合闸' : '保持站位，充满后自动合闸')
      : this.ready.length === 2 ? '两路任选 · 西侧逆变器 / 东侧冷却泵' : HINTS[this.index];
    if (this.hint.textContent !== hint) this.hint.textContent = hint;
    if (this.label.textContent !== label) this.label.textContent = label;
    if (this.timer.textContent !== time) this.timer.textContent = time;
    this.hud.classList.toggle('urgent', this.remaining <= 20);
    this.hud.classList.toggle('sync', this.canSync);
    this.meter.value = this.charge;
    for (const i of this.ready) {
      const s = this.course.stations[i];
      const pulse = Math.sin(this.remaining * 4);
      s.ring.scale.setScalar(1 + pulse * 0.08);
      s.beacon.material.opacity = 0.32 + pulse * 0.11;
    }
  }

  syncStations() {
    this.ready = [];
    this.course.stations.forEach((s, i) => {
      const online = this.active && this.online.has(i);
      const ready = this.active && !online && REQUIRED[i].every(id => this.online.has(id));
      if (ready) this.ready.push(i);
      this.pips[i].className = online ? 'online' : ready ? 'ready' : '';
      s.beacon.visible = ready;
      s.ring.visible = ready || online;
      s.lamp.color.setHex(online ? 0x37fdb6 : ready ? 0xffbc28 : 0x334354);
      s.lamp.emissive.copy(s.lamp.color);
      s.lamp.emissiveIntensity = ready ? 1.6 : online ? 0.8 : 0.12;
    });
  }

  finish(success) {
    if (!this.active) return;
    const time = LIMIT - this.remaining;
    let sub = '复电 ' + Math.min(this.online.size, EXIT) + '/6 · 超时于' + this.target.name;
    if (success) {
      const reward = 180 + Math.floor(this.remaining) + this.perfect * 15;
      const xp = 120 + 10 * this.perfect;
      addCredits(reward);
      addXp(xp);
      if (!profile.gridBest || time < profile.gridBest) {
        profile.gridBest = time;
        saveProfile();
      }
      audio.trialFinish();
      sub = '六站并网 · 旧港泵房恢复运转 · +' + reward + ' ¢ / +' + xp + ' XP';
    } else audio.missionFail();
    const splits = this.splits.map(({station, elapsed}, i) =>
      station.name + ' ' + (elapsed - (this.splits[i - 1]?.elapsed || 0)).toFixed(1) + 's');
    this.cancel();
    this.onFinish({ title: success ? '旧港重亮' : '备用电源耗尽', sub, time, best: profile.gridBest || undefined,
      power: { splits, perfect: this.perfect, resets: this.resets } });
  }

  cancel() {
    this.active = this.charging = false;
    this.hud.classList.add('hidden');
    this.syncStations();
  }
}
