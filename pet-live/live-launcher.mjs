// 常驻启动器：自动解析当前房间号 → 起 server.mjs → 崩了自动重启 → 房间变了自动切换
// 由 Windows 计划任务调用，脱离任何 DSH 会话生命周期。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const LOG_DIR = "C:/Users/k'k/AppData/Roaming/webcast_mate/biz-logs";
const RE_CREATE = /ROOM_CREATE_SUCCESS room_id:(\d+)/;
const STATE_FILE = path.join(ROOT, 'launcher-state.json');

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  fs.appendFileSync(path.join(ROOT, 'launcher.log'), line + '\n');
}

// 从直播伴侣日志尾部找最近一次开播的房间号
function resolveRoom() {
  let files;
  try {
    files = fs.readdirSync(LOG_DIR)
      .filter((f) => /\.log(\.\d+)?$/.test(f))
      .map((f) => ({ f, m: fs.statSync(path.join(LOG_DIR, f)).mtimeMs }))
      .sort((a, b) => b.m - a.m)
      .slice(0, 4);
  } catch (e) {
    log(`读日志目录失败: ${e.message}`);
    return null;
  }
  for (const { f } of files) {
    const p = path.join(LOG_DIR, f);
    let text = '';
    try {
      const size = fs.statSync(p).size;
      if (!size) continue;
      const headLen = Math.min(size, 4 * 1024 * 1024);
      const fd = fs.openSync(p, 'r');
      const buf = Buffer.alloc(headLen);
      fs.readSync(fd, buf, 0, headLen, 0);
      text = buf.toString('utf8');
      fs.closeSync(fd);
    } catch { continue; }
    let last = null;
    for (const m of text.matchAll(new RegExp(RE_CREATE.source, 'g'))) last = m[1];
    if (last) return last;
  }
  return null;
}

function roomUrl(id) {
  return `https://webcast.amemv.com/douyin/webcast/reflow/${id}`;
}

let currentRoom = null;
let child = null;
let stopping = false;

function startServer(roomId) {
  const url = roomUrl(roomId);
  currentRoom = roomId;
  fs.writeFileSync(STATE_FILE, JSON.stringify({ roomId, url, startedAt: Date.now() }, null, 2));
  log(`启动 server.mjs 房间=${roomId}`);

  const out = fs.openSync(path.join(ROOT, 'server.log'), 'a');
  const err = fs.openSync(path.join(ROOT, 'server.err'), 'a');
  child = spawn(process.execPath, ['server.mjs', url], {
    cwd: ROOT,
    stdio: ['ignore', out, err],
    windowsHide: true,
  });
  child.on('exit', (code, signal) => {
    log(`server 退出 code=${code} signal=${signal}`);
    child = null;
    if (stopping) return;
    setTimeout(() => {
      const room = resolveRoom() || currentRoom;
      startServer(room);
    }, 5000);
  });
}

// 直播伴侣没开或日志被清掉时，退回上一次开播的房间号，保证场景页先能起来
function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')).roomId || null; } catch { return null; }
}

function main() {
  const room = resolveRoom() || readState();
  if (!room) {
    log('未能在直播伴侣日志中找到房间号，5 秒后重试');
    setTimeout(main, 5000);
    return;
  }
  if (!resolveRoom()) log(`直播伴侣日志暂无开播记录，沿用上次房间 ${room}`);
  startServer(room);

  // 每 60 秒检查是否换了场次（下播重开会新建房间）
  setInterval(() => {
    const latest = resolveRoom();
    if (!latest) return;
    if (latest !== currentRoom) {
      log(`检测到新场次 ${latest}（原 ${currentRoom}），切换`);
      stopping = true;
      if (child) { try { child.kill(); } catch {} }
      setTimeout(() => { stopping = false; startServer(latest); }, 2000);
    }
  }, 60000);
}

process.on('SIGINT', () => { stopping = true; if (child) child.kill(); process.exit(0); });
main();
