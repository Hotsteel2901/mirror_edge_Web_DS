import * as THREE from '../vendor/three.module.js';
import {
  clamp, damp, fmtTime, settings, saveSettings, resetSettings, sanitizeText, haptic,
} from './util.js';
import { audio } from './audio.js';
import { music } from './music.js';
import { net, PUBLIC_ROOMS } from './net.js';
import {
  profile, saveProfile, addCredits, addXp, rankName, exportProfileData, importProfileData, skillEffect,
} from './profile.js';

/* =========================================================================
   ULTRA EDITION 综合增强系统
   - 指南针 + 战术小雷达 + FPS 性能遥测 + 实时音频频谱
   - Runner's Focus 子弹时间 + 瞬步冷却指示 + 连击评级（D~SSS）+ 招式流
   - 完整手柄支持（Gamepad API + 双马达震动）
   - 三种玩法模式（自由跑酷 / 极速猎杀 / 90秒极速连击）+ 6 大地标快速传送
   - 社交中心（名片 / 公共频道 / 在线列表 / 传送好友 / 点赞 / 联机竞速 / 表情轮盘 / 3D 信标）
   - 分类式高级设置弹窗（随时打开，无需退回主菜单）+ 存档导入导出
   ========================================================================= */

export const LANDMARKS = [
  { id: 'spawn',  name: '起点教学屋顶',   desc: '经典红白跑酷起点',       pos: [1.5, 18.06, 0],  yaw: -Math.PI / 2 },
  { id: 'shard',  name: 'The Shard 塔顶', desc: '全城最高玻璃尖塔停机坪', pos: [136, 118.35, -184], yaw: 0.6 },
  { id: 'harbor', name: '海湾集装箱码头', desc: '海风、龙门吊与货轮',     pos: [-120, 2.8, 269], yaw: Math.PI },
  { id: 'plaza',  name: '中央公园广场',   desc: '开阔的街区广场',         pos: [-184, 0, 138], yaw: 0.2 },
  { id: 'bridge', name: '高架主干道',     desc: '高速长直线冲刺段',       pos: [94, 15, -161], yaw: -Math.PI / 2 },
  { id: 'tower',  name: '东区摩天楼群',   desc: '高密度滑索与蹬墙区',     pos: [150, 52, -125], yaw: 2.2, search: 48 },
  { id: 'arena',  name: '天空跑酷竞技场', desc: '双面墙跑/滑铲/气流井综合场', pos: [-69.3, 26, -98], yaw: -Math.PI / 2 },
  { id: 'twins',  name: '双子玻璃塔连廊', desc: '空中走廊与攀爬管', pos: [118, 44.06, -92], yaw: -Math.PI / 2 },
  { id: 'cranes', name: '海湾集装箱栈桥', desc: '阶梯货柜塔与弹射起飞台', pos: [-136, 14.66, 120.4], yaw: 0 },
];

export const EMOTES = [
  { code: '👋', label: '打招呼' },
  { code: '🔥', label: '太秀了' },
  { code: '⚡', label: '追我啊' },
  { code: '🏆', label: 'GG' },
  { code: '💀', label: '救命' },
  { code: '🤝', label: '集合' },
];

export const QUICK_CHATS = ['集合！', '来跑计时挑战！', '跟我来！', '太秀了！', '等你！', 'GG！'];

const RANKS = [
  { min: 0,    label: 'D',   color: '#9aa8b8' },
  { min: 180,  label: 'C',   color: '#7dffb0' },
  { min: 450,  label: 'B',   color: '#5ad7ff' },
  { min: 900,  label: 'A',   color: '#ffd75e' },
  { min: 1600, label: 'S',   color: '#ff9642' },
  { min: 2800, label: 'SS',  color: '#ff4a4a' },
  { min: 4500, label: 'SSS', color: '#e66cff' },
];

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(() => true, () => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}
function fallbackCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(ta);
    ta.select();
    try { return document.execCommand('copy'); }
    finally { ta.remove(); }
  } catch { return false; }
}

export class UltraSystem {
  constructor(api) {
    this.api = api;

    /* Focus 子弹时间 */
    this.focusActive = false;
    this.focusEnergy = 100;
    this.focusBlend = 0;

    /* 连击评级与招式流 */
    this.curRankIdx = 0;
    this.trickFeed = [];

    /* 玩法模式 */
    this.mode = settings.gameMode || 'freerun';
    this.modeTimer = 0;
    this.pursuitBonusAcc = 0;
    this.flowRushScore = 0;
    this.flowRushActive = false;

    /* 联机竞速邀请 */
    this.pendingRace = null;
    this.raceCountdown = 0;
    this.raceRouteIdx = -1;

    /* 3D 战术信标 */
    this.pingMarkers = [];

    /* 昼夜自动流转 */
    this.dayCycleAcc = 0;

    /* 弹窗状态 */
    this.socialOpen = false;
    this.settingsOpen = false;
    this.emoteOpen = false;
    this.activeSettingsTab = 'visual';

    /* 手柄输入状态 */
    this.gpMove = { x: 0, y: 0, len: 0 };
    this.gpSprint = false;
    this.gpCrouch = false;
    this._gpPrev = [];

    /* 频谱与 FPS */
    this._specBuf = new Uint8Array(32);
    this._fpsFrames = 0;
    this._fpsAcc = 0;
    this._fpsVal = 60;
    this._radarAcc = 0;
    this._vizAcc = 0;

    this._cacheDom();
    this._bindUI();
    this._bindNetEvents();
    this.applyAllSettings();

    /* 支持 ?room=xxx 链接直连房间 */
    try {
      const urlRoom = new URLSearchParams(window.location.search).get('room');
      if (urlRoom) {
        const clean = sanitizeText(urlRoom, 24).toLowerCase().replace(/[^a-z0-9-_]/g, '');
        if (clean) {
          settings.room = clean;
          const rEl = document.getElementById('room');
          if (rEl) rEl.value = clean;
        }
      }
    } catch (e) { /* ignore */ }
  }

  _cacheDom() {
    const $ = (id) => document.getElementById(id);
    this.dom = {
      compass: $('compass-bar'),
      compassTrack: $('compass-track'),
      compassDeg: $('compass-deg'),
      radarWrap: $('radar-wrap'),
      radarCanvas: $('radar-canvas'),
      focusFill: $('focus-fill'),
      focusWrap: $('focus-wrap'),
      focusTint: $('focus-tint'),
      dashChip: $('dash-chip'),
      rankBadge: $('flow-rank'),
      trickList: $('trick-feed'),
      fpsHud: $('fps-hud'),
      musicViz: $('music-viz'),
      modeBanner: $('mode-banner'),
      raceBanner: $('race-banner'),
      raceBannerText: $('race-banner-text'),
      btnRaceAccept: $('btn-race-accept'),
      btnRaceDecline: $('btn-race-decline'),
      emoteWheel: $('emote-wheel'),
      socialModal: $('social-modal'),
      btnSocialX: $('btn-social-x'),
      btnSocialClose: $('btn-social-close'),
      socialPlayers: $('social-players'),
      socialRooms: $('social-rooms'),
      socialKudos: $('social-kudos'),
      socialTitleInput: $('social-title-input'),
      socialBioInput: $('social-bio-input'),
      btnSocialSave: $('btn-social-save'),
      btnCopyInvite: $('btn-copy-invite'),
      btnStartMpRace: $('btn-start-mp-race'),
      landmarkList: $('landmark-list'),
      settingsModal: $('settings-modal'),
      btnSettingsX: $('btn-settings-x'),
      btnSettingsClose: $('btn-settings-close'),
      btnOpenSettingsMenu: $('btn-open-settings-menu'),
      btnOpenSettingsPause: $('btn-open-settings-pause'),
      btnOpenSocialPause: $('btn-open-social-pause'),
      quickChatRow: $('quick-chat-row'),
      modeSelect: $('set-gamemode'),
      saveIoArea: $('save-io-area'),
      btnExportSave: $('btn-export-save'),
      btnImportSave: $('btn-import-save'),
      btnResetSettings: $('btn-reset-settings'),
      resetConfirmRow: $('reset-confirm-row'),
      btnResetConfirm: $('btn-reset-confirm'),
      btnResetCancel: $('btn-reset-cancel'),
      btnTestSfx: $('btn-test-sfx'),
      btnMusicLock: $('btn-music-lock'),
      btnGyroPerm: $('btn-gyro-perm'),
    };
    this.radarCtx = this.dom.radarCanvas ? this.dom.radarCanvas.getContext('2d') : null;
    this.vizCtx = this.dom.musicViz ? this.dom.musicViz.getContext('2d') : null;
  }

  _bindUI() {
    const d = this.dom;

    /* 快捷聊天短语 */
    if (d.quickChatRow) {
      d.quickChatRow.innerHTML = QUICK_CHATS.map((q) => `<button type="button" class="qchat-pill" data-q="${q}">${q}</button>`).join('');
      d.quickChatRow.addEventListener('click', (e) => {
        const btn = e.target.closest('.qchat-pill');
        if (!btn) return;
        this.api.sendQuickChat(btn.dataset.q);
      });
    }

    /* 表情轮盘 */
    if (d.emoteWheel) {
      d.emoteWheel.innerHTML = EMOTES.map((em) =>
        `<button type="button" class="emote-btn" data-code="${em.code}" data-label="${em.label}"><span>${em.code}</span><small>${em.label}</small></button>`
      ).join('') + '<button type="button" class="emote-close">取消</button>';
      d.emoteWheel.addEventListener('click', (e) => {
        if (e.target.closest('.emote-close')) { this.toggleEmoteWheel(false); return; }
        const btn = e.target.closest('.emote-btn');
        if (!btn) return;
        this.triggerEmote(btn.dataset.code, btn.dataset.label);
        this.toggleEmoteWheel(false);
      });
    }

    /* 社交中心 */
    if (d.btnSocialX) d.btnSocialX.addEventListener('click', () => this.toggleSocial(false));
    if (d.btnSocialClose) d.btnSocialClose.addEventListener('click', () => this.toggleSocial(false));
    if (d.btnOpenSocialPause) d.btnOpenSocialPause.addEventListener('click', () => { this.api.setPaused(false); this.toggleSocial(true); });
    if (d.btnSocialSave) {
      d.btnSocialSave.addEventListener('click', () => {
        profile.customTitle = sanitizeText(d.socialTitleInput ? d.socialTitleInput.value : '', 12);
        profile.bio = sanitizeText(d.socialBioInput ? d.socialBioInput.value : '', 60);
        saveProfile();
        audio.uiClick();
        this.api.showToast('✔ 跑者名片已保存', 1600);
      });
    }
    if (d.btnCopyInvite) {
      d.btnCopyInvite.addEventListener('click', () => {
        const room = net.room || settings.room || 'white-city';
        const base = window.location.origin && window.location.origin !== 'null'
          ? `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(room)}`
          : `房间号：${room}`;
        copyText(base);
        audio.uiClick();
        this.api.showToast(`📋 已复制房间邀请：${room}`, 2000);
      });
    }
    if (d.btnStartMpRace) {
      d.btnStartMpRace.addEventListener('click', () => {
        const routes = this.api.getRoutes();
        if (!routes || !routes.length) return;
        const rIdx = Math.floor(Math.random() * Math.min(routes.length, 4));
        const r = routes[rIdx];
        net.sendRaceInvite(rIdx, r.name);
        this.toggleSocial(false);
        this.startCountdownRace(rIdx, r.name, true);
      });
    }

    /* 竞速邀请横幅 */
    if (d.btnRaceAccept) {
      d.btnRaceAccept.addEventListener('click', () => {
        if (!this.pendingRace) return;
        const { rIdx, name } = this.pendingRace;
        this.pendingRace = null;
        if (d.raceBanner) d.raceBanner.classList.remove('show');
        this.startCountdownRace(rIdx, name, false);
      });
    }
    if (d.btnRaceDecline) {
      d.btnRaceDecline.addEventListener('click', () => {
        this.pendingRace = null;
        if (d.raceBanner) d.raceBanner.classList.remove('show');
      });
    }

    /* 公共房间快捷切换 */
    if (d.socialRooms) {
      d.socialRooms.innerHTML = PUBLIC_ROOMS.map((r) =>
        `<button type="button" class="room-pill" data-room="${r.id}">${r.label}</button>`
      ).join('');
      d.socialRooms.addEventListener('click', (e) => {
        const btn = e.target.closest('.room-pill');
        if (!btn) return;
        const room = btn.dataset.room;
        settings.room = room;
        saveSettings();
        const rIn = document.getElementById('room');
        if (rIn) rIn.value = room;
        net.connect(room, settings.name || (document.getElementById('nick') && document.getElementById('nick').value));
        audio.uiClick();
        this.api.showToast(`🌐 正在切换频道：${room}`, 1800);
        this.renderSocial();
      });
    }

    /* 6 大地标快速传送 */
    if (d.landmarkList) {
      d.landmarkList.innerHTML = LANDMARKS.map((lm) =>
        `<button type="button" class="lm-card" data-lm="${lm.id}"><b>${lm.name}</b><small>${lm.desc}</small></button>`
      ).join('');
      d.landmarkList.addEventListener('click', (e) => {
        const btn = e.target.closest('.lm-card');
        if (!btn) return;
        const lm = LANDMARKS.find((x) => x.id === btn.dataset.lm);
        if (!lm) return;
        const landing = this.api.getWorld()?.findLanding(...lm.pos, lm.search);
        if (!landing) { this.api.showToast('地标附近暂无安全落脚点', 2000); return; }
        this.toggleSocial(false);
        if (this.api.teleport(...landing, lm.yaw) === false) return;
        audio.whoosh();
        this.api.showToast(`✦ 已传送至 ${lm.name}`, 2000);
      });
    }

    /* 玩法模式切换 */
    if (d.modeSelect) {
      d.modeSelect.value = this.mode;
      d.modeSelect.addEventListener('change', () => {
        this.setGameMode(d.modeSelect.value);
      });
    }

    /* 高级设置弹窗 */
    if (d.btnOpenSettingsMenu) d.btnOpenSettingsMenu.addEventListener('click', () => this.toggleSettings(true));
    if (d.btnOpenSettingsPause) d.btnOpenSettingsPause.addEventListener('click', () => this.toggleSettings(true));
    if (d.btnSettingsX) d.btnSettingsX.addEventListener('click', () => this.toggleSettings(false));
    if (d.btnSettingsClose) d.btnSettingsClose.addEventListener('click', () => this.toggleSettings(false));

    /* 设置分页 Tab */
    const tabs = document.querySelectorAll('.stab-btn');
    tabs.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeSettingsTab = btn.dataset.tab;
        tabs.forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.stab-pane').forEach((p) => {
          p.classList.toggle('active', p.dataset.pane === this.activeSettingsTab);
        });
        audio.uiClick();
      });
    });

    /* 绑定所有高级设置控件 */
    const bindInput = (id, key, type, onAfter) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (type === 'bool') el.checked = !!settings[key];
      else el.value = settings[key];
      const evt = type === 'range' ? 'input' : 'change';
      el.addEventListener(evt, () => {
        settings[key] = type === 'bool' ? el.checked : type === 'float' || type === 'range' ? parseFloat(el.value) : type === 'int' ? parseInt(el.value, 10) : el.value;
        saveSettings();
        if (onAfter) onAfter(settings[key]);
      });
    };

    bindInput('uset-color', 'colorProfile', 'str', (v) => this.api.applyColorProfile(v));
    bindInput('uset-daycycle', 'dayCycle', 'bool');
    bindInput('uset-speedlines', 'speedLines', 'bool');
    bindInput('uset-campreset', 'cameraPreset', 'str');
    bindInput('uset-headbob', 'headBob', 'range');
    bindInput('uset-dynfov', 'dynFov', 'range');
    bindInput('uset-compass', 'showCompass', 'bool', () => this.applyHudPrefs());
    bindInput('uset-radar', 'showRadar', 'bool', () => this.applyHudPrefs());
    bindInput('uset-fps', 'showFps', 'bool', () => this.applyHudPrefs());

    bindInput('uset-inverty', 'invertY', 'bool');
    bindInput('uset-sprinttoggle', 'sprintToggle', 'bool');
    bindInput('uset-haptics', 'haptics', 'bool', (v) => { if (v) haptic(12); });
    bindInput('uset-touchscale', 'touchScale', 'range', () => this.api.applyTouchPrefs());
    bindInput('uset-touchopacity', 'touchOpacity', 'range', () => this.api.applyTouchPrefs());
    bindInput('uset-lefthand', 'touchLeftHand', 'bool', () => this.api.applyTouchPrefs());
    bindInput('uset-gyro', 'gyro', 'bool', () => this.api.applyTouchPrefs());
    bindInput('uset-gyrosens', 'gyroSens', 'range');

    bindInput('uset-mastervol', 'masterVolume', 'range', (v) => {
      audio.setMasterVolume(v);
      music.setVolume(settings.musicVolume);
    });
    bindInput('uset-windvol', 'windVolume', 'range');
    bindInput('uset-focusfilter', 'focusFilter', 'bool');
    bindInput('uset-advanced-music', 'advancedMusic', 'bool', (enabled) => {
      const playing = music.on;
      const ctx = audio.ensure();
      music.setAdvanced(enabled, { autoplay: enabled, menuMode: !this.api.isPlaying() });
      if (!playing && settings.musicOn) music.start(!this.api.isPlaying());
      if (enabled && music.on) {
        if (ctx) {
          audio.tone({ f0: 440, type: 'sine', dur: 0.18, gain: 0.035 });
          audio.tone({ f0: 659.25, type: 'sine', dur: 0.34, gain: 0.04, when: ctx.currentTime + 0.12 });
        }
        const curName = music.activeCatalog?.[music.activeIndex]?.name
          || music.getCurrentTrackInfo?.()?.name
          || '原声母带';
        this.api.showToast('♫ 进阶音乐 · ' + curName, 3000);
      }
    });
    bindInput('uset-automood', 'musicAutoMood', 'bool');
    bindInput('uset-musicviz', 'musicViz', 'bool', () => this.applyHudPrefs());

    if (d.btnTestSfx) {
      d.btnTestSfx.addEventListener('click', () => {
        audio.ensure();
        audio.perfectRoll();
      });
    }
    if (d.btnMusicLock) {
      d.btnMusicLock.addEventListener('click', () => {
        music.setTrackLock(!music.lockTrack);
        d.btnMusicLock.textContent = music.lockTrack ? '🔒 单曲循环：开' : '单曲循环：关';
        audio.uiClick();
      });
    }
    if (d.btnGyroPerm) {
      d.btnGyroPerm.addEventListener('click', async () => {
        const ok = await this.api.enableGyro();
        this.api.showToast(ok ? '📱 陀螺仪已就绪' : '📱 当前设备不支持或未授权陀螺仪', 1800);
      });
    }

    /* 存档导入 / 导出 / 重置 */
    if (d.btnExportSave) {
      d.btnExportSave.addEventListener('click', () => {
        let json;
        try { json = exportProfileData(); }
        catch { this.api.showToast('浏览器存储不可用，无法导出', 2600); return; }
        if (d.saveIoArea) d.saveIoArea.value = json;
        copyText(json).then((copied) => this.api.showToast(
          copied ? '💾 存档代码已导出并复制到剪贴板' : '💾 存档已导出，可从文本框复制', 2200,
        ));
        audio.uiClick();
      });
    }
    if (d.btnImportSave) {
      d.btnImportSave.addEventListener('click', () => {
        const raw = d.saveIoArea ? d.saveIoArea.value.trim() : '';
        if (!raw) { this.api.showToast('请先在文本框粘贴存档 JSON', 1800); return; }
        const res = importProfileData(raw);
        if (res.ok) {
          audio.levelUp();
          window.location.reload();
        } else {
          audio.missionFail();
          this.api.showToast('✖ 导入失败：' + res.reason, 2200);
        }
      });
    }
    if (d.btnResetSettings && d.resetConfirmRow) {
      d.btnResetSettings.addEventListener('click', () => { d.resetConfirmRow.style.display = 'flex'; });
      if (d.btnResetCancel) d.btnResetCancel.addEventListener('click', () => { d.resetConfirmRow.style.display = 'none'; });
      if (d.btnResetConfirm) {
        d.btnResetConfirm.addEventListener('click', () => {
          resetSettings();
          d.resetConfirmRow.style.display = 'none';
          this.applyAllSettings();
          this.syncSettingsControls();
          audio.uiClick();
          this.api.showToast('↻ 所有设置已恢复默认', 1800);
        });
      }
    }
  }

  _bindNetEvents() {
    for (const event of ['join', 'leave', 'leaveAll']) {
      net.on(event, () => { if (this.socialOpen) this.renderSocial(true); });
    }
    net.on('event', (e) => {
      if (e.k === 'emote') {
        const code = (e.d && e.d.e) || '👋';
        const label = (e.d && e.d.l) || '';
        this.api.pushFeed(`${code} ${e.name} ${label}`, '#ffd75e');
        this.api.pushChat(e.name, `${code} ${label}`, e.color);
        audio.emote();
      } else if (e.k === 'ping_mark' && e.d) {
        this.spawnPingMarker(e.d.x, e.d.y, e.d.z, e.name, e.color || 0x5ad7ff);
        this.api.pushFeed(`📍 ${e.name} 标记了集结信标`, '#5ad7ff');
        audio.pingMarker();
      } else if (e.k === 'race_invite' && e.d) {
        const route = Number.isInteger(e.d.r) && this.api.getRoutes()[e.d.r];
        if (!route) return;
        this.pendingRace = { rIdx: e.d.r, name: route.name, from: e.name };
        if (this.dom.raceBanner && this.dom.raceBannerText) {
          this.dom.raceBannerText.textContent = `🏁 ${e.name} 发起联机竞速：${this.pendingRace.name}`;
          this.dom.raceBanner.classList.add('show');
          audio.trialStart();
          clearTimeout(this.raceExpiry);
          this.raceExpiry = setTimeout(() => {
            this.pendingRace = null;
            this.dom.raceBanner.classList.remove('show');
          }, 12000);
        }
      } else if (e.k === 'kudos' && e.d && e.d.to === net.id) {
        profile.kudos = (profile.kudos || 0) + 1;
        saveProfile();
        audio.kudos();
        this.api.showToast(`👍 ${e.name} 为你点赞！声望 +1`, 2400);
      }
    });
  }

  syncSettingsControls() {
    const pairs = [
      ['uset-color', 'colorProfile', 'str'], ['uset-daycycle', 'dayCycle', 'bool'],
      ['uset-speedlines', 'speedLines', 'bool'], ['uset-campreset', 'cameraPreset', 'str'],
      ['uset-headbob', 'headBob', 'range'],
      ['uset-dynfov', 'dynFov', 'range'], ['uset-compass', 'showCompass', 'bool'],
      ['uset-radar', 'showRadar', 'bool'], ['uset-fps', 'showFps', 'bool'],
      ['uset-inverty', 'invertY', 'bool'], ['uset-sprinttoggle', 'sprintToggle', 'bool'],
      ['uset-haptics', 'haptics', 'bool'], ['uset-touchscale', 'touchScale', 'range'],
      ['uset-touchopacity', 'touchOpacity', 'range'], ['uset-lefthand', 'touchLeftHand', 'bool'],
      ['uset-gyro', 'gyro', 'bool'], ['uset-gyrosens', 'gyroSens', 'range'],
      ['uset-mastervol', 'masterVolume', 'range'], ['uset-windvol', 'windVolume', 'range'],
      ['uset-focusfilter', 'focusFilter', 'bool'], ['uset-automood', 'musicAutoMood', 'bool'],
      ['uset-musicviz', 'musicViz', 'bool'], ['uset-advanced-music', 'advancedMusic', 'bool'],
    ];
    for (const [id, k, t] of pairs) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (t === 'bool') el.checked = !!settings[k];
      else el.value = settings[k];
    }
  }

  applyAllSettings() {
    this.api.applyColorProfile(settings.colorProfile || 'classic');
    this.api.applyTouchPrefs();
    audio.setMasterVolume(settings.masterVolume !== undefined ? settings.masterVolume : 1);
    music.setVolume(settings.musicVolume);
    music.setAdvanced(settings.advancedMusic === true);
    this.applyHudPrefs();
  }

  applyHudPrefs() {
    if (this.dom.compass) this.dom.compass.style.display = settings.showCompass !== false ? '' : 'none';
    if (this.dom.radarWrap) this.dom.radarWrap.style.display = settings.showRadar !== false ? '' : 'none';
    if (this.dom.fpsHud) this.dom.fpsHud.style.display = settings.showFps ? 'block' : 'none';
    if (this.dom.musicViz) this.dom.musicViz.style.display = settings.musicViz !== false ? '' : 'none';
  }

  /* ------------------------------------------------ 玩法模式 */
  setGameMode(mode, persist = true) {
    this.mode = mode;
    if (persist) { settings.gameMode = mode; saveSettings(); }
    this.modeTimer = 0;
    this.pursuitBonusAcc = 0;
    this.flowRushScore = 0;
    this.flowRushActive = (mode === 'flowrush');
    if (this.dom.modeSelect) this.dom.modeSelect.value = mode;
    const labels = { freerun: '自由跑酷', pursuit: '极速猎杀 · 高警报生存', flowrush: '极速连击 · 90秒挑战', power: '城市复电' };
    this.api.showToast(`🎮 模式切换：${labels[mode] || mode}`, 2000);
    if (mode === 'flowrush') {
      this.modeTimer = 90;
      audio.trialStart();
    } else if (mode === 'pursuit') {
      audio.alarm();
    }
    this._updateModeBanner();
  }

  _updateModeBanner() {
    const el = this.dom.modeBanner;
    if (!el) return;
    if (this.mode === 'freerun' || this.mode === 'power') {
      el.classList.remove('show');
      return;
    }
    el.classList.add('show');
    if (this.mode === 'pursuit') {
      el.textContent = `🚨 极速猎杀 · 存活 ${fmtTime(this.modeTimer)} · 高额信用点倍率`;
    } else if (this.mode === 'flowrush') {
      el.textContent = `⚡ 极速连击 · 剩余 ${this.modeTimer.toFixed(1)}s · 得分 ${this.flowRushScore}`;
    }
  }

  /* ------------------------------------------------ Focus 子弹时间 */
  toggleFocus(force) {
    const next = force !== undefined ? force : !this.focusActive;
    if (next && this.focusEnergy < 18) return false;
    if (next === this.focusActive) return next;
    this.focusActive = next;
    audio.setFocusFilter(next);
    music.setFocusMuffle(next);
    if (next) audio.focusIn(); else audio.focusOut();
    return next;
  }

  getTimeScale() {
    return this.focusActive ? 0.44 : 1.0;
  }

  /* ------------------------------------------------ 招式流 & 评级 */
  onFlowGain(amount, label, totalScore, mult) {
    if (this.mode === 'flowrush' && this.flowRushActive) {
      this.flowRushScore += amount;
    }
    this.focusEnergy = Math.min(100, this.focusEnergy + Math.min(10, amount * 0.06) * skillEffect.focusCap());
    if (label) {
      this.trickFeed.unshift({ label, amount, t: 2.6 });
      if (this.trickFeed.length > 4) this.trickFeed.pop();
      this._renderTricks();
    }
    let idx = 0;
    for (let i = RANKS.length - 1; i >= 0; i--) {
      if (totalScore >= RANKS[i].min) { idx = i; break; }
    }
    if (idx > this.curRankIdx && idx >= 3) {
      audio.comboRankUp();
    }
    this.curRankIdx = idx;
    if (this.dom.rankBadge) {
      const r = RANKS[idx];
      this.dom.rankBadge.textContent = r.label;
      this.dom.rankBadge.style.color = r.color;
      this.dom.rankBadge.style.borderColor = r.color;
    }
  }

  onFlowReset() {
    this.curRankIdx = 0;
    if (this.dom.rankBadge) {
      this.dom.rankBadge.textContent = 'D';
      this.dom.rankBadge.style.color = RANKS[0].color;
      this.dom.rankBadge.style.borderColor = RANKS[0].color;
    }
  }

  _renderTricks() {
    if (!this.dom.trickList) return;
    this.dom.trickList.innerHTML = this.trickFeed.map((x) =>
      `<div class="trick-item"><span>${x.label}</span><b>+${x.amount}</b></div>`
    ).join('');
  }

  /* ------------------------------------------------ 表情 & 3D 战术信标 & 竞速 */
  toggleEmoteWheel(force) {
    const next = force !== undefined ? force : !this.emoteOpen;
    if (next === this.emoteOpen) return;
    this.emoteOpen = next;
    if (this.dom.emoteWheel) this.dom.emoteWheel.classList.toggle('show', this.emoteOpen);
    this.api.onEmoteWheelChange(next);
  }

  triggerEmote(code, label) {
    audio.emote();
    this.api.pushChat(net.name || '我', `${code} ${label}`, net.color);
    this.api.showToast(`${code} ${label}`, 1500);
    net.sendEmote(code, label);
  }

  placePingMarker() {
    const cam = this.api.getCamera();
    const world = this.api.getWorld();
    if (!cam || !world) return;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    const hit = world.rayCast(cam.position, dir, 140, (b) => b.kind !== 'zone');
    const pt = hit
      ? cam.position.clone().addScaledVector(dir, hit.t)
      : cam.position.clone().addScaledVector(dir, 36);
    this.spawnPingMarker(pt.x, pt.y, pt.z, net.name || '我', 0x5ad7ff);
    net.sendPingMarker(pt.x, pt.y, pt.z);
    audio.pingMarker();
    this.api.showToast('📍 已放置战术信标（已同步队友）', 1600);
  }

  spawnPingMarker(x, y, z, owner, colorHex = 0x5ad7ff) {
    const scene = this.api.getScene();
    if (!scene) return;
    const grp = new THREE.Group();
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.45, 22, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.48, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    beam.position.y = 11;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.9, 0.08, 8, 24),
      new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.9 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.25;
    grp.add(beam, ring);
    grp.position.set(x, y, z);
    scene.add(grp);
    this.pingMarkers.push({ grp, ring, x, y, z, owner, life: 18 });
    while (this.pingMarkers.length > 5) {
      const old = this.pingMarkers.shift();
      scene.remove(old.grp);
    }
  }

  startCountdownRace(routeIdx, routeName, isHost) {
    this.raceRouteIdx = routeIdx;
    this.raceCountdown = 3.4;
    this._lastCdInt = 4;
    this.api.showToast(`🏁 ${isHost ? '已发起' : '已加入'}联机竞速：${routeName} · 准备倒计时！`, 2600);
  }

  /* ------------------------------------------------ 社交 & 设置弹窗 */
  anyModalOpen() { return this.socialOpen || this.settingsOpen; }

  toggleSocial(force) {
    const next = force !== undefined ? force : !this.socialOpen;
    if (next === this.socialOpen) return;
    this.socialOpen = next;
    if (this.dom.socialModal) this.dom.socialModal.classList.toggle('hidden', !next);
    if (next) this.renderSocial();
    this.api.onModalChange();
  }

  toggleSettings(force) {
    const next = force !== undefined ? force : !this.settingsOpen;
    if (next === this.settingsOpen) return;
    this.settingsOpen = next;
    if (this.dom.settingsModal) this.dom.settingsModal.classList.toggle('hidden', !next);
    if (next) this.syncSettingsControls();
    this.api.onModalChange();
  }

  renderSocial(keepDraft = false) {
    const d = this.dom;
    if (d.socialKudos) d.socialKudos.textContent = String(profile.kudos || 0);
    if (!keepDraft && d.socialTitleInput) d.socialTitleInput.value = profile.customTitle || '';
    if (!keepDraft && d.socialBioInput) d.socialBioInput.value = profile.bio || '';
    if (d.socialRooms) {
      d.socialRooms.querySelectorAll('.room-pill').forEach((b) => {
        b.classList.toggle('active', b.dataset.room === (net.room || settings.room));
      });
    }
    if (!d.socialPlayers) return;
    const P = this.api.getPlayer();
    const list = [...net.players.values()];
    if (!list.length) {
      d.socialPlayers.innerHTML = `<div class="social-empty">当前房间（<b>${net.room || settings.room}</b>）暂无其他在线跑者。<br>点击上方「复制邀请链接」邀请好友同屏跑酷，或再开一个标签页测试同屏！</div>`;
      return;
    }
    d.socialPlayers.innerHTML = list.map((p) => {
      const dist = P && p.pos[1] > -100 ? Math.round(Math.hypot(p.pos[0] - P.pos.x, p.pos[2] - P.pos.z)) + 'm' : '菜单中';
      const col = '#' + (p.color || 0x8fd8ff).toString(16).padStart(6, '0');
      return `<div class="sp-row">
        <div><b style="color:${col}">${p.name}</b><small>${Math.round(p.speed)} m/s · ×${p.flow} · ${dist}</small></div>
        <div class="sp-acts">
          <button type="button" class="btn ghost small" data-tp="${p.id}">传送</button>
          <button type="button" class="btn ghost small" data-kudos="${p.id}">👍 点赞</button>
        </div>
      </div>`;
    }).join('');
    d.socialPlayers.querySelectorAll('[data-tp]').forEach((b) => {
      b.addEventListener('click', () => {
        const p = net.players.get(b.dataset.tp);
        if (!p || p.pos[1] < -100) { this.api.showToast('对方当前不在城市中', 1600); return; }
        const landing = this.api.getWorld()?.findLanding(p.pos[0] + 1.5, p.pos[1], p.pos[2] + 1.5, 6, 4);
        if (!landing) { this.api.showToast('附近没有安全落点，等对方落地后再试', 1800); return; }
        this.toggleSocial(false);
        if (this.api.teleport(...landing, p.yaw) === false) return;
        audio.whoosh();
        this.api.showToast(`⚡ 已传送至 ${p.name} 身边`, 1800);
      });
    });
    d.socialPlayers.querySelectorAll('[data-kudos]').forEach((b) => {
      b.addEventListener('click', () => {
        const p = net.players.get(b.dataset.kudos);
        if (!p) return;
        net.sendKudos(p.id, p.name);
        audio.kudos();
        this.api.showToast(`👍 已为 ${p.name} 点赞`, 1600);
      });
    });
  }

  /* ------------------------------------------------ 手柄轮询 */
  pollGamepad(dt, playing) {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let gp = null;
    for (let i = 0; i < pads.length; i++) { if (pads[i] && pads[i].connected) { gp = pads[i]; break; } }
    if (!gp) {
      this.gpMove.x = 0; this.gpMove.y = 0; this.gpMove.len = 0;
      this.gpSprint = false; this.gpCrouch = false;
      return;
    }
    const dz = (v) => (Math.abs(v) < 0.16 ? 0 : (v - Math.sign(v) * 0.16) / 0.84);
    const lx = dz(gp.axes[0] || 0);
    const ly = -dz(gp.axes[1] || 0);
    const len = Math.min(1, Math.hypot(lx, ly));
    this.gpMove.x = lx;
    this.gpMove.y = ly;
    this.gpMove.len = len;
    this.gpSprint = !!(gp.buttons[10]?.pressed || gp.buttons[6]?.pressed || (len > 0.85 && ly > 0.4));
    this.gpCrouch = !!(gp.buttons[1]?.pressed);

    if (playing) {
      const rx = dz(gp.axes[2] || 0);
      const ry = dz(gp.axes[3] || 0);
      if (Math.abs(rx) > 0 || Math.abs(ry) > 0) {
        const sens = 2.6 * (settings.sens || 1) * dt;
        this.api.applyLook(rx * sens, ry * sens * (settings.invertY ? -1 : 1));
      }
      const edge = (idx) => {
        const cur = !!(gp.buttons[idx] && gp.buttons[idx].pressed);
        const was = !!this._gpPrev[idx];
        this._gpPrev[idx] = cur;
        return cur && !was;
      };
      if (edge(0)) this.api.onJump();
      if (edge(2)) this.api.onMelee();
      if (edge(3)) this.api.onInteract();
      if (edge(4)) this.toggleFocus();
      if (edge(5)) this.api.onDash();
      if (edge(9)) this.api.onPause();
    }
  }

  /* ------------------------------------------------ 每帧更新 */
  update(dt, playing, elapsed = dt) {
    /* FPS 计算 */
    this._fpsFrames++;
    this._fpsAcc += elapsed;
    if (this._fpsAcc >= 0.5) {
      this._fpsVal = Math.round(this._fpsFrames / this._fpsAcc);
      this._fpsFrames = 0;
      this._fpsAcc = 0;
      if (settings.showFps && this.dom.fpsHud) {
        const gfx = this.api.getGfx();
        const scale = gfx ? Math.round((gfx.renderScale || 1) * 100) : 100;
        const ping = net.status === 'online' ? ` · ${net.pingMs}ms` : net.status === 'local' ? ' · LOCAL' : '';
        this.dom.fpsHud.textContent = `${this._fpsVal} FPS · ${scale}%${ping}`;
      }
    }

    /* 实时音频频谱 */
    this._vizAcc += dt;
    if (this._vizAcc > 0.045 && this.vizCtx && settings.musicViz !== false) {
      this._vizAcc = 0;
      this._drawVisualizer();
    }

    this.pollGamepad(dt, playing);

    /* 3D 信标动画 */
    const scene = this.api.getScene();
    for (let i = this.pingMarkers.length - 1; i >= 0; i--) {
      const m = this.pingMarkers[i];
      m.life -= dt;
      m.ring.scale.setScalar(1 + Math.sin(performance.now() * 0.008) * 0.16);
      if (m.life <= 0) {
        if (scene) scene.remove(m.grp);
        this.pingMarkers.splice(i, 1);
      }
    }

    if (!playing) {
      if (this.focusActive) this.toggleFocus(false);
      return;
    }

    /* 联机竞速倒计时 */
    if (this.raceCountdown > 0) {
      this.raceCountdown -= elapsed;
      const cInt = Math.ceil(this.raceCountdown);
      if (cInt < this._lastCdInt && cInt > 0) {
        this._lastCdInt = cInt;
        audio.raceCountdown(cInt);
        this.api.showToast(`🏁 竞速倒计时：${cInt}`, 900);
      }
      if (this.raceCountdown <= 0) {
        audio.raceGo();
        this.api.startRaceRoute(this.raceRouteIdx);
      }
    }

    /* Focus 子弹时间能量 */
    const capMult = skillEffect.focusCap();
    if (this.focusActive) {
      this.focusEnergy = Math.max(0, this.focusEnergy - (32 / capMult) * dt);
      if (this.focusEnergy <= 0) this.toggleFocus(false);
    } else {
      this.focusEnergy = Math.min(100, this.focusEnergy + 9.5 * capMult * dt);
    }
    this.focusBlend = damp(this.focusBlend, this.focusActive ? 1 : 0, 10, dt);
    if (this.dom.focusFill) this.dom.focusFill.style.width = `${Math.round(this.focusEnergy)}%`;
    if (this.dom.focusTint) this.dom.focusTint.style.opacity = String((this.focusBlend * 0.55).toFixed(3));

    /* Dash 冷却胶囊 */
    const P = this.api.getPlayer();
    if (P && this.dom.dashChip) {
      if (P.dashCd > 0.05) {
        this.dom.dashChip.textContent = `💨 ${P.dashCd.toFixed(1)}s`;
        this.dom.dashChip.classList.remove('ready');
      } else {
        this.dom.dashChip.textContent = '💨 瞬步就绪 [X]';
        this.dom.dashChip.classList.add('ready');
      }
    }

    /* 招式流衰减 */
    if (this.trickFeed.length) {
      let dirty = false;
      for (let i = this.trickFeed.length - 1; i >= 0; i--) {
        this.trickFeed[i].t -= dt;
        if (this.trickFeed[i].t <= 0) { this.trickFeed.splice(i, 1); dirty = true; }
      }
      if (dirty) this._renderTricks();
    }

    /* 昼夜自动循环 */
    if (settings.dayCycle) {
      this.dayCycleAcc += dt;
      if (this.dayCycleAcc >= 75) {
        this.dayCycleAcc = 0;
        const seq = ['morning', 'noon', 'golden', 'sunset', 'cybernight'];
        const cur = seq.indexOf(settings.timeOfDay);
        this.api.applyTimePreset(seq[(cur + 1) % seq.length]);
      }
    }

    /* 特殊玩法模式循环 */
    if (this.mode === 'pursuit') {
      this.modeTimer += elapsed;
      this.pursuitBonusAcc += elapsed;
      const combat = this.api.getCombat();
      if (combat && combat.alarm < 8) combat.alarm = 14;
      if (this.pursuitBonusAcc >= 15) {
        this.pursuitBonusAcc = 0;
        addCredits(35);
        addXp(25);
        audio.coin();
        this.api.showToast('🚨 极速猎杀存活奖励 +35 ¢', 1600);
      }
      this._updateModeBanner();
    } else if (this.mode === 'flowrush' && this.flowRushActive) {
      this.modeTimer = Math.max(0, this.modeTimer - elapsed);
      this._updateModeBanner();
      if (this.modeTimer <= 0) {
        this.flowRushActive = false;
        const s = this.flowRushScore;
        const grade = s >= 4500 ? 'SSS' : s >= 2800 ? 'SS' : s >= 1600 ? 'S' : s >= 900 ? 'A' : 'B';
        const reward = Math.max(60, Math.round(s * 0.14));
        addCredits(reward);
        addXp(Math.round(reward * 0.8));
        audio.trialFinish();
        this.api.showToast(`⚡ 极速连击结束！评级 ${grade} · 得分 ${s} · +${reward} ¢`, 4500);
        this.setGameMode('freerun');
      }
    }

    /* 指南针 & 雷达更新 */
    this._radarAcc += dt;
    if (this._radarAcc > 0.05) {
      this._radarAcc = 0;
      if (settings.showCompass !== false) this._updateCompass();
      if (settings.showRadar !== false) this._drawRadar();
    }
  }

  _updateCompass() {
    const P = this.api.getPlayer();
    if (!P || !this.dom.compassTrack || !this.dom.compassDeg) return;
    let deg = ((-P.yaw * 180) / Math.PI) % 360;
    if (deg < 0) deg += 360;
    this.dom.compassDeg.textContent = `${String(Math.round(deg)).padStart(3, '0')}°`;
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const labels = [];
    for (let o = -2; o <= 2; o++) {
      const idx = (Math.round(deg / 45) + o + 8) % 8;
      labels.push(`<span class="${o === 0 ? 'center' : ''}">${dirs[idx]}</span>`);
    }
    this.dom.compassTrack.innerHTML = labels.join('');
  }

  _drawRadar() {
    const ctx = this.radarCtx;
    const P = this.api.getPlayer();
    if (!ctx || !P) return;
    const w = ctx.canvas.width, h = ctx.canvas.height;
    const cx = w / 2, cy = h / 2, r = w / 2 - 4;
    const range = 72;
    ctx.clearRect(0, 0, w, h);

    /* 背景与扫描圈 */
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(8, 13, 22, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(90, 215, 255, 0.32)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.clip();

    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, h); ctx.moveTo(0, cy); ctx.lineTo(w, cy); ctx.stroke();

    const cos = Math.cos(P.yaw), sin = Math.sin(P.yaw);
    const toRadar = (wx, wz) => {
      const dx = wx - P.pos.x;
      const dz = wz - P.pos.z;
      /* 旋转到玩家朝向为上方 */
      const rx = dx * cos - dz * sin;
      const ry = dx * sin + dz * cos;
      const s = (r - 6) / range;
      const px = rx * s, py = ry * s;
      const d = Math.hypot(px, py);
      if (d > r - 6) return { x: cx + (px / d) * (r - 6), y: cy + (py / d) * (r - 6), edge: true };
      return { x: cx + px, y: cy + py, edge: false };
    };

    // Nearby pickups only. Reserve the outer rim for objectives and players.
    const world = this.api.getWorld();
    world?.nearbyCoins(P.pos, range, coin => {
      if (coin.taken || Math.abs(coin.y - P.pos.y) > 10) return;
      const p = toRadar(coin.x, coin.z);
      if (p.edge) return;
      ctx.fillStyle = coin.value >= 5 ? '#fff2ae' : '#ffca56aa';
      ctx.fillRect(p.x - 1, p.y - 1, 2, 2);
    });
    ctx.strokeStyle = '#ff5268aa';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const {from, to} of world?.zips || []) {
      if (Math.abs(from.x - P.pos.x) > range || Math.abs(from.z - P.pos.z) > range) continue;
      const a = toRadar(from.x, from.z), b = toRadar(to.x, to.z);
      if (a.edge || b.edge) continue;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();

    /* 守卫红点 */
    const combat = this.api.getCombat();
    if (combat && combat.guards) {
      for (const g of combat.guards) {
        if (g.dead || g.state === 'down') continue;
        const p = toRadar(g.pos.x, g.pos.z);
        const hot = g.state === 'combat' || g.state === 'windup' || g.state === 'redFlash';
        ctx.fillStyle = hot ? '#ff3b30' : g.state === 'suspicious' ? '#ffb02e' : 'rgba(255,100,90,0.65)';
        ctx.beginPath(); ctx.arc(p.x, p.y, p.edge ? 2.5 : 3.4, 0, Math.PI * 2); ctx.fill();
      }
    }

    /* 联机跑者紫点 */
    for (const rp of net.players.values()) {
      if (rp.pos[1] < -100) continue;
      const p = toRadar(rp.pos[0], rp.pos[2]);
      ctx.fillStyle = '#c299ff';
      ctx.beginPath(); ctx.arc(p.x, p.y, 3.6, 0, Math.PI * 2); ctx.fill();
    }

    /* 3D 信标 */
    for (const pm of this.pingMarkers) {
      const p = toRadar(pm.x, pm.z);
      ctx.strokeStyle = '#5ad7ff';
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2); ctx.stroke();
    }

    /* 下一光门青点 */
    const gate = this.api.getNextGate();
    if (gate) {
      const p = toRadar(gate.x, gate.z);
      ctx.fillStyle = '#5ad7ff';
      ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fill();
    }

    /* 任务目标金点 */
    const mt = this.api.getMissionTarget();
    if (mt) {
      const p = toRadar(mt.x, mt.z);
      ctx.fillStyle = '#ffd75e';
      ctx.beginPath(); ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2); ctx.fill();
    }

    /* 玩家中心箭头 */
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx + 4.5, cy + 5);
    ctx.lineTo(cx, cy + 2.5);
    ctx.lineTo(cx - 4.5, cy + 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawVisualizer() {
    const ctx = this.vizCtx;
    const w = ctx.canvas.width, h = ctx.canvas.height;
    ctx.clearRect(0, 0, w, h);
    const active = music.getSpectrum(this._specBuf);
    const bars = 12;
    const bw = Math.floor(w / bars) - 1;
    for (let i = 0; i < bars; i++) {
      const v = active ? this._specBuf[i + 1] / 255 : 0.08;
      const bh = Math.max(2, Math.round(v * h));
      ctx.fillStyle = i < 4 ? '#5ad7ff' : i < 8 ? '#a8f0ff' : '#ff5544';
      ctx.fillRect(i * (bw + 1), h - bh, bw, bh);
    }
  }
}
