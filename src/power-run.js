import { audio } from './audio.js';
import { addCredits, addXp, profile, saveProfile } from './profile.js';
import { fmtTime, haptic } from './util.js';

const TIME_LIMIT = 110;
const RESET_PENALTY = 12;
const CHARGE_TIME = 1.2;

export class PowerRun {
  constructor(course, { teleport, onToast, onFinish }) {
    this.course = course;
    this.teleport = teleport;
    this.onToast = onToast;
    this.onFinish = onFinish;
    this.hud = document.getElementById('power-hud');
    this.timer = document.getElementById('power-clock');
    this.label = document.getElementById('power-stage');
    this.meter = document.getElementById('power-charge');
    this.active = false;
  }

  start() {
    this.active = true;
    this.index = 0;
    this.remaining = TIME_LIMIT;
    this.resets = 0;
    this.charging = false;
    this.charge = 0;
    this.teleport(...this.course.start);
    this.hud.classList.remove('hidden');
    this.syncStations();
    this.render();
    audio.trialStart();
    this.onToast('城市复电 · 接近中继后互动，原地等待读条', 3500);
  }

  get target() {
    return this.active ? this.course.stations[this.index] : null;
  }

  inRange(player) {
    const p = this.target;
    return !!p && player.grounded && Math.abs(p.y - player.pos.y) < 0.8
      && (p.x - player.pos.x) ** 2 + (p.z - player.pos.z) ** 2 <= 2.25 ** 2;
  }

  interact(player) {
    if (!this.inRange(player)) return false;
    if (!this.charging) {
      this.charging = true;
      player.vel.x = 0;
      player.vel.z = 0;
      audio.uiClick();
    }
    return true;
  }

  checkpoint() {
    const station = this.course.stations[this.index - 1];
    return station ? [station.x, station.y + 0.06, station.z, station.yaw] : this.course.start;
  }

  recover(player) {
    if (!this.active) return false;
    this.resets++;
    this.remaining = Math.max(0, this.remaining - RESET_PENALTY);
    this.charging = false;
    this.charge = 0;
    const [x, y, z, yaw] = this.checkpoint();
    player.lastSafe.pos.set(x, y, z);
    player.lastSafe.yaw = yaw;
    this.onToast('已返回供电检查点 · −12 秒', 2200);
    return true;
  }

  update(dt, player) {
    if (!this.active) return;
    this.remaining = Math.max(0, this.remaining - dt);
    if (this.remaining === 0) { this.finish(false); return; }
    if (this.charging) {
      if (!this.inRange(player)) {
        this.charging = false;
        this.charge = 0;
        this.onToast('接通中断 · 回到节点旁重新互动', 1800);
      } else {
        this.charge += dt;
        if (this.charge >= CHARGE_TIME) {
          this.charging = false;
          this.charge = 0;
          this.index++;
          if (this.index === this.course.stations.length) { this.finish(true); return; }
          audio.gate(this.index);
          haptic(12);
          this.syncStations();
          this.onToast(this.index === this.course.stations.length - 1 ? '三座中继已复电 · 前往撤离平台' : '中继已复电 · 检查点已更新', 2000);
        }
      }
    }
    this.render();
  }

  render() {
    const label = this.target.name;
    const time = fmtTime(Math.ceil(this.remaining)).slice(0, 5);
    if (this.label.textContent !== label) this.label.textContent = label;
    if (this.timer.textContent !== time) this.timer.textContent = time;
    this.hud.classList.toggle('urgent', this.remaining <= 20);
    this.meter.value = this.charge / CHARGE_TIME;
  }

  syncStations() {
    this.course.stations.forEach((station, index) => {
      const current = this.active && index === this.index;
      const online = this.active && index < this.index;
      station.beacon.visible = current;
      station.lamp.color.setHex(online ? 0x75ffe4 : current ? 0xffc46a : 0x334354);
      station.lamp.emissive.copy(station.lamp.color);
      station.lamp.emissiveIntensity = current ? 1.65 : online ? 0.9 : 0.12;
    });
  }

  finish(success) {
    const time = TIME_LIMIT - this.remaining;
    let sub = `恢复 ${Math.min(this.index, 3)}/3 个中继 · 撤离窗口关闭`;
    if (success) {
      const reward = 150 + Math.floor(this.remaining * 1.5);
      addCredits(reward);
      addXp(120);
      if (!profile.powerBest || time < profile.powerBest) {
        profile.powerBest = time;
        saveProfile();
      }
      audio.trialFinish();
      sub = `3 座中继已复电 · ${this.resets} 次回撤 · +${reward} ¢`;
    } else audio.missionFail();
    this.cancel();
    this.onFinish({ title: success ? '城市已复电' : '复电未完成', sub, time, best: profile.powerBest || undefined });
  }

  cancel() {
    this.active = false;
    this.hud.classList.add('hidden');
    this.syncStations();
  }
}
