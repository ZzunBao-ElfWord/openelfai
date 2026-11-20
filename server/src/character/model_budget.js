'use strict';

// 预览出图的成本护栏：按用户每分钟限频、每日上限，并对完全相同的请求做短期缓存。
// 超限时由调用方回退本地合成图，不阻塞创建流程。
const MINUTE_MS = 60 * 1000;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;

function envInt(name, fallback, min = 0) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= min ? Math.floor(value) : fallback;
}

/// 限频只在进程内计数；每日用量以计费库为准，重启不丢失真实消耗。
const hits = new Map();
const cache = new Map();

function perMinuteLimit() { return envInt('CHARACTER_PREVIEW_PER_MIN', 6, 0); }
function perDayLimit() { return envInt('CHARACTER_PREVIEW_PER_DAY', 24, 0); }
function cacheTtlMs() { return envInt('CHARACTER_PREVIEW_CACHE_TTL_MS', DEFAULT_TTL_MS, 0); }
function cacheMax() { return envInt('CHARACTER_PREVIEW_CACHE_MAX', 24, 2); }

function startOfToday() {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/// 当日已出图张数：以 billing 落库的 image_count 为准，只统计真正计费的请求。
async function usedToday(db, userId) {
  if (!db) return 0;
  try {
    const [rows] = await db.execute(
      `SELECT COALESCE(SUM(image_count), 0) AS n FROM platform_requests
        WHERE user_id = ? AND image_count > 0 AND created_at >= ?`,
      [userId, startOfToday()],
    );
    return Number(rows?.[0]?.n) || 0;
  } catch (_) {
    return 0;
  }
}

async function reserve({ db, userId }) {
  const now = Date.now();
  const limit = perMinuteLimit();
  if (limit > 0) {
    const recent = (hits.get(userId) || []).filter((at) => now - at < MINUTE_MS);
    if (recent.length >= limit) {
      return { ok: false, reason: 'rate_limited', retryAfterMs: MINUTE_MS - (now - recent[0]) };
    }
    recent.push(now);
    hits.set(userId, recent);
  }
  const daily = perDayLimit();
  if (daily > 0) {
    const used = await usedToday(db, userId);
    if (used >= daily) {
      const resetAt = startOfToday() + 24 * 60 * 60 * 1000;
      return { ok: false, reason: 'daily_limit', retryAfterMs: resetAt - now };
    }
  }
  return { ok: true };
}

function get(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.until <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function set(key, value) {
  if (cacheTtlMs() <= 0) return;
  cache.delete(key);
  cache.set(key, { value, until: Date.now() + cacheTtlMs() });
  const max = cacheMax();
  while (cache.size > max) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
}

module.exports = { reserve, get, set, usedToday, perMinuteLimit, perDayLimit };
