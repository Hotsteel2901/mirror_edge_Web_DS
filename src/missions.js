import * as THREE from '../vendor/three.module.js';
import { clamp, rand, pick, mulberry32 } from './util.js';
import { audio } from './audio.js';
import {
  profile, addCredits, addXp, markMissionDone, advanceStory,
  dailySeed, dailyInfo, completeDaily,
} from './profile.js';

// Preserve chapter IDs and progression across campaign revisions.
const radio = (speaker, text) => [{ speaker, text, duration: Math.max(3.2, text.length * 0.145) }];
const STORY = [
  {
    id: 'story-1', chapterNum: 1, tag: 'CHAPTER 01', kind: 'campaign',
    name: '第一章 · 潮线', enName: 'HIGH WATER',
    hook: '停电第七分钟，拆掉六年的防汛站，竟发来了今晚的潮位。',
    desc: '取回潮位纸带 → 清出通往广播台的屋顶 → 把纸带送到备用天线',
    time: 215, reward: { credits: 160, xp: 120 },
    enemiesLabel: 'CPF 巡逻警 ×2',
    introDialogue: radio('LIN', '阿岑，去取那卷纸。老站拆了，地下的浮子和屋顶的打印机还连着，靠潮水走。'),
    completeDialogue: radio('CEN', '纸带盒上有我爸的字。他说，听见三声短哨就往高处跑。'),
    stageDefs: [
      { type: 'reach', label: '取回潮位纸带', dist: [50,95], minSize: 10,
        onCompleteDialogue: radio('CEN', '水位两米七？堤顶才两米四！'),
      },
      { type: 'clear', label: '清出通往广播台的屋顶', dist: [65,115], minSize: 12, squad: ['patrol','patrol'], squadTag: 'ch1-cordon',
        onCompleteDialogue: radio('LIN', '我把纸带扫进去了。等等，广播台还在循环昨天的晴天预报。'),
      },
      { type: 'reach', label: '把纸带送到备用天线', dist: [75,130], minSize: 10, alarm: 24,
      },
    ],
  },
  {
    id: 'story-2', chapterNum: 2, tag: 'CHAPTER 02', kind: 'campaign',
    name: '第二章 · 失声', enName: 'DEAD AIR',
    hook: '一段被剪掉的呼救，藏在每隔十一秒响起的报时声里。',
    desc: '追踪异常报时声 → 解除监听站封锁 → 还原被剪掉的录音 → 带着原声撤出追踪区',
    time: 235, reward: { credits: 220, xp: 170 },
    enemiesLabel: 'CPF 巡逻警 + 特警小队',
    introDialogue: radio('LIN', '听，报时之前有人吸气。帮我把屋顶的监听头接回去。'),
    completeDialogue: radio('HE', '我叫小禾。渡口还有四十一个人。你能听见我吗？'),
    stageDefs: [
      { type: 'reach', label: '追踪异常报时声', dist: [70,125], district: 'DOWNTOWN', minSize: 10,
        onCompleteDialogue: radio('CEN', '这里有两套音轨，公开频道比原声短了十一秒。'),
      },
      { type: 'clear', label: '解除监听站封锁', dist: [75,130], district: 'DOWNTOWN', minSize: 13, squad: ['patrol','swat','swat'], squadTag: 'ch2-swat',
        onCompleteDialogue: radio('LIN', '站里清了。把接头按紧，别让风吹松。'),
      },
      { type: 'hack', label: '还原被剪掉的录音', sameRoof: true, hackDuration: 3.4,
        onCompleteDialogue: radio('CEN', '听到了！有人在数人数。快离开天线，他们在定位你。'),
      },
      { type: 'evade', label: '带着原声撤出追踪区', dist: [105,165], minSize: 10, alarm: 40,
      },
    ],
  },
  {
    id: 'story-3', chapterNum: 3, tag: 'CHAPTER 03', kind: 'campaign',
    name: '第三章 · 回流', enName: 'BACKFLOW',
    hook: '城防把潮水引向旧港。开闸单上签着一位故人的名字。',
    desc: '找到泵站值班台 → 夺回水闸控制室 → 抄录开闸指令 → 击退追兵保住底单',
    time: 255, reward: { credits: 290, xp: 230 },
    enemiesLabel: '特警 + 重装防暴 + 追捕警',
    introDialogue: radio('LIN', '小禾说码头的水在往上游走。去泵站查查，哪扇闸开了？'),
    completeDialogue: radio('CEN', '签名是我爸的。他走了六年，这张单却是今天开的。'),
    stageDefs: [
      { type: 'reach', label: '找到泵站值班台', dist: [75,130], minSize: 10,
        onCompleteDialogue: radio('CEN', '阀门全绿，为什么警报灯被人拧走了？'),
      },
      { type: 'clear', label: '夺回水闸控制室', dist: [75,135], minSize: 13, squad: ['swat','heavy'], squadTag: 'ch3-pk',
        onCompleteDialogue: radio('LIN', '柜子右边有台手摇读卡机。接上，我来译码。'),
      },
      { type: 'hack', label: '抄录开闸指令', sameRoof: true, hackDuration: 3.8,
        onCompleteDialogue: radio('CEN', '这张单子每年都自动续签。林台，原件在哪？'),
      },
      { type: 'clear', label: '击退追兵保住底单', dist: [65,115], minSize: 12, squad: ['pursuit','patrol'], squadTag: 'ch3-icarus', alertImmediate: true, alarm: 30,
      },
    ],
  },
  {
    id: 'story-4', chapterNum: 4, tag: 'CHAPTER 04', kind: 'campaign',
    name: '第四章 · 盲区', enName: 'BLIND SPOT',
    hook: '要让闸门停下来，得先让三台互相矛盾的水尺报出同一个时间。',
    desc: '校准第一处水尺 → 恢复第二处时钟 → 清除终站守卫 → 同步最后一处水尺',
    time: 275, reward: { credits: 340, xp: 270 },
    enemiesLabel: '特警 + 重装 + 追捕警巡防',
    introDialogue: radio('LIN', '校准三处水尺。先接北线，别管屏幕上的水位，读旁边的刻度。'),
    completeDialogue: radio('CEN', '三台钟齐了。屏幕上露出来的那条白线，是一条能走的屋顶路。'),
    stageDefs: [
      { type: 'hack', label: '校准第一处水尺', dist: [75,130], minSize: 12, hackDuration: 3, ambientSquad: ['patrol','swat'], squadTag: 'ch4-r1',
        onCompleteDialogue: radio('CEN', '第一台慢六年。原来系统一直以为当年的疏散还没结束。'),
      },
      { type: 'hack', label: '恢复第二处时钟', dist: [85,145], district: 'VIEW', minSize: 12, hackDuration: 3.2, ambientSquad: ['swat','pursuit'], squadTag: 'ch4-r2',
        onCompleteDialogue: radio('LIN', '第二台校好了。小禾，把大家带到楼梯上。'),
      },
      { type: 'clear', label: '清除终站守卫', dist: [85,145], minSize: 13, squad: ['swat','swat','heavy'], squadTag: 'ch4-boss', alarm: 28,
        onCompleteDialogue: radio('CEN', '终站安全了。最后一台在风口，稳住。'),
      },
      { type: 'hack', label: '同步最后一处水尺', sameRoof: true, hackDuration: 3.5,
      },
    ],
  },
  {
    id: 'story-5', chapterNum: 5, tag: 'CHAPTER 05', kind: 'campaign',
    name: '第五章 · 末班船', enName: 'LAST FERRY',
    hook: '最后一艘渡船已经离岸，空着开向一座废弃的客运站。',
    desc: '追上渡船的引航信标 → 夺回导航台 → 守住回程航道 → 把靠泊点改到屋顶平台',
    time: 265, reward: { credits: 420, xp: 340 },
    enemiesLabel: '追捕警 ×3 + 重装防暴 + 特警',
    introDialogue: radio('HE', '他们不信我们还在这儿。我把救生衣挂到天线上了，能看见吗？'),
    completeDialogue: radio('CEN', '看见了，四十一件橙色的。我把船叫回来了，别下楼，等它靠上平台。'),
    stageDefs: [
      { type: 'reach', label: '追上渡船的引航信标', dist: [85,145], minSize: 11, alarm: 30,
        onCompleteDialogue: radio('CEN', '引航灯亮了。它在跟着旧航线走！'),
      },
      { type: 'clear', label: '夺回导航台', dist: [75,130], minSize: 13, squad: ['pursuit','pursuit','swat'], squadTag: 'ch5-van', alertImmediate: true,
        onCompleteDialogue: radio('LIN', '我能改航线，但得有人把另一头的开关扳回来。'),
      },
      { type: 'clear', label: '守住回程航道', dist: [80,140], minSize: 13, squad: ['heavy','swat','pursuit'], squadTag: 'ch5-escort', alertImmediate: true,
        onCompleteDialogue: radio('CEN', '开关到位。接入信标，把船领过来。'),
      },
      { type: 'hack', label: '把靠泊点改到屋顶平台', sameRoof: true, hackDuration: 3.4,
      },
    ],
  },
  {
    id: 'story-6', chapterNum: 6, tag: 'CHAPTER 06', kind: 'campaign',
    name: '第六章 · 第三声哨', enName: 'THREE WHISTLES',
    hook: '备用广播的电压正在下降。潮峰、渡船和全城的屋顶，都在等一个信号。',
    desc: '接通应急电源 → 切断过期的疏散录音 → 守住发射阵列 → 上传实时潮位和撤离线 → 到高处发出第三声短哨',
    time: 325, reward: { credits: 600, xp: 520 },
    enemiesLabel: '全兵种围剿（特警/重装/追捕警）',
    introDialogue: radio('HE', '船靠上了。可对岸还有人往地下走，广播里叫他们去坐地铁！'),
    completeDialogue: radio('HE', '四十一人，全到了。阿岑，听见了吗？对岸多吹了一声，长的。'),
    stageDefs: [
      { type: 'hack', label: '接通应急电源', dist: [80,140], district: 'DOWNTOWN', minSize: 12, hackDuration: 3.4, ambientSquad: ['swat','heavy'], squadTag: 'ch6-s1', alarm: 35,
        onCompleteDialogue: radio('CEN', '第一声。电压在掉，把旧录音停了。'),
      },
      { type: 'hack', label: '切断过期的疏散录音', dist: [85,145], district: 'DOWNTOWN', minSize: 12, hackDuration: 3.4, ambientSquad: ['swat','pursuit'], squadTag: 'ch6-s2',
        onCompleteDialogue: radio('LIN', '我听见街上安静下来了。守住阵列，再给我十秒。'),
      },
      { type: 'clear', label: '守住发射阵列', dist: [85,145], district: 'DOWNTOWN', minSize: 14, squad: ['swat','heavy','pursuit','pursuit'], squadTag: 'ch6-final', alertImmediate: true, alarm: 45,
        onCompleteDialogue: radio('CEN', '第二声。小禾，轮到你报水位了。'),
      },
      { type: 'hack', label: '上传实时潮位和撤离线', sameRoof: true, hackDuration: 3.6,
        onCompleteDialogue: radio('HE', '这里是旧港。水位三米一，沿亮灯的屋顶走。阿岑，还差最后一声。'),
      },
      { type: 'reach', label: '到高处发出第三声短哨', dist: [80,155], preferHelipad: true, district: 'DOWNTOWN', minSize: 12, alarm: 30,
      },
    ],
  },
  {
    id: 'story-7', chapterNum: 7, tag: 'CHAPTER 07', kind: 'campaign',
    name: '第七章 · 第四声', enName: 'THE REPLY',
    hook: '三声短哨过后，对岸又响了一长声。那是老站请求人工接管的信号。',
    desc: '接收值班员来电 → 取出封存的底片 → 对读两联签字 → 把原件送到林台手里',
    time: 295, reward: { credits: 520, xp: 390 }, enemiesLabel: '巡逻警与特警',
    introDialogue: radio('HE', '四十一人都上岸了。对岸那声长哨还在响，每隔半分钟一次。'),
    completeDialogue: radio('LIN', '正联和副联对上了。先救泵房，等电一来，我就能读出是谁改了值班表。'),
    stageDefs: [
      { type: 'reach', label: '在接收塔听取长哨', dist: [65,115],
        onCompleteDialogue: radio('LIN', '老站的机械哨接上了浮子。闸门卡住才会长鸣。去档案柜，找开闸单的副联。') },
      { type: 'clear', label: '突破档案柜封锁', dist: [85,140], minSize: 14, squad: ['patrol','swat','patrol'],
        onCompleteDialogue: radio('CEN', '找到了。柜底还有张底片，背面全是我爸写的铅笔字。') },
      { type: 'hack', label: '对读两联签字与日期', sameRoof: true, hackDuration: 4,
        onCompleteDialogue: radio('CEN', '他签的是六年前的一次试闸，限时十一秒。正联上写着截止时间的那一栏被裁掉了。') },
      { type: 'evade', label: '带原件离开巡查区', dist: [110,160], alarm: 32,
        onStartDialogue: radio('LIN', '十一秒，正好是广播少掉的长度。先把底片给我，别让它沾水。') },
    ],
  },
  {
    id: 'story-8', chapterNum: 8, tag: 'CHAPTER 08', kind: 'campaign',
    name: '第八章 · 借一盏灯', enName: 'ISLAND GRID',
    hook: '旧港还剩一组能用的蓄电池。林台关掉了自己的发射机，把电留给你。',
    desc: '登上西侧配电场 → 恢复两条支路 → 攀上高架 → 通过玻璃栈道 → 并网并撤离',
    time: 360, reward: { credits: 570, xp: 440 }, enemiesLabel: '设施抢修 · 站定自动接入',
    introDialogue: radio('LIN', '到西侧配电场。西墙红管能从街面直达屋顶。站稳接通主柜，我马上切掉发射机。'),
    completeDialogue: radio('LIN', '喂？听见了吗？泵房的水退了半级台阶。还有……屏幕上有我的工号。'),
    stageDefs: [
      { type: 'hack', station: 0, label: '沿西墙红管登顶，接入主柜', hackDuration: 2,
        onCompleteDialogue: radio('LIN', '小禾接手。接下来你们只能用短波。三，二——') },
      { type: 'hack', station: 1, label: '恢复西南侧逆变器', hackDuration: 2.4,
        onCompleteDialogue: radio('HE', '码头上的灯闪了一下。先别合总闸，东边冷却泵还没动。') },
      { type: 'hack', station: 2, label: '给东侧冷却泵供电', hackDuration: 2.4,
        onCompleteDialogue: radio('HE', '听见水声了。朝北看，红管上面就是调相器。') },
      { type: 'hack', station: 3, label: '沿北侧红管攀上二层调相', hackDuration: 2.6,
        onCompleteDialogue: radio('CEN', '两根指针重合了。小禾，帮我盯着水位。') },
      { type: 'reach', station: 4, label: '巡检西塔母线',
        onCompleteDialogue: radio('HE', '三米一，还没往上涨。往南过玻璃桥，最后一道闸在桥头。') },
      { type: 'hack', station: 5, label: '在南塔接入电网', hackDuration: 3.2,
        onCompleteDialogue: radio('CEN', '总闸合上了。林台？听得见我吗？') },
      { type: 'reach', station: 6, label: '沿滑索降到撤离区' },
    ],
  },
  {
    id: 'story-9', chapterNum: 9, tag: 'CHAPTER 09', kind: 'campaign',
    name: '第九章 · 值班人', enName: 'ON RECORD',
    hook: '林台承认改过那份表。要打开最后一道闸，他必须把当晚的录音交给全城。',
    desc: '找到值班录音 → 接通审计台 → 护住短波转播 → 找回试闸单的截止页 → 公开原件',
    time: 330, reward: { credits: 650, xp: 480 }, enemiesLabel: '重装防暴与追捕警',
    introDialogue: radio('CEN', '林台，六年前那晚，你和我爸在一个班。你说他签完就没再回来。'),
    completeDialogue: radio('LIN', '我把工号和原声一起交出去了。巡查队撤了。阿岑，对不起，我让你等了六年。'),
    stageDefs: [
      { type: 'reach', label: '取到值班室的备用录音', dist: [70,130],
        onCompleteDialogue: radio('LIN', '他说十一秒到了就关闸。那晚主机坏了，我把演练带接进了应急广播。') },
      { type: 'hack', label: '恢复值班日志', dist: [65,120], hackDuration: 4,
        onCompleteDialogue: radio('LIN', '为了让它一直重播，我折住截止栏再扫描。后来新系统每年照着扫描件续期。') },
      { type: 'clear', label: '守住短波转播器', dist: [75,130], minSize: 14, squad: ['heavy','pursuit','swat'], alarm: 28,
        onCompleteDialogue: radio('HE', '难怪我一开口，报时声就盖过来。演练带每圈正好十一秒。') },
      { type: 'hack', label: '展开纸页，扫描截止栏', dist: [60,105], hackDuration: 3.8,
        onCompleteDialogue: radio('CEN', '纸缝里还有一行字。爸留下的手动关闸顺序，先外闸，再内闸。') },
      { type: 'evade', label: '赶到公开频道交出两联原件', dist: [90,150], alarm: 36,
        onStartDialogue: radio('LIN', '把我这段话也播出去。让值班室听见，才能撤掉自动续期。') },
    ],
  },
  {
    id: 'story-10', chapterNum: 10, tag: 'CHAPTER 10', kind: 'campaign',
    name: '第十章 · 潮退以后', enName: 'LOW TIDE',
    hook: '第一班渡船等在岸边。涨潮结束前，阿岑要走完父亲最后一次巡堤的路。',
    desc: '解除自动续期 → 关闭外闸 → 等待水位平衡 → 关闭内闸 → 报平安 → 交回值班钥匙',
    time: 365, reward: { credits: 820, xp: 640 }, enemiesLabel: '无追捕 · 最终巡堤',
    introDialogue: radio('HE', '值班室签收了。阿岑，我替你数水尺上的格子。你跑，我报数。'),
    completeDialogue: [
      ...radio('HE', '旧港，四十一人签到。今天的第一班船，有人要搭吗？'),
      ...radio('CEN', '留三个座位吧。我、你，还有林台。他得亲自把这份值班表送回去。'),
      ...radio('LIN', '收到。今天的潮位，一米六。记录人三名。交班。'),
    ],
    stageDefs: [
      { type: 'hack', label: '注销旧演练，恢复人工值守', dist: [65,110], hackDuration: 3.5,
        onCompleteDialogue: radio('LIN', '续期停了。三台水尺现在都在走，外闸交给你。') },
      { type: 'hack', label: '切断外海来水', dist: [85,145], hackDuration: 4,
        onCompleteDialogue: radio('HE', '三米，二米九……外闸到底了。等两边的水齐平。') },
      { type: 'reach', label: '赶往观测点核对水位', dist: [90,135],
        onCompleteDialogue: radio('CEN', '两根白线叠上了。爸那晚就是在这里等的吧。') },
      { type: 'hack', label: '关闭内闸，恢复排水', dist: [70,135], hackDuration: 4.5,
        onCompleteDialogue: radio('LIN', '他那晚留下来手摇关闸，救下了末班船。我一直没敢把那张纸送到你家。') },
      { type: 'reach', label: '登上信号台，向两岸报平安', preferHelipad: true,
        onCompleteDialogue: radio('HE', '台阶全露出来了。你听，渡船在按喇叭。') },
      { type: 'reach', label: '交回钥匙，签下新值班表', dist: [65,115],
        onStartDialogue: radio('CEN', '林台，留着我爸那张纸。新表格上，开始和结束时间都要有人签名。') },
    ],
  },
];

const KIND_INFO = {
  delivery: { label: '递送', verb: '取件', verb2: '送达' },
  evade: { label: '脱逃', verb: '触发警报', verb2: '抵达安全屋' },
  scout: { label: '侦查', verb: '信号点', verb2: '信号点' },
  signal: { label: '信号', verb: '信号点', verb2: '信号点' },
  courier: { label: '追踪截击', verb: '拦截护卫无人机', verb2: '送抵安全接应点' },
  campaign: { label: '主线剧情', verb: '推进目标', verb2: '完成章节' },
};

let uid = 1;

export class MissionSystem {
  constructor(world, scene, deps) {
    this.world = world;
    this.scene = scene;
    this.deps = deps || {}; // { getPlayer, combat, hooks }
    this.active = null;
    this.offers = [];
    this.story = null;
    this.transcript = [];
    this.daily = null;
    this.lastRefresh = -999;
    this.time = 0;
    this._hackBeepAcc = 0;
    this._activeSquadTags = new Set();

    /* 可选外部回调（可由 Phase-2 通过属性或 deps.hooks 注入） */
    this.onDialogue = (this.deps.hooks && this.deps.hooks.onDialogue) || null;
    this.onChapterBanner = (this.deps.hooks && this.deps.hooks.onChapterBanner) || null;

    this.marker = this.buildMarker();
    this.stageFx = this.buildStageFx();
    this.courierDrone = this.buildCourierDrone();
    this.hud = {
      show: false, title: '', objective: '', distText: '', timeText: '',
      urgency: false, stage: 1, stages: 1, stageType: 'reach', hackProgress: 0,
    };

    this.refreshOffers();
    this.buildStory();
    this.buildDaily();
  }

  _emitDialogue(lines) {
    if (!lines || !lines.length) return;
    this.transcript.push(...lines);
    const cb = this.onDialogue || (this.deps.hooks && this.deps.hooks.onDialogue);
    if (typeof cb === 'function') cb(lines);
  }

  _emitBanner(info) {
    if (!info) return;
    const cb = this.onChapterBanner || (this.deps.hooks && this.deps.hooks.onChapterBanner);
    if (typeof cb === 'function') cb(info);
  }

  /* ------------------------------------------------------------- 信标与护卫无人机 */
  buildMarker() {
    const g = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffd75e, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.08, 8, 40), ringMat);
    ring.rotation.x = Math.PI / 2;

    const beamTex = (() => {
      const c = document.createElement('canvas');
      c.width = 16; c.height = 128;
      const x = c.getContext('2d');
      const grd = x.createLinearGradient(0, 0, 0, 128);
      grd.addColorStop(0, 'rgba(255,255,255,0)');
      grd.addColorStop(0.6, 'rgba(255,255,255,0.55)');
      grd.addColorStop(1, 'rgba(255,255,255,0.92)');
      x.fillStyle = grd;
      x.fillRect(0, 0, 16, 128);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    const beamMat = new THREE.MeshBasicMaterial({
      map: beamTex, color: 0xffd75e, transparent: true, opacity: 0.4,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    const beamGeo = new THREE.CylinderGeometry(0.55, 1.5, 42, 12, 1, true);
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.y = 21;
    const beam2Mat = new THREE.MeshBasicMaterial({
      map: beamTex, color: 0xffd75e, transparent: true, opacity: 0.18,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    const beam2 = new THREE.Mesh(beamGeo, beam2Mat);
    beam2.position.y = 21;
    beam2.scale.set(2.5, 1.7, 2.5);

    g.add(ring, beam, beam2);
    g.visible = false;
    g.layers.set(1);
    this.scene.add(g);
    return { group: g, ring, beam, beam2, mat: ringMat };
  }

  buildStageFx() {
    const geo = new THREE.TorusGeometry(0.55, 0.06, 8, 24);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x5ad7ff, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const list = [];
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      m.layers.set(1);
      this.scene.add(m);
      list.push({ mesh: m, life: 0 });
    }
    return list;
  }

  buildCourierDrone() {
    const g = new THREE.Group();
    const hull = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.38, 0.32, 8),
      new THREE.MeshStandardMaterial({ color: 0x1a222b, roughness: 0.3, metalness: 0.7 }),
    );
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(1.04, 0.024, 6, 40, Math.PI * 1.65),
      new THREE.MeshBasicMaterial({ color: 0xff3b47, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    halo.rotation.x = Math.PI / 2;
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0x00d8ff }),
    );
    core.position.set(0, -0.32, 0);
    g.add(hull, halo, core);
    const shell = new THREE.MeshStandardMaterial({color: 0xe8f2fa, roughness: 0.36});
    const duct = new THREE.TorusGeometry(0.245, 0.033, 6, 20);
    const boom = new THREE.BoxGeometry(0.71, 0.08, 0.09);
    const blade = new THREE.BoxGeometry(0.43, 0.018, 0.044);
    const rotors = [];
    for (const x of [-1, 1]) for (const z of [-1, 1]) {
      const arm = new THREE.Mesh(boom, shell);
      arm.position.set(x * 0.26, 0, z * 0.26);
      arm.rotation.y = -x * z * Math.PI / 4;
      const guard = new THREE.Mesh(duct, shell);
      guard.rotation.x = Math.PI / 2;
      guard.position.set(x * 0.51, 0.07, z * 0.51);
      const rotor = new THREE.Mesh(blade, hull.material);
      rotor.position.copy(guard.position);
      rotor.userData.direction = x * z;
      rotors.push(rotor);
      g.add(arm, guard, rotor);
    }
    const payload = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.22, 0.44), shell);
    payload.position.y = -0.25;
    g.add(payload);
    g.visible = false;
    g.layers.set(1);
    this.scene.add(g);
    return { group: g, halo, rotors };
  }

  /* ------------------------------------------------------------- 安全屋顶选址 */
  get player() { return this.deps.getPlayer ? this.deps.getPlayer() : null; }

  _safeSpotOnRoof(b, rnd) {
    if (!b) return null;
    const padX = Math.min(3.0, Math.max(1.2, b.w * 0.22));
    const padZ = Math.min(3.0, Math.max(1.2, b.d * 0.22));
    for (let k = 0; k < 8; k++) {
      const rx = rnd ? rnd() : Math.random();
      const rz = rnd ? rnd() : Math.random();
      const x = b.x0 + padX + rx * Math.max(0.5, (b.x1 - b.x0) - padX * 2);
      const z = b.z0 + padZ + rz * Math.max(0.5, (b.z1 - b.z0) - padZ * 2);
      if (this.world.pointInsideProp && this.world.pointInsideProp(x, b.top + 1.3, z, 1.0)) continue;
      if (this.world.findLanding) {
        const spot = this.world.findLanding(x, b.top, z, 3, 2.5);
        if (!spot || spot[0] < b.x0 || spot[0] > b.x1 || spot[2] < b.z0 || spot[2] > b.z1) continue;
        return { x: spot[0], y: spot[1], z: spot[2], roof: b };
      }
      return { x, y: b.top + 0.06, z, roof: b };
    }
    return null;
  }

  pickRoof(minDist, maxDist, rnd) {
    const P = this.player;
    const ox = P ? P.pos.x : (this.world?.spawnPoint?.x || 0);
    const oz = P ? P.pos.z : (this.world?.spawnPoint?.z || 0);
    const oy = P ? P.pos.y : (this.world?.spawnPoint?.y || 18);
    return this.pickRoofFrom(ox, oz, oy, minDist, maxDist, { rnd });
  }

  pickRoofFrom(ox, oz, oy, minDist, maxDist, opts = {}) {
    const bs = this.world?.openCity?.buildings;
    if (!bs || !bs.length) return null;
    const minSize = opts.minSize || 9;
    const usedRoofs = opts.usedRoofs || null;
    const rnd = opts.rnd || null;
    const prefDistrict = opts.district || null;

    /* 多轮筛选：优先匹配区位 + 合理高差 + 足够屋顶面积，必要时平滑放宽避免空结果 */
    const passes = [
      { distMul: 1.0, maxDy: 16, requireDistrict: !!prefDistrict, minS: minSize },
      { distMul: 1.25, maxDy: 24, requireDistrict: !!prefDistrict, minS: Math.max(9, minSize - 2) },
      { distMul: 1.45, maxDy: 34, requireDistrict: false, minS: Math.max(9, minSize - 2) },
      { distMul: 2.0, maxDy: 99, requireDistrict: false, minS: 8 },
    ];

    for (const pass of passes) {
      const cands = [];
      for (let i = 0; i < bs.length; i++) {
        const b = bs[i];
        if (!b || b.top < 6.5 || b.top > 52 || b.w < pass.minS || b.d < pass.minS) continue;
        if (usedRoofs && usedRoofs.has(b)) continue;
        const d = Math.hypot(b.cx - ox, b.cz - oz);
        if (d < minDist * 0.8 || d > maxDist * pass.distMul) continue;
        if (Math.abs(b.top - oy) > pass.maxDy) continue;
        if (pass.requireDistrict && this.world.districtAt) {
          const dq = this.world.districtAt(b.cx, b.cz);
          if (!dq || dq.key !== prefDistrict) continue;
        }
        cands.push(b);
      }
      const linked = cands.filter(b => b.connected);
      const pool = linked.length ? linked : cands;
      while (pool.length) {
        const [b] = pool.splice(Math.floor((rnd ? rnd() : Math.random()) * pool.length), 1);
        const spot = this._safeSpotOnRoof(b, rnd);
        if (spot) {
          if (usedRoofs) usedRoofs.add(b);
          return spot;
        }
      }
    }
    return null;
  }

  pickHelipadFrom(ox, oz, oy, usedRoofs) {
    const cols = this.world?.colliders;
    const bs = this.world?.openCity?.buildings;
    if (cols && bs) {
      let best = null;
      let bestScore = 1e9;
      for (const c of cols) {
        if (c.name !== 'hpad' || c.max.y > 52) continue;
        const cx = (c.min.x + c.max.x) * 0.5;
        const cz = (c.min.z + c.max.z) * 0.5;
        const d = Math.hypot(cx - ox, cz - oz);
        if (d < 55 || d > 240) continue;
        const roof = bs.find((b) => cx >= b.x0 && cx <= b.x1 && cz >= b.z0 && cz <= b.z1) || null;
        if (roof && usedRoofs && usedRoofs.has(roof)) continue;
        const sc = Math.abs(d - 120) + Math.abs(c.max.y - oy) * 1.2;
        if (sc < bestScore) {
          bestScore = sc;
          best = { x: cx, y: c.max.y + 0.08, z: cz, roof };
        }
      }
      if (best) {
        if (best.roof && usedRoofs) usedRoofs.add(best.roof);
        return best;
      }
    }
    return this.pickRoofFrom(ox, oz, oy, 80, 165, { district: 'DOWNTOWN', minSize: 12, usedRoofs });
  }

  landmarkPoint(kind) {
    if (kind === 'shard') return { x: 138, y: 118.4, z: -184 };
    if (kind === 'highway') return { x: 60, y: 15.05, z: -161 + 4 };
    if (kind === 'park') return { x: -184, y: 0.1, z: 138 };
    return null;
  }

  _buildSquadSpecs(roof, cx, cz, archetypes, tag, alertImmediate = false) {
    if (!archetypes || !archetypes.length) return [];
    const specs = [];
    const n = archetypes.length;
    const radius = roof ? Math.min(4.8, Math.max(2.0, Math.min(roof.w, roof.d) * 0.28)) : 3.2;
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2 + 0.6;
      const sx = cx + Math.cos(ang) * radius;
      const sz = cz + Math.sin(ang) * radius;
      specs.push({
        x: roof ? clamp(sx, roof.x0 + 1.4, roof.x1 - 1.4) : sx,
        y: roof ? roof.top : undefined,
        z: roof ? clamp(sz, roof.z0 + 1.4, roof.z1 - 1.4) : sz,
        roof,
        archetype: archetypes[i],
        tag,
        patrolRadius: Math.min(6.5, radius + 1.8),
        alertImmediate,
      });
    }
    return specs;
  }

  /* ------------------------------------------------------------- 剧情章节构建 */
  buildStoryMission(chapterIndex) {
    const idx = clamp(chapterIndex, 0, STORY.length - 1);
    const def = STORY[idx];
    const P = this.player;
    let ax = P ? P.pos.x : (this.world?.spawnPoint?.x || 1.5);
    let ay = P ? P.pos.y : (this.world?.spawnPoint?.y || 18);
    let az = P ? P.pos.z : (this.world?.spawnPoint?.z || 0);
    const rnd = mulberry32(7919 * (idx + 1) + 31 * Math.round(ax) + Math.round(az));
    const usedRoofs = new Set();
    let prevSpot = null;
    const stages = [];

    for (let i = 0; i < def.stageDefs.length; i++) {
      const sd = def.stageDefs[i];
      let spot = null;
      if (sd.station !== undefined) {
        const { x, y, z } = this.world.powerCourse.stations[sd.station];
        spot = { x, y, z, roof: null };
      } else if (sd.sameRoof && prevSpot) {
        spot = prevSpot;
      } else if (sd.preferHelipad) {
        spot = this.pickHelipadFrom(ax, az, ay, usedRoofs);
      } else {
        const dr = sd.dist || [70, 130];
        spot = this.pickRoofFrom(ax, az, ay, dr[0], dr[1], {
          rnd, district: sd.district,
          minSize: sd.minSize || 11,
          usedRoofs,
        });
      }
      if (!spot) {
        spot = this.pickRoofFrom(ax, az, ay, 0, 1200, { rnd, minSize: 8 }) || prevSpot || { x: 1.5, y: 18, z: 0, roof: null };
      }

      prevSpot = spot;
      ax = spot.x;
      ay = spot.y;
      az = spot.z;

      stages.push({
        type: sd.type || 'reach',
        station: sd.station,
        x: spot.x,
        y: spot.y + 1.55,
        z: spot.z,
        roof: spot.roof || null,
        label: sd.label,
        hackDuration: sd.hackDuration || 3.2,
        hackProgress: 0,
        squad: sd.squad ? sd.squad.slice() : null,
        ambientSquad: sd.ambientSquad ? sd.ambientSquad.slice() : null,
        squadTag: sd.squadTag || `${def.id}-s${i}`,
        squadSpawned: false,
        totalEnemies: sd.squad ? sd.squad.length : 0,
        alertImmediate: !!sd.alertImmediate,
        alarm: sd.alarm || 0,
        onStartDialogue: sd.onStartDialogue || null,
        onCompleteDialogue: sd.onCompleteDialogue || null,
      });
    }

    return {
      id: def.id,
      kind: 'campaign',
      tag: def.tag,
      chapterNum: def.chapterNum,
      name: def.name,
      enName: def.enName,
      hook: def.hook,
      desc: def.desc,
      enemiesLabel: def.enemiesLabel,
      stages,
      stage: 0,
      timeLimit: def.time,
      timeLeft: def.time,
      reward: { credits: def.reward.credits, xp: def.reward.xp },
      guards: true,
      story: true,
      storyIndex: idx,
      daily: false,
      state: 'offer',
      started: false,
      startedAt: 0,
      introDialogue: def.introDialogue || null,
      completeDialogue: def.completeDialogue || null,
    };
  }

  /* ------------------------------------------------------------- 委托生成 */
  makeMission(kind, opts = {}) {
    const normKind = kind === 'signal' ? 'scout' : kind;
    const P = this.player;
    const ox = P ? P.pos.x : (this.world?.spawnPoint?.x || 0);
    const oy = P ? P.pos.y : (this.world?.spawnPoint?.y || 18);
    const oz = P ? P.pos.z : (this.world?.spawnPoint?.z || 0);
    const dist = opts.dist || [65, 160];
    const used = new Set();
    const rnd = opts.rnd || null;

    const nextRoof = (x, z, y, min, max) => {
      const options = { minSize: 11, usedRoofs: used, rnd };
      return this.pickRoofFrom(x, z, y, min, max, options)
        || this.pickRoofFrom(x, z, y, 0, 1200, options)
        || { x: 1.5, y: 18, z: 0, roof: null };
    };
    const a = nextRoof(ox, oz, oy, 38, 110);
    const b = nextRoof(a.x, a.z, a.y, dist[0], dist[1]);
    const stages = [];

    if (normKind === 'delivery') {
      stages.push({ type: 'reach', x: a.x, y: a.y + 1.55, z: a.z, roof: a.roof, label: '取件点' });
      stages.push({ type: 'reach', x: b.x, y: b.y + 1.55, z: b.z, roof: b.roof, label: '送达屋顶' });
    } else if (normKind === 'evade') {
      stages.push({ type: 'reach', x: a.x, y: a.y + 1.55, z: a.z, roof: a.roof, label: '前往触发点', alarm: 36 });
      stages.push({ type: 'evade', x: b.x, y: b.y + 1.55, z: b.z, roof: b.roof, label: '甩开追捕抵达安全屋', alarm: 36 });
    } else if (normKind === 'courier') {
      /* 升级后的追踪截击：活体护卫队 + 飞行无人机 + 限时转运 */
      const cTag = 'courier-' + uid;
      stages.push({
        type: 'clear',
        x: a.x, y: a.y + 1.55, z: a.z, roof: a.roof,
        label: '截击无人机护卫小队',
        squad: ['patrol', 'pursuit'],
        squadTag: cTag,
        totalEnemies: 2,
        alertImmediate: false,
        hasDrone: true,
        droneFrom: { x: ox, y: oy + 6, z: oz },
      });
      stages.push({
        type: 'reach',
        x: b.x, y: b.y + 1.55, z: b.z, roof: b.roof,
        label: '携带数据盒冲向接应点',
        alarm: 24,
      });
    } else if (normKind === 'scout') {
      const n = opts.points || 3;
      let px = ox, py = oy, pz = oz;
      for (let i = 0; i < n; i++) {
        const cand = nextRoof(px, pz, py, dist[0] * 0.55, dist[1] * 0.9);
        if (cand) {
          px = cand.x; py = cand.y; pz = cand.z;
          stages.push({ type: 'reach', x: cand.x, y: cand.y + 1.55, z: cand.z, roof: cand.roof, label: '信号点 ' + (i + 1) });
        }
      }
      if (!stages.length) stages.push({ type: 'reach', x: a.x, y: a.y + 1.55, z: a.z, roof: a.roof, label: '信号点 1' });
    }

    const time = opts.time || (95 + Math.round(dist[1] * 0.55));
    return {
      id: 'm' + (uid++),
      kind: normKind,
      tag: KIND_INFO[normKind] ? KIND_INFO[normKind].label : '委托',
      name: opts.name || (KIND_INFO[normKind] ? KIND_INFO[normKind].label + '委托' : '城市委托'),
      desc: opts.desc || '完成这条路线，拿回你的报酬。',
      stages,
      stage: 0,
      timeLimit: time,
      timeLeft: time,
      reward: opts.reward || { credits: Math.round(60 + dist[1] * 0.55), xp: Math.round(45 + dist[1] * 0.35) },
      guards: !!opts.guards || normKind === 'courier',
      story: !!opts.story,
      storyIndex: opts.storyIndex,
      daily: !!opts.daily,
      state: 'offer',
      started: false,
      startedAt: 0,
    };
  }

  refreshOffers() {
    const kinds = ['delivery', 'evade', 'scout', 'courier'];
    this.offers = [];
    for (let i = 0; i < 4; i++) {
      const kind = kinds[i % kinds.length];
      const m = this.makeMission(kind, {
        dist: [75, 200],
        time: kind === 'courier' ? 165 : (130 + Math.round(Math.random() * 65)),
      });
      if (kind === 'courier') {
        m.name = pick(['无人机截击', '黑箱抢夺', '伊卡洛斯护送截断']) + ' · 追踪截击';
        m.desc = '拦截低空数据无人机并击倒其护卫（巡逻警 + 追捕警），将芯片带回接应屋顶。';
        m.reward = { credits: 210, xp: 155 };
      } else {
        m.name = pick(['高空快递', '屋顶转场', '阴影中的包裹', '城市脉搏', '断线重连', '夜间班次', '最后的信标']) + ' · ' + m.tag;
        m.desc = pick([
          '收件人不会等你。走屋顶，别走地面。',
          '这一单的路线被 CPF 标记为高风险，保持高速移动。',
          '沿着跑者视觉的红色路线，连续穿过屋顶节点。',
          '包裹很轻，时间很重。',
          '客户要求无接触交付，别留下痕迹。',
        ]);
      }
      this.offers.push(m);
    }
    this.lastRefresh = this.time;
  }

  buildStory() {
    const step = this.getNextStoryIndex();
    this.story = this.buildStoryMission(step);
  }

  buildDaily() {
    const info = dailyInfo();
    const rnd = mulberry32(dailySeed());
    const m = this.makeMission('scout', {
      name: '每日挑战 · ' + new Date().toISOString().slice(5, 10),
      desc: '今日城市挑战：连续抵达 3 个高空信号点，越快越好。每天刷新一次。',
      dist: [90, 195],
      time: 110,
      points: 3,
      reward: { credits: 320, xp: 260 },
      rnd,
    });
    m.daily = true;
    m.done = !!info.done;
    m.best = info.score || 0;
    this.daily = m;
  }

  /* ------------------------------------------------------------- 剧情查询 & 章节启动 */
  getStoryChapters() {
    const prog = clamp(profile.story || 0, 0, STORY.length);
    return STORY.map((def, index) => ({
      index,
      id: def.id,
      chapterNum: def.chapterNum,
      tag: def.tag,
      name: def.name,
      enName: def.enName,
      hook: def.hook,
      desc: def.desc,
      enemiesLabel: def.enemiesLabel,
      reward: def.reward,
      time: def.time,
      stagesCount: def.stageDefs.length,
      unlocked: index <= prog,
      completed: index < prog,
      current: index === Math.min(prog, STORY.length - 1),
    }));
  }

  getNextStoryIndex() {
    return clamp(profile.story || 0, 0, STORY.length - 1);
  }

  startStoryChapter(idx) {
    const targetIdx = clamp(idx !== undefined ? idx : this.getNextStoryIndex(), 0, STORY.length - 1);
    return this.accept({ story: true, storyIndex: targetIdx });
  }

  getStageProgress() {
    const m = this.active;
    if (!m) return { active: false };
    const st = m.stages[m.stage];
    if (!st) return { active: false };
    const P = this.player;
    const dist = P ? Math.hypot(st.x - P.pos.x, st.z - P.pos.z) : 0;
    const combat = this.deps.combat;
    const aliveEnemies = st.type === 'clear' && combat && typeof combat.getMissionAliveCount === 'function'
      ? combat.getMissionAliveCount(st.squadTag)
      : 0;
    return {
      active: true,
      missionId: m.id,
      name: m.name,
      enName: m.enName || '',
      tag: m.tag,
      story: !!m.story,
      storyIndex: m.storyIndex,
      stageIndex: m.stage,
      stageCount: m.stages.length,
      stageType: st.type || 'reach',
      label: st.label,
      hackProgress: st.type === 'hack' ? clamp(st.hackProgress || 0, 0, 1) : 0,
      aliveEnemies,
      totalEnemies: st.totalEnemies || 0,
      dist,
      timeLeft: m.timeLeft,
      timeLimit: m.timeLimit,
      urgency: m.timeLeft < 20,
    };
  }

  /* ------------------------------------------------------------- 清理任务小队 */
  _clearAllMissionSquads() {
    const combat = this.deps.combat;
    if (combat && typeof combat.clearMissionSquad === 'function') {
      for (const tag of this._activeSquadTags) combat.clearMissionSquad(tag);
    }
    this._activeSquadTags.clear();
    this.courierDrone.group.visible = false;
  }

  _activateStage(m, stageIdx) {
    const st = m.stages[stageIdx];
    if (!st) return;
    st.hackProgress = 0;

    const combat = this.deps.combat;
    const squadList = st.squad || st.ambientSquad;
    if (squadList && squadList.length && !st.squadSpawned) {
      if (combat && typeof combat.spawnMissionSquad === 'function') {
        const specs = this._buildSquadSpecs(st.roof, st.x, st.z, squadList, st.squadTag, st.alertImmediate);
        const spawned = combat.spawnMissionSquad(specs);
        st.squadSpawned = true;
        st.totalEnemies = spawned.length;
        if (!spawned.length && st.type === 'clear') st.type = 'reach';
        this._activeSquadTags.add(st.squadTag);
      } else if (st.type === 'clear') {
        /* 容错降级：若无小队 API，自动转为抵达点避免卡死 */
        st.type = 'reach';
      }
    }

    if (st.alarm && combat && typeof combat.raiseAlarm === 'function') {
      combat.raiseAlarm(st.alarm);
      combat.hooks && combat.hooks.onAlarmStart && combat.hooks.onAlarmStart();
    }

    if (st.onStartDialogue) this._emitDialogue(st.onStartDialogue);
    this.updateMarker();
  }

  /* ------------------------------------------------------------- 接受 / 放弃 */
  accept(mission) {
    if (!mission) return false;
    const P = this.player;
    if (!P) return false;
    if (mission.story && (mission.storyIndex ?? 0) > this.getNextStoryIndex()) return false;
    if (this.active) this.abandon(true);
    this.transcript.length = 0;
    this.deps.hooks?.onClearDialogue?.();

    /* 若玩家从任务板接取的是缓存剧情，重新围绕当前位置生成安全屋顶链 */
    if (mission.story) {
      mission = this.buildStoryMission(mission.storyIndex || 0);
      if (mission.chapterNum === 10 && this.deps.combat) this.deps.combat.alarm = 0;
    }
    for (const stage of mission.stages) stage.squadSpawned = false;

    mission.state = 'active';
    mission.stage = 0;
    mission.timeLeft = mission.timeLimit;
    mission.startedAt = this.time;
    mission.started = false;
    this.active = mission;

    if (mission.daily) this.daily = mission;
    else if (mission.story) this.story = mission;
    else {
      const i = this.offers.indexOf(mission);
      if (i >= 0) this.offers.splice(i, 1);
    }

    if (mission.kind === 'evade' && this.deps.combat) {
      this.deps.combat.raiseAlarm(45);
      this.deps.combat.hooks && this.deps.combat.hooks.onAlarmStart && this.deps.combat.hooks.onAlarmStart();
    }

    audio.missionAccept();
    this.deps.hooks && this.deps.hooks.onToast && this.deps.hooks.onToast('◈ 已接受：' + mission.name, 2600);

    if (mission.story) {
      this._emitBanner({
        mode: 'start',
        chapterNum: mission.chapterNum,
        id: mission.id,
        tag: mission.tag,
        title: mission.name,
        enName: mission.enName,
        subtitle: mission.hook,
        enemiesLabel: mission.enemiesLabel,
      });
    }
    if (mission.introDialogue) this._emitDialogue(mission.introDialogue);
    this._activateStage(mission, 0);
    return true;
  }

  abandon(quiet) {
    if (!this.active) return;
    this._clearAllMissionSquads();
    this.deps.hooks?.onClearDialogue?.();
    if (this.active.story || this.active.daily) {
      this.active.state = 'offer';
    } else {
      this.active.state = 'offer';
      this.offers.push(this.active);
    }
    this.active = null;
    this.marker.group.visible = false;
    this.hud.show = false;
    if (!quiet) this.deps.hooks && this.deps.hooks.onToast && this.deps.hooks.onToast('✖ 已放弃任务', 1600);
  }

  /* ------------------------------------------------------------- 更新 */
  update(dt, P) {
    this.time += dt;
    if (!this.active) {
      this.hud.show = false;
      this.marker.group.visible = false;
      this.courierDrone.group.visible = false;
      return;
    }

    const m = this.active;
    if (!m.started) m.started = true;
    m.timeLeft -= dt;
    if (m.timeLeft <= 0) { this.fail('时间耗尽'); return; }

    const st = m.stages[m.stage];
    if (!st) { this.complete(); return; }

    const combat = this.deps.combat;
    let stageDone = false;

    /* 追踪截击无人机动态悬停 */
    if (st.hasDrone) {
      this.courierDrone.group.visible = true;
      this.courierDrone.group.position.set(
        st.x + Math.sin(this.time * 1.4) * 2.4,
        st.y + 3.2 + Math.sin(this.time * 2.8) * 0.45,
        st.z + Math.cos(this.time * 1.4) * 2.4,
      );
      this.courierDrone.group.rotation.y = Math.atan2(3.36 * Math.cos(this.time * 1.4), -2.8 * Math.sin(this.time * 1.4));
      this.courierDrone.group.rotation.z = 0.12 * Math.sin(this.time * 1.4);
      for (const rotor of this.courierDrone.rotors) rotor.rotation.y = this.time * 41 * rotor.userData.direction;
      this.courierDrone.halo.rotation.z = this.time * 3.5;
    } else {
      this.courierDrone.group.visible = false;
    }

    const dx = P.pos.x - st.x;
    const dz = P.pos.z - st.z;
    const dy = (P.pos.y + 1.0) - st.y;
    const dist2 = dx * dx + dz * dz;

    if (st.type === 'clear') {
      if (combat && typeof combat.getMissionAliveCount === 'function') {
        const alive = combat.getMissionAliveCount(st.squadTag);
        if (alive <= 0) {
          stageDone = true;
        } else if (typeof combat.getMissionGuards === 'function') {
          /* 动态将信标指向最近的存活目标敌军 */
          const list = combat.getMissionGuards(st.squadTag);
          if (list.length) {
            let bestG = list[0];
            let bestD = 1e9;
            for (const g of list) {
              const d = (g.pos.x - P.pos.x) ** 2 + (g.pos.z - P.pos.z) ** 2;
              if (d < bestD) { bestD = d; bestG = g; }
            }
            st.x = bestG.pos.x;
            st.y = bestG.y + 1.55;
            st.z = bestG.pos.z;
          }
        }
      } else {
        if (dist2 < 12.0 && Math.abs(dy) < 6.5) stageDone = true;
      }
    } else if (st.type === 'hack') {
      const inRange = st.station !== undefined
        ? P.grounded && dist2 < 2.25 ** 2 && Math.abs(dy) < 1.4
        : dist2 < 22.0 && Math.abs(dy) < 6.0;
      if (inRange) {
        st.hackProgress = clamp((st.hackProgress || 0) + dt / Math.max(0.5, st.hackDuration || 3.2), 0, 1);
        this._hackBeepAcc += dt;
        if (this._hackBeepAcc >= 0.42) {
          this._hackBeepAcc = 0;
          audio.tone({ f0: 760 + st.hackProgress * 580, type: 'sine', dur: 0.06, gain: 0.035 });
        }
        if (st.hackProgress >= 1) {
          stageDone = true;
          if (audio.dataChip) audio.dataChip();
        }
      } else if (st.hackProgress > 0) {
        st.hackProgress = Math.max(0, st.hackProgress - dt * 0.16);
      }
    } else {
      /* reach / evade */
      stageDone = st.station !== undefined
        ? P.grounded && dist2 < 2.25 ** 2 && Math.abs(dy) < 1.4
        : dist2 < 12.25 && Math.abs(dy) < 6.5;
    }

    if (stageDone) {
      if (st.onCompleteDialogue) this._emitDialogue(st.onCompleteDialogue);
      this.burst(st.x, st.y, st.z, st.type === 'hack' ? 0x00d8ff : 0xffd75e);
      m.stage++;
      if (m.id === 'story-6' && [1, 3, 5].includes(m.stage)) {
        audio.tone({ f0: 1150, f1: 1390, type: 'sine', dur: 0.32, gain: 0.075 });
      } else audio.gate(m.stage);
      if (m.stage >= m.stages.length) { this.complete(); return; }
      this._activateStage(m, m.stage);
      const nx = m.stages[m.stage];
      this.deps.hooks && this.deps.hooks.onToast && this.deps.hooks.onToast('◈ ' + nx.label + ' · 还剩 ' + Math.ceil(m.timeLeft) + 's', 2400);
    }

    /* 脱逃阶段：维持警报压迫 */
    if ((m.kind === 'evade' || st.type === 'evade') && combat) {
      if (combat.alarm < 2.5) combat.raiseAlarm(14);
    }

    this.updateMarker();
    this.updateHud(P);
  }

  updateMarker() {
    const m = this.active;
    if (!m) { this.marker.group.visible = false; return; }
    const st = m.stages[m.stage];
    if (!st) { this.marker.group.visible = false; return; }
    this.marker.group.visible = true;
    this.marker.group.position.set(st.x, st.y - 1.25, st.z);

    /* 按阶段类型切换信标颜色：红 = 肃清战斗，青 = 终端接入，金 = 抵达撤离 */
    const col = st.type === 'clear' ? 0xff2a3c : (st.type === 'hack' ? 0x00d4ff : 0xffd75e);
    this.marker.mat.color.setHex(col);
    this.marker.beam.material.color.setHex(col);
    this.marker.beam2.material.color.setHex(col);
  }

  updateHud(P) {
    const m = this.active;
    if (!m) { this.hud.show = false; return; }
    const st = m.stages[m.stage];
    if (!st) { this.hud.show = false; return; }
    const d = Math.hypot(st.x - P.pos.x, st.z - P.pos.z);

    let objText = st.label;
    if (st.type === 'clear' && this.deps.combat && typeof this.deps.combat.getMissionAliveCount === 'function') {
      const alive = this.deps.combat.getMissionAliveCount(st.squadTag);
      objText = `${st.label} (剩余 ${alive}/${st.totalEnemies || alive})`;
    } else if (st.type === 'hack') {
      const pct = Math.round((st.hackProgress || 0) * 100);
      objText = pct > 0 ? `${st.label} · 接入中 ${pct}%` : `${st.label} · 抵近信标保持站位`;
    } else if (m.stage === 0 && m.kind === 'delivery') {
      objText = st.label + ' · 前往取件点';
    }

    this.hud.show = true;
    this.hud.title = m.name;
    this.hud.objective = objText;
    this.hud.distText = Math.round(d) + ' m';
    this.hud.timeText = Math.ceil(m.timeLeft) + ' s';
    this.hud.urgency = m.timeLeft < 20;
    this.hud.stage = m.stage + 1;
    this.hud.stages = m.stages.length;
    this.hud.stageType = st.type || 'reach';
    this.hud.hackProgress = st.hackProgress || 0;
  }

  /* ------------------------------------------------------------- 结算 */
  complete() {
    const m = this.active;
    if (!m) return;
    m.state = 'done';
    const used = m.timeLimit - m.timeLeft;
    let credits = m.reward.credits;
    let xp = m.reward.xp;
    const bonus = Math.min(Math.round(m.timeLeft * 1.5), Math.round(m.reward.credits * 0.6));
    credits += bonus;
    addCredits(credits);
    addXp(xp);

    this._clearAllMissionSquads();
    if (m.kind === 'evade' && this.deps.combat) this.deps.combat.alarm = 0;

    if (m.story) {
      markMissionDone(m.id);
      advanceStory((m.storyIndex || 0) + 1);
      this.buildStory();
      if (m.completeDialogue) this._emitDialogue(m.completeDialogue);
      this._emitBanner({
        mode: 'complete',
        chapterNum: m.chapterNum,
        id: m.id,
        tag: m.tag,
        title: m.name + ' · 完成',
        enName: m.enName,
        subtitle: (m.storyIndex + 1) < STORY.length
          ? '下一章已解锁：' + STORY[m.storyIndex + 1].name
          : '两道闸门已关闭 · 旧港恢复通航 · 全剧终',
        credits,
        xp,
        bonus,
        nextAvailable: (m.storyIndex + 1) < STORY.length,
      });
      this.deps.hooks && this.deps.hooks.onToast && this.deps.hooks.onToast('★ 剧情推进 · ' + m.name, 3400);
    } else if (m.daily) {
      m.done = true;
      m.best = Math.round(used);
      completeDaily(Math.round(used), 0);
      this.buildDaily();
    } else {
      markMissionDone(m.id);
      this.deps.hooks && this.deps.hooks.onToast && this.deps.hooks.onToast('✔ 委托完成 · +' + credits + ' 信用点', 3200);
    }

    audio.missionDone();
    this.burstAll(m);
    this.deps.hooks && this.deps.hooks.onComplete && this.deps.hooks.onComplete(m, credits, xp, bonus);
    this.active = null;
    this.marker.group.visible = false;
    this.hud.show = false;
  }

  fail(reason) {
    const m = this.active;
    if (!m) return;
    this._clearAllMissionSquads();
    m.state = 'failed';
    if (m.story || m.daily) {
      m.timeLeft = m.timeLimit;
      m.stage = 0;
      m.state = 'offer';
      if (m.story) this.story = m; else this.daily = m;
    } else {
      this.offers.push(m);
    }
    if (m.story) {
      this._emitBanner({
        mode: 'fail',
        chapterNum: m.chapterNum,
        id: m.id,
        tag: m.tag,
        title: m.name + ' · 行动中止',
        enName: m.enName,
        subtitle: reason + ' — 打开任务板 [J] 或主菜单随时重开本章节',
      });
    }
    this.deps.hooks && this.deps.hooks.onToast && this.deps.hooks.onToast('✖ 任务失败 · ' + reason, 3000);
    audio.missionFail();
    this.deps.hooks && this.deps.hooks.onFail && this.deps.hooks.onFail(m, reason);
    this.active = null;
    this.marker.group.visible = false;
    this.hud.show = false;
  }

  /* ------------------------------------------------------------- 特效 */
  burst(x, y, z, color = 0xffd75e) {
    if (this.world.burst) {
      this.world.burst(new THREE.Vector3(x, y, z), color, 24, { life: 0.8, spread: 3.8, upBias: 0.85, additive: true, size: 0.14 });
    }
  }

  burstAll(m) {
    for (const st of m.stages) this.burst(st.x, st.y, st.z);
  }

  updateFx(dt, t) {
    if (this.marker.group.visible) {
      const m = this.active;
      const st = m ? m.stages[m.stage] : null;
      const spin = st && st.type === 'hack' && st.hackProgress > 0 ? 4.8 : 1.4;
      this.marker.ring.rotation.z = t * spin;
      this.marker.ring.position.y = Math.sin(t * 2.2) * 0.25;
      this.marker.mat.opacity = 0.65 + Math.sin(t * 4.5) * 0.25;
      this.marker.beam.material.opacity = 0.3 + Math.sin(t * 2.4) * 0.08;
    }
  }

  /* 供既有 UI 使用 */
  storyIndex() { return clamp(profile.story, 0, STORY.length - 1); }
  storyDone() { return profile.story >= STORY.length; }
  storyDefs() { return STORY; }
}

export { STORY };
