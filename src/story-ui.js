/* =========================================================================
   Mirror's Edge Storyline Comms, Tactical Combat HUD & Main Menu Story Card
   -------------------------------------------------------------------------
   · 自注入 CSS（#me-story-ui-style），完全自包含，无需预改 index.html
   · 四大组件：
     1. 加密无线电通讯栏 (Encrypted Radio Comms Bar) — 移动中非阻塞播放
     2. 章节标题 / 结算横幅 (Chapter Title & Debrief Banner)
     3. 战术战斗 HUD — 红闪缴械脉冲提示、目标敌军血条/状态牌、方向受击弧、招式反馈流、终端接入条
     4. 主菜单剧情战役卡片 (Main Menu Story Campaign Card) + 6 章快速选关抽屉
   ========================================================================= */

const STYLE_ID = 'me-story-ui-style';

const SPEAKERS = {
  MERC:     { tag: 'MERC',     label: '墨克',     glyph: '◈', color: '#00d4ff', freq: 'CH-09 // ENCRYPTED' },
  FAITH:    { tag: 'FAITH',    label: '费丝',     glyph: '▲', color: '#ff2a3c', freq: 'RUNNER-01 // LIVE' },
  KATE:     { tag: 'KATE',     label: '凯特',     glyph: '✦', color: '#8ad4ff', freq: 'EMG-LINE // PRIORITY' },
  CELESTE:  { tag: 'CELESTE',  label: '赛莱斯特', glyph: '◆', color: '#ffb84d', freq: 'RUNNER-04 // RELAY' },
  CPF:      { tag: 'CPF',      label: 'CPF',      glyph: '⚠', color: '#ff3b47', freq: 'CPF-TAC // INTERCEPTED' },
  JACKNIFE: { tag: 'JACKNIFE', label: '杰克奈夫', glyph: '❖', color: '#a6b8cc', freq: 'ANON // PROXY' },
};

const STATE_TEXT = {
  patrol:    { text: '巡逻中',       cls: 'calm' },
  suspicious:{ text: '高度警觉',     cls: 'warn' },
  combat:    { text: '交火中',       cls: 'hot' },
  windup:    { text: '近身蓄力!',    cls: 'warn' },
  redFlash:  { text: '★ 红闪窗口!',  cls: 'flash' },
  staggered: { text: '硬直 · 可终结', cls: 'open' },
  spun:      { text: '回旋 · 背袭!', cls: 'open' },
  knockdown: { text: '倒地 · 可终结', cls: 'open' },
};

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const CSS_TEXT = `
/* === Mirror's Edge Story & Combat HUD === */
.me-story-root{position:fixed;inset:0;pointer-events:none;z-index:16;font-family:"Segoe UI","PingFang SC","Microsoft YaHei",system-ui,sans-serif;color:#f5f8fc}
.me-story-root.hidden-hud{opacity:0;transition:opacity .18s}

/* 1. 加密无线电通讯栏 */
.me-comms{position:fixed;left:50%;bottom:22px;transform:translate(-50%,16px);width:min(490px,calc(100vw - 740px));min-width:260px;
  background:linear-gradient(135deg,rgba(8,12,20,.86),rgba(14,20,30,.78));border:1px solid rgba(255,255,255,.15);
  border-left:4px solid var(--spk-col,#00d4ff);border-radius:10px;padding:9px 13px 11px;
  backdrop-filter:blur(10px);box-shadow:0 14px 36px rgba(0,0,0,.48),0 0 20px rgba(0,212,255,.08);
  opacity:0;transition:opacity .24s ease,transform .26s cubic-bezier(.2,.8,.2,1);overflow:hidden}
.me-comms.show{opacity:1;transform:translate(-50%,0)}
.me-comms-top{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:5px}
.me-comms-id{display:flex;align-items:center;gap:8px;min-width:0}
.me-comms-emblem{width:24px;height:24px;border-radius:6px;display:flex;align-items:center;justify-content:center;
  font-size:13px;font-weight:800;color:#06090f;background:var(--spk-col,#00d4ff);box-shadow:0 0 12px var(--spk-col,#00d4ff);flex-shrink:0}
.me-comms-call{font-size:12px;font-weight:700;letter-spacing:1.6px;color:var(--spk-col,#00d4ff);text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.me-comms-right{display:flex;align-items:center;gap:8px;flex-shrink:0}
.me-comms-freq{font-size:10px;letter-spacing:1.4px;color:rgba(215,228,242,.65);font-variant-numeric:tabular-nums}
.me-comms-wave{display:flex;align-items:flex-end;gap:2px;height:13px}
.me-comms-wave i{display:block;width:2.5px;border-radius:2px;background:var(--spk-col,#00d4ff);animation:meWave .7s ease-in-out infinite alternate}
.me-comms-wave i:nth-child(1){height:4px;animation-delay:0s}
.me-comms-wave i:nth-child(2){height:11px;animation-delay:.12s}
.me-comms-wave i:nth-child(3){height:7px;animation-delay:.24s}
.me-comms-wave i:nth-child(4){height:12px;animation-delay:.08s}
.me-comms-wave i:nth-child(5){height:5px;animation-delay:.18s}
@keyframes meWave{0%{transform:scaleY(.35);opacity:.6}100%{transform:scaleY(1);opacity:1}}
.me-comms-text{font-size:13.5px;line-height:1.5;color:#f5f8fc;letter-spacing:.4px;text-shadow:0 1px 3px rgba(0,0,0,.6)}
.me-comms-prog{position:absolute;left:0;bottom:0;height:2px;width:100%;background:rgba(255,255,255,.08)}
.me-comms-prog i{display:block;height:100%;width:0%;background:var(--spk-col,#00d4ff);transition:width .08s linear}

@media (max-width:960px){
  .me-comms{top:74px;bottom:auto;width:min(460px,92vw);min-width:0;transform:translate(-50%,-12px)}
  .me-comms.show{transform:translate(-50%,0)}
}

/* 2. 章节标题 / 结算横幅 */
.me-chapter-banner{position:fixed;left:50%;top:132px;transform:translate(-50%,-10px) scale(.97);width:min(520px,90vw);
  background:linear-gradient(120deg,rgba(255,255,255,.95) 0%,rgba(242,246,250,.92) 55%,rgba(232,238,245,.88) 100%);
  color:#0c1118;border-left:6px solid #ff2a3c;border-radius:6px;padding:12px 18px;
  box-shadow:0 22px 58px rgba(0,0,0,.45),0 0 0 1px rgba(255,255,255,.65);
  opacity:0;transition:opacity .35s ease,transform .35s cubic-bezier(.18,.84,.25,1);overflow:hidden}
.me-chapter-banner.show{opacity:1;transform:translate(-50%,0) scale(1)}
.me-chapter-banner.mode-complete{border-left-color:#00b8e6}
.me-chapter-banner.mode-fail{background:linear-gradient(120deg,rgba(22,12,16,.92),rgba(12,14,22,.9));color:#f5f8fc;border-left-color:#ff2a3c}
.me-cb-slash{position:absolute;right:-24px;top:0;bottom:0;width:92px;background:linear-gradient(135deg,rgba(255,42,60,.16),rgba(255,42,60,.03));transform:skewX(-18deg)}
.me-cb-kicker{font-size:10.5px;font-weight:800;letter-spacing:3px;color:#ff2a3c;text-transform:uppercase}
.me-chapter-banner.mode-complete .me-cb-kicker{color:#008fb8}
.me-cb-title{font-size:21px;font-weight:900;letter-spacing:2px;margin-top:2px;line-height:1.18}
.me-cb-sub{font-size:12px;color:#425063;margin-top:4px;line-height:1.45}
.me-chapter-banner.mode-fail .me-cb-sub{color:#c0cad6}
.me-cb-meta{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.me-cb-pill{font-size:10.5px;font-weight:700;letter-spacing:1.1px;padding:2px 8px;border-radius:4px;background:rgba(12,17,24,.08);color:#15202e}
.me-cb-pill.gold{background:rgba(255,190,40,.2);color:#8f5e00}
.me-cb-pill.cyan{background:rgba(0,180,230,.16);color:#00698c}

/* 3. 目标敌军战术牌 */
.me-target-plate{position:fixed;left:50%;top:calc(50% - 82px);transform:translateX(-50%);min-width:210px;max-width:290px;
  background:rgba(8,12,20,.78);border:1px solid rgba(255,255,255,.16);border-top:2px solid var(--tgt-col,#ff2a3c);
  border-radius:7px;padding:6px 10px 7px;backdrop-filter:blur(8px);
  opacity:0;transition:opacity .14s ease,border-color .14s ease}
.me-target-plate.show{opacity:1}
.me-target-plate.is-flash{border-color:#ff1f33;box-shadow:0 0 22px rgba(255,31,51,.55)}
.me-tp-row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.me-tp-name{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;letter-spacing:1px;color:#fff}
.me-tp-pip{width:7px;height:7px;border-radius:2px;background:var(--tgt-col,#ff2a3c);box-shadow:0 0 8px var(--tgt-col,#ff2a3c)}
.me-tp-dist{font-size:11px;color:#a7b8ca;font-variant-numeric:tabular-nums}
.me-tp-bar{height:4px;background:rgba(255,255,255,.14);border-radius:3px;overflow:hidden;margin:5px 0 4px}
.me-tp-fill{height:100%;width:100%;background:linear-gradient(90deg,#ff2a3c,#ff6852);transition:width .1s ease}
.me-tp-status{font-size:10.5px;font-weight:700;letter-spacing:1.2px;display:inline-block;padding:1px 6px;border-radius:3px}
.me-tp-status.calm{color:#8ad4ff;background:rgba(0,212,255,.12)}
.me-tp-status.warn{color:#ffd27a;background:rgba(255,176,46,.18)}
.me-tp-status.hot{color:#ff8a80;background:rgba(255,42,60,.2)}
.me-tp-status.flash{color:#fff;background:#ff1f33;box-shadow:0 0 12px #ff1f33;animation:meFlashBlink .22s linear infinite alternate}
.me-tp-status.open{color:#07121c;background:#5ad7ff;box-shadow:0 0 10px rgba(90,215,255,.7)}

/* 4. 红闪缴械 / 近战脉冲提示 */
.me-disarm-prompt{position:fixed;left:50%;top:calc(50% + 52px);transform:translateX(-50%) scale(.92);
  padding:7px 16px;border-radius:6px;font-size:13px;font-weight:800;letter-spacing:2px;white-space:nowrap;
  background:rgba(10,14,22,.82);border:1px solid rgba(255,255,255,.22);backdrop-filter:blur(8px);
  opacity:0;transition:opacity .1s ease,transform .12s ease}
.me-disarm-prompt.show{opacity:1;transform:translateX(-50%) scale(1)}
.me-disarm-prompt.mode-counter{background:linear-gradient(90deg,rgba(255,20,42,.95),rgba(220,10,36,.92));color:#fff;
  border:2px solid #fff;box-shadow:0 0 28px rgba(255,31,51,.9),0 0 8px rgba(255,255,255,.8);
  animation:meCounterPulse .24s ease-in-out infinite alternate}
.me-disarm-prompt.mode-rear{background:rgba(0,190,240,.9);color:#051018;border:1.5px solid #e6fbff;box-shadow:0 0 22px rgba(0,212,255,.7)}
.me-disarm-prompt.mode-heavy{background:rgba(28,18,6,.86);color:#ffd27a;border:1px solid rgba(255,168,46,.75);box-shadow:0 0 16px rgba(255,157,46,.28)}
.me-disarm-prompt.mode-pursuit{background:rgba(28,8,12,.86);color:#ff9ea8;border:1px solid rgba(255,42,60,.65)}
.me-disarm-prompt.mode-melee{color:#eef5fc;border-color:rgba(255,255,255,.28)}
@keyframes meCounterPulse{0%{transform:translateX(-50%) scale(1)}100%{transform:translateX(-50%) scale(1.11)}}
@keyframes meFlashBlink{0%{opacity:.78}100%{opacity:1}}

/* 5. 终端接入 / 服务器过载进度条 */
.me-hack-bar{position:fixed;left:50%;top:calc(50% + 96px);transform:translateX(-50%);width:220px;
  background:rgba(8,14,22,.82);border:1px solid rgba(0,212,255,.45);border-radius:8px;padding:7px 10px;
  backdrop-filter:blur(8px);opacity:0;transition:opacity .15s}
.me-hack-bar.show{opacity:1}
.me-hack-top{display:flex;justify-content:space-between;font-size:11px;letter-spacing:1.4px;color:#8eeaff;margin-bottom:5px}
.me-hack-track{height:5px;border-radius:3px;background:rgba(255,255,255,.14);overflow:hidden}
.me-hack-fill{height:100%;width:0%;background:linear-gradient(90deg,#00d4ff,#7dffb0);box-shadow:0 0 10px #00d4ff}

/* 6. 方向受击指示弧 */
.me-dmg-ring{position:fixed;left:50%;top:50%;width:240px;height:240px;transform:translate(-50%,-50%);pointer-events:none}
.me-dmg-arc{position:absolute;inset:0;opacity:0;will-change:transform,opacity}
.me-dmg-arc svg{width:100%;height:100%;overflow:visible}

/* 7. 招式动量反馈流 */
.me-combat-feed{position:fixed;left:calc(50% + 44px);top:calc(50% - 22px);display:flex;flex-direction:column;gap:5px;align-items:flex-start}
.me-cf-item{padding:4px 10px;border-radius:5px;font-size:12.5px;font-weight:800;letter-spacing:1.2px;white-space:nowrap;
  background:rgba(8,12,20,.82);border-left:3px solid #fff;color:#fff;box-shadow:0 6px 18px rgba(0,0,0,.35);
  animation:meCfPop .22s cubic-bezier(.16,.84,.28,1);transition:opacity .35s,transform .35s}
.me-cf-item.counterDisarm{border-left-color:#ff1f33;background:linear-gradient(90deg,rgba(255,31,51,.88),rgba(20,10,16,.86));color:#fff}
.me-cf-item.disarm{border-left-color:#00d4ff;color:#b8f3ff}
.me-cf-item.ko{border-left-color:#ff5a3c;color:#ffe6de}
.me-cf-item.blocked{border-left-color:#ff9d2e;color:#ffd27a}
.me-cf-item.out{opacity:0;transform:translateX(16px)}
@keyframes meCfPop{0%{opacity:0;transform:translateX(-12px) scale(.9)}100%{opacity:1;transform:translateX(0) scale(1)}}

/* 8. 主菜单剧情战役卡片 */
.me-story-card{position:relative;margin:6px 0 8px;padding:9px 13px;border-radius:11px;text-align:left;
  background:linear-gradient(135deg,rgba(255,42,60,.14),rgba(14,22,34,.82) 48%,rgba(0,212,255,.10));
  border:1px solid rgba(255,255,255,.16);border-left:4px solid #ff2a3c;
  box-shadow:0 8px 24px rgba(0,0,0,.3),inset 0 1px 0 rgba(255,255,255,.08)}
.me-sc-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.me-sc-badge{font-size:10px;font-weight:800;letter-spacing:2.2px;color:#ff5c6a;text-transform:uppercase}
.me-sc-pips{display:flex;align-items:center;gap:4px;font-size:10.5px;color:#b4c4d4;letter-spacing:1px}
.me-sc-pip{width:14px;height:3.5px;border-radius:2px;background:rgba(255,255,255,.16)}
.me-sc-pip.done{background:#00d4ff;box-shadow:0 0 6px rgba(0,212,255,.7)}
.me-sc-pip.cur{background:#ff2a3c;box-shadow:0 0 8px rgba(255,42,60,.8)}
.me-sc-body{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:4px;flex-wrap:wrap}
.me-sc-info{flex:1;min-width:220px}
.me-sc-title{font-size:15px;font-weight:800;color:#fff;letter-spacing:1px}
.me-sc-title small{font-size:10.5px;font-weight:700;color:#5ad7ff;letter-spacing:1.8px;margin-left:7px}
.me-sc-hook{font-size:11.5px;color:#b8c6d4;line-height:1.38;margin-top:2px}
.me-sc-meta{font-size:10.5px;color:#8fa3b8;margin-top:2px;letter-spacing:.6px}
.me-sc-meta b{color:#ffd75e;font-weight:700}
.me-sc-actions{display:flex;align-items:center;gap:7px;flex-wrap:wrap;flex-shrink:0}
.me-sc-btn-primary{pointer-events:auto;cursor:pointer;border:none;border-radius:7px;padding:7px 14px;
  font-size:12.5px;font-weight:800;letter-spacing:1.6px;color:#fff;
  background:linear-gradient(180deg,#ff3b4a,#d81928);box-shadow:0 5px 18px rgba(255,42,60,.4),inset 0 1px 0 rgba(255,255,255,.3);
  transition:transform .12s,box-shadow .12s}
.me-sc-btn-primary:hover{transform:translateY(-1px);box-shadow:0 8px 22px rgba(255,42,60,.56)}
.me-sc-btn-ghost{pointer-events:auto;cursor:pointer;border:1px solid rgba(255,255,255,.22);border-radius:7px;padding:6px 10px;
  font-size:11.5px;font-weight:600;letter-spacing:1.2px;color:#dce8f5;background:rgba(255,255,255,.06);transition:background .12s,border-color .12s}
.me-sc-btn-ghost:hover{background:rgba(90,215,255,.14);border-color:rgba(90,215,255,.5);color:#fff}

.me-sc-drawer{display:none;grid-template-columns:repeat(auto-fit,minmax(215px,1fr));gap:7px;margin-top:10px;padding-top:10px;
  border-top:1px solid rgba(255,255,255,.1)}
.me-sc-drawer.open{display:grid}
.me-sc-ch{pointer-events:auto;text-align:left;cursor:pointer;padding:8px 10px;border-radius:8px;
  border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.035);color:#eaf2f8;transition:background .12s,border-color .12s}
.me-sc-ch:hover:not(:disabled){background:rgba(255,42,60,.14);border-color:rgba(255,42,60,.55)}
.me-sc-ch.cur{border-color:rgba(255,42,60,.65);background:rgba(255,42,60,.11)}
.me-sc-ch.done{border-color:rgba(0,212,255,.4)}
.me-sc-ch:disabled{opacity:.42;cursor:not-allowed}
.me-sc-ch-top{display:flex;justify-content:space-between;align-items:center;font-size:12px;font-weight:700}
.me-sc-ch-st{font-size:10px;letter-spacing:1px;color:#8fa3b8}
.me-sc-ch.done .me-sc-ch-st{color:#5ad7ff}
.me-sc-ch.cur .me-sc-ch-st{color:#ff5c6a}
.me-sc-ch-sub{font-size:11px;color:#98abbe;margin-top:3px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
`;

export class StoryUI {
  constructor(opts = {}) {
    this.opts = opts || {};
    this.onRadioSquelch = typeof opts.onRadioSquelch === 'function' ? opts.onRadioSquelch : null;
    this._mounted = false;
    this._destroyed = false;

    /* 无线电队列状态 */
    this._dialogueQueue = [];
    this._curLine = null;
    this._lineT = 0;
    this._lineDur = 0;

    /* 章节横幅计时 */
    this._bannerT = 0;

    /* 方向受击弧池 */
    this._arcs = [];

    /* 招式反馈流条目 */
    this._feedItems = [];

    /* 主菜单卡片挂载引用 */
    this._menuContainer = null;
    this._menuHandlers = null;
    this._menuCardEl = null;
    this._drawerOpen = false;

    /* DOM 差量缓存 */
    this._lastPromptKey = '';
    this._lastTargetKey = '';
    this._lastHackPct = -1;
    this._lastHudHidden = false;
  }

  init() {
    if (this._mounted || typeof document === 'undefined') return this;
    this._mounted = true;
    this._destroyed = false;

    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS_TEXT;
      document.head.appendChild(style);
    }

    const root = document.createElement('div');
    root.className = 'me-story-root';
    root.innerHTML = `
      <div class="me-dmg-ring"></div>
      <div class="me-target-plate">
        <div class="me-tp-row">
          <div class="me-tp-name"><i class="me-tp-pip"></i><span class="me-tp-label">CPF</span></div>
          <span class="me-tp-dist">0m</span>
        </div>
        <div class="me-tp-bar"><div class="me-tp-fill"></div></div>
        <span class="me-tp-status calm">巡逻中</span>
      </div>
      <div class="me-disarm-prompt"></div>
      <div class="me-hack-bar">
        <div class="me-hack-top"><span class="me-hack-lbl">接入终端中</span><b class="me-hack-pct">0%</b></div>
        <div class="me-hack-track"><div class="me-hack-fill"></div></div>
      </div>
      <div class="me-combat-feed"></div>
      <div class="me-chapter-banner">
        <div class="me-cb-slash"></div>
        <div class="me-cb-kicker"></div>
        <div class="me-cb-title"></div>
        <div class="me-cb-sub"></div>
        <div class="me-cb-meta"></div>
      </div>
      <div class="me-comms">
        <div class="me-comms-top">
          <div class="me-comms-id">
            <span class="me-comms-emblem">◈</span>
            <span class="me-comms-call">MERC</span>
          </div>
          <div class="me-comms-right">
            <span class="me-comms-freq">CH-09 // ENCRYPTED</span>
            <span class="me-comms-wave"><i></i><i></i><i></i><i></i><i></i></span>
          </div>
        </div>
        <div class="me-comms-text"></div>
        <div class="me-comms-prog"><i></i></div>
      </div>
    `;
    document.body.appendChild(root);

    this.el = {
      root,
      dmgRing: root.querySelector('.me-dmg-ring'),
      targetPlate: root.querySelector('.me-target-plate'),
      tpLabel: root.querySelector('.me-tp-label'),
      tpDist: root.querySelector('.me-tp-dist'),
      tpFill: root.querySelector('.me-tp-fill'),
      tpStatus: root.querySelector('.me-tp-status'),
      disarmPrompt: root.querySelector('.me-disarm-prompt'),
      hackBar: root.querySelector('.me-hack-bar'),
      hackLbl: root.querySelector('.me-hack-lbl'),
      hackPct: root.querySelector('.me-hack-pct'),
      hackFill: root.querySelector('.me-hack-fill'),
      combatFeed: root.querySelector('.me-combat-feed'),
      banner: root.querySelector('.me-chapter-banner'),
      cbKicker: root.querySelector('.me-cb-kicker'),
      cbTitle: root.querySelector('.me-cb-title'),
      cbSub: root.querySelector('.me-cb-sub'),
      cbMeta: root.querySelector('.me-cb-meta'),
      comms: root.querySelector('.me-comms'),
      commsEmblem: root.querySelector('.me-comms-emblem'),
      commsCall: root.querySelector('.me-comms-call'),
      commsFreq: root.querySelector('.me-comms-freq'),
      commsText: root.querySelector('.me-comms-text'),
      commsProg: root.querySelector('.me-comms-prog i'),
    };

    /* 初始化 4 个方向受击弧 DOM 池 */
    this._arcs = [];
    for (let i = 0; i < 4; i++) {
      const wrap = document.createElement('div');
      wrap.className = 'me-dmg-arc';
      wrap.innerHTML = `<svg viewBox="0 0 240 240"><path d="M 74 22 A 104 104 0 0 1 166 22" fill="none" stroke="#ff1f33" stroke-width="9" stroke-linecap="round" style="filter:drop-shadow(0 0 10px rgba(255,31,51,.95))"/></svg>`;
      this.el.dmgRing.appendChild(wrap);
      this._arcs.push({ el: wrap, life: 0, maxLife: 0.85, angle: 0 });
    }
    return this;
  }

  /* ------------------------------------------------------------- 无线电对话队列 */
  pushDialogue(lines, opts = {}) {
    if (!lines) return;
    if (!this._mounted) this.init();
    const arr = Array.isArray(lines) ? lines : [lines];
    if (opts.replace) this.clearDialogue();
    for (const item of arr) {
      if (!item || !item.text) continue;
      this._dialogueQueue.push({
        speaker: item.speaker || 'MERC',
        callsign: item.callsign || null,
        text: item.text,
        duration: item.duration || Math.max(3.2, Math.min(6.2, 2.0 + item.text.length * 0.085)),
      });
    }
    if (!this._curLine) this._advanceDialogue();
  }

  clearDialogue() {
    this._dialogueQueue.length = 0;
    this._curLine = null;
    this._lineT = 0;
    this._lineDur = 0;
    if (this.el) this.el.comms.classList.remove('show');
  }

  _advanceDialogue() {
    if (!this.el) return;
    if (!this._dialogueQueue.length) {
      this._curLine = null;
      this.el.comms.classList.remove('show');
      return;
    }
    const line = this._dialogueQueue.shift();
    this._curLine = line;
    this._lineT = 0;
    this._lineDur = line.duration;

    const spk = SPEAKERS[line.speaker] || SPEAKERS.MERC;
    this.el.comms.style.setProperty('--spk-col', spk.color);
    this.el.commsEmblem.textContent = spk.glyph;
    this.el.commsCall.textContent = line.callsign || `${spk.label} // ${spk.tag}`;
    this.el.commsFreq.textContent = spk.freq;
    this.el.commsText.textContent = line.text;
    this.el.commsProg.style.width = '0%';
    this.el.comms.classList.add('show');

    if (this.onRadioSquelch) {
      try { this.onRadioSquelch(line.speaker, line); } catch (e) { /* ignore */ }
    }
  }

  /* ------------------------------------------------------------- 章节横幅 */
  showChapterBanner(info) {
    if (!info) return;
    if (!this._mounted) this.init();
    const mode = info.mode || 'start';
    this.el.banner.classList.remove('mode-start', 'mode-complete', 'mode-fail');
    this.el.banner.classList.add(`mode-${mode}`);

    const numStr = info.chapterNum ? `CHAPTER ${String(info.chapterNum).padStart(2, '0')}` : (info.tag || 'CAMPAIGN');
    this.el.cbKicker.textContent = info.enName ? `${numStr} // ${info.enName}` : numStr;
    this.el.cbTitle.textContent = info.title || '';
    this.el.cbSub.textContent = info.subtitle || info.hook || '';

    const pills = [];
    if (info.enemiesLabel && mode === 'start') pills.push(`<span class="me-cb-pill">敌情 · ${esc(info.enemiesLabel)}</span>`);
    if (info.credits) pills.push(`<span class="me-cb-pill gold">+${info.credits} 信用点</span>`);
    if (info.xp) pills.push(`<span class="me-cb-pill cyan">+${info.xp} XP</span>`);
    if (info.bonus > 0) pills.push(`<span class="me-cb-pill">余时奖励 +${info.bonus}</span>`);
    this.el.cbMeta.innerHTML = pills.join('');

    this.el.banner.classList.add('show');
    this._bannerT = mode === 'complete' ? 5.0 : 4.2;
  }

  /* ------------------------------------------------------------- 战斗事件处理 */
  onCombatEvent(evt) {
    if (!evt) return;
    if (!this._mounted) this.init();

    if (evt.type === 'damage') {
      const arc = this._arcs.find((a) => a.life <= 0) || this._arcs[0];
      arc.maxLife = 0.85;
      arc.life = arc.maxLife;
      arc.angle = typeof evt.dirAngle === 'number' ? evt.dirAngle : 0;
      arc.el.style.transform = `rotate(${arc.angle}rad)`;
      arc.el.style.opacity = '1';
      return;
    }

    if (evt.type === 'melee' || evt.type === 'disarm' || evt.type === 'counterDisarm' || evt.type === 'blocked' || evt.type === 'ko') {
      const dmgTxt = evt.damage && evt.type !== 'counterDisarm' && evt.type !== 'disarm' ? ` -${Math.round(evt.damage)}` : '';
      const flowTxt = evt.bonusFlow && (evt.type === 'counterDisarm' || evt.type === 'disarm') ? ` +${evt.bonusFlow} FLOW` : '';
      const text = `${evt.label || '命中'}${dmgTxt}${flowTxt}`;
      this._pushCombatFeed(text, evt.type);
    }
  }

  _pushCombatFeed(text, kind) {
    if (!this.el) return;
    const node = document.createElement('div');
    node.className = `me-cf-item ${kind || ''}`;
    node.textContent = text;
    this.el.combatFeed.appendChild(node);
    const entry = { el: node, life: 1.75 };
    this._feedItems.push(entry);
    while (this._feedItems.length > 3) {
      const old = this._feedItems.shift();
      old.el.remove();
    }
  }

  /* ------------------------------------------------------------- 逐帧更新 */
  update(dt, state = {}) {
    if (!this._mounted || this._destroyed || !this.el) return;
    const playing = state.playing !== false;
    const paused = !!state.paused;
    const hideHud = !playing || paused;

    if (hideHud !== this._lastHudHidden) {
      this._lastHudHidden = hideHud;
      this.el.root.classList.toggle('hidden-hud', hideHud);
    }
    if (hideHud) return;

    /* 1. 无线电对话推进 */
    if (this._curLine) {
      this._lineT += dt;
      const pct = Math.min(100, (this._lineT / Math.max(0.5, this._lineDur)) * 100);
      this.el.commsProg.style.width = `${pct.toFixed(1)}%`;
      if (this._lineT >= this._lineDur) this._advanceDialogue();
    }

    /* 2. 章节横幅倒计时 */
    if (this._bannerT > 0) {
      this._bannerT -= dt;
      if (this._bannerT <= 0) this.el.banner.classList.remove('show');
    }

    /* 3. 方向受击弧衰减 */
    for (const a of this._arcs) {
      if (a.life > 0) {
        a.life = Math.max(0, a.life - dt);
        const k = a.life / a.maxLife;
        a.el.style.opacity = String((k * k).toFixed(3));
      }
    }

    /* 4. 战斗招式反馈衰减 */
    for (let i = this._feedItems.length - 1; i >= 0; i--) {
      const f = this._feedItems[i];
      f.life -= dt;
      if (f.life <= 0.35 && !f.el.classList.contains('out')) f.el.classList.add('out');
      if (f.life <= 0) {
        f.el.remove();
        this._feedItems.splice(i, 1);
      }
    }

    /* 5. 目标敌军战术牌与红闪缴械提示 */
    this._updateTargetAndPrompt(state.target || null, !!state.isTouch);

    /* 6. 终端接入进度条 */
    this._updateHackBar(state.stageProgress || null);
  }

  _updateTargetAndPrompt(t, isTouch) {
    if (!t) {
      if (this._lastTargetKey !== '') {
        this._lastTargetKey = '';
        this.el.targetPlate.classList.remove('show', 'is-flash');
      }
      if (this._lastPromptKey !== '') {
        this._lastPromptKey = '';
        this.el.disarmPrompt.className = 'me-disarm-prompt';
      }
      return;
    }

    /* 目标血条/状态牌 */
    let stInfo = STATE_TEXT[t.state] || STATE_TEXT.combat;
    if (t.canCounterDisarm) stInfo = { text: '★ 红闪窗口 · 立即缴械!', cls: 'flash' };
    else if (t.canRearDisarm) stInfo = { text: '背后空门 · 可缴械', cls: 'open' };
    else if (t.aiming) stInfo = { text: '激光瞄准 · 保持高速!', cls: 'hot' };
    else if (t.needsHeavyBreak && t.dist < 8) stInfo = { text: '防暴盾牌 · 滑铲/飞踢破防', cls: 'warn' };
    else if (t.isPursuit && t.state === 'combat') stInfo = { text: '高速跨楼追击!', cls: 'hot' };

    const pct = Math.max(0, Math.min(100, Math.round((t.hp / Math.max(1, t.maxHp)) * 100)));
    const distM = Math.round(t.dist);
    const tKey = `${t.id}|${pct}|${distM}|${stInfo.text}|${t.canCounterDisarm ? 1 : 0}`;
    if (tKey !== this._lastTargetKey) {
      this._lastTargetKey = tKey;
      this.el.targetPlate.style.setProperty('--tgt-col', t.badgeColor || '#ff2a3c');
      this.el.tpLabel.textContent = t.name || 'CPF';
      this.el.tpDist.textContent = `${distM}m`;
      this.el.tpFill.style.width = `${pct}%`;
      this.el.tpStatus.textContent = stInfo.text;
      this.el.tpStatus.className = `me-tp-status ${stInfo.cls}`;
      this.el.targetPlate.classList.add('show');
      this.el.targetPlate.classList.toggle('is-flash', !!t.canCounterDisarm);
    }

    /* 准星下方红闪/破防提示 */
    let pMode = '';
    let pText = '';
    const keyBtn = isTouch ? '点 [缴械]' : '[F]';
    if (t.canCounterDisarm) {
      pMode = 'counter';
      pText = `${keyBtn} 红闪缴械!`;
    } else if (t.canRearDisarm) {
      pMode = 'rear';
      pText = t.state === 'staggered' || t.state === 'spun' || t.state === 'knockdown'
        ? `${keyBtn} 顺势终结!`
        : `${keyBtn} 背袭缴械!`;
    } else if (t.needsHeavyBreak && t.dist < 5.5) {
      pMode = 'heavy';
      pText = isTouch ? '[铲/跳 + 缴械] 滑铲或飞踢破防' : '[C 滑铲 / 跳+F 飞踢破防]';
    } else if (t.isPursuit && t.canMelee && t.inFront && t.state === 'combat') {
      pMode = 'pursuit';
      pText = isTouch ? '等红闪 [缴械] · 或滑铲/飞踢反制' : '等红闪 [F] · 或滑铲/飞踢反制';
    } else if (t.canMelee) {
      pMode = 'melee';
      pText = `${keyBtn} 动量近战 · 滑铲/跳踢更强`;
    }

    const pKey = `${pMode}|${pText}`;
    if (pKey !== this._lastPromptKey) {
      this._lastPromptKey = pKey;
      if (!pMode) {
        this.el.disarmPrompt.className = 'me-disarm-prompt';
      } else {
        this.el.disarmPrompt.textContent = pText;
        this.el.disarmPrompt.className = `me-disarm-prompt show mode-${pMode}`;
      }
    }
  }

  _updateHackBar(sp) {
    if (!sp || !sp.active || sp.stageType !== 'hack' || sp.hackProgress <= 0.001) {
      if (this._lastHackPct !== -1) {
        this._lastHackPct = -1;
        this.el.hackBar.classList.remove('show');
      }
      return;
    }
    const pct = Math.round(sp.hackProgress * 100);
    if (pct !== this._lastHackPct) {
      this._lastHackPct = pct;
      this.el.hackLbl.textContent = sp.label || '接入终端中';
      this.el.hackPct.textContent = `${pct}%`;
      this.el.hackFill.style.width = `${pct}%`;
      this.el.hackBar.classList.add('show');
    }
  }

  /* ------------------------------------------------------------- 主菜单剧情卡片 */
  renderMenuCard(container, handlers = {}) {
    if (!container || typeof document === 'undefined') return null;
    if (!this._mounted) this.init();

    this._menuContainer = container;
    this._menuHandlers = handlers;

    /* 若传入 #menu 遮罩本身，自动智能挂载到 #menu .card 内的 .menu-grid 之前 */
    let host = container;
    let insertBeforeEl = null;
    if (container.id === 'menu') {
      const card = container.querySelector('.card');
      if (card) {
        host = card;
        insertBeforeEl = card.querySelector('.menu-grid');
      }
    }

    if (!this._menuCardEl || !this._menuCardEl.isConnected) {
      const existing = host.querySelector('.me-story-card');
      this._menuCardEl = existing || document.createElement('div');
      this._menuCardEl.className = 'me-story-card';
      if (!existing) {
        if (insertBeforeEl) host.insertBefore(this._menuCardEl, insertBeforeEl);
        else host.appendChild(this._menuCardEl);
      }
    }

    this.refreshMenuCard();
    return this._menuCardEl;
  }

  refreshMenuCard() {
    if (!this._menuCardEl || !this._menuHandlers) return;
    const h = this._menuHandlers;
    const chapters = typeof h.getChapters === 'function' ? h.getChapters() : [];
    if (!chapters.length) return;

    const doneCount = chapters.filter((c) => c.completed).length;
    const allDone = doneCount >= chapters.length;
    const nextIdx = typeof h.getNextIndex === 'function'
      ? Math.max(0, Math.min(chapters.length - 1, h.getNextIndex()))
      : Math.min(doneCount, chapters.length - 1);
    const cur = chapters[nextIdx] || chapters[0];

    const pipsHtml = chapters.map((c) => {
      const cls = c.completed ? 'done' : (c.index === nextIdx ? 'cur' : '');
      return `<i class="me-sc-pip ${cls}" title="${esc(c.name)}"></i>`;
    }).join('');

    const ctaText = allDone
      ? '▶ 重温终章剧情'
      : (doneCount > 0 ? `▶ 继续剧情模式 (第 ${nextIdx + 1} 章)` : '▶ 开始剧情模式');

    const drawerHtml = chapters.map((c) => {
      const st = c.completed ? '已完成 · 可重玩' : (c.unlocked ? '当前章节' : '未解锁');
      const cls = c.completed ? 'done' : (c.index === nextIdx ? 'cur' : '');
      return `
        <button type="button" class="me-sc-ch ${cls}" data-ch-idx="${c.index}" ${c.unlocked ? '' : 'disabled'}>
          <div class="me-sc-ch-top"><span>${esc(c.name)}</span><span class="me-sc-ch-st">${st}</span></div>
          <div class="me-sc-ch-sub">${esc(c.hook)}</div>
        </button>
      `;
    }).join('');

    this._menuCardEl.innerHTML = `
      <div class="me-sc-top">
        <span class="me-sc-badge">STORY CAMPAIGN // 镜之边缘 2008 主线战役</span>
        <span class="me-sc-pips">${pipsHtml}<span>${allDone ? `${chapters.length}/${chapters.length} 已通关` : `第 ${nextIdx + 1}/${chapters.length} 章`}</span></span>
      </div>
      <div class="me-sc-body">
        <div class="me-sc-info">
          <div class="me-sc-title">${esc(cur.name)}<small>${esc(cur.enName || '')}</small></div>
          <div class="me-sc-hook">${esc(cur.hook)}</div>
          <div class="me-sc-meta">敌情：${esc(cur.enemiesLabel || 'CPF 巡逻警')} · 奖励 <b>+${cur.reward.credits} ¢</b> / +${cur.reward.xp} XP</div>
        </div>
        <div class="me-sc-actions">
          <button type="button" class="me-sc-btn-primary" data-act="start-story">${ctaText}</button>
          <button type="button" class="me-sc-btn-ghost" data-act="toggle-chapters">选择章节 ${this._drawerOpen ? '▴' : '▾'}</button>
          ${typeof h.onOpenMissions === 'function' ? '<button type="button" class="me-sc-btn-ghost" data-act="open-missions">任务板</button>' : ''}
        </div>
      </div>
      <div class="me-sc-drawer ${this._drawerOpen ? 'open' : ''}">${drawerHtml}</div>
    `;

    const startBtn = this._menuCardEl.querySelector('[data-act="start-story"]');
    if (startBtn) {
      startBtn.addEventListener('click', () => {
        if (typeof h.onStartChapter === 'function') h.onStartChapter(nextIdx);
      });
    }
    const toggleBtn = this._menuCardEl.querySelector('[data-act="toggle-chapters"]');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        this._drawerOpen = !this._drawerOpen;
        this.refreshMenuCard();
      });
    }
    const missionsBtn = this._menuCardEl.querySelector('[data-act="open-missions"]');
    if (missionsBtn) {
      missionsBtn.addEventListener('click', () => {
        if (typeof h.onOpenMissions === 'function') h.onOpenMissions();
      });
    }
    this._menuCardEl.querySelectorAll('[data-ch-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.chIdx);
        if (Number.isFinite(idx) && typeof h.onStartChapter === 'function') {
          this._drawerOpen = false;
          h.onStartChapter(idx);
        }
      });
    });
  }

  destroy() {
    this._destroyed = true;
    this.clearDialogue();
    if (this.el && this.el.root) this.el.root.remove();
    if (this._menuCardEl) this._menuCardEl.remove();
    this.el = null;
    this._menuCardEl = null;
    this._arcs = [];
    this._feedItems = [];
    this._mounted = false;
  }
}

export function createStoryUI(opts) {
  return new StoryUI(opts);
}
