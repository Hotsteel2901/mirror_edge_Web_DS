import { loadJSON, saveJSON, clamp } from './util.js';

/* =========================================================================
   跑者档案（Ultra Edition）
   信用点 / 经验 / 10项技能 / 10套外观 / 声望 / 个性名片 / 存档导入导出
   ========================================================================= */

export const SKILLS = [
  { id: 'sprint',   name: '疾风',   icon: '⚡', desc: '冲刺极速 +6%',          max: 3, cost: [140, 320, 680] },
  { id: 'stamina',  name: '长息',   icon: '🫁', desc: '体力消耗 −14%',         max: 3, cost: [120, 280, 600] },
  { id: 'roll',     name: '缓冲',   icon: '🌀', desc: '落地翻滚保留更多速度',  max: 3, cost: [150, 330, 700] },
  { id: 'magnet',   name: '磁吸',   icon: '🧲', desc: '金币拾取半径 +0.8m',    max: 3, cost: [100, 240, 520] },
  { id: 'vision',   name: '鹰眼',   icon: '👁️', desc: '跑者视觉范围 +18%',     max: 3, cost: [130, 300, 640] },
  { id: 'wallrun',  name: '壁虎',   icon: '🧱', desc: '蹬墙跑时长 +0.18s',     max: 3, cost: [160, 360, 760] },
  { id: 'zip',      name: '索道',   icon: '🔗', desc: '滑索速度 +10%',         max: 3, cost: [120, 280, 600] },
  { id: 'focus',    name: '焦点',   icon: '⏱️', desc: '子弹时间容量与回复 +25%', max: 3, cost: [180, 380, 820] },
  { id: 'dash',     name: '瞬步',   icon: '💨', desc: '冲刺爆发冷却 −18%',     max: 3, cost: [180, 400, 860] },
  { id: 'vitality', name: '铁壁',   icon: '🛡️', desc: '生命回复速度 +25%',     max: 3, cost: [150, 340, 720] },
];

export const SKINS = [
  { id: 'faith',  name: '信使红',   color: 0xc21a10, glove: 0x1b1f24, cost: 0 },
  { id: 'pulse',  name: '脉冲青',   color: 0x2aa9d8, glove: 0x102027, cost: 300 },
  { id: 'ivory',  name: '象牙白',   color: 0xe9eef1, glove: 0x333a40, cost: 460 },
  { id: 'jade',   name: '翡翠',     color: 0x2fbf8a, glove: 0x10231c, cost: 620 },
  { id: 'void',   name: '夜行',     color: 0x2b2f36, glove: 0x0c0e11, cost: 700 },
  { id: 'sakura', name: '樱花粉',   color: 0xff6b9d, glove: 0x24121b, cost: 780 },
  { id: 'aurum',  name: '赤金',     color: 0xd8a428, glove: 0x231d10, cost: 900 },
  { id: 'cyber',  name: '霓虹紫',   color: 0x9c4dff, glove: 0x150d26, cost: 1050 },
  { id: 'solar',  name: '熔岩橙',   color: 0xff5a1f, glove: 0x26120a, cost: 1200 },
  { id: 'prism',  name: '全息棱镜', color: 0x4ef0e8, glove: 0x0e1d26, cost: 1600 },
];

const KEY = 'mirrorweb-profile';

const DEFAULT = {
  credits: 0,
  xp: 0,
  level: 1,
  skills: {},
  skins: ['faith'],
  skin: 'faith',
  story: 0,
  missionsDone: [],
  missionHistory: 0,
  powerBest: 0,
  gridBest: 0,
  daily: { date: '', done: false, score: 0 },
  totalCredits: 0,
  kudos: 0,
  bio: '在纯白都市之巅追逐风与自由。',
  customTitle: '',
};

export const profile = Object.assign({}, DEFAULT, loadJSON(KEY, {}));
profile.skills = Object.assign({}, DEFAULT.skills, profile.skills || {});
profile.skins = Array.isArray(profile.skins) && profile.skins.length ? profile.skins : ['faith'];
if (!profile.skins.includes('faith')) profile.skins.push('faith');
if (!SKINS.some((s) => s.id === profile.skin)) profile.skin = 'faith';

export function saveProfile() {
  saveJSON(KEY, {
    credits: profile.credits,
    xp: profile.xp,
    level: profile.level,
    skills: profile.skills,
    skins: profile.skins,
    skin: profile.skin,
    story: profile.story,
    missionsDone: profile.missionsDone,
    missionHistory: profile.missionHistory,
    powerBest: profile.powerBest,
    gridBest: profile.gridBest,
    daily: profile.daily,
    totalCredits: profile.totalCredits,
    kudos: profile.kudos || 0,
    bio: profile.bio || '',
    customTitle: profile.customTitle || '',
  });
}

const saveFields = {
  profile: {}, settings: {}, flow: {}, trials: {}, achievements: [], routes: [], coins: [],
};
const storageKey = (field) => `mirrorweb-${field}`;
const ghostPrefix = 'mirrorweb-ghost-';
const isRouteId = (id) => /^R-(tutorial|\d+)$/.test(id);
const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isStringArray = (v) => Array.isArray(v) && v.every((entry) => typeof entry === 'string');

function storedGhostKeys() {
  return Object.keys(localStorage).filter((key) => key.startsWith(ghostPrefix) && isRouteId(key.slice(ghostPrefix.length)));
}

export function exportProfileData() {
  const data = { v: 3, exportedAt: new Date().toISOString() };
  for (const [field, fallback] of Object.entries(saveFields)) {
    data[field] = loadJSON(storageKey(field), field === 'profile' ? profile : fallback);
  }
  data.ghosts = Object.fromEntries(storedGhostKeys().map((key) => [
    key.slice(ghostPrefix.length), localStorage.getItem(key),
  ]));
  return JSON.stringify(data);
}

export function importProfileData(raw) {
  let data;
  try { data = JSON.parse(raw); }
  catch { return { ok: false, reason: 'JSON 解析失败' }; }
  if (!isRecord(data) || !isRecord(data.profile) || ![undefined, 1, 2, 3].includes(data.v)) {
    return { ok: false, reason: '无效的存档格式' };
  }
  for (const [field, fallback] of Object.entries(saveFields)) {
    if (!(field in data)) continue;
    const valid = Array.isArray(fallback) ? isStringArray(data[field]) : isRecord(data[field]);
    if (!valid) return { ok: false, reason: `存档字段无效 · ${field}` };
  }
  const invalidProfile = Object.entries(DEFAULT).some(([field, fallback]) => {
    if (!(field in data.profile)) return false;
    const value = data.profile[field];
    if (Array.isArray(fallback)) return !isStringArray(value);
    if (typeof fallback === 'number') return !Number.isFinite(value) || value < 0;
    if (typeof fallback === 'string') return typeof value !== 'string';
    return !isRecord(value);
  });
  if (invalidProfile) return { ok: false, reason: '跑者档案字段无效' };
  if (data.ghosts !== undefined && (!isRecord(data.ghosts) || Object.entries(data.ghosts).some(
    ([id, ghost]) => !isRouteId(id) || typeof ghost !== 'string' || ghost.length > 100000 || !/^[A-Za-z0-9+/]+=*$/.test(ghost),
  ))) return { ok: false, reason: '幽灵轨迹格式无效' };

  const updates = new Map();
  for (const field of Object.keys(saveFields)) {
    if (field in data) updates.set(storageKey(field), JSON.stringify(data[field]));
  }
  try {
    if (data.ghosts) {
      for (const key of storedGhostKeys()) updates.set(key, null);
      for (const [id, ghost] of Object.entries(data.ghosts)) updates.set(ghostPrefix + id, ghost);
    }
    const previous = new Map([...updates.keys()].map((key) => [key, localStorage.getItem(key)]));
    const written = [];
    try {
      // 先腾出被替换记录的空间，失败时恢复导入前的内容。
      for (const key of updates.keys()) {
        localStorage.removeItem(key);
        written.push(key);
      }
      for (const [key, value] of updates) if (value !== null) localStorage.setItem(key, value);
    } catch {
      for (const key of written) localStorage.removeItem(key);
      for (const key of written) {
        const value = previous.get(key);
        if (value !== null) localStorage.setItem(key, value);
      }
      return { ok: false, reason: '存储空间不足，已保留原存档' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: '浏览器存储不可用' };
  }
}

/* ---------------------------------------------------------------- 经验 */
export function xpForLevel(level) {
  if (level <= 1) return 0;
  return Math.round(110 * Math.pow(level - 1, 1.62));
}
export function levelFromXp(xp) {
  let l = 1;
  while (l < 60 && xp >= xpForLevel(l + 1)) l++;
  return l;
}
export function levelProgress() {
  const cur = xpForLevel(profile.level);
  const next = xpForLevel(profile.level + 1);
  return clamp((profile.xp - cur) / Math.max(1, next - cur), 0, 1);
}
export function addXp(n) {
  if (!n || n < 0) return 0;
  profile.xp += Math.round(n);
  const nl = levelFromXp(profile.xp);
  const gained = nl - profile.level;
  if (gained > 0) {
    profile.level = nl;
    profile.credits += gained * 60;
    profile.totalCredits += gained * 60;
  }
  saveProfile();
  return gained;
}

/* ---------------------------------------------------------------- 信用点 */
export function addCredits(n) {
  if (!n || n <= 0) return;
  profile.credits += Math.round(n);
  profile.totalCredits += Math.round(n);
  saveProfile();
}
export function spendCredits(n) {
  if (profile.credits < n) return false;
  profile.credits -= n;
  saveProfile();
  return true;
}

/* ---------------------------------------------------------------- 技能 */
export function skillLevel(id) { return clamp(profile.skills[id] || 0, 0, 3); }
export function skillCost(id) {
  const def = SKILLS.find((s) => s.id === id);
  if (!def) return Infinity;
  const lv = skillLevel(id);
  if (lv >= def.max) return Infinity;
  return def.cost[lv];
}
export function buySkill(id) {
  const def = SKILLS.find((s) => s.id === id);
  if (!def) return { ok: false, reason: '未知技能' };
  const lv = skillLevel(id);
  if (lv >= def.max) return { ok: false, reason: '已满级' };
  const cost = def.cost[lv];
  if (profile.credits < cost) return { ok: false, reason: '还差 ' + (cost - profile.credits) + ' 信用点' };
  profile.credits -= cost;
  profile.skills[id] = lv + 1;
  saveProfile();
  return { ok: true, level: lv + 1, cost };
}

/* 便捷效果查询（0 级时为基准值） */
export const skillEffect = {
  sprintMult: () => 1 + skillLevel('sprint') * 0.06,
  staminaMult: () => 1 - skillLevel('stamina') * 0.14,
  rollKeep: () => 0.94 + skillLevel('roll') * 0.015,
  coinRadius: () => 2.0 + skillLevel('magnet') * 0.85,
  visionRange: () => 1 + skillLevel('vision') * 0.18,
  wallrunTime: () => 1.6 + skillLevel('wallrun') * 0.18,
  zipSpeed: () => 1 + skillLevel('zip') * 0.10,
  focusCap: () => 1 + skillLevel('focus') * 0.25,
  dashCd: () => 3.2 * (1 - skillLevel('dash') * 0.18),
  regenMult: () => 1 + skillLevel('vitality') * 0.25,
};

/* ---------------------------------------------------------------- 外观 */
export function skinDef(id = profile.skin) {
  return SKINS.find((s) => s.id === id) || SKINS[0];
}
export function buySkin(id) {
  const def = SKINS.find((s) => s.id === id);
  if (!def) return { ok: false, reason: '未知外观' };
  if (profile.skins.includes(id)) return { ok: false, reason: '已拥有' };
  if (profile.credits < def.cost) return { ok: false, reason: '还差 ' + (def.cost - profile.credits) + ' 信用点' };
  profile.credits -= def.cost;
  profile.skins.push(id);
  profile.skin = id;
  saveProfile();
  return { ok: true };
}
export function equipSkin(id) {
  if (!profile.skins.includes(id)) return false;
  profile.skin = id;
  saveProfile();
  return true;
}

/* ---------------------------------------------------------------- 每日挑战 */
export function todayKey() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
export function dailySeed() {
  const s = todayKey();
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) || 1;
}
export function dailyInfo() {
  if (profile.daily.date !== todayKey()) {
    profile.daily = { date: todayKey(), done: false, score: 0 };
    saveProfile();
  }
  return profile.daily;
}
export function completeDaily(score, reward) {
  const d = dailyInfo();
  if (d.done) return false;
  d.done = true;
  d.score = Math.round(score);
  addCredits(reward);
  addXp(180);
  saveProfile();
  return true;
}

/* ---------------------------------------------------------------- 剧情 */
export function markMissionDone(id) {
  if (!profile.missionsDone.includes(id)) profile.missionsDone.push(id);
  profile.missionHistory++;
  saveProfile();
}
export function advanceStory(step) {
  if (step > profile.story) { profile.story = step; saveProfile(); }
}

export function rankName(level = profile.level) {
  if (profile.customTitle) return profile.customTitle;
  if (level >= 24) return '镜城神话';
  if (level >= 18) return '传奇跑者';
  if (level >= 14) return '城市幽灵';
  if (level >= 10) return '资深信使';
  if (level >= 6) return '信使';
  if (level >= 3) return '见习跑者';
  return '街头新人';
}
