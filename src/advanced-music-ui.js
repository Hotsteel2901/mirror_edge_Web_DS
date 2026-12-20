import { audio as defaultAudio } from './audio.js';
import { music as defaultMusic } from './music.js';
import { settings as defaultSettings, saveSettings as defaultSaveSettings, haptic } from './util.js';

/* =========================================================================
   进阶音乐超显眼 UI 控制器（Advanced Music UI）
   -------------------------------------------------------------------------
   · 自注入镜之边缘玻璃拟态 / Runner Red (#ff2a3c) + Electric Cyan (#5ad7ff) 样式
   · 全面挂载并双向同步 5 大核心界面：
     1) 主菜单顶部英雄开关横幅（开屏即见，支持一键试听、切歌与缓冲反馈）
     2) 局内右上角高对比度常驻胶囊（含实时均衡条、曲名、快捷键 [H]；触屏自动映射至顶栏）
     3) 暂停界面高亮宽幅一键开关栏
     4) 高级设置中心「音乐与音效」精选卡片（保留原 #uset-advanced-music 复选框零破坏同步）
     5) 首次进入游戏非阻塞顶部浮窗提示（每会话一次，支持一键开启与 [H] 秒切）
   · 零冲突快捷键：KeyH (H)，紧邻 M（音乐开关）与 N（下一曲）
   ========================================================================= */

export const ADVANCED_MUSIC_HOTKEY = 'KeyH';
export const ADVANCED_MUSIC_HOTKEY_LABEL = 'H';

const STYLE_ID = 'amui-injected-styles';
let _mountedStyleInstances = 0;

function isEditableTarget(el) {
  if (!el || typeof el !== 'object') return false;
  if (el.isContentEditable) return true;
  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = String(el.type || 'text').toLowerCase();
    return !['checkbox', 'radio', 'range', 'button', 'submit', 'reset'].includes(type);
  }
  return false;
}

function resolveElement(target) {
  if (!target || typeof document === 'undefined') return null;
  if (typeof target === 'string') return document.querySelector(target);
  return target instanceof Element ? target : null;
}

function buildStyles() {
  return `
/* ==================== Advanced Music UI (Mirror's Edge Glass) ==================== */
:root {
  --amui-red: #ff2a3c;
  --amui-red-bright: #ff5564;
  --amui-cyan: #5ad7ff;
  --amui-cyan-bright: #98ecff;
  --amui-glass: rgba(11, 16, 26, 0.84);
  --amui-glass-strong: rgba(8, 12, 20, 0.92);
  --amui-white: #f6f9ff;
  --amui-dim: #a8b7c9;
  --amui-amber: #ffbe4d;
}

@keyframes amui-eq-a { 0%, 100% { transform: scaleY(0.24); } 50% { transform: scaleY(1); } }
@keyframes amui-eq-b { 0%, 100% { transform: scaleY(0.86); } 45% { transform: scaleY(0.22); } 80% { transform: scaleY(0.96); } }
@keyframes amui-eq-c { 0%, 100% { transform: scaleY(0.36); } 35% { transform: scaleY(0.98); } 70% { transform: scaleY(0.26); } }
@keyframes amui-eq-d { 0%, 100% { transform: scaleY(0.72); } 55% { transform: scaleY(0.20); } 88% { transform: scaleY(0.92); } }
@keyframes amui-beacon {
  0%, 100% { box-shadow: 0 0 0 0 rgba(255, 42, 60, 0.72), 0 0 12px rgba(255, 42, 60, 0.85); transform: scale(1); }
  60% { box-shadow: 0 0 0 9px rgba(255, 42, 60, 0), 0 0 16px rgba(255, 42, 60, 0.95); transform: scale(1.12); }
}
@keyframes amui-border-glow {
  0%, 100% {
    border-color: rgba(255, 42, 60, 0.68);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45), 0 0 22px rgba(255, 42, 60, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.14);
  }
  50% {
    border-color: rgba(255, 96, 110, 0.95);
    box-shadow: 0 12px 34px rgba(0, 0, 0, 0.5), 0 0 34px rgba(255, 42, 60, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.2);
  }
}
@keyframes amui-sheen {
  0% { transform: translateX(-140%) skewX(-24deg); opacity: 0; }
  12% { opacity: 0.45; }
  36% { transform: translateX(260%) skewX(-24deg); opacity: 0; }
  100% { transform: translateX(260%) skewX(-24deg); opacity: 0; }
}
@keyframes amui-spin {
  to { transform: rotate(360deg); }
}
@keyframes amui-slide-down {
  from { opacity: 0; transform: translate3d(16px, -6px, 0) scale(0.97); }
  to { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes amui-slide-down-center {
  from { opacity: 0; transform: translate(-50%, -12px) scale(0.97); }
  to { opacity: 1; transform: translate(-50%, 0) scale(1); }
}

/* 共享微组件：动态均衡器 / 脉冲信标 / 缓冲环 / 拨动开关 */
.amui-eq {
  display: inline-flex;
  align-items: flex-end;
  justify-content: center;
  gap: 2.5px;
  height: 16px;
  min-width: 18px;
}
.amui-eq i {
  display: block;
  width: 3px;
  height: 100%;
  border-radius: 2px;
  transform-origin: bottom center;
  transform: scaleY(0.26);
  background: linear-gradient(180deg, var(--amui-cyan-bright), var(--amui-cyan) 65%, var(--amui-red));
  transition: opacity 0.2s ease, transform 0.2s ease;
}
.amui-eq[data-anim="playing"] i:nth-child(1) { animation: amui-eq-a 0.62s ease-in-out infinite; }
.amui-eq[data-anim="playing"] i:nth-child(2) { animation: amui-eq-b 0.54s ease-in-out infinite; }
.amui-eq[data-anim="playing"] i:nth-child(3) { animation: amui-eq-c 0.70s ease-in-out infinite; }
.amui-eq[data-anim="playing"] i:nth-child(4) { animation: amui-eq-d 0.58s ease-in-out infinite; }
.amui-eq[data-anim="playing"] i:nth-child(5) { animation: amui-eq-a 0.66s ease-in-out infinite 0.14s; }
.amui-eq[data-anim="loading"] i {
  opacity: 0.55;
  animation: amui-eq-c 1.2s ease-in-out infinite;
}
.amui-eq[data-anim="idle"] i { opacity: 0.45; transform: scaleY(0.28); }

.amui-beacon {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--amui-red);
  flex-shrink: 0;
  animation: amui-beacon 1.65s ease-out infinite;
}
.amui-spinner {
  display: inline-block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid rgba(90, 215, 255, 0.25);
  border-top-color: var(--amui-cyan);
  border-right-color: var(--amui-red);
  animation: amui-spin 0.72s linear infinite;
  flex-shrink: 0;
}

.amui-kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 19px;
  padding: 0 5px;
  border-radius: 4px;
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: 0.5px;
  line-height: 1;
  color: #fff;
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 255, 255, 0.34);
  box-shadow: 0 1px 0 rgba(0, 0, 0, 0.4);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.amui-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 1px;
  white-space: nowrap;
  border: 1px solid transparent;
}
.amui-badge.recommend {
  color: #fff;
  background: linear-gradient(90deg, rgba(255, 42, 60, 0.94), rgba(255, 92, 68, 0.92));
  border-color: rgba(255, 190, 195, 0.45);
  box-shadow: 0 0 14px rgba(255, 42, 60, 0.48);
}
.amui-badge.live {
  color: #04131c;
  background: linear-gradient(90deg, #7be6ff, #5ad7ff);
  border-color: rgba(255, 255, 255, 0.65);
  box-shadow: 0 0 14px rgba(90, 215, 255, 0.5);
}
.amui-badge.loading {
  color: #fff7e0;
  background: rgba(90, 215, 255, 0.2);
  border-color: rgba(90, 215, 255, 0.62);
}
.amui-badge.muted {
  color: #d6e4f2;
  background: rgba(255, 255, 255, 0.1);
  border-color: rgba(255, 255, 255, 0.24);
}
.amui-badge.error {
  color: #ffe8c2;
  background: rgba(255, 160, 48, 0.22);
  border-color: rgba(255, 190, 77, 0.6);
}

/* 通用触感切换开关 */
.amui-switch-btn {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 7px 12px 7px 14px;
  border-radius: 999px;
  border: 1.5px solid rgba(255, 255, 255, 0.25);
  background: linear-gradient(135deg, rgba(255, 42, 60, 0.26), rgba(14, 20, 34, 0.88));
  color: #fff;
  cursor: pointer;
  pointer-events: auto;
  touch-action: manipulation;
  transition: transform 0.12s ease, border-color 0.2s ease, background 0.2s ease, box-shadow 0.2s ease;
  flex-shrink: 0;
}
.amui-switch-btn:hover {
  transform: translateY(-1px);
  border-color: rgba(255, 120, 130, 0.85);
  box-shadow: 0 6px 20px rgba(255, 42, 60, 0.34);
}
.amui-switch-btn:active { transform: scale(0.97); }
.amui-switch-btn.is-on {
  background: linear-gradient(135deg, rgba(90, 215, 255, 0.24), rgba(12, 24, 38, 0.92));
  border-color: rgba(90, 215, 255, 0.78);
  box-shadow: 0 0 20px rgba(90, 215, 255, 0.26);
}
.amui-switch-btn.is-on:hover {
  border-color: #a8f0ff;
  box-shadow: 0 6px 24px rgba(90, 215, 255, 0.42);
}
.amui-switch-label {
  font-size: 12.5px;
  font-weight: 800;
  letter-spacing: 1.2px;
  white-space: nowrap;
}
.amui-switch-track {
  position: relative;
  width: 48px;
  height: 26px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(255, 255, 255, 0.26);
  transition: background 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
  flex-shrink: 0;
}
.amui-switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: linear-gradient(180deg, #ffffff, #ffd6da);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45), 0 0 10px rgba(255, 42, 60, 0.45);
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), background 0.2s ease, box-shadow 0.2s ease;
}
.amui-switch-btn.is-on .amui-switch-track {
  background: linear-gradient(90deg, #ff2a3c, #5ad7ff);
  border-color: rgba(168, 240, 255, 0.85);
  box-shadow: 0 0 14px rgba(90, 215, 255, 0.5);
}
.amui-switch-btn.is-on .amui-switch-thumb {
  transform: translateX(22px);
  background: #ffffff;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4), 0 0 12px rgba(255, 255, 255, 0.9);
}

.amui-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.07);
  color: #eef6ff;
  font-size: 13px;
  cursor: pointer;
  pointer-events: auto;
  touch-action: manipulation;
  transition: background 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
}
.amui-icon-btn:hover {
  background: rgba(90, 215, 255, 0.22);
  border-color: var(--amui-cyan);
  color: #fff;
}
.amui-icon-btn:active { transform: scale(0.92); }
.amui-icon-btn.play-cta {
  width: auto;
  padding: 0 10px;
  gap: 4px;
  font-size: 11.5px;
  font-weight: 700;
  border-color: rgba(90, 215, 255, 0.55);
  background: rgba(90, 215, 255, 0.18);
  color: #d8f7ff;
}

/* ==================== 1. 主菜单顶部英雄开关横幅 ==================== */
.amui-menu-hero {
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 8px 0 6px;
  padding: 8px 13px 8px 14px;
  border-radius: 13px;
  background:
    radial-gradient(circle at 12% 50%, rgba(255, 42, 60, 0.24), transparent 54%),
    linear-gradient(120deg, rgba(24, 16, 26, 0.92), rgba(10, 16, 28, 0.92));
  border: 1.5px solid rgba(255, 42, 60, 0.72);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45), 0 0 24px rgba(255, 42, 60, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.14);
  cursor: pointer;
  pointer-events: auto;
  transition: border-color 0.25s ease, box-shadow 0.25s ease, background 0.25s ease;
  animation: amui-border-glow 2.8s ease-in-out infinite;
}
.amui-menu-hero::before {
  content: "";
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background: linear-gradient(180deg, #ff2a3c, #ff7a5c);
  box-shadow: 0 0 14px rgba(255, 42, 60, 0.85);
}
.amui-menu-hero::after {
  content: "";
  position: absolute;
  top: -20%;
  left: 0;
  width: 34%;
  height: 140%;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.16), transparent);
  pointer-events: none;
  animation: amui-sheen 4.4s ease-in-out infinite;
}
.amui-menu-hero.is-on {
  animation: none;
  background:
    radial-gradient(circle at 10% 50%, rgba(90, 215, 255, 0.22), transparent 52%),
    radial-gradient(circle at 88% 50%, rgba(255, 42, 60, 0.16), transparent 48%),
    linear-gradient(120deg, rgba(10, 22, 34, 0.94), rgba(12, 16, 28, 0.94));
  border-color: rgba(90, 215, 255, 0.74);
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.48), 0 0 26px rgba(90, 215, 255, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.16);
}
.amui-menu-hero.is-on::before {
  background: linear-gradient(180deg, #5ad7ff, #ff2a3c);
  box-shadow: 0 0 14px rgba(90, 215, 255, 0.85);
}
.amui-menu-hero.is-on::after {
  animation: none;
  opacity: 0;
}

.amui-hero-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  flex: 1;
}
.amui-hero-emblem {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 42, 60, 0.16);
  border: 1px solid rgba(255, 70, 88, 0.55);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.18), 0 0 16px rgba(255, 42, 60, 0.24);
  flex-shrink: 0;
  color: #fff;
  font-size: 18px;
}
.amui-menu-hero.is-on .amui-hero-emblem {
  background: rgba(90, 215, 255, 0.14);
  border-color: rgba(90, 215, 255, 0.58);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 0 18px rgba(90, 215, 255, 0.26);
}
.amui-hero-body {
  min-width: 0;
  flex: 1;
}
.amui-hero-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
}
.amui-hero-title {
  font-size: 14.5px;
  font-weight: 800;
  letter-spacing: 1.4px;
  color: #ffffff;
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.45);
}
.amui-hero-meta {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 1px;
  color: var(--amui-cyan-bright);
  padding: 1px 7px;
  border-radius: 6px;
  background: rgba(90, 215, 255, 0.14);
  border: 1px solid rgba(90, 215, 255, 0.34);
  font-variant-numeric: tabular-nums;
}
.amui-hero-sub {
  margin-top: 3px;
  font-size: 12px;
  color: #d4e2f0;
  letter-spacing: 0.4px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.amui-menu-hero.is-on .amui-hero-sub { color: #b7ecff; }
.amui-hero-right {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
}
.amui-transport {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.amui-hidden { display: none !important; }

/* ==================== 2. 局内右上角高对比度常驻胶囊 ==================== */
body.amui-has-hud-pill #net-label { top: 108px; }
body.amui-has-hud-pill #netfeed { top: 150px; }
#music-label.amui-adv-on {
  border-color: rgba(90, 215, 255, 0.56);
  box-shadow: 0 0 16px rgba(90, 215, 255, 0.2);
}

.amui-hud-pill {
  position: fixed;
  right: 26px;
  top: 60px;
  z-index: 15;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 7px 5px 10px;
  border-radius: 11px;
  background: linear-gradient(125deg, rgba(26, 12, 18, 0.9), rgba(10, 15, 25, 0.88));
  border: 1.5px solid rgba(255, 42, 60, 0.72);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.42), 0 0 16px rgba(255, 42, 60, 0.26);
  backdrop-filter: blur(10px);
  color: var(--amui-white);
  pointer-events: auto;
  transition: opacity 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease, transform 0.12s ease;
  max-width: min(330px, 44vw);
}
.amui-hud-pill.amui-in-menu {
  opacity: 0;
  pointer-events: none;
}
.amui-hud-pill:hover {
  transform: translateY(-1px);
  border-color: rgba(255, 110, 122, 0.96);
}
.amui-hud-pill.is-on {
  background: linear-gradient(125deg, rgba(10, 24, 36, 0.9), rgba(12, 16, 26, 0.9));
  border-color: rgba(90, 215, 255, 0.74);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.42), 0 0 18px rgba(90, 215, 255, 0.24);
}
.amui-hud-pill.is-on:hover {
  border-color: #a8f0ff;
}
.amui-hud-main {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  pointer-events: auto;
  min-width: 0;
  padding: 2px 2px;
  text-align: left;
}
.amui-hud-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.18;
}
.amui-hud-top {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 800;
  letter-spacing: 1px;
  white-space: nowrap;
}
.amui-hud-state {
  font-size: 10px;
  font-weight: 900;
  padding: 1px 6px;
  border-radius: 999px;
  letter-spacing: 0.8px;
  background: var(--amui-red);
  color: #fff;
}
.amui-hud-pill.is-on .amui-hud-state {
  background: var(--amui-cyan);
  color: #031520;
}
.amui-hud-track {
  font-size: 10.5px;
  color: #c7d6e6;
  max-width: 170px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: 1px;
}
.amui-hud-pill.is-on .amui-hud-track { color: #b7ecff; }
.amui-hud-next {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  font-size: 11px;
}

/* 触屏模式下桌面 HUD 胶囊让位于 #touch-quickbar 快捷按钮 */
body.touch-mode .amui-hud-pill { display: none !important; }
.qbtn.amui-qb-btn {
  border-color: rgba(255, 42, 60, 0.78);
  background: linear-gradient(135deg, rgba(255, 42, 60, 0.3), rgba(10, 14, 22, 0.86));
  color: #fff;
  box-shadow: 0 0 12px rgba(255, 42, 60, 0.34);
}
.qbtn.amui-qb-btn.is-on {
  border-color: rgba(90, 215, 255, 0.85);
  background: linear-gradient(135deg, rgba(90, 215, 255, 0.28), rgba(10, 18, 28, 0.88));
  color: #dff8ff;
  box-shadow: 0 0 14px rgba(90, 215, 255, 0.38);
}

/* ==================== 3. 暂停界面高亮一键切换栏 ==================== */
.amui-pause-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  max-width: 580px;
  margin: 14px auto 0;
  padding: 10px 14px;
  border-radius: 13px;
  text-align: left;
  background:
    radial-gradient(circle at 8% 50%, rgba(255, 42, 60, 0.22), transparent 55%),
    rgba(14, 20, 32, 0.88);
  border: 1.5px solid rgba(255, 42, 60, 0.7);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42), 0 0 20px rgba(255, 42, 60, 0.22);
  cursor: pointer;
  pointer-events: auto;
  transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
}
.amui-pause-bar.is-on {
  background:
    radial-gradient(circle at 8% 50%, rgba(90, 215, 255, 0.2), transparent 55%),
    rgba(10, 20, 32, 0.9);
  border-color: rgba(90, 215, 255, 0.72);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42), 0 0 22px rgba(90, 215, 255, 0.22);
}
.amui-pause-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}
.amui-pause-info {
  min-width: 0;
  flex: 1;
}
.amui-pause-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 13.5px;
  font-weight: 800;
  letter-spacing: 1px;
  color: #fff;
}
.amui-pause-sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: #c2d4e6;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.amui-pause-bar.is-on .amui-pause-sub { color: #b5ecff; }
.amui-pause-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

/* ==================== 4. 高级设置中心「音乐与音效」精选卡片升级 ==================== */
.settings-row.amui-settings-featured {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  margin: 4px 0 12px;
  padding: 12px 14px;
  border-radius: 13px;
  background:
    radial-gradient(circle at 10% 30%, rgba(255, 42, 60, 0.22), transparent 56%),
    linear-gradient(135deg, rgba(22, 16, 26, 0.92), rgba(10, 15, 26, 0.92));
  border: 1.5px solid rgba(255, 42, 60, 0.68);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36), 0 0 18px rgba(255, 42, 60, 0.18);
  transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
}
.settings-row.amui-settings-featured.is-on {
  background:
    radial-gradient(circle at 10% 30%, rgba(90, 215, 255, 0.2), transparent 56%),
    linear-gradient(135deg, rgba(10, 22, 34, 0.94), rgba(12, 16, 28, 0.94));
  border-color: rgba(90, 215, 255, 0.72);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36), 0 0 20px rgba(90, 215, 255, 0.2);
}
.amui-set-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.amui-set-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.settings-row.amui-settings-featured label[for="uset-advanced-music"] {
  font-size: 14.5px;
  font-weight: 800;
  color: #fff;
  letter-spacing: 1.2px;
  cursor: pointer;
}
.settings-row.amui-settings-featured input#uset-advanced-music[type="checkbox"] {
  appearance: none;
  -webkit-appearance: none;
  position: relative;
  width: 50px;
  height: 27px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  border: 1.5px solid rgba(255, 90, 106, 0.75);
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
}
.settings-row.amui-settings-featured input#uset-advanced-music[type="checkbox"]::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}
.settings-row.amui-settings-featured input#uset-advanced-music[type="checkbox"]:checked {
  background: linear-gradient(90deg, #ff2a3c, #5ad7ff);
  border-color: rgba(168, 240, 255, 0.9);
  box-shadow: 0 0 14px rgba(90, 215, 255, 0.48);
}
.settings-row.amui-settings-featured input#uset-advanced-music[type="checkbox"]:checked::after {
  transform: translateX(23px);
}
.amui-set-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.amui-set-desc {
  font-size: 11.5px;
  line-height: 1.45;
  color: #c2d4e6;
  flex: 1;
  min-width: 180px;
}
.settings-row.amui-settings-featured.is-on .amui-set-desc { color: #b5ecff; }

/* ==================== 5. 首次进局非阻塞聚光灯浮窗（桌面右上角配对 HUD 胶囊，零顶栏碰撞） ==================== */
.amui-spotlight {
  position: fixed;
  right: 26px;
  top: 152px;
  left: auto;
  transform: none;
  z-index: 38;
  display: none;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  width: min(334px, calc(100vw - 52px));
  padding: 10px 12px;
  border-radius: 13px;
  background:
    radial-gradient(circle at 12% 24%, rgba(255, 42, 60, 0.28), transparent 58%),
    rgba(9, 14, 24, 0.94);
  border: 1.5px solid rgba(255, 58, 76, 0.85);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.62), 0 0 26px rgba(255, 42, 60, 0.34);
  backdrop-filter: blur(12px);
  color: #fff;
  pointer-events: auto;
}
.amui-spotlight.show {
  display: flex;
  animation: amui-slide-down 0.32s cubic-bezier(0.22, 1, 0.36, 1) forwards;
}
.amui-spot-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.amui-spot-copy {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  font-size: 12.5px;
  letter-spacing: 0.5px;
  line-height: 1.25;
}
.amui-spot-copy strong {
  color: #fff;
  font-weight: 800;
  white-space: nowrap;
}
.amui-spot-sub {
  font-size: 11.5px;
  color: #cddce9;
  line-height: 1.3;
}
.amui-spot-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.amui-spot-cta {
  position: relative;
  overflow: hidden;
  border: none;
  border-radius: 999px;
  padding: 7px 14px;
  background: linear-gradient(135deg, #ff3a4c, #ff1f33);
  color: #fff;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 1px;
  white-space: nowrap;
  cursor: pointer;
  pointer-events: auto;
  touch-action: manipulation;
  box-shadow: 0 4px 16px rgba(255, 31, 51, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.35);
  transition: transform 0.12s ease, box-shadow 0.14s ease;
}
.amui-spot-cta:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 22px rgba(255, 42, 60, 0.66);
}
.amui-spot-cta:active { transform: scale(0.96); }
.amui-spot-hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: #a9e9ff;
  white-space: nowrap;
}
.amui-spot-close {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.08);
  color: #d6e2ef;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  pointer-events: auto;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.14s ease, color 0.14s ease;
}
.amui-spot-close:hover {
  background: rgba(255, 42, 60, 0.3);
  color: #fff;
}

/* ==================== 响应式 & 移动端触控优化 ==================== */
@media (max-width: 720px) {
  .amui-menu-hero {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 11px 13px;
  }
  .amui-hero-right {
    justify-content: space-between;
  }
  .amui-hero-sub {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .amui-pause-bar {
    flex-direction: column;
    align-items: stretch;
    gap: 9px;
  }
  .amui-pause-right {
    justify-content: space-between;
  }
  .amui-spotlight {
    left: 50%;
    right: auto;
    top: 96px;
    transform: translateX(-50%);
    width: min(350px, calc(100vw - 24px));
    padding: 9px 11px;
    gap: 7px;
  }
  .amui-spotlight.show {
    animation-name: amui-slide-down-center;
  }
  body.touch-mode .amui-spotlight {
    left: 50%;
    right: auto;
    top: calc(max(10px, env(safe-area-inset-top, 0px)) + 98px);
    transform: translateX(-50%);
  }
  body.touch-mode .amui-spotlight.show {
    animation-name: amui-slide-down-center;
  }
  body.touch-mode .amui-spot-hint { display: none; }
}

body.touch-mode .amui-spotlight {
  left: 50%;
  right: auto;
  top: calc(max(10px, env(safe-area-inset-top, 0px)) + 98px);
  transform: translateX(-50%);
}
body.touch-mode .amui-spotlight.show {
  animation-name: amui-slide-down-center;
}
body.touch-mode .amui-spot-hint { display: none; }

@media (pointer: coarse) {
  .amui-switch-btn { min-height: 44px; padding: 8px 14px; }
  .amui-icon-btn { min-width: 38px; min-height: 38px; }
  .amui-spot-cta { min-height: 38px; padding: 8px 16px; }
  .amui-spot-close { min-width: 36px; min-height: 36px; }
}

@media (max-height: 500px) {
  .amui-menu-hero { margin: 8px 0 4px; padding: 8px 12px; gap: 8px; }
  .amui-hero-emblem { width: 32px; height: 32px; font-size: 15px; }
  .amui-hero-title { font-size: 13px; }
  .amui-hero-sub { font-size: 11px; }
  .amui-spotlight { top: 56px; padding: 6px 10px; }
}

@media (prefers-reduced-motion: reduce) {
  .amui-menu-hero,
  .amui-menu-hero::after,
  .amui-beacon,
  .amui-eq i,
  .amui-spotlight.show {
    animation: none !important;
  }
}
`;
}

function createEqBars(count = 4) {
  let html = '';
  for (let i = 0; i < count; i++) html += '<i></i>';
  return `<span class="amui-eq" data-anim="idle" aria-hidden="true">${html}</span>`;
}

export class AdvancedMusicUI {
  constructor(opts = {}) {
    this.opts = opts;
    this.music = opts.music || defaultMusic;
    this.audio = opts.audio || defaultAudio;
    this.settings = opts.settings || defaultSettings;
    this.saveSettings = opts.saveSettings || defaultSaveSettings;
    this.hotkey = opts.hotkey || ADVANCED_MUSIC_HOTKEY;
    this.hotkeyLabel = opts.hotkeyLabel || ADVANCED_MUSIC_HOTKEY_LABEL;
    this.spotlightDurationMs = opts.spotlightDurationMs !== undefined ? opts.spotlightDurationMs : 14000;

    this._initialized = false;
    this._destroyed = false;
    this._spotlightDismissed = false;
    this._spotlightShownThisSession = false;
    this._spotlightTimer = null;
    this._cleanups = [];
    this._unsubMusic = null;
    this._unsubError = null;
    this._els = {};
  }

  _isPlaying() {
    if (typeof this.opts.isPlaying === 'function') {
      try { return !!this.opts.isPlaying(); } catch (e) { /* fallback */ }
    }
    if (typeof document === 'undefined') return false;
    const menu = document.getElementById('menu');
    return menu ? menu.classList.contains('hidden') : false;
  }

  _toast(message, duration = 2600) {
    if (!message) return;
    if (typeof this.opts.showToast === 'function') {
      try { this.opts.showToast(message, duration); } catch (e) { /* ignore */ }
    }
  }

  _getSettingsCheckbox() {
    if (typeof document === 'undefined') return null;
    return document.getElementById('uset-advanced-music');
  }

  _on(el, event, handler, options) {
    if (!el) return;
    el.addEventListener(event, handler, options);
    this._cleanups.push(() => el.removeEventListener(event, handler, options));
  }

  _injectStyles() {
    if (typeof document === 'undefined') return;
    _mountedStyleInstances++;
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = buildStyles();
      document.head.appendChild(style);
    }
  }

  _playFeedbackChime(enabled) {
    try {
      const ctx = this.audio?.ensure?.() || this.audio?.ctx;
      if (!ctx || typeof this.audio?.tone !== 'function') return;
      if (enabled) {
        this.audio.tone({ f0: 440, type: 'sine', dur: 0.16, gain: 0.04 });
        this.audio.tone({ f0: 659.25, type: 'sine', dur: 0.30, gain: 0.045, when: ctx.currentTime + 0.11 });
      } else if (typeof this.audio.uiClick === 'function') {
        this.audio.uiClick();
      } else {
        this.audio.tone({ f0: 520, f1: 380, type: 'triangle', dur: 0.09, gain: 0.035 });
      }
      haptic(enabled ? [10, 18, 12] : 8);
    } catch (e) { /* ignore audio errors */ }
  }

  init() {
    if (this._initialized || this._destroyed || typeof document === 'undefined') return this;
    this._initialized = true;
    this._injectStyles();

    this._mountMenuHero();
    this._mountHudPill();
    this._mountTouchQuickButton();
    this._mountPauseBar();
    this._upgradeSettingsCard();
    this._mountSpotlight();

    if (typeof this.music.addChangeListener === 'function') {
      this._unsubMusic = this.music.addChangeListener(() => this.sync());
    }
    if (typeof this.music.addErrorListener === 'function') {
      this._unsubError = this.music.addErrorListener(() => this.sync());
    }

    this.sync();
    return this;
  }

  /* ------------------------------------------------ Surface A: 主菜单英雄横幅 */
  _mountMenuHero() {
    const explicitAnchor = resolveElement(this.opts.menuAnchor) || document.getElementById('adv-music-menu-anchor');
    const menuCard = document.querySelector('#menu .card');
    if (!explicitAnchor && !menuCard) return;

    const el = document.createElement('div');
    el.id = 'amui-menu-hero';
    el.className = 'amui-menu-hero';
    el.innerHTML = `
      <div class="amui-hero-left">
        <div class="amui-hero-emblem">
          <span class="amui-beacon" data-role="beacon"></span>
          ${createEqBars(5)}
          <span class="amui-spinner amui-hidden" data-role="spinner"></span>
        </div>
        <div class="amui-hero-body">
          <div class="amui-hero-title-row">
            <span class="amui-hero-title">进阶音乐</span>
            <span class="amui-badge recommend" data-role="badge">8 TRACKS</span>
            <span class="amui-hero-meta amui-hidden" data-role="meta">WAV · 1/8</span>
          </div>
          <div class="amui-hero-sub" data-role="sub">升级为 8 首高音质实录跑酷原声 · 点击立即试听 · 快捷键 [${this.hotkeyLabel}]</div>
        </div>
      </div>
      <div class="amui-hero-right">
        <div class="amui-transport amui-hidden" data-role="transport">
          <button type="button" class="amui-icon-btn" data-act="prev" title="上一曲" aria-label="上一曲"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="currentColor"><path d="M3 3H5V17H3ZM17 3V17L6 10Z"/></svg></button>
          <button type="button" class="amui-icon-btn play-cta amui-hidden" data-act="preview" title="立即试听">▶ 试听</button>
          <button type="button" class="amui-icon-btn" data-act="next" title="下一曲" aria-label="下一曲"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="currentColor"><path d="M15 3H17V17H15ZM3 3V17L14 10Z"/></svg></button>
        </div>
        <button type="button" class="amui-switch-btn" data-role="switch" role="switch" aria-checked="false" aria-label="切换进阶音乐">
          <span class="amui-switch-label" data-role="switch-label">开启进阶</span>
          <span class="amui-switch-track"><span class="amui-switch-thumb"></span></span>
          <kbd class="amui-kbd">${this.hotkeyLabel}</kbd>
        </button>
      </div>
    `;

    if (explicitAnchor) {
      explicitAnchor.appendChild(el);
    } else {
      const subtitle = menuCard.querySelector('.subtitle');
      const divider = menuCard.querySelector('.divider');
      if (subtitle && subtitle.parentNode === menuCard) {
        subtitle.insertAdjacentElement('afterend', el);
      } else if (divider && divider.parentNode === menuCard) {
        divider.insertAdjacentElement('beforebegin', el);
      } else {
        menuCard.prepend(el);
      }
    }

    const prevBtn = el.querySelector('[data-act="prev"]');
    const nextBtn = el.querySelector('[data-act="next"]');
    const previewBtn = el.querySelector('[data-act="preview"]');
    const switchBtn = el.querySelector('[data-role="switch"]');

    this._on(prevBtn, 'click', (e) => {
      e.stopPropagation();
      this._stepTrack(-1);
    });
    this._on(nextBtn, 'click', (e) => {
      e.stopPropagation();
      this._stepTrack(1);
    });
    this._on(previewBtn, 'click', (e) => {
      e.stopPropagation();
      if (this.music.on) {
        this.music.stop();
        this.settings.musicOn = false;
        this.saveSettings?.();
        this.sync();
      } else this._startPreview();
    });
    this._on(switchBtn, 'click', (e) => {
      e.stopPropagation();
      this.toggle('menu-hero');
    });
    this._on(el, 'click', (e) => {
      if (e.target.closest('button')) return;
      this.toggle('menu-hero');
    });

    this._els.menuHero = {
      root: el,
      beacon: el.querySelector('[data-role="beacon"]'),
      eq: el.querySelector('.amui-eq'),
      spinner: el.querySelector('[data-role="spinner"]'),
      badge: el.querySelector('[data-role="badge"]'),
      meta: el.querySelector('[data-role="meta"]'),
      sub: el.querySelector('[data-role="sub"]'),
      transport: el.querySelector('[data-role="transport"]'),
      previewBtn,
      switchBtn,
      switchLabel: el.querySelector('[data-role="switch-label"]'),
    };
  }

  /* ------------------------------------------------ Surface B: 局内常驻 HUD 胶囊 */
  _mountHudPill() {
    const explicitAnchor = resolveElement(this.opts.hudAnchor) || document.getElementById('adv-music-hud-anchor');
    const musicLabel = document.getElementById('music-label');
    if (!explicitAnchor && !musicLabel && !document.body) return;

    const el = document.createElement('div');
    el.id = 'amui-hud-pill';
    el.className = 'amui-hud-pill';
    el.title = `点击切换进阶音乐（快捷键 ${this.hotkeyLabel}）`;
    el.innerHTML = `
      <button type="button" class="amui-hud-main" data-role="toggle" role="switch" aria-checked="false" aria-label="切换进阶音乐">
        <span class="amui-beacon" data-role="beacon"></span>
        ${createEqBars(4)}
        <span class="amui-spinner amui-hidden" data-role="spinner"></span>
        <span class="amui-hud-text">
          <span class="amui-hud-top">
            <span>进阶音乐</span>
            <span class="amui-hud-state" data-role="state">OFF</span>
            <kbd class="amui-kbd">${this.hotkeyLabel}</kbd>
          </span>
          <span class="amui-hud-track" data-role="track">8首实录原声 · 按 ${this.hotkeyLabel} 开启</span>
        </span>
      </button>
      <button type="button" class="amui-icon-btn amui-hud-next amui-hidden" data-act="next" title="下一首进阶原声" aria-label="下一曲">⏭</button>
    `;

    if (explicitAnchor) {
      explicitAnchor.appendChild(el);
    } else {
      document.body.appendChild(el);
      document.body.classList.add('amui-has-hud-pill');
    }

    const mainBtn = el.querySelector('[data-role="toggle"]');
    const nextBtn = el.querySelector('[data-act="next"]');

    this._on(mainBtn, 'click', (e) => {
      e.stopPropagation();
      this.toggle('hud-pill');
    });
    this._on(nextBtn, 'click', (e) => {
      e.stopPropagation();
      this._stepTrack(1);
    });

    this._els.hudPill = {
      root: el,
      musicLabel,
      mainBtn,
      beacon: el.querySelector('[data-role="beacon"]'),
      eq: el.querySelector('.amui-eq'),
      spinner: el.querySelector('[data-role="spinner"]'),
      state: el.querySelector('[data-role="state"]'),
      track: el.querySelector('[data-role="track"]'),
      nextBtn,
      managedBodyClass: !explicitAnchor,
    };
  }

  /* ------------------------------------------------ 移动端触屏顶栏快捷按钮 */
  _mountTouchQuickButton() {
    const quickbar = document.getElementById('touch-quickbar');
    if (!quickbar) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-qb-adv-music';
    btn.className = 'qbtn amui-qb-btn';
    btn.setAttribute('aria-label', '切换进阶音乐');
    btn.innerHTML = '<span class="amui-beacon" data-role="beacon"></span><span data-role="label">♪ 进阶</span>';
    quickbar.prepend(btn);

    this._on(btn, 'click', (e) => {
      e.stopPropagation();
      this.toggle('touch-quickbar');
    });

    this._els.touchQuickBtn = {
      root: btn,
      beacon: btn.querySelector('[data-role="beacon"]'),
      label: btn.querySelector('[data-role="label"]'),
    };
  }

  /* ------------------------------------------------ Surface C: 暂停界面高亮切换栏 */
  _mountPauseBar() {
    const explicitAnchor = resolveElement(this.opts.pauseAnchor) || document.getElementById('adv-music-pause-anchor');
    const pauseCard = document.querySelector('#pause .card');
    if (!explicitAnchor && !pauseCard) return;

    const el = document.createElement('div');
    el.id = 'amui-pause-bar';
    el.className = 'amui-pause-bar';
    el.innerHTML = `
      <div class="amui-pause-left">
        <span class="amui-beacon" data-role="beacon"></span>
        ${createEqBars(4)}
        <span class="amui-spinner amui-hidden" data-role="spinner"></span>
        <div class="amui-pause-info">
          <div class="amui-pause-title">
            <span>进阶音乐 · 原声母带</span>
            <span class="amui-badge recommend" data-role="badge">推荐开启</span>
          </div>
          <div class="amui-pause-sub" data-role="sub">8 首高音质实录跑酷原声 · 点击一键切换</div>
        </div>
      </div>
      <div class="amui-pause-right">
        <div class="amui-transport amui-hidden" data-role="transport">
          <button type="button" class="amui-icon-btn" data-act="prev" title="上一曲" aria-label="上一曲">⏮</button>
          <button type="button" class="amui-icon-btn" data-act="next" title="下一曲" aria-label="下一曲">⏭</button>
        </div>
        <button type="button" class="amui-switch-btn" data-role="switch" role="switch" aria-checked="false" aria-label="切换进阶音乐">
          <span class="amui-switch-label" data-role="switch-label">一键开启</span>
          <span class="amui-switch-track"><span class="amui-switch-thumb"></span></span>
          <kbd class="amui-kbd">${this.hotkeyLabel}</kbd>
        </button>
      </div>
    `;

    if (explicitAnchor) {
      explicitAnchor.appendChild(el);
    } else {
      const pauseQuick = pauseCard.querySelector('.pause-quick');
      if (pauseQuick && pauseQuick.parentNode === pauseCard) {
        pauseQuick.insertAdjacentElement('beforebegin', el);
      } else {
        pauseCard.appendChild(el);
      }
    }

    const prevBtn = el.querySelector('[data-act="prev"]');
    const nextBtn = el.querySelector('[data-act="next"]');
    const switchBtn = el.querySelector('[data-role="switch"]');

    this._on(prevBtn, 'click', (e) => {
      e.stopPropagation();
      this._stepTrack(-1);
    });
    this._on(nextBtn, 'click', (e) => {
      e.stopPropagation();
      this._stepTrack(1);
    });
    this._on(switchBtn, 'click', (e) => {
      e.stopPropagation();
      this.toggle('pause-screen');
    });
    this._on(el, 'click', (e) => {
      if (e.target.closest('button')) return;
      this.toggle('pause-screen');
    });

    this._els.pauseBar = {
      root: el,
      beacon: el.querySelector('[data-role="beacon"]'),
      eq: el.querySelector('.amui-eq'),
      spinner: el.querySelector('[data-role="spinner"]'),
      badge: el.querySelector('[data-role="badge"]'),
      sub: el.querySelector('[data-role="sub"]'),
      transport: el.querySelector('[data-role="transport"]'),
      switchBtn,
      switchLabel: el.querySelector('[data-role="switch-label"]'),
    };
  }

  /* ------------------------------------------------ Surface D: 设置「音乐与音效」卡片升级 */
  _upgradeSettingsCard() {
    const checkbox = this._getSettingsCheckbox();
    if (!checkbox) return;
    const row = checkbox.closest('.settings-row');
    if (!row) return;

    const label = row.querySelector('label[for="uset-advanced-music"]') || row.querySelector('label');
    const origLabelText = label ? label.textContent : '进阶音乐';
    row.classList.add('amui-settings-featured');

    const topWrap = document.createElement('div');
    topWrap.className = 'amui-set-top';

    const head = document.createElement('div');
    head.className = 'amui-set-head';

    const beacon = document.createElement('span');
    beacon.className = 'amui-beacon';
    const eqWrap = document.createElement('span');
    eqWrap.innerHTML = createEqBars(4);
    const eq = eqWrap.firstElementChild;
    const spinner = document.createElement('span');
    spinner.className = 'amui-spinner amui-hidden';

    const badge = document.createElement('span');
    badge.className = 'amui-badge recommend';
    badge.textContent = '推荐开启 · 8首母带原声';

    const kbd = document.createElement('kbd');
    kbd.className = 'amui-kbd';
    kbd.textContent = this.hotkeyLabel;

    head.appendChild(beacon);
    head.appendChild(eq);
    head.appendChild(spinner);
    if (label) {
      label.textContent = '进阶音乐';
      head.appendChild(label);
    }
    head.appendChild(badge);
    head.appendChild(kbd);

    topWrap.appendChild(head);
    topWrap.appendChild(checkbox);

    const bottomWrap = document.createElement('div');
    bottomWrap.className = 'amui-set-bottom';

    const desc = document.createElement('div');
    desc.className = 'amui-set-desc';
    desc.textContent = `切换为 Advanced_Audio 8 首实录原声（WAV/MP3），局内可随时按 [${this.hotkeyLabel}] 热切换。`;

    const transport = document.createElement('div');
    transport.className = 'amui-transport amui-hidden';
    transport.innerHTML = `
      <button type="button" class="amui-icon-btn" data-act="prev" title="上一曲" aria-label="上一曲">⏮</button>
      <button type="button" class="amui-icon-btn play-cta amui-hidden" data-act="preview" title="试听">▶ 试听</button>
      <button type="button" class="amui-icon-btn" data-act="next" title="下一曲" aria-label="下一曲">⏭</button>
    `;
    bottomWrap.appendChild(desc);
    bottomWrap.appendChild(transport);

    row.appendChild(topWrap);
    row.appendChild(bottomWrap);

    const prevBtn = transport.querySelector('[data-act="prev"]');
    const nextBtn = transport.querySelector('[data-act="next"]');
    const previewBtn = transport.querySelector('[data-act="preview"]');

    this._on(prevBtn, 'click', () => this._stepTrack(-1));
    this._on(nextBtn, 'click', () => this._stepTrack(1));
    this._on(previewBtn, 'click', () => this._startPreview());
    this._on(checkbox, 'change', () => {
      const checked = !!checkbox.checked;
      this.setEnabled(checked, { source: 'settings-checkbox', fromCheckbox: true });
    });

    this._els.settingsCard = {
      row,
      label,
      origLabelText,
      checkbox,
      topWrap,
      bottomWrap,
      beacon,
      eq,
      spinner,
      badge,
      desc,
      transport,
      previewBtn,
    };
  }

  /* ------------------------------------------------ Surface E: 首次进局非阻塞聚光灯 */
  _mountSpotlight() {
    if (!document.body) return;
    const el = document.createElement('div');
    el.id = 'amui-spotlight';
    el.className = 'amui-spotlight';
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', '进阶音乐推荐提示');
    el.innerHTML = `
      <div class="amui-spot-top">
        <div class="amui-spot-copy">
          <span class="amui-beacon"></span>
          <strong>推荐开启进阶音乐</strong>
        </div>
        <button type="button" class="amui-spot-close" data-act="close" title="关闭提示" aria-label="关闭提示">×</button>
      </div>
      <div class="amui-spot-sub" data-role="sub">8 首高规格实录母带原声 · 随时一键切换</div>
      <div class="amui-spot-actions">
        <button type="button" class="amui-spot-cta" data-act="enable">开启进阶音乐</button>
        <span class="amui-spot-hint">按 <kbd class="amui-kbd">${this.hotkeyLabel}</kbd> 秒切</span>
      </div>
    `;
    document.body.appendChild(el);

    const enableBtn = el.querySelector('[data-act="enable"]');
    const closeBtn = el.querySelector('[data-act="close"]');

    this._on(enableBtn, 'click', (e) => {
      e.stopPropagation();
      this.setEnabled(true, { source: 'spotlight' });
    });
    this._on(closeBtn, 'click', (e) => {
      e.stopPropagation();
      this.dismissSpotlight(true);
    });

    this._els.spotlight = { root: el, sub: el.querySelector('[data-role="sub"]') };
  }

  /* ------------------------------------------------ 核心控制与同步逻辑 */
  isEnabled() {
    if (typeof this.music.isAdvanced === 'function') return this.music.isAdvanced();
    return this.settings.advancedMusic === true;
  }

  _startPreview() {
    try {
      this.audio?.ensure?.();
      this.audio?.resume?.();
    } catch (e) { /* ignore */ }
    this.settings.musicOn = true;
    this.saveSettings?.();
    if (typeof this.music.setVolume === 'function' && this.settings.musicVolume !== undefined) {
      this.music.setVolume(this.settings.musicVolume);
    }
    this.music.start(!this._isPlaying());
    this.sync();
  }

  _stepTrack(delta) {
    try {
      this.audio?.ensure?.();
      this.audio?.resume?.();
    } catch (e) { /* ignore */ }
    this.settings.musicOn = true;
    this.saveSettings?.();
    if (typeof this.music.setVolume === 'function' && this.settings.musicVolume !== undefined) {
      this.music.setVolume(this.settings.musicVolume);
    }
    const menuMode = !this._isPlaying();
    if (delta < 0 && typeof this.music.prev === 'function') {
      this.music.prev(menuMode);
    } else if (typeof this.music.next === 'function') {
      this.music.next(menuMode);
    }
    this.sync();
  }

  setEnabled(enabled, opts = {}) {
    const next = !!enabled;
    const { source = 'ui', fromCheckbox = false, silent = false } = opts || {};
    const prevSetting = this.settings.advancedMusic === true;
    const prevEngine = this.isEnabled();
    const changed = prevSetting !== next || prevEngine !== next;

    try {
      this.audio?.ensure?.();
      this.audio?.resume?.();
    } catch (e) { /* ignore */ }

    this.settings.advancedMusic = next;
    if (next) {
      this.settings.musicOn = true;
    }
    this.saveSettings?.();

    const chk = this._getSettingsCheckbox();
    if (chk && !fromCheckbox && chk.checked !== next) {
      chk.checked = next;
    }

    if (typeof this.music.setVolume === 'function' && this.settings.musicVolume !== undefined) {
      this.music.setVolume(this.settings.musicVolume);
    }

    const menuMode = !this._isPlaying();
    if (next) {
      if (this.music.isAdvanced?.() !== true) {
        this.music.setAdvanced(true, { autoplay: true, menuMode });
      } else if (!this.music.on) {
        this.music.start(menuMode);
      }
      this.dismissSpotlight(true);
    } else if (this.music.isAdvanced?.() !== false) {
      this.music.setAdvanced(false, { menuMode });
    }

    if (changed && !silent && !fromCheckbox) {
      this._playFeedbackChime(next);
      const info = typeof this.music.getCurrentTrackInfo === 'function' ? this.music.getCurrentTrackInfo() : null;
      if (next) {
        const trackPart = info?.name ? ` · ${info.name}` : '';
        const statusPart = info?.status === 'loading' ? '（缓冲中…）' : '';
        this._toast(`♫ 已开启进阶音乐${trackPart}${statusPart}`, 2800);
      } else {
        this._toast('♪ 已切回动态分层原声（12首）', 2200);
      }
    }

    if (typeof this.opts.onToggle === 'function') {
      try { this.opts.onToggle(next, source); } catch (e) { /* ignore */ }
    }

    this.sync();
    return next;
  }

  toggle(source = 'ui') {
    return this.setEnabled(!this.isEnabled(), { source });
  }

  onEnterGame() {
    this.sync();
    if (!this.isEnabled() && !this._spotlightDismissed && !this._spotlightShownThisSession) {
      this._showSpotlight();
    } else {
      this._hideSpotlight(false);
    }
  }

  onReturnToMenu() {
    this._hideSpotlight(false);
    this.sync();
  }

  _showSpotlight() {
    const spot = this._els.spotlight?.root;
    if (!spot) return;
    this._spotlightShownThisSession = true;
    spot.classList.add('show');
    if (this._spotlightTimer) clearTimeout(this._spotlightTimer);
    if (this.spotlightDurationMs > 0) {
      this._spotlightTimer = setTimeout(() => this._hideSpotlight(false), this.spotlightDurationMs);
    }
  }

  _hideSpotlight(markDismissed) {
    if (markDismissed) this._spotlightDismissed = true;
    if (this._spotlightTimer) {
      clearTimeout(this._spotlightTimer);
      this._spotlightTimer = null;
    }
    const spot = this._els.spotlight?.root;
    if (spot) spot.classList.remove('show');
  }

  dismissSpotlight(permanentForSession = true) {
    this._hideSpotlight(permanentForSession);
  }

  handleKeyDown(e) {
    if (!e || e.defaultPrevented || e.repeat) return false;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (isEditableTarget(e.target)) return false;
    if (e.code !== this.hotkey) return false;
    e.preventDefault();
    this.toggle('hotkey');
    return true;
  }

  sync() {
    if (this._destroyed) return;
    const adv = this.isEnabled();
    const info = typeof this.music.getCurrentTrackInfo === 'function'
      ? this.music.getCurrentTrackInfo()
      : {
          name: '',
          format: null,
          index: this.music.activeIndex,
          displayIndex: Math.max(0, this.music.activeIndex),
          total: this.music.activeCatalog?.length || 8,
          on: !!this.music.on,
          status: this.music.on ? 'playing' : 'idle',
          error: null,
        };
    const isOn = !!info.on;
    const status = info.status || (isOn ? 'playing' : 'idle');
    const advTotal = info.advancedTotal || 8;
    const total = info.total || advTotal;
    const trackNo = info.displayIndex >= 0 ? info.displayIndex + 1 : 1;
    const trackName = info.name || '原声母带曲库';
    const formatTag = info.format ? `${info.format} · ${trackNo}/${total}` : `${trackNo}/${total}`;
    const isLoading = adv && status === 'loading';
    const isPlayingNow = adv && isOn && status === 'playing';
    const isError = adv && status === 'error';

    // 同步原生设置复选框
    const chk = this._getSettingsCheckbox();
    if (chk && chk.checked !== adv) chk.checked = adv;

    // 同步各个状态指示灯（beacon / eq / spinner）的辅助函数
    const syncIndicators = (refs) => {
      if (!refs) return;
      if (refs.beacon) refs.beacon.classList.toggle('amui-hidden', adv);
      if (refs.spinner) refs.spinner.classList.toggle('amui-hidden', !isLoading);
      if (refs.eq) {
        refs.eq.classList.toggle('amui-hidden', !adv || isLoading);
        refs.eq.dataset.anim = isPlayingNow ? 'playing' : isLoading ? 'loading' : 'idle';
      }
    };

    // 状态徽章文本与样式（OFF 时固定展示进阶原声曲库数量 advTotal）
    let badgeText = `${advTotal} TRACKS`;
    let badgeKind = 'recommend';
    if (adv) {
      if (isLoading) {
        badgeText = '缓冲中 · 母带加载';
        badgeKind = 'loading';
      } else if (isError) {
        badgeText = '点击重试播放';
        badgeKind = 'error';
      } else if (isPlayingNow) {
        badgeText = `LIVE · 播放中`;
        badgeKind = 'live';
      } else {
        badgeText = '已启用 · 待播';
        badgeKind = 'muted';
      }
    }

    /* 1. 主菜单英雄横幅 */
    const hero = this._els.menuHero;
    if (hero) {
      hero.root.classList.toggle('is-on', adv);
      syncIndicators(hero);
      hero.badge.textContent = badgeText;
      hero.badge.className = `amui-badge ${badgeKind}`;
      hero.meta.classList.toggle('amui-hidden', !adv);
      if (adv) hero.meta.textContent = formatTag;

      if (!adv) {
        hero.sub.textContent = `${advTotal} 首原声曲目 · 开启试听`;
      } else if (isError) {
        hero.sub.textContent = info.error || '点击「试听」或曲目即可开启声音';
      } else if (isLoading) {
        hero.sub.textContent = `♪ ${trackName} — 正在加载母带音轨，请稍候…`;
      } else if (isPlayingNow) {
        hero.sub.textContent = `♪ 正在播放：${trackName}`;
      } else {
        hero.sub.textContent = `♪ ${trackName} · 点击「▶ 试听」或进入游戏自动播放`;
      }

      hero.transport.classList.toggle('amui-hidden', !adv);
      hero.previewBtn.classList.toggle('amui-hidden', !adv);
      hero.previewBtn.textContent = isOn ? '■ 停止' : '▶ 试听';
      hero.previewBtn.title = isOn ? '停止播放' : '立即试听';
      hero.previewBtn.setAttribute('aria-label', hero.previewBtn.title);
      hero.switchBtn.classList.toggle('is-on', adv);
      hero.switchBtn.setAttribute('aria-checked', String(adv));
      hero.switchLabel.textContent = adv ? '已开启' : '开启试听';
    }

    /* 2. 局内常驻 HUD 胶囊 */
    const hud = this._els.hudPill;
    if (hud) {
      hud.root.classList.toggle('is-on', adv);
      hud.root.classList.toggle('amui-in-menu', !this._isPlaying());
      if (hud.musicLabel) hud.musicLabel.classList.toggle('amui-adv-on', adv);
      hud.mainBtn.setAttribute('aria-checked', String(adv));
      syncIndicators(hud);
      hud.state.textContent = adv ? (isLoading ? '缓冲' : 'ON') : 'OFF';
      if (!adv) {
        hud.track.textContent = `${advTotal} TRACKS`;
      } else if (isError) {
        hud.track.textContent = info.error || '点击重试播放';
      } else if (isLoading) {
        hud.track.textContent = `缓冲中 · ${trackName}`;
      } else if (isPlayingNow) {
        hud.track.textContent = `${trackName} (${trackNo}/${total})`;
      } else {
        hud.track.textContent = `已静音 [M] · ${trackName}`;
      }
      hud.nextBtn.classList.toggle('amui-hidden', !adv);
    }

    /* 2b. 移动端触屏顶栏按钮 */
    const qb = this._els.touchQuickBtn;
    if (qb) {
      qb.root.classList.toggle('is-on', adv);
      qb.root.classList.toggle('active', adv);
      qb.beacon.classList.toggle('amui-hidden', adv);
      qb.label.textContent = adv ? (isLoading ? '♪ 缓冲' : '♪ 原声ON') : '♪ 进阶';
    }

    /* 3. 暂停界面高亮切换栏 */
    const pause = this._els.pauseBar;
    if (pause) {
      pause.root.classList.toggle('is-on', adv);
      syncIndicators(pause);
      pause.badge.textContent = adv ? (isLoading ? '缓冲中' : isPlayingNow ? '已开启' : isError ? '点击重试' : '已静音') : '推荐开启';
      pause.badge.className = `amui-badge ${badgeKind}`;
      if (!adv) {
        pause.sub.textContent = `${advTotal} 首高音质实录跑酷原声 · 点击一键开启并立即切换`;
      } else if (isError) {
        pause.sub.textContent = info.error || '点击开关或曲目重试播放';
      } else if (isLoading) {
        pause.sub.textContent = `♪ ${trackName} · 正在加载母带音轨…`;
      } else if (isPlayingNow) {
        pause.sub.textContent = `♪ 正在播放：${trackName} [${formatTag}]`;
      } else {
        pause.sub.textContent = `♪ 已启用（当前静音，按 M 恢复）· ${trackName}`;
      }
      pause.transport.classList.toggle('amui-hidden', !adv);
      pause.switchBtn.classList.toggle('is-on', adv);
      pause.switchBtn.setAttribute('aria-checked', String(adv));
      pause.switchLabel.textContent = adv ? '已开启' : '一键开启';
    }

    /* 4. 高级设置中心精选卡片 */
    const sc = this._els.settingsCard;
    if (sc) {
      sc.row.classList.toggle('is-on', adv);
      syncIndicators(sc);
      sc.badge.textContent = badgeText;
      sc.badge.className = `amui-badge ${badgeKind}`;
      if (!adv) {
        sc.desc.textContent = `切换为 Advanced_Audio ${advTotal} 首实录母带原声（WAV/MP3），局内可随时按 [${this.hotkeyLabel}] 热切换。`;
      } else if (isError) {
        sc.desc.textContent = info.error || '点击「▶ 试听」重试播放进阶原声。';
      } else if (isLoading) {
        sc.desc.textContent = `♪ ${trackName} [${formatTag}] — 正在缓冲无损母带音频…`;
      } else if (isPlayingNow) {
        sc.desc.textContent = `♪ 正在播放：${trackName} [${formatTag}] · 按 [${this.hotkeyLabel}] 可随时热切`;
      } else {
        sc.desc.textContent = `♪ 已启用：${trackName} [${formatTag}] · 点击「▶ 试听」或进入游戏自动播放`;
      }
      sc.transport.classList.toggle('amui-hidden', !adv);
      sc.previewBtn.classList.toggle('amui-hidden', !adv || isOn);
    }

    if (this._els.spotlight?.sub) {
      this._els.spotlight.sub.textContent = `${advTotal} 首高规格实录母带原声 · 随时一键切换`;
    }

    if (adv) {
      this._hideSpotlight(false);
    }
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._hideSpotlight(false);

    if (typeof this._unsubMusic === 'function') {
      try { this._unsubMusic(); } catch (e) { /* ignore */ }
      this._unsubMusic = null;
    }
    if (typeof this._unsubError === 'function') {
      try { this._unsubError(); } catch (e) { /* ignore */ }
      this._unsubError = null;
    }

    for (const off of this._cleanups) {
      try { off(); } catch (e) { /* ignore */ }
    }
    this._cleanups.length = 0;

    if (this._els.menuHero?.root) this._els.menuHero.root.remove();
    if (this._els.hudPill?.root) {
      this._els.hudPill.root.remove();
      if (this._els.hudPill.musicLabel) this._els.hudPill.musicLabel.classList.remove('amui-adv-on');
      if (this._els.hudPill.managedBodyClass && typeof document !== 'undefined') {
        document.body.classList.remove('amui-has-hud-pill');
      }
    }
    if (this._els.touchQuickBtn?.root) this._els.touchQuickBtn.root.remove();
    if (this._els.pauseBar?.root) this._els.pauseBar.root.remove();
    if (this._els.spotlight?.root) this._els.spotlight.root.remove();

    // 还原设置中心原始 DOM 结构
    const sc = this._els.settingsCard;
    if (sc && sc.row) {
      sc.row.classList.remove('amui-settings-featured', 'is-on');
      if (sc.label) {
        sc.label.textContent = sc.origLabelText;
        sc.row.appendChild(sc.label);
      }
      if (sc.checkbox) sc.row.appendChild(sc.checkbox);
      if (sc.topWrap) sc.topWrap.remove();
      if (sc.bottomWrap) sc.bottomWrap.remove();
    }

    this._els = {};
    this._initialized = false;

    if (typeof document !== 'undefined') {
      _mountedStyleInstances = Math.max(0, _mountedStyleInstances - 1);
      if (_mountedStyleInstances === 0) {
        const styleEl = document.getElementById(STYLE_ID);
        if (styleEl) styleEl.remove();
      }
    }
  }
}

export function createAdvancedMusicUI(opts = {}) {
  return new AdvancedMusicUI(opts);
}
