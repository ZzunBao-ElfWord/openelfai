// 抖音直播间弹幕监听器
// 思路：用本机 Chrome 打开直播间，靠 CDP 捕获页面自己的弹幕 WebSocket 帧，
// 再按 protobuf 线格式做通用解码，输出 JSON 行到 stdout。
// 用法: node danmaku.mjs <直播间短号或URL> [--headed]
import zlib from 'node:zlib';
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const arg = process.argv[2] || '14214746370';
const roomUrl = arg.startsWith('http') ? arg : `https://live.douyin.com/${arg}`;
const HEADED = process.argv.includes('--headed');

// ---------- 通用 protobuf 线格式解码（不含 schema，按字段号取值） ----------
function readVarint(buf, pos) {
  let result = 0n, shift = 0n, b;
  do {
    b = buf[pos++];
    result |= BigInt(b & 0x7f) << shift;
    shift += 7n;
  } while (b & 0x80);
  return [result, pos];
}

function parseFields(buf) {
  const fields = [];
  let pos = 0;
  while (pos < buf.length) {
    let key, val;
    [key, pos] = readVarint(buf, pos);
    const fieldNo = Number(key >> 3n);
    const wireType = Number(key & 7n);
    if (wireType === 0) {
      [val, pos] = readVarint(buf, pos);
      fields.push({ fieldNo, wireType, varint: val });
    } else if (wireType === 2) {
      let len;
      [len, pos] = readVarint(buf, pos);
      const bytes = buf.subarray(pos, pos + Number(len));
      pos += Number(len);
      fields.push({ fieldNo, wireType, bytes });
    } else if (wireType === 5) {
      pos += 4;
    } else if (wireType === 1) {
      pos += 8;
    } else {
      break;
    }
  }
  return fields;
}

function asStr(f) {
  try {
    const s = Buffer.from(f.bytes).toString('utf8');
    // 过滤不可打印的误判
    // eslint-disable-next-line no-control-regex
    return /[\u4e00-\u9fa5\w\s\p{Extended_Pictographic}]/u.test(s) ? s : null;
  } catch {
    return null;
  }
}

// 在字段列表里按“嵌套 message”递归找第一个可读字符串
function findStrings(bytes, depth = 0) {
  if (depth > 3) return [];
  const out = [];
  for (const f of parseFields(bytes)) {
    if (f.wireType !== 2) continue;
    const s = asStr(f);
    if (s && s.length >= 2) out.push({ fieldNo: f.fieldNo, s });
    // 再往里钻一层
    try {
      for (const inner of parseFields(f.bytes)) {
        if (inner.wireType !== 2) continue;
        const t = asStr(inner);
        if (t && t.length >= 2) out.push({ fieldNo: `${f.fieldNo}.${inner.fieldNo}`, s: t });
      }
    } catch { /* 非嵌套 message */ }
  }
  return out;
}

// ---------- 消息提取 ----------
function extract(method, payload) {
  const fields = parseFields(payload);
  const pickNickname = () => {
    // user 子消息里的 nickname：通常 user{ field3 }，递归找第一个中文/可读名
    for (const f of fields) {
      if (f.wireType !== 2) continue;
      try {
        for (const inner of parseFields(f.bytes)) {
          if (inner.wireType === 2 && inner.fieldNo === 3) {
            const s = asStr(inner);
            if (s) return s;
          }
        }
      } catch { /* ignore */ }
    }
    return '';
  };

  if (method === 'WebcastChatMessage') {
    const nickname = pickNickname();
    let content = '';
    for (const f of fields) {
      if (f.fieldNo === 3 && f.wireType === 2) {
        const s = asStr(f);
        if (s) { content = s; break; }
      }
    }
    if (!content) {
      // 兜底：直接取顶层可读字符串里最长的
      const cands = fields.filter(f => f.wireType === 2).map(asStr).filter(Boolean);
      content = cands.sort((a, b) => b.length - a.length)[0] || '';
    }
    return { type: 'chat', nickname, content };
  }
  if (method === 'WebcastGiftMessage') {
    const nickname = pickNickname();
    const strings = findStrings(payload);
    // 礼物名提取：排除昵称、数量串(×999/x999/*999/✖️999)、纯数字、过长描述
    const isQuantity = s => /[×xX*✖️]\s*\d/.test(s) || /^\d+$/.test(s);
    const giftName = (strings.find(x =>
      x.s.length >= 2 && x.s.length <= 30 &&
      x.s !== nickname && !isQuantity(x.s) &&
      (/[\u4e00-\u9fa5]/.test(x.s) || /^[A-Za-z][A-Za-z0-9 ]{1,15}$/.test(x.s))
    ) || {}).s || '';
    return { type: 'gift', nickname, giftName };
  }
  if (method === 'WebcastMemberMessage') {
    return { type: 'enter', nickname: pickNickname() };
  }
  if (method === 'WebcastLikeMessage') {
    return { type: 'like', nickname: pickNickname() };
  }
  if (method === 'WebcastSocialMessage') {
    return { type: 'follow', nickname: pickNickname() };
  }
  return null;
}

function handleFrame(data) {
  // PushFrame：找到 gzip 头 1f8b 的 bytes 字段 → 解压得 Response
  const fields = parseFields(Buffer.from(data));
  for (const f of fields) {
    if (f.wireType !== 2) continue;
    if (f.bytes[0] === 0x1f && f.bytes[1] === 0x8b) {
      const resp = zlib.gunzipSync(f.bytes);
      for (const rf of parseFields(resp)) {
        if (rf.fieldNo !== 1 || rf.wireType !== 2) continue;
        const msg = parseFields(rf.bytes);
        const methodF = msg.find(m => m.fieldNo === 1 && m.wireType === 2);
        const payloadF = msg.find(m => m.fieldNo === 2 && m.wireType === 2);
        if (!methodF || !payloadF) continue;
        const method = Buffer.from(methodF.bytes).toString('utf8');
        // 诊断：首次见到的方法名打印到 stderr，便于排查礼物事件是否走 WebcastGiftMessage
        if (!seenMethods.has(method)) { seenMethods.add(method); console.error('[method]', method); }
        const evt = extract(method, payloadF.bytes);
        // 统一要求有昵称（chat 还需有内容），过滤解码误判的空昵称事件
        if (evt && evt.nickname && (evt.type !== 'chat' || evt.content)) {
          process.stdout.write(JSON.stringify({ ...evt, ts: Date.now() }) + '\n');
        }
      }
    }
  }
}

// ---------- 主流程 ----------
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: HEADED ? false : 'new',
  args: ['--mute-audio', '--no-sandbox', '--window-size=1280,800'],
  defaultViewport: { width: 1280, height: 800 },
});

const page = await browser.newPage();
page.on('pageerror', () => {});

const cdp = await page.createCDPSession();
await cdp.send('Network.enable');

let wsCount = 0, frameCount = 0, decoded = 0;
const seenMethods = new Set();
cdp.on('Network.webSocketCreated', ({ url }) => {
  wsCount++;
  console.error(`[ws+] ${url.slice(0, 120)}`);
});
cdp.on('Network.webSocketFrameReceived', ({ response }) => {
  if (!response.payloadData) return;
  frameCount++;
  try {
    const buf = Buffer.from(response.payloadData, 'base64');
    if (frameCount <= 3) {
      console.error(`[frame#${frameCount}] len=${buf.length} head=${buf.subarray(0, 6).toString('hex')}`);
      fs.writeFileSync(`frame${frameCount}.bin`, buf);
    }
    if (buf.length > 8 && buf[0] !== 0x7b) handleFrame(buf);
  } catch { /* 单帧损坏直接丢 */ }
});
let lastStatsFrames = 0, stallTicks = 0;
setInterval(() => {
  console.error(`[stats] ws=${wsCount} frames=${frameCount}`);
  // 推送断流自愈：持续 90 秒收不到任何新帧就重载页面重连，
  // 避免连接假活（ws=1 但 frames 不动）导致弹幕/礼物彻底没反应
  if (frameCount !== lastStatsFrames) {
    lastStatsFrames = frameCount;
    stallTicks = 0;
    return;
  }
  if (++stallTicks >= 9) {
    stallTicks = 0;
    console.error('[danmaku] 90s 无新帧，判定推送断流，重载页面重连');
    page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }).catch(e => {
      console.error('[danmaku] 重载失败', e.message);
      process.exit(1);   // 交给 server 重拉子进程
    });
  }
}, 10000).unref();

console.error(`[danmaku] 打开 ${roomUrl}`);
await page.goto(roomUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
console.error('[danmaku] 页面已加载，开始监听弹幕（输出为 JSON 行）');

process.on('SIGINT', async () => { await browser.close(); process.exit(0); });
