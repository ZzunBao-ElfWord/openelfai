'use strict';

// 一次性联调脚本：登录本地服务 → 建 1v1 → 连 WebSocket → 发消息 → 收到推送。
const fs = require('node:fs');
const crypto = require('node:crypto');
const mysql = require('mysql2/promise');
const WebSocket = require('ws');

const BASE = process.env.BASE || 'http://127.0.0.1:8788';
const WS_BASE = BASE.replace(/^http/, 'ws');

function readEnv() {
  const raw = fs.readFileSync(`${__dirname}/../.env`, 'utf8');
  const env = {};
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const index = trimmed.indexOf('=');
    env[trimmed.slice(0, index)] = trimmed.slice(index + 1).replace(/^["']|["']$/g, '');
  }
  return env;
}

async function main() {
  const env = readEnv();
  const db = await mysql.createConnection({
    host: '127.0.0.1', port: 3306, user: 'openelf', password: 'openelf_local_pwd', database: 'openelf',
  });
  const phone = '13800138000';
  const code = '246810';
  const now = Date.now();
  const hash = crypto.createHmac('sha256', env.SMS_CODE_PEPPER)
    .update(`${phone}:${code}:${now}`).digest('hex');
  await db.execute(`INSERT INTO sms_codes (phone, code_hash, expires_at, attempts, consumed_at, created_at, ip)
    VALUES (?, ?, ?, 0, NULL, ?, '127.0.0.1')`, [phone, hash, now + 300000, now]);

  const loginRes = await fetch(`${BASE}/api/v1/auth/login-by-code`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone, code, deviceId: 'im-smoke-device' }),
  });
  const login = await loginRes.json();
  if (!login.accessToken) throw new Error(`login failed: ${JSON.stringify(login)}`);
  const token = login.accessToken;

  const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const contacts = await (await fetch(`${BASE}/api/v1/im/contacts`, { headers: auth })).json();
  const elf = contacts.elves?.[0];
  if (!elf) throw new Error('no elf in contacts');

  const directRes = await fetch(`${BASE}/api/v1/im/conversations`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ peerType: 'elf', peerId: elf.id }),
  });
  const direct = await directRes.json();
  if (!direct.conversation) throw new Error(`open direct failed: ${JSON.stringify(direct)}`);
  const conversationId = direct.conversation.id;
  console.log('conversation', conversationId, 'peer', elf.name);

  const ws = new WebSocket(`${WS_BASE}/api/v1/im/ws`);
  const frames = [];
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('ws timeout')), 8000);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token })));
    ws.on('message', (raw) => {
      const frame = JSON.parse(String(raw));
      frames.push(frame);
      if (frame.type === 'ready') {
        clearTimeout(timer);
        resolve();
      }
    });
    ws.on('error', reject);
  });
  console.log('ws ready');

  const sendRes = await fetch(`${BASE}/api/v1/im/conversations/${conversationId}/messages`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ kind: 'text', body: '联调消息', clientMsgId: `smoke-${Date.now()}` }),
  });
  const sent = await sendRes.json();
  if (!sent.message) throw new Error(`send failed: ${JSON.stringify(sent)}`);
  console.log('sent seq', sent.message.seq);

  const pushed = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 5000);
    const check = setInterval(() => {
      const hit = frames.find((frame) => frame.type === 'message.new'
        && frame.message?.id === sent.message.id);
      if (hit) {
        clearTimeout(timer);
        clearInterval(check);
        resolve(hit);
      }
    }, 100);
  });
  if (!pushed) throw new Error('ws did not receive message.new');

  const list = await (await fetch(`${BASE}/api/v1/im/conversations`, { headers: auth })).json();
  console.log('conversations', list.conversations?.length, 'unread', list.conversations?.[0]?.unreadCount);
  console.log('WS OK');
  ws.close();
  await db.end();
}

main().catch((error) => {
  console.error('SMOKE FAILED', error.message);
  process.exit(1);
});
