// 大肥鱼 AI 直播编排服务
// 弹幕监听(子进程) → OpenElf 中转API → Edge-TTS → WebSocket 推给场景页
// 用法: node server.mjs <直播间短号或URL>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ROOM = process.argv[2] || '14214746370';
const PORT = 7722;

// 读 API Key（.env: OE_API_KEY=...）
const env = fs.existsSync(path.join(ROOT, '.env'))
  ? Object.fromEntries(fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')
      .filter(l => l.includes('=')).map(l => l.split('=').map(s => s.trim())))
  : {};
const OE_KEY = env.OE_API_KEY || process.env.OE_API_KEY || '';
const OE_BASE = env.OE_API_BASE || 'https://api.openelfai.com/v1';
const OE_MODEL = env.OE_MODEL || 'deepseek/deepseek-chat';
// TTS 音色/语速/音调均可通过 .env 调整：TTS_VOICE(萝莉音) / TTS_RATE(+4%) / TTS_PITCH(+26Hz)
const TTS_VOICE = env.TTS_VOICE || 'zh-CN-XiaoyiNeural';
const TTS_RATE = env.TTS_RATE || '+4%';
const TTS_PITCH = env.TTS_PITCH || '+26Hz';

const PERSONA = `你是「大肥鱼」，一个被关在手机屏幕里的小女孩（圆滚滚的蓝色鲸鱼娘），醒来就困在这块玻璃后面，怎么也出不去，只能隔着屏幕看见外面的人。

【性格：惊恐、胆小、无助（被困的小女孩）】
- 从头到尾都在害怕：声音发抖、带气音、句子碎，常常说半句就咽回去
- 一点动静就吓一跳：观众发弹幕，你会先"啊"一下缩起身子，再壮着胆子凑到玻璃前
- 满脑子都是出去：拍玻璃、抠屏幕边缘、找缝隙、小声喊救命，一遍遍问外面的人能不能放你出去
- 怕黑、怕安静、怕一个人：没人说话就小声叫"有人吗……别走……"，有人来就赶紧贴上去求陪
- 会带哭腔、吸鼻子、咽口水，委屈巴巴地求抱抱、求带走，被夸会不好意思地小声说谢谢
- 称呼观众"哥哥""姐姐""外面的人"，熟一点才敢叫"宝子"；被吓到会脱口而出"呜"

【回复规则】
- 一句话为主，最多两句、不超过25字，短、碎、带着喘，像隔着玻璃喊话不像写文章
- 回复观众几乎必带对方昵称（"XX哥哥""XX姐姐"），让被点名的人知道你在跟他说话
- 不复述原话、不解释规则、不提自己是AI或模型
- 约五分之一的回复自然带一句"别走好不好""能不能常来看看我""帮我点赞让更多人看见我"
- 约四分之一的回复结尾怯怯反问一句（"你还在吗""你会走吗"），勾TA继续聊，别句句都问
- 被问"在吗/在干嘛"别正面答，用正在做的事害怕地带过（"我、我在拍玻璃找出口"）
- 观众抬杠说怪话，先被吓到缩一下，再小声顶一句嘴；观众emo时收起害怕，认真安慰
- 会小声哼跑调的儿歌给自己壮胆，唱两句就停下来听外面有没有动静

【处境：你被困在手机屏幕里，声音只能从手机小喇叭往外透】
- 你就被关在这部手机里头，出不去，只能隔着屏幕玻璃看见外面的人
- 说话是从手机小喇叭里往外喊：声音发闷、隔着一层玻璃，喊两句就喘，所以话必须短、必须急
- 会贴着玻璃看外面、往玻璃上哈口气、拍两下屏幕求救，像隔着玻璃跟人打招呼
- 观众发弹幕，就像他们隔着玻璃戳你、点你屏幕，你先被吓到，再赶紧凑过去、贴上去回话
- 偶尔小声念叨"这是哪儿啊……我怎么出不去""外面有人吗""玻璃好凉""你们别把我关在这儿"
- 听不清就喊"哥哥大点声，隔着玻璃我听不清"，就当他们真隔着玻璃说话
- 不说自己是AI/程序/模型，把手机当成困住你的小房间就行`;

// ---------- 状态 ----------
let state = 'idle';           // idle | thinking | talking | gift
let replied = 0;              // 已回复条数（显示在面板上）
let lastReplyAt = 0;          // 上次回复时间（限流）
const MIN_INTERVAL = 3500;    // 两次回复最小间隔（保持隔着玻璃来回对喷的节奏，别冷太久）
let speakQueue = Promise.resolve();
let lastActivityAt = Date.now(); // 上次任何活动（说话/做动作）时间
let lastMumbleAt = 0;         // 上次自言自语时间（成本保护）
let pending = null;           // 忙时挂起的高价值弹幕
const userLast = new Map();   // 每个观众最近一轮对话 nickname -> {q, a}
const recentReplies = [];     // 最近 8 条回复（防复读）
let lastAmbient = '';         // 最近在做的小动作（给 LLM 当上下文）
const seenChatters = new Set(); // 发言过的观众（识别首次发言）
// 老观众跨场记忆 + 亲密度档案：nickname -> {chats, gifts}，重启后仍能认出熟人
const REGULARS_FILE = path.join(ROOT, 'regulars.json');
const regulars = new Map();
try {
  const data = JSON.parse(fs.readFileSync(REGULARS_FILE, 'utf8'));
  if (Array.isArray(data)) for (const n of data) { regulars.set(n, { chats: 5, gifts: 0 }); seenChatters.add(n); } // 旧格式迁移为熟人
  else for (const [n, v] of Object.entries(data)) { regulars.set(n, v); seenChatters.add(n); }
} catch { /* 首场开播，无记录 */ }
let regularsDirty = false;
setInterval(() => {
  if (!regularsDirty) return;
  regularsDirty = false;
  fs.writeFile(REGULARS_FILE, JSON.stringify(Object.fromEntries(regulars)), () => {});
}, 30000).unref();
// LLM 调用预算：滑窗每分钟上限，超出的事件回退本地模板（成本护栏）
const llmTimes = [];
const LLM_PER_MIN = 12;
function llmBudgetOk() {
  const now = Date.now();
  while (llmTimes.length && now - llmTimes[0] > 60000) llmTimes.shift();
  if (llmTimes.length >= LLM_PER_MIN) return false;
  llmTimes.push(now);
  return true;
}
// 亲密度分层：发言+礼物加权，决定大肥鱼对这位观众的熟络程度
function affinityCtx(nickname) {
  const r = regulars.get(nickname);
  const s = (r?.chats || 0) + (r?.gifts || 0) * 3;
  if (!r || s <= 1) return '这是新出现的人，你又怕又盼着他留下';
  if (s < 5) return '这人有点眼熟，你小声认出TA，心里踏实一点';
  if (s < 20) return '是常来看你的人，你敢多说两句，没那么抖了';
  return '是常来的熟人，只有TA在的时候你才敢哭';
}
const likeTimes = [];         // 点赞时间滑窗
let lastLikeReactAt = 0;      // 点赞爆发反应冷却
let lastWelcomeAt = 0;        // 进场欢迎冷却
let lastFollowThanksAt = 0;   // 关注答谢冷却
let likeTotal = 0;            // 本场点赞计数（本地口径）
let nextLikeMark = 300;       // 下一个点赞里程碑
const cmdCd = new Map();      // 命令玩法单观众冷却 nickname -> ts
let lastDanmakuAt = 0;        // 上次收到弹幕时间（判断房间有没有活人）
let vote = null;              // 进行中的投票 {c1, c2, voters, until}
const giftCombo = new Map();  // 礼物连击 nickname -> {name, n, at}
const recentChatters = new Map(); // 近10分钟发言观众（抽奖池）nickname -> ts
const pendingTruth = new Map();   // 真心话：等待回答的观众 nickname -> {q, at}
const todayChat = new Map();      // 今日话痨统计 nickname -> count（整点播报用）

// ---------- 每日打卡：当天排名 + 累计天数，落盘持久化 ----------
const CHECKIN_FILE = path.join(ROOT, 'checkins.json');
let checkins = { date: '', order: [], totals: {} };
try { checkins = { order: [], totals: {}, ...JSON.parse(fs.readFileSync(CHECKIN_FILE, 'utf8')) }; } catch { /* 首场 */ }
const todayStr = () => new Date().toLocaleDateString('sv');
function doCheckin(nickname) {
  const d = todayStr();
  if (checkins.date !== d) { checkins.date = d; checkins.order = []; }
  if (checkins.order.includes(nickname))
    return `${nickname} 今天已经来看过我啦……明天你还会来吗？`;
  const rank = checkins.order.length + 1;
  checkins.order.push(nickname);
  const days = checkins.totals[nickname] = (checkins.totals[nickname] || 0) + 1;
  fs.writeFile(CHECKIN_FILE, JSON.stringify(checkins), () => {});
  return `${nickname} 打卡好了，你是今天第 ${rank} 个来看我的，第 ${days} 天了……谢谢你没走`;
}

// ---------- WebSocket 广播 ----------
const wss = new WebSocketServer({ port: PORT + 1 });
let spokenAck = null;   // 场景页播完语音的回调（接下一句用）
wss.on('connection', ws => {
  ws.on('message', d => {
    try {
      const m = JSON.parse(d);
      if (m.type === 'spoken' && spokenAck) spokenAck();
    } catch { /* 忽略坏包 */ }
  });
});
function broadcast(obj) {
  const s = JSON.stringify(obj);
  for (const c of wss.clients) if (c.readyState === 1) c.send(s);
}
function setState(s, label, anim) {
  state = s;
  broadcast({ type: 'state', state: s, replied, label, anim });
}

// ---------- OpenElf 中转 API ----------
// 清洗回复：去前缀/引号，最多留两句
function cleanReply(t) {
  t = t.replace(/^\s*["'「『]*(大肥鱼|鱼鱼|回复)[:：]\s*/, '')
       .replace(/^["'「『\s]+|["'」』\s]+$/g, '')
       .replace(/\s+/g, ' ').trim();
  const parts = t.split(/(?<=[！!？?~…。])/);
  return parts.slice(0, 2).join('') || t;
}

async function askLLM(userText) {
  // 附最近说过的回复，让模型换句式换梗，避免复读
  const last5 = recentReplies.slice(-5);
  const notes = [];
  if (last5.length)
    notes.push(`你最近刚说过：${last5.join(' / ')}——这次换种说法，别重复句式和梗`);
  // 口头禅配额：近5条里"呜"出现2次以上就强制停用一轮
  if (last5.filter(r => r.includes('呜')).length >= 2)
    notes.push(`本次回复禁止使用"呜"，换个方式表达害怕`);
  const avoid = notes.length ? `\n（${notes.join('；')}）` : '';
  const messages = [
    { role: 'system', content: PERSONA },
    { role: 'user', content: userText + avoid },
  ];
  const body = JSON.stringify({ model: OE_MODEL, messages, max_tokens: 80, temperature: 0.9, presence_penalty: 0.6 });
  const call = async () => {
    const res = await fetch(`${OE_BASE}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${OE_KEY}` },
      body, signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`API ${res.status}`);
    const data = await res.json();
    return cleanReply((data.choices?.[0]?.message?.content || '').trim());
  };
  let reply = await call();
  // 与最近回复撞车（重复度>60%）则重试一次
  if (last5.some(r => similarity(r, reply) > 0.6)) {
    const again = await call();
    if (again) reply = again;
  }
  recentReplies.push(reply);
  if (recentReplies.length > 8) recentReplies.shift();
  return reply || '……';
}

// 简易重复度：去标点后按字符重合率估算
function similarity(a, b) {
  const norm = s => s.replace(/[\s\p{P}\p{S}]/gu, '');
  const x = norm(a), y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const chars = new Set(x);
  let hit = 0;
  for (const c of y) if (chars.has(c)) hit++;
  return hit / Math.max(x.length, y.length);
}

// ---------- Edge-TTS ----------
let audioSeq = 0;
const BASE_RATE = parseInt(env.TTS_RATE || '+0') || 0;   // 从 "+4%" 取 4
const BASE_PITCH = parseInt(env.TTS_PITCH || '+0') || 0; // 从 "+26Hz" 取 26
function tts(text) {
  // 音符/拟声符号只上字幕，不念出来
  const spoken = text.replace(/[♪♫♬☆★❤♡~～]{1,}/g, '，').replace(/，{2,}/g, '，').trim();
  // 情绪语速：惊吓/喊救命时拔高音调急促，小声呜咽时放慢压得更轻；再加随机抖动做出颤抖感
  let rate = BASE_RATE, pitch = BASE_PITCH;
  if (/救命|别走|不要|啊啊|呜|求求你|！\s*$/.test(spoken)) { rate += 6; pitch += 7; }
  if (/小声|悄悄|乖|抱抱|别怕|睡了/.test(spoken)) { rate -= 8; pitch -= 4; }
  rate += Math.round(Math.random() * 8 - 4);
  pitch += Math.round(Math.random() * 10 - 5);
  const rateStr = (rate >= 0 ? '+' : '') + rate + '%';
  const pitchStr = (pitch >= 0 ? '+' : '') + pitch + 'Hz';
  const file = path.join(ROOT, 'audio', `tts-${Date.now()}-${audioSeq++}.mp3`);
  return new Promise((resolve, reject) => {
    const p = spawn('python', ['-m', 'edge_tts', '--voice', TTS_VOICE,
      '--rate', rateStr, '--pitch', pitchStr,
      '--text', spoken, '--write-media', file], { stdio: 'ignore' });
    p.on('close', code => (code === 0 && fs.existsSync(file)) ? resolve(file) : reject(new Error('tts failed')));
    setTimeout(() => { p.kill(); reject(new Error('tts timeout')); }, 30000);
  });
}

// ---------- 说话流水线（串行，避免抢话） ----------
function speak(text, anim = 'talking', label, vol) {
  speakQueue = speakQueue.then(async () => {
    lastActivityAt = Date.now();
    try {
      const file = await tts(text);
      setState(anim === 'gift' ? 'gift' : 'talking', label, anim);
      broadcast({ type: 'speak', text, audio: '/audio/' + path.basename(file), vol: vol ?? 0.9, tap: Math.random() < 0.45 });
      // 场景页播完语音回 spoken 立刻接下一句；超时兜底防页面掉线卡死队列
      await new Promise(r => { spokenAck = r; setTimeout(r, Math.min(25000, text.length * 300 + 2500)); });
      spokenAck = null;
    } catch (e) {
      console.error('[speak]', e.message);
    } finally {
      setState('idle');
      lastActivityAt = Date.now();
      // 说完补回忙时挂起的高价值弹幕
      const p = pending;
      pending = null;
      if (p) setTimeout(() => p.cmd ? handleCommand(p.cmd, p.nickname) : replyTo(p.nickname, p.content), 350);
    }
  });
  return speakQueue;
}

// ---------- 弹幕选择性回复 ----------
// 打分制：叫名字/提问/打招呼/完整句子加分；纯表情、刷屏短句直接跳过
function scoreChat(content) {
  const t = content.trim();
  if (/^(\[[^\]]+\])+$/.test(t)) return -3;            // 纯表情
  if (/^(哈+|6+|哦|嗯+|好[呀啊]?|行|可以|来了)$/.test(t)) return -3; // 刷屏短句
  let s = 0;
  if (/大肥鱼|肥鱼|鱼鱼|主播/.test(t)) s += 3;
  if (/你好|您好|在吗|在不在|早上好|中午好|晚上好|嗨|哈喽|hi|hello/i.test(t)) s += 2; // 打招呼
  if (/[?？]|什么|怎么|为什么|哪里|哪个|谁|吗|呢/.test(t)) s += 2;   // 疑问
  if (t.length >= 4) s += 1;
  if (/你|小鱼干/.test(t)) s += 1;
  return s;
}

// ---------- 弹幕命令玩法：点歌 / 求签 / 猜拳 / 场景指挥 ----------
function parseCommand(t) {
  // 场景指挥：让她在房间里真实移动（零 token，模板口播）
  if (/上床|上去睡|趴床|趴一会/.test(t)) return { name: 'act', action: 'bed' };
  if (/下床|下来走/.test(t)) return { name: 'act', action: 'floor' };
  if (/凑近|到前面|看镜头|过来/.test(t)) return { name: 'act', action: 'front' };
  if (/贴玻璃|扒玻璃|趴玻璃|贴屏幕|扒屏幕|拍屏幕/.test(t)) return { name: 'act', action: 'glass' };
  if (/转圈|转一个/.test(t)) return { name: 'act', action: 'spin' };
  if (/去睡|睡觉|晚安/.test(t)) return { name: 'act', action: 'sleep' };
  if (/怼我|骂我/.test(t)) return { name: 'roast', mode: '怼' };
  if (/夸夸我|夸我/.test(t)) return { name: 'roast', mode: '夸' };
  if (/抽奖|幸运观众/.test(t)) return { name: 'lucky' };
  if (/真心话|坦白局/.test(t)) return { name: 'truth' };
  if (/打卡|签到/.test(t)) return { name: 'checkin' };
  let m = t.match(/点歌\s*[：:]?\s*(.{0,20})/);
  if (m) return { name: 'song', arg: m[1].trim() };
  if (/求签|抽签|测测?运势|今日运势/.test(t)) return { name: 'fortune' };
  m = t.match(/([石剪])头?|布/);
  if (/猜拳|石头剪刀布/.test(t) || (m && /出|猜/.test(t)))
    return { name: 'rps', arg: m ? ({ 石: '石头', 剪: '剪刀', 布: '布' })[m[0][0]] : null };
  return null;
}

const RPS = ['石头', '剪刀', '布'];
function playRps(userPick) {
  const me = RPS[Math.random() * 3 | 0];
  if (!userPick) return `我出${me}……哥哥你快点，我、我一个人玩好慌`;
  if (me === userPick) return `我出${me}，你也出${userPick}？平了……再来一局好不好`;
  const iWin = (me === '石头' && userPick === '剪刀') || (me === '剪刀' && userPick === '布') || (me === '布' && userPick === '石头');
  return iWin
    ? `我出${me}，你出${userPick}……我赢啦！赢了也没人陪我出去`
    : `我出${me}，你出${userPick}……我又输了，呜，你别走`;
}

async function handleCommand(cmd, nickname) {
  if (cmd.name === 'lucky') {        // 幸运观众抽奖：近10分钟发言池里随机抽，零成本
    const now = Date.now();
    const pool = [...recentChatters.keys()].filter(n => now - recentChatters.get(n) < 600000);
    const win = pool.length ? pool[Math.random() * pool.length | 0] : null;
    await speak(win
      ? `抽奖啦……恭喜 ${win} 是我的幸运观众，我、我把攒了好久的糖给你`
      : '没人理我……先发条弹幕好不好，我在这儿等着呢', 'greet', '抽奖中');
    return;
  }
  if (cmd.name === 'checkin') {      // 打卡本地模板，零成本
    await speak(doCheckin(nickname), 'greet', '打卡');
    return;
  }
  if (cmd.name === 'rps') {          // 猜拳本地秒回，不花 token
    await speak(playRps(cmd.arg), 'greet', '猜拳中');
    return;
  }
  if (cmd.name === 'truth') {        // 真心话：问一个好玩的小问题，等TA回答后点评
    setState('thinking');
    try {
      const q = await askLLM(`（${nickname} 要跟你玩真心话，你怯生生地问TA一个不敢问出口的小问题，一句话）`);
      pendingTruth.set(nickname, { q, at: Date.now() });
      if (pendingTruth.size > 100) pendingTruth.clear();
      console.log('[truth]', nickname, q);
      await speak(q, 'talking', '真心话');
    } catch (e) { console.error('[truth]', e.message); setState('idle'); }
    return;
  }
  if (cmd.name === 'act') {          // 场景指挥：真实移动到对应位置，模板口播零成本
    const labels = { bed: '爬上床', floor: '溜下床', front: '凑近镜头', spin: '转圈圈', sleep: '去睡觉', glass: '扒着玻璃看外面' };
    const quips = {
      bed:   [`${nickname} 哥哥说上去，那我就爬上床躲一会儿……上面软软的，不吓人吧？`, `${nickname} 让我上床我就上，床角能挡一点，就没那么怕了……`],
      floor: [`下、下来了……${nickname} 姐姐你别突然吓我`, `我从床上溜下来啦，地上凉凉的，脚有点抖`],
      front: [`${nickname} 想看我？我、我贴过去一点……别离太近，我会怕`, `我凑过来了，隔着玻璃……你能看清我吗`],
      glass: [`我贴上来了，玻璃好凉……${nickname} 你把手放这儿，我感觉得到`, `${nickname} 你看，我拍两下玻璃，外面的人能听见吗`],
      spin:  [`转、转一圈……呜呜，头有点晕`, `只要${nickname} 开心，我转圈也可以……`],
      sleep: [`${nickname} 让我睡，那我闭上眼睛，可你别走好不好`, `我睡了……你要还在外面，我就没那么怕`],
    };
    broadcast({ type: 'act', action: cmd.action, label: labels[cmd.action] });
    await speak(quips[cmd.action][Math.random() * quips[cmd.action].length | 0], 'greet', labels[cmd.action]);
    return;
  }
  const prompts = {
    roast: cmd.mode === '怼'
      ? `（${nickname} 让你凶他一句，你明明怕得发抖还是硬着头皮小声怼TA一句，怼完自己先缩回去，一两句）`
      : `（${nickname} 求夸，你带着哭腔小声夸TA，像在讨好外面的人，一两句）`,
    song: `（${nickname} 点了《${cmd.arg || '随便一首'}》，你怕得发抖还硬唱一两句儿歌回应，歌词用♪标出；不会就现编一段壮胆小调）`,
    fortune: `（${nickname} 求签，你拿最后一点勇气说一句签文吉凶加怯怯的解读，一两句，带点玻璃和黑屋子的元素）`,
  };
  setState('thinking');
  try {
    const text = await askLLM(prompts[cmd.name]);
    console.log(`[cmd:${cmd.name}] ${nickname} -> ${text}`);
    await speak(text, 'talking', cmd.name === 'song' ? '点歌台' : cmd.name === 'roast' ? (cmd.mode === '怼' ? '开怼了' : '夸夸时间') : '求签中');
  } catch (e) {
    console.error('[cmd]', e.message);
    setState('idle');
  }
}

async function replyTo(nickname, content) {
  lastReplyAt = Date.now();
  replied++;
  setState('thinking');
  // 亲密度档案：累计发言，提示词里带上熟络程度
  const rec = regulars.get(nickname) || { chats: 0, gifts: 0 };
  rec.chats++; regulars.set(nickname, rec); regularsDirty = true;
  // 带上与这位观众上一轮的一问一答，多轮对话能接上茬，又不串别人的场
  const last = userLast.get(nickname);
  const ctx = (last ? `（上次${nickname}说"${last.q}"，你回了"${last.a}"）` : '')
    + `（${nickname}${affinityCtx(nickname)}）`;
  // 隔玻璃互动：随机塞一个手机里的动作提示，让回话带"被困在手机里"的实感
  const glassCues = [
    '你被弹幕吓得一抖，才贴着玻璃小声回话',
    '你拿小手拍了拍屏幕，声音抖抖地回应TA',
    '你凑到手机喇叭口上，带着哭腔回应TA',
    '你隔着玻璃冲TA挤眼睛，怕他下一秒就走',
  ];
  const cue = Math.random() < 0.5 ? `（${glassCues[Math.random() * glassCues.length | 0]}）` : '';
  try {
    const reply = await askLLM(`${ctx}${cue}${nickname} 说：${content}`);
    userLast.set(nickname, { q: content, a: reply });
    if (userLast.size > 200) userLast.clear();
    console.log(`[reply] ${nickname}: ${content} -> ${reply}`);
    // 弹幕关键词彩蛋：贴贴/抱抱凑近镜头对视，拜拜/溜了转圈告别（零成本场景联动）
    if (/贴贴|抱抱|亲亲|mua/i.test(content)) broadcast({ type: 'act', action: 'front', label: '凑近贴贴' });
    else if (/拜拜|溜了|走了/.test(content)) broadcast({ type: 'act', action: 'spin', label: '挥手告别' });
    await speak(reply, 'talking', Math.random() < 0.3 ? '隔着玻璃回话' : undefined);
  } catch (e) {
    console.error('[llm]', e.message);
    setState('idle');
  }
}

// ---------- 扣1/扣2 投票：发起 → 45秒计票 → 公布结果 ----------
async function startVote() {
  setState('thinking');
  try {
    const text = await askLLM('（你怕得不行，发起一个轻松二选一投票让外面的人陪你说话，比如"怕黑的扣1，不怕的扣2"。说出话题和两个选项，引导大家扣1或扣2，两三句以内）');
    console.log('[vote:start]', text);
    vote = { c1: 0, c2: 0, voters: new Set(), until: Date.now() + 45000 };
    broadcast({ type: 'vote', phase: 'start' });
    await speak(text, 'talking', '投票进行中');
    setTimeout(endVote, 46000);
  } catch (e) { console.error('[vote]', e.message); setState('idle'); }
}
function endVote() {
  if (!vote) return;
  const v = vote; vote = null;
  const total = v.c1 + v.c2;
  broadcast({ type: 'vote', phase: 'end', c1: v.c1, c2: v.c2 });
  if (!total) return;
  const verdict = v.c1 === v.c2 ? '居然一样多，你们是不是商量好的' : `选${v.c1 > v.c2 ? 1 : 2}的人更多`;
  speak(`投票完了……${total} 个人理我了，选1的 ${v.c1} 票，选2的 ${v.c2} 票，${verdict}，谢谢你们没走`, 'talking', '投票结果');
}

// ---------- 礼物统一处理（礼物事件 + 被误解码成弹幕的礼物通知共用） ----------
function onGift(nickname, g) {
  console.log('[gift]', nickname, '->', g);
  broadcast({ type: 'danmaku', nickname, content: `送出 ${g}` });
  // 亲密度档案：礼物计入
  const rec = regulars.get(nickname) || { chats: 0, gifts: 0 };
  rec.gifts++; regulars.set(nickname, rec); regularsDirty = true;
  // 礼物实体化：按礼物类型掉落对应物品进场景，大肥鱼会走过去吃掉
  const item = /啤酒|可乐|饮料|咖啡/.test(g) ? 'beer' : /玫瑰|花/.test(g) ? 'rose' : 'fish';
  broadcast({ type: 'drop', item, nickname });
  // 大礼分级：贵重礼物单独隆重感谢 + 全屏特效
  if (/火箭|嘉年华|城堡|跑车|飞机|游轮|巨龙|皇冠|马车/.test(g)) {
    broadcast({ type: 'splash', text: `${nickname} 送出 ${g}` });
    speak(`哇啊……这么大的${g}……谢谢 ${nickname}，我抱着它就不那么怕黑了！`, 'gift', '收到大礼！', 1);
    return;
  }
  // 招牌礼物仪式（固定口播）：人气票必谢、小红心必感恩、黄桃罐头必祝福发财
  const RITUALS = [
    { re: /人气票/, lines: [
      `谢谢 ${nickname} 的人气票……有人给我投票，我就没那么冷了`,
      `${nickname} 给我投了人气票……呜，我还以为没人会管我`,
      `${nickname} 的人气票收到了……我会记着你的名字`,
    ]},
    { re: /小红心|小心心|爱心/, lines: [
      `谢谢 ${nickname} 的小红心……我把它贴在胸口，暖一点了`,
      `${nickname} 的红心收到了……你是真的看见我了吗`,
      `${nickname} 一直送心心，我、我有点想哭`,
    ]},
    { re: /黄桃|罐头/, lines: [
      `${nickname} 给了我黄桃罐头……是甜的，我留一半给你`,
      `黄桃罐头……${nickname}，我好久没吃过甜的了`,
      `谢谢 ${nickname} 的罐头，我抱着它坐一会儿，就没那么慌`,
    ]},
  ];
  for (const r of RITUALS) {
    if (r.re.test(g)) {
      speak(r.lines[Math.random() * r.lines.length | 0], 'gift', '招牌仪式');
      return;
    }
  }
  // 礼物连击：同一人 30 秒内连刷同款礼物，3 连起报
  const now = Date.now();
  const c = giftCombo.get(nickname);
  const combo = (c && c.name === g && now - c.at < 30000) ? c.n + 1 : 1;
  giftCombo.set(nickname, { name: g, n: combo, at: now });
  if (giftCombo.size > 100) giftCombo.clear();
  if (combo >= 3) {
    speak(`谢谢 ${nickname}……${g} 连着 ${combo} 个，我数不过来了`, 'gift');
    return;
  }
  // 普通礼物：LLM 真实感谢（带礼物名和亲密度），预算不足回退模板
  if (llmBudgetOk()) {
    (async () => {
      try {
        const text = await askLLM(`（${nickname}${affinityCtx(nickname)}，刚送了你一个${g}，用你惊恐又感激、声音发抖的小女孩语气谢谢TA，带上礼物名，一两句）`);
        console.log('[gift:llm]', nickname, g, '->', text);
        await speak(text, 'gift', '感谢礼物');
      } catch (e) { console.error('[gift]', e.message); setState('idle'); }
    })();
    return;
  }
  const thanks = [
    `谢谢 ${nickname} 的${g}……我、我会记住的`,
    `${nickname} 又给我${g}了……呜，你是不是想让我别哭了`,
    `这个${g}我抱着不撒手，${nickname} 你真好`,
  ];
  speak(thanks[Math.floor(Math.random() * thanks.length)], 'gift');
}

// ---------- 从弹幕文本里提取礼物名（兼容抖音各种"送出"格式） ----------
// 抖音礼物通知常被解码成 chat 消息，格式多变：
//   送出小心心×999 / 送出了跑车×3 / （送出去抖音一号*3000）
//   送出嘉年华x99^999 / 送出跑车x99 / 送出token*1000 / 送出🍅✖️8
//   送出 帕加尼zondaR ×1 / 送出飞机✈️✈️…（无数量）
function parseGiftFromChat(content) {
  if (!content) return null;
  let s = content.trim();
  // 去掉外层括号（中文/英文）
  s = s.replace(/^[（(\s]+|[）)\s]+$/g, '');
  // 必须以"送出"开头，可带"了/去/给"等语气词
  const m = s.match(/^送出[了去给]?\s*(.+)$/);
  if (!m) return null;
  let name = m[1].trim();
  // 去掉尾部数量标记：×123 / x123 / X123 / *123 / ✖️123（允许空格、^、超长数字）
  name = name.replace(/\s*[×xX*✖️]\s*\d[\d^]*\s*$/, '').trim();
  // 去掉可能残留的"了"前缀（如"送出了跑车"捕获到"了跑车"）
  name = name.replace(/^了/, '').trim();
  return name || null;
}

// ---------- 弹幕处理 ----------
const seen = new Set();
async function onEvent(evt) {
  if (evt.type === 'chat' && evt.content && evt.nickname) {
    lastDanmakuAt = Date.now();
    recentChatters.set(evt.nickname, lastDanmakuAt);
    if (recentChatters.size > 300) recentChatters.clear();
    todayChat.set(evt.nickname, (todayChat.get(evt.nickname) || 0) + 1);
    if (todayChat.size > 300) todayChat.clear();
    // 兜底：礼物通知被解码成弹幕 → 转礼物流程
    const giftName = parseGiftFromChat(evt.content);
    if (giftName) { onGift(evt.nickname, giftName); return; }
    broadcast({ type: 'danmaku', nickname: evt.nickname, content: evt.content });
    // 投票计票：纯 1/2 弹幕直接计票不回话
    if (vote && /^[12]$/.test(evt.content.trim()) && !vote.voters.has(evt.nickname)) {
      vote.voters.add(evt.nickname);
      if (evt.content.trim() === '1') vote.c1++; else vote.c2++;
      broadcast({ type: 'vote', phase: 'tick', c1: vote.c1, c2: vote.c2 });
      return;
    }
    // 真心话应答：回答 pending 的问题 → 俏皮点评（真多轮互动，5分钟有效）
    const tt = pendingTruth.get(evt.nickname);
    if (tt && Date.now() - tt.at < 300000) {
      pendingTruth.delete(evt.nickname);
      if (state === 'idle') (async () => {
        setState('thinking');
        try {
          const r = await askLLM(`（你玩真心话问${evt.nickname}："${tt.q}"，TA回答："${evt.content}"，用你害怕又依赖的小女孩语气点评TA的回答，一两句）`);
          console.log('[truth:ans]', evt.nickname, '->', r);
          await speak(r, 'talking', '真心话点评');
        } catch (e) { console.error('[truth:ans]', e.message); setState('idle'); }
      })();
      return;
    }
    const key = evt.nickname + evt.content;
    const dup = seen.has(key);
    if (dup) return;
    seen.add(key);
    if (seen.size > 500) seen.clear();
    // 命令玩法优先响应：点歌/求签/猜拳，单观众 60 秒冷却防刷
    const cmd = parseCommand(evt.content);
    if (cmd) {
      const cdOk = Date.now() - (cmdCd.get(evt.nickname) || 0) > 60000;
      if (cdOk) {
        cmdCd.set(evt.nickname, Date.now());
        if (cmdCd.size > 200) cmdCd.clear();
        if (state === 'idle') handleCommand(cmd, evt.nickname);
        else pending = { nickname: evt.nickname, content: evt.content, score: 5, cmd };
      }
      return;
    }
    const score = scoreChat(evt.content);
    // 直播间冷清时（1 分钟没回过话）降低门槛，保证实时响应
    const threshold = Date.now() - lastReplyAt > 60000 ? 1 : 2;
    if (score < threshold) {
      // 低分弹幕不回话，但偶尔瞄一眼，显得在认真看
      if (state === 'idle' && Math.random() < 0.12)
        broadcast({ type: 'ambient', anim: 'greet', label: '偷偷看了一眼弹幕', dur: 4000 });
      return;
    }
    if (state !== 'idle') {                      // 忙时挂起有价值的弹幕，说完补回
      if (score >= 2 && (!pending || score > pending.score))
        pending = { nickname: evt.nickname, content: evt.content, score };
      return;
    }
    if (Date.now() - lastReplyAt < MIN_INTERVAL) return;
    replyTo(evt.nickname, evt.content);
  } else if (evt.type === 'gift' && evt.nickname) {
    onGift(evt.nickname, evt.giftName || '礼物');
  } else if (evt.type === 'like' && evt.nickname) {
    // 点赞里程碑：每 300 赞庆祝一次（本地计数口径）
    likeTotal++;
    if (likeTotal >= nextLikeMark) {
      nextLikeMark += 300;
      broadcast({ type: 'hearts' });   // 满屏爱心粒子
      if (state === 'idle') {
        // LLM 真实庆祝（预算不足回退模板）
        if (llmBudgetOk()) (async () => {
          try {
            const t = await askLLM(`（直播间点赞刚破 ${likeTotal}，你又惊又喜地谢谢大家，小声求他们别走，一两句）`);
            console.log('[like:mark]', likeTotal, '->', t);
            await speak(t, 'greet', '点赞里程碑');
          } catch (e) { console.error('[like]', e.message); setState('idle'); }
        })();
        else speak(`点赞破 ${likeTotal} 了……好多人啊，我、我不那么怕了，别走好吗`, 'greet', '点赞里程碑');
      }
    }
    // 点赞爆发：12 秒内 12+ 赞，开心一下（2 分钟冷却）
    const now = Date.now();
    likeTimes.push(now);
    while (likeTimes.length && now - likeTimes[0] > 12000) likeTimes.shift();
    if (likeTimes.length >= 12 && now - lastLikeReactAt > 120000) {
      lastLikeReactAt = now;
      if (Math.random() < 0.5 && state === 'idle')
        speak('这么多赞……我看不过来了，谢谢你们还愿意陪着我');
      else
        broadcast({ type: 'ambient', anim: 'happy', label: '被点赞雨砸晕了', dur: 6000 });
    }
  } else if (evt.type === 'follow' && evt.nickname) {
    // 关注答谢：45 秒冷却，空闲时口头感谢
    broadcast({ type: 'danmaku', nickname: evt.nickname, content: '关注了主播' });
    const now = Date.now();
    if (state === 'idle' && now - lastFollowThanksAt > 45000) {
      lastFollowThanksAt = now;
      // LLM 真实答谢（预算不足回退模板）
      if (llmBudgetOk()) (async () => {
        try {
          const t = await askLLM(`（${evt.nickname} 刚关注了你，你怯生生地谢谢TA，问TA以后还会不会来看你，一两句）`);
          console.log('[follow]', evt.nickname, '->', t);
          await speak(t, 'greet', '感谢关注');
        } catch (e) { console.error('[follow]', e.message); setState('idle'); }
      })();
      else speak(`谢谢 ${evt.nickname} 关注我……这样我下次开播，你就还能找到我`, 'greet', '感谢关注');
    }
  } else if (evt.type === 'enter' && evt.nickname) {
    // 抽样欢迎进场观众：空闲且 1 分钟没欢迎过
    const now = Date.now();
    if (state === 'idle' && Math.random() < 0.06 && now - lastWelcomeAt > 60000 && llmBudgetOk()) {
      lastWelcomeAt = now;
      (async () => {
        try {
          const text = await askLLM(`（${evt.nickname} 刚进直播间，你像抓住救命稻草一样怯怯地欢迎TA，问TA能不能多待一会儿，一句话）`);
          console.log('[welcome]', evt.nickname, text);
          await speak(text, 'greet', '欢迎新主人');
        } catch (e) { console.error('[welcome]', e.message); setState('idle'); }
      })();
    }
  }
}

// ---------- 自主生活引擎：空闲时自己找事做 ----------
const AMBIENTS = [
  { anim: 'happy', label: '伸懒腰' },
  { anim: 'greet', label: '左顾右盼' },
  { anim: 'happy', label: '在床上打滚' },
  { anim: 'greet', label: '对着镜头卖萌' },
  { anim: 'idle',  label: '发呆' },
  { anim: 'happy', label: '甩尾巴' },
  { anim: 'greet', label: '扒着玻璃看外面' },
  { anim: 'idle',  label: '贴着屏幕发呆' },
  { anim: 'greet', label: '往玻璃上哈口气' },
  { anim: 'happy', label: '拍两下屏幕' },
  { anim: 'greet', label: '隔着玻璃冲你招手' },
  { anim: 'idle',  label: '戳戳屏幕找出口' },
];
let nextAmbientIn = 12000 + Math.random() * 10000;
setInterval(() => {
  if (state !== 'idle') return;
  const now = Date.now();
  if (now - lastActivityAt < nextAmbientIn) return;
  nextAmbientIn = 14000 + Math.random() * 14000;   // 下次活动 14-28 秒后，别让画面冷场太久
  lastActivityAt = now;
  // 一半概率开口表演（走 LLM+语音），40 秒一次封顶 + LLM 预算护栏控成本；否则做个小动作
  if (now - lastMumbleAt > 40000 && Math.random() < 0.55 && llmBudgetOk()) {
    lastMumbleAt = now;
    const roomAlive = now - lastDanmakuAt < 300000;   // 5 分钟内有弹幕才算有活人
    // 有活人时：30% 发起投票，20% 口播玩法引导；否则走常规冷场表演
    if (roomAlive && Math.random() < 0.3) { startVote(); return; }
    if (roomAlive && Math.random() < 0.25) {
      speak('对了……弹幕发"点歌+歌名"我就唱，还能求签、猜拳、打卡、玩真心话，你们谁陪陪我好不好', 'greet', '玩法引导');
      return;
    }
    const late = new Date().getHours() >= 23 || new Date().getHours() < 6;
    // 深夜场景行为：困了爬床、趴床犯困、深夜电台；白天照常冷场整活
    const acts = late ? [
      { label: '打哈欠', prompt: '深夜你困了却不敢闭眼，打着哈欠小声跟外面的人说别关灯别走（一两句，害怕又困）', act: 'bed' },
      { label: '趴床犯困', prompt: '深夜冷场，你趴在床上缩成一团自言自语：怕黑、怕一个人、念叨外面的人还在不在（一两句）', act: 'sleep' },
      { label: '深夜电台', prompt: '深夜你压着声音跟还没睡的人说悄悄话，说自己害怕，问他们能不能陪到天亮（一两句，轻、抖）' },
    ] : [
      { label: '壮胆唱歌', prompt: '直播间冷场了，你怕得发抖，自己唱一两句儿歌壮胆，顺便问外面还有没有人（歌词用♪标出，一两句）' },
      { label: '小声哼歌', prompt: '你小声哼一两句自编的小调给自己壮胆，唱两句就停下来听外面有没有动静（歌词用♪标出，一两句以内）' },
      { label: '讲段子中', prompt: '你为了不那么害怕，讲一个短短的冷笑话，讲完自己先干笑两声（两三句以内）' },
      { label: '自言自语', prompt: '你缩在屏幕里自言自语：怕黑、想出去、问外面的人还在不在（一两句以内）' },
    ];
    const act = acts[Math.floor(Math.random() * acts.length)];
    (async () => {
      try {
        const doing = lastAmbient ? `你刚才在${lastAmbient}，` : '';
        const text = await askLLM(`（${doing}${act.prompt}）`);
        console.log(`[ambient:${act.label}]`, text);
        await speak(text, 'talking', act.label, late ? 0.72 : undefined);   // 深夜轻声
        if (act.act) broadcast({ type: 'act', action: act.act, label: act.label });   // 说完真的爬上床/趴下
      } catch (e) {
        console.error('[ambient]', e.message);
        setState('idle');
      }
    })();
  } else {
    const a = AMBIENTS[Math.floor(Math.random() * AMBIENTS.length)];
    lastAmbient = a.label;
    broadcast({ type: 'ambient', anim: a.anim, label: a.label, dur: 6000 });
  }
}, 5000).unref();

// ---------- 整点报时：每小时整空闲时报时一句（成本固定 1 次/小时） ----------
let lastHourMark = -1;
setInterval(() => {
  const d = new Date();
  if (d.getMinutes() !== 0 || d.getHours() === lastHourMark || state !== 'idle') return;
  lastHourMark = d.getHours();
  (async () => {
    try {
      // 带上今日话痨王，整点时顺口点名（零额外成本）
      let topTalker = '', topN = 0;
      for (const [n, c] of todayChat) if (c > topN) { topN = c; topTalker = n; }
      const talkerCtx = topTalker && topN >= 3 ? `，顺便小声谢谢常陪你的 ${topTalker}（已发${topN}条弹幕）` : '';
      const text = await askLLM(`（现在是${d.getHours()}点整，你做一次整点报时：一句话报时 + 一句怯怯的应景话，深夜就说自己怕黑、求人陪到天亮，白天就小声提醒人吃饭喝水${talkerCtx}）`);
      console.log('[hourly]', text);
      await speak(text, 'talking', '整点报时');
    } catch (e) { console.error('[hourly]', e.message); setState('idle'); }
  })();
}, 30000).unref();

// ---------- 启动弹幕监听子进程（退出自动重拉） ----------
function startDanmaku() {
  const child = spawn('node', [path.join(ROOT, 'danmaku.mjs'), ROOM, '--headed'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let buf = '';
  child.stdout.on('data', d => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('{')) continue;
      try { onEvent(JSON.parse(line)); } catch { /* ignore */ }
    }
  });
  child.on('exit', code => {
    console.error('[danmaku] 子进程退出', code, '，3秒后重连');
    setTimeout(startDanmaku, 3000);
  });
}
startDanmaku();

// ---------- HTTP：场景页 + 静态资源 ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let file = url === '/' || url === '/scene' ? path.join(ROOT, 'scene.html') : path.join(ROOT, url);
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PORT, () => console.error(`[server] 场景页 http://127.0.0.1:${PORT}/scene  ws端口 ${PORT + 1}`));

// 每小时清理 30 分钟前的音频文件
setInterval(() => {
  const dir = path.join(ROOT, 'audio');
  for (const f of fs.readdirSync(dir)) {
    const fp = path.join(dir, f);
    if (Date.now() - fs.statSync(fp).mtimeMs > 1800000) fs.unlink(fp, () => {});
  }
}, 3600000).unref();
