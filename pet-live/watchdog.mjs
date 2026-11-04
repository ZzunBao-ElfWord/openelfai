// 巡检器 v2：检测「进程活着但页面不再收帧」的半死状态
// 关键修正：按 pid 隔离计数，避免服务重启导致 frames 归零被误判；新进程有观察期
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ERR = path.join(ROOT, 'server.err');
const LOG = path.join(ROOT, 'watchdog.log');
const INTERVAL = 60 * 1000;
const GRACE_MS = 120 * 1000;   // 新进程观察期
const STALE_LIMIT = 5;         // 同 pid 连续 5 次不增长才判定
const FILE_STALE_MS = 150 * 1000;

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(LOG, line + '\n'); } catch {}
}

function lastFrames() {
  try {
    const st = fs.statSync(ERR);
    const size = st.size;
    const len = Math.min(size, 64 * 1024);
    const fd = fs.openSync(ERR, 'r');
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const text = buf.toString('utf8');
    const m = [...text.matchAll(/\[stats\] ws=(\d+) frames=(\d+)/g)];
    if (!m.length) return { frames: null, fileAgeMs: Date.now() - st.mtimeMs };
    const last = m[m.length - 1];
    return { ws: Number(last[1]), frames: Number(last[2]), fileAgeMs: Date.now() - st.mtimeMs };
  } catch {
    return { frames: null, fileAgeMs: null };
  }
}

function serverPid() {
  try {
    const out = execSync('netstat -ano -p tcp', { encoding: 'utf8', windowsHide: true });
    for (const line of out.split('\n')) {
      if (line.includes(':7722') && line.includes('LISTENING')) {
        const parts = line.trim().split(/\s+/);
        return Number(parts[parts.length - 1]);
      }
    }
  } catch {}
  return null;
}

let state = { pid: null, frames: null, stale: 0, since: 0 };

function tick() {
  const pid = serverPid();
  if (!pid) {
    log('端口 7722 无人监听，等待启动器接管');
    state = { pid: null, frames: null, stale: 0, since: 0 };
    return;
  }
  if (pid !== state.pid) {
    state = { pid, frames: null, stale: 0, since: Date.now() };
    log(`发现服务 pid=${pid}，进入 ${GRACE_MS / 1000}s 观察期`);
    return;
  }
  if (Date.now() - state.since < GRACE_MS) return;   // 观察期内不判定

  const f = lastFrames();

  // 连日志都不再写，说明子进程卡死
  if (f.fileAgeMs !== null && f.fileAgeMs > FILE_STALE_MS) {
    log(`pid=${pid} 日志 ${Math.round(f.fileAgeMs / 1000)}s 未更新，判定卡死，重启`);
    return restart(pid);
  }
  if (f.frames === null) return;

  if (state.frames === null) { state.frames = f.frames; return; }

  if (f.frames > state.frames) {
    state.frames = f.frames;
    state.stale = 0;
    return;
  }

  state.stale++;
  log(`pid=${pid} frames 停在 ${f.frames} (${state.stale}/${STALE_LIMIT})`);
  if (state.stale >= STALE_LIMIT) restart(pid);
}

function restart(pid) {
  log(`判定页面半死，杀掉 pid=${pid} 交给启动器重建`);
  try { execSync(`taskkill /PID ${pid} /T /F`, { windowsHide: true }); }
  catch (e) { log('kill 失败: ' + e.message); }
  state = { pid: null, frames: null, stale: 0, since: 0 };
}

log(`巡检 v2 启动，间隔 ${INTERVAL / 1000}s，观察期 ${GRACE_MS / 1000}s，阈值 ${STALE_LIMIT} 次`);
tick();
setInterval(tick, INTERVAL);
