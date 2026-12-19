import * as THREE from '../vendor/three.module.js';
import { clamp, rand, pick, mulberry32 } from './util.js';
import { audio } from './audio.js';
import {
  profile, addCredits, addXp, markMissionDone, advanceStory,
  dailySeed, dailyInfo, completeDaily,
} from './profile.js';

/* =========================================================================
   镜之边缘（2008）六章主线剧情战役 · 城市委托 · 每日挑战
   -------------------------------------------------------------------------
   · 6 章连贯主线（story-1 ~ story-6，完整兼容 profile.story >= 6 成就）：
     01 逃离 (Flight)             02 热线 (Heat)
     03 皮兰德洛 (Pirandello Kruger) 04 高处的眼睛 (Surveillance)
     05 凯特 (Kate)               06 碎片大厦 (The Shard)
   · 多阶段目标机制：
     - reach : 抵达屋顶信标
     - clear : 肃清/缴械指定屋顶敌对小队（支持 4 种 CPF / PK / 伊卡洛斯兵种）
     - hack  : 抵近终端/服务器持续接入（可闪避再继续，进度缓慢衰减）
     - evade : 警报拉响下极速撤离至安全屋
   · 加密无线电对话：开场 / 阶段切换 / 战斗遭遇 / 章节结算触发，不打断跑酷
   · 四种自由委托（递送 / 脱逃 / 侦查 / 追踪截击+无人机护卫）与每日挑战
   ========================================================================= */

const STORY = [
  {
    id: 'story-1',
    chapterNum: 1,
    tag: 'CHAPTER 01',
    name: '第一章 · 逃离',
    enName: 'FLIGHT',
    kind: 'campaign',
    hook: '例行屋顶投递突发变故——凯特遭陷害谋杀波普，突破 CPF 巡逻警封锁跃向撤离点。',
    desc: '把信使包裹送抵金融城屋顶；回应凯特的紧急求救，突破 2 名 CPF 巡逻警封锁线并跃向撤离信标。',
    reward: { credits: 160, xp: 120 },
    time: 215,
    enemiesLabel: 'CPF 巡逻警 ×2',
    introDialogue: [
      { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '费丝，今天只是常规屋顶投递。沿着跑者视觉的红色路线把包裹放进信标。', duration: 4.2 },
      { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '收到，墨克。屋顶风很大，但视野很干净——这就出发。', duration: 3.4 },
    ],
    completeDialogue: [
      { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '我脱身了！墨克，凯特绝不可能杀波普，有人把整个现场嫁祸给了她。', duration: 4.2 },
      { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '冷静，费丝。CPF 正在封锁全城，先稳住呼吸——我去查波普案的线头。', duration: 4.2 },
    ],
    stageDefs: [
      {
        type: 'reach',
        label: '投递屋顶信使包裹',
        dist: [50, 95],
        minSize: 10,
        onCompleteDialogue: [
          { speaker: 'KATE', callsign: '凯特 // 紧急频段', text: '费丝！波普死在办公室里，他们把枪塞进我手里——CPF 正在封锁整栋楼！', duration: 4.6 },
          { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '见鬼，屋顶上全是 CPF 蓝衣巡逻警！费丝，前方天台被封锁了！', duration: 3.8 },
        ],
      },
      {
        type: 'clear',
        label: '突破 CPF 巡逻警封锁',
        dist: [65, 115],
        minSize: 12,
        squad: ['patrol', 'patrol'],
        squadTag: 'ch1-cordon',
        onStartDialogue: [
          { speaker: 'MERC', callsign: '墨克 // 战术提示', text: '别停下来硬拼！助跑滑铲扫踢、凌空飞踢，或者贴近正面等武器【红闪】瞬间按 F 缴械！', duration: 5.0 },
        ],
        onCompleteDialogue: [
          { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '封锁线开了！给我一条最近的撤离线，墨克！', duration: 3.2 },
        ],
      },
      {
        type: 'reach',
        label: '跃向屋顶撤离信标',
        dist: [75, 130],
        minSize: 10,
        alarm: 24,
        onStartDialogue: [
          { speaker: 'CPF', callsign: 'CPF-TAC // 截获频段', text: '所有屋顶单位注意，目标信使突破封锁线，立即拦截！', duration: 3.6 },
          { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '别回头，一口气冲到撤离信标——只要你还在高速奔跑，他们就很难打中你！', duration: 4.2 },
        ],
      },
    ],
  },
  {
    id: 'story-2',
    chapterNum: 2,
    tag: 'CHAPTER 02',
    name: '第二章 · 热线',
    enName: 'HEAT',
    kind: 'campaign',
    hook: '穿越金融城屋顶接入杰克奈夫线人终端，突破 CPF 特警火力封锁并甩开全城追捕。',
    desc: '沿金融城屋顶线找到杰克奈夫的加密终端，清除或缴械 CPF 特警守卫，在全城警报下撤离至安全屋。',
    reward: { credits: 220, xp: 170 },
    time: 235,
    enemiesLabel: 'CPF 巡逻警 + 特警小队',
    introDialogue: [
      { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '波普的案子水很深。我联系了老线人杰克奈夫，他在金融城屋顶留了加密终端。', duration: 4.5 },
      { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '杰克奈夫向来只认钱……但为了凯特，我去拿他的情报。', duration: 3.6 },
    ],
    completeDialogue: [
      { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '数据解开了——背后是「皮兰德洛·克鲁格」私营安保集团，他们正在接管 CPF。', duration: 4.5 },
      { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '皮兰德洛·克鲁格……那我们就顺着这条线摸进他们的老巢。', duration: 3.6 },
    ],
    stageDefs: [
      {
        type: 'reach',
        label: '穿越金融城屋顶线',
        dist: [70, 125],
        district: 'DOWNTOWN',
        minSize: 10,
        onCompleteDialogue: [
          { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '小心！前方的终端天台部署了 CPF 特警，他们手里是带激光瞄准的突击步枪。', duration: 4.4 },
        ],
      },
      {
        type: 'clear',
        label: '压制终端 CPF 特警守卫',
        dist: [75, 130],
        district: 'DOWNTOWN',
        minSize: 13,
        squad: ['patrol', 'swat', 'swat'],
        squadTag: 'ch2-swat',
        onStartDialogue: [
          { speaker: 'MERC', callsign: '墨克 // 战术提示', text: '看到红色激光瞄准就立刻侧向冲刺或墙跑，用墙跑飞踢能把特警踢转 180° 直接背袭缴械！', duration: 5.0 },
        ],
      },
      {
        type: 'hack',
        label: '接入杰克奈夫加密终端',
        sameRoof: true,
        hackDuration: 3.4,
        onStartDialogue: [
          { speaker: 'JACKNIFE', callsign: '杰克奈夫 // 匿名中继', text: '想救你妹妹就查查「皮兰德洛·克鲁格」和「伊卡洛斯」……终端连上了，快拿走别牵连我。', duration: 4.6 },
        ],
      },
      {
        type: 'evade',
        label: '摆脱追捕抵达安全屋',
        dist: [105, 165],
        minSize: 10,
        alarm: 40,
        onStartDialogue: [
          { speaker: 'CPF', callsign: 'CPF-TAC // 截获频段', text: '终端遭到非法入侵！增援小队已锁定金融城屋顶，全面封锁！', duration: 3.8 },
          { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '资料到手了！甩开他们，冲回老城方向的安全屋信标！', duration: 3.6 },
        ],
      },
    ],
  },
  {
    id: 'story-3',
    chapterNum: 3,
    tag: 'CHAPTER 03',
    name: '第三章 · 皮兰德洛',
    enName: 'PIRANDELLO KRUGER',
    kind: 'campaign',
    hook: '潜入 PK 安保天台获取「伊卡洛斯计划」黑箱，迎战重装防暴与首名伊卡洛斯追捕警！',
    desc: '潜入皮兰德洛·克鲁格屋顶中枢，击溃特警与重装防暴守卫，窃取黑箱并在撤离途中击退伊卡洛斯追捕警伏击。',
    reward: { credits: 290, xp: 230 },
    time: 255,
    enemiesLabel: '特警 + 重装防暴 + 伊卡洛斯追捕警',
    introDialogue: [
      { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '皮兰德洛·克鲁格把「伊卡洛斯计划」的加密黑箱藏在安保天台，我们必须拿到它。', duration: 4.5 },
      { speaker: 'CELESTE', callsign: '赛莱斯特 // RUNNER-04', text: '费丝，这趟活太危险了……PK 的人不一样，别为了凯特把命搭进去。', duration: 4.2 },
      { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '她是我唯一的家人，赛莱斯特。我不会停手的。', duration: 3.4 },
    ],
    completeDialogue: [
      { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '呼……那种黑衣追捕警居然会跨楼追我！伊卡洛斯计划就是冲着所有信使来的！', duration: 4.6 },
      { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '更糟的是，他们用监控中继锁定了整个屋顶网络。准备瘫痪他们的高空之眼。', duration: 4.4 },
    ],
    stageDefs: [
      {
        type: 'reach',
        label: '潜入 PK 安保天台外围',
        dist: [75, 130],
        minSize: 10,
      },
      {
        type: 'clear',
        label: '击溃特警与重装防暴守卫',
        dist: [75, 135],
        minSize: 13,
        squad: ['swat', 'heavy'],
        squadTag: 'ch3-pk',
        onStartDialogue: [
          { speaker: 'MERC', callsign: '墨克 // 战术警报', text: '注意防暴重装单位！正面轻拳会被防暴盾弹开——用滑铲扫踢、凌空飞踢破防，或绕到背后直接缴械！', duration: 5.2 },
        ],
      },
      {
        type: 'hack',
        label: '下载「伊卡洛斯计划」黑箱',
        sameRoof: true,
        hackDuration: 3.8,
        onCompleteDialogue: [
          { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '天哪……黑箱里全是我们的跑酷路线训练记录！他们训练出了专抓信使的「伊卡洛斯追捕警」！', duration: 5.0 },
        ],
      },
      {
        type: 'clear',
        label: '击退伊卡洛斯追捕警伏击',
        dist: [65, 115],
        minSize: 12,
        squad: ['pursuit', 'patrol'],
        squadTag: 'ch3-icarus',
        alertImmediate: true,
        alarm: 30,
        onStartDialogue: [
          { speaker: 'CPF', callsign: 'ICARUS-01 // 追捕频段', text: '发现目标信使。伊卡洛斯小队切入屋顶，全速拦截！', duration: 3.6 },
          { speaker: 'MERC', callsign: '墨克 // 战术警报', text: '黑红战术服的就是追捕警！他能跨楼追你且会反推正拳——等他电棍红闪按 F，或用飞踢/滑铲制伏！', duration: 5.2 },
        ],
      },
    ],
  },
  {
    id: 'story-4',
    chapterNum: 4,
    tag: 'CHAPTER 04',
    name: '第四章 · 高处的眼睛',
    enName: 'SURVEILLANCE',
    kind: 'campaign',
    hook: '赛莱斯特示警全城通缉升级——依次接入破坏 3 处屋顶监控中继站并肃清终站守军。',
    desc: '穿越城区瘫痪 3 处高空监控中继站，在日益密集的特警与追捕警围堵中肃清终站枢纽。',
    reward: { credits: 340, xp: 270 },
    time: 275,
    enemiesLabel: '特警 + 重装 + 追捕警巡防',
    introDialogue: [
      { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '全城屋顶监控上线了。想要查到凯特的押运路线，必须先瘫痪三处监控中继站。', duration: 4.4 },
      { speaker: 'CELESTE', callsign: '赛莱斯特 // RUNNER-04', text: '费丝，全城通缉已经升到最高级……他们迟早会找到我们所有人的。', duration: 4.2 },
    ],
    completeDialogue: [
      { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '监控网瞎了！我截获了 CPF 的秘密押运调度——凯特正在被转移！', duration: 4.2 },
      { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '把坐标发给我！不管谁挡在前面，我都要把她带回来。', duration: 3.6 },
    ],
    stageDefs: [
      {
        type: 'hack',
        label: '瘫痪监控中继站 1/3',
        dist: [75, 130],
        minSize: 12,
        hackDuration: 3.0,
        ambientSquad: ['patrol', 'swat'],
        squadTag: 'ch4-r1',
        onCompleteDialogue: [
          { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '一号中继离线，干得漂亮！立刻赶往二号站。', duration: 3.2 },
        ],
      },
      {
        type: 'hack',
        label: '瘫痪监控中继站 2/3',
        dist: [85, 145],
        district: 'VIEW',
        minSize: 12,
        hackDuration: 3.2,
        ambientSquad: ['swat', 'pursuit'],
        squadTag: 'ch4-r2',
        onStartDialogue: [
          { speaker: 'CELESTE', callsign: '赛莱斯特 // RUNNER-04', text: '听我说费丝，时代变了……我们这些信使已经没有活路了，为什么还要反抗？', duration: 4.5 },
          { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '赛莱斯特，你这话是什么意思？', duration: 2.8 },
        ],
      },
      {
        type: 'clear',
        label: '肃清终站监控枢纽守军',
        dist: [85, 145],
        minSize: 13,
        squad: ['swat', 'swat', 'heavy'],
        squadTag: 'ch4-boss',
        alarm: 28,
        onStartDialogue: [
          { speaker: 'CPF', callsign: 'CPF-TAC // 截获频段', text: '三号主枢纽进入一级战备！重装防暴与特警小队死守天台！', duration: 3.8 },
        ],
      },
      {
        type: 'hack',
        label: '过载终站中继 3/3',
        sameRoof: true,
        hackDuration: 3.5,
      },
    ],
  },
  {
    id: 'story-5',
    chapterNum: 5,
    tag: 'CHAPTER 05',
    name: '第五章 · 凯特',
    enName: 'KATE',
    kind: 'campaign',
    hook: '赛莱斯特背叛曝光、墨克安全屋遭突袭！高速截击押运信标，连环破防重装与追捕警。',
    desc: '在赛莱斯特倒戈与墨克遇袭的双重危机中全速截击凯特的押运信标，击溃重装防暴与追捕警护卫队。',
    reward: { credits: 420, xp: 340 },
    time: 265,
    enemiesLabel: '伊卡洛斯追捕警 ×3 + 重装防暴 + 特警',
    introDialogue: [
      { speaker: 'CELESTE', callsign: '赛莱斯特 // 加密频道', text: '抱歉，费丝……为了活下去，我加入了伊卡洛斯计划。我已经把你们的位置交出去了。', duration: 4.8 },
      { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '赛莱斯特！你出卖了墨克？！墨克，快撤离安全屋！', duration: 3.8 },
      { speaker: 'MERC', callsign: '墨克 // 剧烈干扰', text: '……枪声……安全屋被破门了！费丝别管我——冲去截击押运信标，救出凯特！', duration: 4.8 },
    ],
    completeDialogue: [
      { speaker: 'KATE', callsign: '凯特 // 微弱信号', text: '费丝……是你吗？他们要把我押上「碎片大厦」顶层停机坪……', duration: 4.4 },
      { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '撑住，凯特！墨克，不管你在哪儿听着——我要杀上碎片大厦了！', duration: 4.2 },
    ],
    stageDefs: [
      {
        type: 'reach',
        label: '高速跨楼截击押运走廊',
        dist: [85, 145],
        minSize: 11,
        alarm: 30,
      },
      {
        type: 'clear',
        label: '突破前锋伊卡洛斯拦截',
        dist: [75, 130],
        minSize: 13,
        squad: ['pursuit', 'pursuit', 'swat'],
        squadTag: 'ch5-van',
        alertImmediate: true,
        onStartDialogue: [
          { speaker: 'CPF', callsign: 'ICARUS-TAC // 截获频段', text: '目标信使正在逼近押运路线，伊卡洛斯前锋小队拦截！', duration: 3.6 },
        ],
      },
      {
        type: 'clear',
        label: '击溃重装防暴与追捕警护卫队',
        dist: [80, 140],
        minSize: 13,
        squad: ['heavy', 'swat', 'pursuit'],
        squadTag: 'ch5-escort',
        alertImmediate: true,
        onStartDialogue: [
          { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '谁也别想拦我！滑铲破盾、红闪缴械——一个不留！', duration: 3.8 },
        ],
      },
      {
        type: 'hack',
        label: '截获凯特押运定位信标',
        sameRoof: true,
        hackDuration: 3.4,
      },
    ],
  },
  {
    id: 'story-6',
    chapterNum: 6,
    tag: 'CHAPTER 06',
    name: '第六章 · 碎片大厦',
    enName: 'THE SHARD',
    kind: 'campaign',
    hook: '终极登顶！摧毁 3 处核心服务器节点，杀出伊卡洛斯围剿抵达天台停机坪救出凯特。',
    desc: '冲上金融城制高点连续摧毁 3 处核心监控服务器，突破特警、重装与追捕警混合围剿，抵达天台停机坪救出凯特。',
    reward: { credits: 600, xp: 520 },
    time: 325,
    enemiesLabel: '全兵种终极围剿（特警/重装/追捕警）',
    introDialogue: [
      { speaker: 'MERC', callsign: '墨克 // 微弱频道', text: '咳……费丝……我还活着。碎片大厦的监控核心就在这片屋顶网络顶端。', duration: 4.6 },
      { speaker: 'MERC', callsign: '墨克 // 微弱频道', text: '过载三处服务器核心，杀上天台停机坪……你知道该怎么做，费丝。', duration: 4.4 },
      { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '撑住，墨克。今晚，我会把这座纯白牢笼的眼睛彻底砸碎。', duration: 4.0 },
    ],
    completeDialogue: [
      { speaker: 'KATE', callsign: '凯特 // 天台停机坪', text: '费丝！你真的赶到了……监控网全灭了，整座城市都在看着这里！', duration: 4.6 },
      { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '一切都结束了，凯特。只要我们还在屋顶奔跑，他们就永远抓不住自由。', duration: 4.8 },
      { speaker: 'MERC', callsign: '墨克 // 调度频道', text: '漂亮的收尾，信使。欢迎回家。', duration: 3.8 },
    ],
    stageDefs: [
      {
        type: 'hack',
        label: '摧毁核心服务器 1/3',
        dist: [80, 140],
        district: 'DOWNTOWN',
        minSize: 12,
        hackDuration: 3.4,
        ambientSquad: ['swat', 'heavy'],
        squadTag: 'ch6-s1',
        alarm: 35,
      },
      {
        type: 'hack',
        label: '摧毁核心服务器 2/3',
        dist: [85, 145],
        district: 'DOWNTOWN',
        minSize: 12,
        hackDuration: 3.4,
        ambientSquad: ['swat', 'pursuit'],
        squadTag: 'ch6-s2',
        onStartDialogue: [
          { speaker: 'CPF', callsign: 'SHARD-SEC // 紧急警报', text: '警告！核心监控阵列正在级联崩溃！所有伊卡洛斯与重装单位立即集结！', duration: 4.2 },
        ],
      },
      {
        type: 'clear',
        label: '突破核心天台终极围剿',
        dist: [85, 145],
        district: 'DOWNTOWN',
        minSize: 14,
        squad: ['swat', 'heavy', 'pursuit', 'pursuit'],
        squadTag: 'ch6-final',
        alertImmediate: true,
        alarm: 45,
        onStartDialogue: [
          { speaker: 'FAITH', callsign: '费丝 // RUNNER-01', text: '特警、重装、追捕警全上来了……那就一鼓作气全放倒！', duration: 3.8 },
        ],
      },
      {
        type: 'hack',
        label: '摧毁核心服务器 3/3',
        sameRoof: true,
        hackDuration: 3.6,
        onCompleteDialogue: [
          { speaker: 'MERC', callsign: '墨克 // 微弱频道', text: '三组核心全部炸毁！停机坪就在前方——冲上去救凯特！', duration: 4.0 },
        ],
      },
      {
        type: 'reach',
        label: '抵达天台停机坪 · 救出凯特',
        dist: [80, 155],
        preferHelipad: true,
        district: 'DOWNTOWN',
        minSize: 12,
        alarm: 30,
      },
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
      new THREE.OctahedronGeometry(0.52, 0),
      new THREE.MeshStandardMaterial({ color: 0x1a222b, roughness: 0.3, metalness: 0.7 }),
    );
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.82, 0.05, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0xff3b47, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    halo.rotation.x = Math.PI / 2;
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.2, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0x00d8ff }),
    );
    core.position.set(0, -0.32, 0);
    g.add(hull, halo, core);
    g.visible = false;
    g.layers.set(1);
    this.scene.add(g);
    return { group: g, halo };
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
        if (spot) return { x: spot[0], y: spot[1], z: spot[2], roof: b };
      }
      return { x, y: b.top + 0.06, z, roof: b };
    }
    return { x: b.cx, y: b.top + 0.06, z: b.cz, roof: b };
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
      if (cands.length) {
        const b = cands[Math.floor((rnd ? rnd() : Math.random()) * cands.length)];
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
    const usedRoofs = new Set();
    let prevSpot = null;
    const stages = [];

    for (let i = 0; i < def.stageDefs.length; i++) {
      const sd = def.stageDefs[i];
      let spot = null;
      if (sd.sameRoof && prevSpot) {
        spot = prevSpot;
      } else if (sd.preferHelipad) {
        spot = this.pickHelipadFrom(ax, az, ay, usedRoofs);
      } else {
        const dr = sd.dist || [70, 130];
        spot = this.pickRoofFrom(ax, az, ay, dr[0], dr[1], {
          district: sd.district,
          minSize: sd.minSize || 11,
          usedRoofs,
        });
      }
      if (!spot) {
        spot = prevSpot || { x: ax + 45, y: Math.max(12, ay), z: az + 20, roof: null };
      }

      prevSpot = spot;
      ax = spot.x;
      ay = spot.y;
      az = spot.z;

      stages.push({
        type: sd.type || 'reach',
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

    const a = this.pickRoofFrom(ox, oz, oy, 38, 110, { minSize: 11, usedRoofs: used, rnd }) || { x: ox + 40, y: 16, z: oz, roof: null };
    const b = this.pickRoofFrom(a.x, a.z, a.y, dist[0], dist[1], { minSize: 11, usedRoofs: used, rnd }) || { x: a.x + 80, y: 16, z: a.z, roof: null };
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
        const cand = this.pickRoofFrom(px, pz, py, dist[0] * 0.55, dist[1] * 0.9, { minSize: 10, usedRoofs: used, rnd });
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
    const m = this.buildStoryMission(targetIdx);
    this.story = m;
    return this.accept(m);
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
        st.totalEnemies = spawned.length || squadList.length;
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
    if (this.active) this.abandon(true);

    /* 若玩家从任务板接取的是缓存剧情，重新围绕当前位置生成安全屋顶链 */
    if (mission.story && (!mission.stages || !mission.stages.length || mission.state === 'done')) {
      mission = this.buildStoryMission(mission.storyIndex || 0);
    } else if (mission.story) {
      for (const st of mission.stages) {
        st.squadSpawned = false;
        st.hackProgress = 0;
      }
    }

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
      this.courierDrone.group.rotation.y = this.time * 1.6;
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
      const inRange = dist2 < 22.0 && Math.abs(dy) < 6.0;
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
      if (dist2 < 12.25 && Math.abs(dy) < 6.5) stageDone = true;
    }

    if (stageDone) {
      if (st.onCompleteDialogue) this._emitDialogue(st.onCompleteDialogue);
      this.burst(st.x, st.y, st.z, st.type === 'hack' ? 0x00d8ff : 0xffd75e);
      m.stage++;
      audio.gate(m.stage);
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
          : '六章主线战役全部通关！城市的天台属于你。',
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
