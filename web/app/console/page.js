'use client';

/* OpenElf 开发者控制台（纯客户端页面）：
 * 登录 → 用量信息 / API Keys / 账单。所有数据来自 api.openelfai.com，
 * 静态导出后为 /console/index.html，不包含任何服务端请求。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';

const API_BASE = 'https://api.openelfai.com';
const AUTH_KEY = 'openelf:console:auth';
const DEVICE_KEY = 'openelf:console:device';

const VIEW_META = {
  usage: {
    label: '用量信息',
    title: '用量信息',
    note: '数据按 UTC+8 统计，存在约 5 分钟延迟。'
  },
  keys: {
    label: 'API Keys',
    title: 'API Keys',
    note: '管理默认 API Key，与 App 内「我的 API Key」为同一把。'
  },
  topup: {
    label: '充值',
    title: '充值',
    note: '充值余额实时到账，可用于开放平台 API 调用与 App 内 AI 对话。'
  },
  billing: {
    label: '账单',
    title: '账单',
    note: '余额变动记录，每笔充值、消费与退款都会出现在这里。'
  },
  developer: {
    label: '开发者',
    title: '开发者',
    note: '发布管理、运营数据、收益与入驻设置；能力提交后进入平台审核。'
  }
};

const VIEW_ORDER = ['usage', 'keys', 'topup', 'billing', 'developer'];

// 开发者分区（控制台内部二级导航）
const DEV_SECTIONS = {
  publish: {
    label: '发布管理',
    note: '创建与维护技能 / 专家 / 连接器，调试通过后提交平台审核。'
  },
  stats: {
    label: '运营数据',
    note: '能力安装、售出与调用次数，按 UTC+8 统计。'
  },
  earnings: {
    label: '收益',
    note: '能力销售分成明细与结算状态。'
  },
  settings: {
    label: '设置',
    note: '认证信息、开发者信息与服务协议。'
  }
};

const DEV_SECTION_ORDER = ['publish', 'stats', 'earnings', 'settings'];

const LEDGER_TYPES = {
  topup: '充值',
  charge: '消费',
  refund: '退款',
  adjust: '调整',
  bonus: '赠送',
  freeze: '冻结',
  unfreeze: '解冻'
};

/* ── 格式化与请求工具 ───────────────────────────────────── */

function formatCny(micro) {
  const value = Number(micro || 0) / 1000000;
  return (
    '¥' +
    value.toLocaleString('zh-CN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })
  );
}

function formatSignedCny(micro) {
  const value = Number(micro || 0);
  return (value >= 0 ? '+' : '-') + formatCny(Math.abs(value));
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString('zh-CN');
}

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
    .format(date)
    .replace(/\//g, '-');
}

function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length >= 7) return `${digits.slice(0, 3)}****${digits.slice(-4)}`;
  return phone || '—';
}

function typeLabel(type) {
  return LEDGER_TYPES[type] || type || '—';
}

function walletBalanceText(wallet) {
  if (!wallet) return null;
  if (typeof wallet === 'number') return formatCny(wallet);
  if (typeof wallet.balance_micro === 'number') return formatCny(wallet.balance_micro);
  return null;
}

function errorMessage(status) {
  if (status === 401) return '登录已失效，请重新登录';
  if (status === 402) return '余额不足，请先充值';
  if (status === 403) return '没有权限访问该资源';
  if (status === 404) return '接口不存在或资源已失效';
  if (status === 429) return '请求过于频繁，请稍后再试';
  if (status >= 500) return '服务暂时不可用，请稍后再试';
  return '请求失败，请稍后再试';
}

async function apiRequest(path, { method = 'GET', body, authToken } = {}) {
  let res;
  try {
    res = await fetch(API_BASE + path, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (_e) {
    throw new Error('网络异常，请检查网络后重试');
  }

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (_e) {
      data = null;
    }
  }

  if (!res.ok) {
    const fromBody =
      (data && data.error && data.error.message) ||
      (typeof data?.error === 'string' ? data.error : '') ||
      data?.message ||
      data?.msg;
    const err = new Error(fromBody || errorMessage(res.status));
    err.status = res.status;
    err.code = data?.error?.code || '';
    err.payload = data;
    throw err;
  }

  return data || {};
}

/* deviceId 规则：^[A-Za-z0-9_-]{8,80}$，本地持久化 */
function ensureDeviceId() {
  try {
    const saved = window.localStorage.getItem(DEVICE_KEY);
    if (saved && /^[A-Za-z0-9_-]{8,80}$/.test(saved)) return saved;
  } catch (_e) {
    /* 本地存储不可用时使用本次生成的 ID */
  }
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let id = 'web-console-';
  for (let i = 0; i < 16; i += 1) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  try {
    window.localStorage.setItem(DEVICE_KEY, id);
  } catch (_e) {
    /* 忽略存储失败 */
  }
  return id;
}

/* 充值订单操作编号：服务端按 requestId 幂等，重复点击不会重复下单 */
function newRequestId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `topup-${Date.now()}-${suffix}`;
}

async function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  area.remove();
}

/* ── 阿里云网页图形验证（PNVS） ───────────────────────────
 * 与 App 共用服务端 /api/v1/auth/captcha/* 接口；浏览器只拿公开 appId，
 * appKey 等密钥始终留在服务端。脚本按需加载，未启用的环境不会引入。
 */

function loadCaptchaScript(name, ready) {
  if (ready()) return Promise.resolve();
  const selector = `script[data-openelf-captcha="${name}"]`;
  const existing = document.querySelector(selector);
  if (existing) {
    return new Promise((resolve, reject) => {
      existing.addEventListener(
        'load',
        () => (ready() ? resolve() : reject(new Error('图形验证资源初始化失败'))),
        { once: true }
      );
      existing.addEventListener(
        'error',
        () => reject(new Error('图形验证资源加载失败，请重试')),
        { once: true }
      );
    });
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(() => {
      script.remove();
      reject(new Error('图形验证资源加载超时，请重试'));
    }, 15000);
    script.src = `/auth-assets/${name}`;
    script.dataset.openelfCaptcha = name;
    script.onload = () => {
      clearTimeout(timer);
      if (ready()) resolve();
      else reject(new Error('图形验证资源初始化失败'));
    };
    script.onerror = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error('图形验证资源加载失败，请重试'));
    };
    document.head.appendChild(script);
  });
}

async function requestWebCaptchaProof(appId) {
  await Promise.all([
    loadCaptchaScript('ct4.js', () => typeof window.initAlicom4 === 'function'),
    loadCaptchaScript('web-captcha.js', () => Boolean(window.OpenElfWebCaptcha))
  ]);
  return window.OpenElfWebCaptcha.requestProof(appId);
}

async function fetchCaptchaConfig() {
  try {
    const res = await fetch(`${API_BASE}/api/v1/auth/captcha/config`, {
      cache: 'no-store',
      credentials: 'omit'
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.enabled || data.platform !== 'web' || !/^[a-f0-9]{32}$/i.test(data.appId || '')) {
      return null;
    }
    return data;
  } catch (_e) {
    return null;
  }
}

/* ── 登录视图 ───────────────────────────────────────────── */

function LoginView({ notice, onNoticeClear, onLoggedIn }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [sending, setSending] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  const [debugCode, setDebugCode] = useState('');
  const [captchaConfig, setCaptchaConfig] = useState(null);

  useEffect(() => {
    let alive = true;
    fetchCaptchaConfig().then((config) => {
      if (alive) setCaptchaConfig(config);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (countdown <= 0) return undefined;
    const timer = setTimeout(() => setCountdown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  const message = error || notice;

  const handleSend = async () => {
    const value = phone.trim();
    if (!/^\d{6,15}$/.test(value)) {
      setError('请输入正确的手机号');
      return;
    }
    setSending(true);
    setError('');
    setHint('');
    setDebugCode('');
    try {
      // 先取配置：浏览器只拿公开 appId，完成阿里云 H5 验证后再发短信。
      const config = captchaConfig || (await fetchCaptchaConfig());
      let captcha = null;
      if (config) {
        try {
          captcha = await requestWebCaptchaProof(config.appId);
        } catch (err) {
          if (err?.message === '已取消图形验证') {
            setHint('已取消图形验证');
            return;
          }
          throw err;
        }
      }
      const data = await apiRequest('/api/v1/auth/send-code', {
        method: 'POST',
        body: { phone: value, platform: 'web', ...(captcha || {}) }
      });
      const wait = Number(data?.resendAfter);
      setCountdown(Number.isFinite(wait) && wait > 0 ? Math.ceil(wait) : 60);
      if (data?.debugCode) setDebugCode(String(data.debugCode));
      setHint('验证码已发送，请查收');
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const phoneValue = phone.trim();
    const codeValue = code.trim();
    if (!/^\d{6,15}$/.test(phoneValue)) {
      setError('请输入正确的手机号');
      return;
    }
    if (!codeValue) {
      setError('请输入验证码');
      return;
    }
    setLoggingIn(true);
    setError('');
    onNoticeClear();
    try {
      const data = await apiRequest('/api/v1/auth/login-by-code', {
        method: 'POST',
        body: { phone: phoneValue, code: codeValue, deviceId: ensureDeviceId() }
      });
      if (!data?.accessToken) throw new Error('登录响应异常，请稍后再试');
      try {
        window.localStorage.setItem(
          AUTH_KEY,
          JSON.stringify({
            accessToken: data.accessToken,
            refreshToken: data.refreshToken || '',
            user: data.user || null
          })
        );
      } catch (_e) {
        /* 存储失败时仅本次会话有效 */
      }
      onLoggedIn(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoggingIn(false);
    }
  };

  return (
    <div className="console-login">
      <div className="console-login-card">
        <div className="console-login-brand">
          <span className="console-brand-mark">
            <img src="/logo.png" alt="" />
          </span>
          <span>
            <b>OpenElf</b>
            <em>开放平台</em>
          </span>
        </div>

        <h1>登录开发者控制台</h1>
        <p className="console-login-sub">使用 App 同款账号登录</p>

        <form className="console-login-form" onSubmit={handleSubmit}>
          <label className="console-field">
            <span>手机号</span>
            <input
              type="tel"
              name="phone"
              inputMode="numeric"
              autoComplete="tel"
              placeholder="请输入手机号"
              value={phone}
              maxLength={15}
              onChange={(event) => {
                setPhone(event.target.value);
                setError('');
                onNoticeClear();
              }}
            />
          </label>

          <label className="console-field">
            <span>验证码</span>
            <div className="console-code-row">
              <input
                type="text"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="6 位验证码"
                value={code}
                maxLength={8}
                onChange={(event) => {
                  setCode(event.target.value);
                  setError('');
                  onNoticeClear();
                }}
              />
              <button
                type="button"
                className="console-btn console-btn--ghost"
                onClick={handleSend}
                disabled={countdown > 0 || sending || !phone.trim()}
              >
                {countdown > 0 ? `${countdown} 秒后重发` : sending ? '发送中…' : '发送验证码'}
              </button>
            </div>
          </label>

          {message ? (
            <p className="console-form-error" role="alert">
              {message}
            </p>
          ) : null}
          {debugCode ? (
            <p className="console-form-hint">当前为测试环境，验证码：{debugCode}</p>
          ) : hint ? (
            <p className="console-form-hint">{hint}</p>
          ) : null}

          <button
            type="submit"
            className="console-btn console-btn--primary console-btn--block"
            disabled={loggingIn}
          >
            {loggingIn ? '登录中…' : '登录'}
          </button>
        </form>

        <p className="console-login-foot">
          未注册的手机号将自动创建账号；登录即表示同意平台服务条款。
        </p>
      </div>
      <Link className="console-login-back" href="/platform/">
        返回开放平台
      </Link>
    </div>
  );
}

/* ── 用量柱状图（纯 CSS） ───────────────────────────────── */

function UsageChart({ daysData }) {
  const hasUsage = daysData.some(
    (item) => Number(item.requests || 0) > 0 || Number(item.cost_micro || 0) > 0
  );

  if (!hasUsage) {
    return <div className="console-empty">暂无用量</div>;
  }

  const max = Math.max(...daysData.map((item) => Number(item.cost_micro || 0)), 1);
  const step = daysData.length <= 10 ? 1 : daysData.length <= 30 ? 5 : 15;

  return (
    <div className="console-chart-wrap">
      <div className="console-chart" role="img" aria-label="每日消费柱状图">
        {daysData.map((item, index) => {
          const cost = Number(item.cost_micro || 0);
          const height = cost > 0 ? Math.max(3, (cost / max) * 100) : 0;
          return (
            <div className="console-bar-col" key={item.date || index}>
              <div className="console-bar-track">
                <div className="console-bar" style={{ height: `${height}%` }}>
                  <span className="console-bar-tip">
                    {item.date}
                    <br />
                    {formatCny(cost)}
                  </span>
                </div>
              </div>
              <span className="console-bar-label">
                {index % step === 0 || index === daysData.length - 1
                  ? String(item.date || '').slice(5)
                  : ''}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ── 用量信息面板 ───────────────────────────────────────── */

function UsagePanel({
  overview,
  overviewLoading,
  overviewError,
  usage,
  usageLoading,
  usageError,
  days,
  onDaysChange,
  onExport
}) {
  const models = [...(usage?.by_model || [])].sort(
    (a, b) => Number(b.cost_micro || 0) - Number(a.cost_micro || 0)
  );
  const stats = overview?.stats30d || {};
  const wallet = overview?.wallet || {};

  return (
    <div className="console-view">
      {overviewError ? <div className="console-alert">{overviewError}</div> : null}

      <div className="console-stat-grid">
        {overviewLoading && !overview
          ? [0, 1, 2].map((index) => (
              <div className="console-stat console-skeleton" key={index} />
            ))
          : [
              {
                label: '可用余额',
                value: overview ? formatCny(wallet.balance_micro) : '—',
                note:
                  Number(wallet.frozen_micro || 0) > 0
                    ? `冻结 ${formatCny(wallet.frozen_micro)}`
                    : '余额预充值，按 token 扣费'
              },
              {
                label: '累计消费',
                value: overview ? formatCny(stats.cost_micro) : '—',
                note: '近 30 天'
              },
              {
                label: '累计充值',
                value: overview ? formatCny(wallet.total_topup_micro) : '—',
                note: '支持支付宝在线充值'
              }
            ].map((item) => (
              <div className="console-stat" key={item.label}>
                <span className="console-stat-label">{item.label}</span>
                <strong className="console-stat-value mono">{item.value}</strong>
                <span className="console-stat-note">{item.note}</span>
              </div>
            ))}
      </div>

      <div className="console-stat-grid console-stat-grid--compact">
        {[
          {
            label: '近 30 天消费',
            value: formatCny(stats.cost_micro)
          },
          {
            label: 'API 请求次数',
            value: formatNumber(stats.requests)
          },
          {
            label: 'Tokens',
            value: formatNumber(stats.tokens)
          }
        ].map((item) => (
          <div className="console-stat console-stat--compact" key={item.label}>
            <span className="console-stat-label">{item.label}</span>
            <strong className="console-stat-value console-stat-value--small mono">
              {overview ? item.value : '—'}
            </strong>
          </div>
        ))}
      </div>

      <section className="console-panel">
        <div className="console-panel-head">
          <div>
            <h2>每日消费</h2>
            <p>近 {days} 天 · 单位人民币</p>
          </div>
          <div className="console-panel-actions">
            <div className="console-seg" role="group" aria-label="时间范围">
              {[7, 30, 90].map((value) => (
                <button
                  type="button"
                  key={value}
                  className={days === value ? 'is-on' : ''}
                  aria-pressed={days === value}
                  onClick={() => onDaysChange(value)}
                >
                  {value} 天
                </button>
              ))}
            </div>
            <button
              type="button"
              className="console-btn console-btn--ghost"
              onClick={onExport}
              disabled={!usage?.days?.length}
            >
              导出 CSV
            </button>
          </div>
        </div>

        {usageError ? (
          <div className="console-alert">{usageError}</div>
        ) : usageLoading && !usage ? (
          <div className="console-loading">加载中…</div>
        ) : (
          <UsageChart daysData={usage?.days || []} />
        )}
      </section>

      <section className="console-panel">
        <div className="console-panel-head">
          <div>
            <h2>按模型明细</h2>
            <p>按消费降序 · 近 {days} 天</p>
          </div>
        </div>

        {models.length ? (
          <div className="console-model-grid">
            {models.map((item) => (
              <article className="console-model-card" key={item.model}>
                <code className="console-model-id">{item.model}</code>
                <dl className="console-model-meta">
                  <div>
                    <dt>请求数</dt>
                    <dd className="mono">{formatNumber(item.requests)}</dd>
                  </div>
                  <div>
                    <dt>Tokens</dt>
                    <dd className="mono">{formatNumber(item.tokens)}</dd>
                  </div>
                  <div>
                    <dt>消费</dt>
                    <dd className="mono">{formatCny(item.cost_micro)}</dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
        ) : (
          <div className="console-empty">暂无模型用量</div>
        )}
      </section>
    </div>
  );
}

/* ── API Keys 面板 ──────────────────────────────────────── */

function KeysPanel({
  keyInfo,
  loading,
  error,
  revealedKey,
  revealing,
  copied,
  onToggleReveal,
  onCopy,
  onOpenReset
}) {
  const balanceText = walletBalanceText(keyInfo?.wallet);
  const revoked = Boolean(keyInfo?.revoked_at);
  const maskedValue =
    keyInfo?.api_key_masked ||
    (keyInfo?.key_prefix ? `${keyInfo.key_prefix}…` : '—');

  return (
    <div className="console-view">
      <section className="console-panel">
        <div className="console-panel-head">
          <div>
            <h2>默认 API Key</h2>
            <p>用于所有模型调用，请妥善保管</p>
          </div>
          {keyInfo ? (
            <span className={revoked ? 'console-badge is-off' : 'console-badge is-on'}>
              {revoked ? '已撤销' : '正常'}
            </span>
          ) : null}
        </div>

        {error ? <div className="console-alert">{error}</div> : null}

        {loading && !keyInfo ? (
          <div className="console-loading">加载中…</div>
        ) : !keyInfo ? (
          <div className="console-empty">暂无 API Key 信息</div>
        ) : (
          <>
            <div className="console-key-row">
              <code className="console-key-value">{revealedKey || maskedValue}</code>
              <div className="console-key-actions">
                <button
                  type="button"
                  className="console-btn console-btn--ghost"
                  onClick={onToggleReveal}
                  disabled={revealing}
                >
                  {revealedKey ? '隐藏' : revealing ? '加载中…' : '显示'}
                </button>
                <button
                  type="button"
                  className="console-btn console-btn--ghost"
                  onClick={onCopy}
                >
                  {copied ? '已复制' : '复制'}
                </button>
                <button
                  type="button"
                  className="console-btn console-btn--danger-ghost"
                  onClick={onOpenReset}
                >
                  重置密钥
                </button>
              </div>
            </div>

            <dl className="console-key-meta">
              <div>
                <dt>创建时间</dt>
                <dd>{formatDateTime(keyInfo.created_at)}</dd>
              </div>
              <div>
                <dt>状态</dt>
                <dd>
                  {revoked
                    ? `已撤销 · ${formatDateTime(keyInfo.revoked_at)}`
                    : '正常'}
                </dd>
              </div>
              {balanceText ? (
                <div>
                  <dt>钱包余额</dt>
                  <dd className="mono">{balanceText}</dd>
                </div>
              ) : null}
            </dl>

            <p className="console-hint">
              Key 与 App 内「我的 API Key」是同一把；余额不足时请求返回 402。请勿把
              Key 写入前端代码或公开仓库。
            </p>
          </>
        )}
      </section>
    </div>
  );
}

/* ── 充值面板 ───────────────────────────────────────────── */

function TopupPanel({
  catalog,
  loading,
  error,
  wallet,
  account,
  tierId,
  customOpen,
  customAmount,
  paying,
  notice,
  onSelectTier,
  onToggleCustom,
  onCustomChange,
  onSubmit
}) {
  const tiers = catalog?.products || [];
  const minYuan = Math.max(1, Math.ceil(Number(catalog?.custom?.min_fen || 100) / 100));
  const maxYuan = Math.max(minYuan, Math.floor(Number(catalog?.custom?.max_fen || 500000) / 100));
  const enabled = Boolean(catalog?.enabled);

  return (
    <div className="console-view">
      <section className="console-panel console-topup">
        <div className="console-topup-balance">
          <div>
            <span className="console-topup-balance-label">当前余额</span>
            <strong className="console-topup-balance-value mono">
              {wallet ? formatCny(wallet.balance_micro) : '—'}
            </strong>
          </div>
          <span className="console-topup-balance-note">充值后立即到账</span>
        </div>

        {error ? <div className="console-alert">{error}</div> : null}

        {loading && !catalog ? (
          <div className="console-loading">加载中…</div>
        ) : (
          <>
            <div className="console-topup-section">
              <span className="console-topup-label">支付金额</span>
              <div className="console-tier-row">
                {tiers.map((tier) => (
                  <button
                    type="button"
                    key={tier.id}
                    className={
                      !customOpen && tierId === tier.id
                        ? 'console-tier is-on'
                        : 'console-tier'
                    }
                    aria-pressed={!customOpen && tierId === tier.id}
                    onClick={() => onSelectTier(tier.id)}
                  >
                    ¥{tier.yuan}
                  </button>
                ))}
                <button
                  type="button"
                  className={customOpen ? 'console-tier is-on' : 'console-tier'}
                  aria-pressed={customOpen}
                  onClick={onToggleCustom}
                >
                  自定义
                </button>
              </div>

              {customOpen ? (
                <label className="console-custom-row">
                  <span>¥</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={minYuan}
                    max={maxYuan}
                    step="1"
                    placeholder={`${minYuan}-${maxYuan} 的整数金额`}
                    value={customAmount}
                    onChange={(event) => onCustomChange(event.target.value)}
                  />
                </label>
              ) : null}
            </div>

            <div className="console-topup-section">
              <span className="console-topup-label">支付方式</span>
              <div className="console-pay-method">
                <span className="console-pay-method-name">支付宝</span>
                <span className="console-pay-method-note">跳转支付宝收银台完成支付</span>
                <span className="console-pay-method-check" aria-hidden="true">
                  ✓
                </span>
              </div>
            </div>

            <button
              type="button"
              className="console-btn console-btn--primary console-btn--block console-topup-submit"
              onClick={onSubmit}
              disabled={!enabled || paying}
            >
              {paying ? '正在处理…' : '去支付'}
            </button>

            <p className="console-topup-account">
              余额将充入当前账户（{maskPhone(account)}）
            </p>

            {!enabled ? (
              <div className="console-topup-notice is-error">
                支付宝充值尚未配置完成，暂时无法在线充值。
              </div>
            ) : null}

            {notice ? (
              <div className={`console-topup-notice is-${notice.kind}`}>{notice.text}</div>
            ) : null}

            <ul className="console-topup-tips">
              <li>余额按 token 计费，可用于开放平台 API 调用与 App 内 AI 对话。</li>
              <li>支付成功后通常几秒内到账；若未到账，请稍后刷新余额或查看账单。</li>
              <li>余额仅用于消费，不可提现、不可转让。</li>
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

/* ── 账单面板 ───────────────────────────────────────────── */

function BillingPanel({ items, loading, error, hasMore, onLoadMore }) {
  return (
    <div className="console-view">
      <section className="console-panel">
        <div className="console-panel-head">
          <div>
            <h2>余额变动</h2>
            <p>每笔充值、消费与退款记录</p>
          </div>
        </div>

        {error ? <div className="console-alert">{error}</div> : null}

        {loading && !items.length ? (
          <div className="console-loading">加载中…</div>
        ) : !items.length ? (
          <div className="console-empty">暂无账单记录</div>
        ) : (
          <div className="console-table-wrap">
            <table className="console-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>类型</th>
                  <th className="is-num">金额</th>
                  <th className="is-num">余额</th>
                  <th>备注</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const delta = Number(item.delta_micro || 0);
                  return (
                    <tr key={item.id}>
                      <td className="mono console-time">{formatDateTime(item.created_at)}</td>
                      <td>
                        <span className={`console-type console-type--${item.type || 'other'}`}>
                          {typeLabel(item.type)}
                        </span>
                      </td>
                      <td
                        className={
                          'is-num mono ' + (delta >= 0 ? 'is-positive' : 'is-negative')
                        }
                      >
                        {formatSignedCny(delta)}
                      </td>
                      <td className="is-num mono">{formatCny(item.balance_after)}</td>
                      <td className="console-note-cell">{item.note || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="console-panel-foot">
          {hasMore ? (
            <button
              type="button"
              className="console-btn console-btn--ghost"
              onClick={onLoadMore}
              disabled={loading}
            >
              {loading ? '加载中…' : '加载更多'}
            </button>
          ) : items.length ? (
            <span className="console-foot-note">已加载全部记录</span>
          ) : null}
        </div>
      </section>
    </div>
  );
}

/* ── 开发者面板 ─────────────────────────────────────────── */

const CAP_STATUS = {
  draft: '草稿',
  testing: '调试中',
  submitted: '待审核',
  approved: '已上架',
  rejected: '已驳回',
  offline: '已下架'
};

const CAP_KIND_LABELS = {
  skill: '技能',
  expert: '专家',
  connector: '连接器'
};

const TRACK_LABELS = {
  writing: '写作',
  visual: '视觉',
  video: '视频',
  voice: '语音',
  knowledge: '知识',
  social: '社交'
};

const SUBJECT_LABELS = {
  individual: '个人',
  enterprise: '企业'
};

const AGREEMENT_VERSION = '2026-10-30';

const SKILL_SAMPLE_SOURCE = `// event.input 由 App 传入：{ topic, elf: { name, persona, fear, habit } }；返回 { text } 即作品正文
exports.handler = async function (event, ctx) {
  const input = event.input || {};
  const topic = String(input.topic || '今天');
  const elf = input.elf || {};
  const reply = await ctx.llm.chat([
    { role: 'system', content: '你是「' + (elf.name || '精灵') + '」，人设：' + (elf.persona || '安静、克制') },
    { role: 'user', content: topic }
  ], { max_tokens: 400 });
  return { text: reply.content };
};`;

function newEditor(kind = 'skill') {
  return {
    kind,
    name: '',
    slug: '',
    track: 'writing',
    summary: '',
    priceDiamonds: '68',
    source: SKILL_SAMPLE_SOURCE,
    prompt: '',
    greeting: '',
    endpoint: '',
    method: 'POST',
    auth: 'none',
    description: ''
  };
}

function formatCents(cents) {
  return formatCny(Number(cents || 0) * 10000);
}

function DeveloperPanel({
  section,
  profile,
  loading,
  error,
  capabilities,
  capsLoading,
  kindTab,
  onKindTab,
  stats,
  statsLoading,
  statsError,
  earnings,
  earningsLoading,
  earningsError,
  applyForm,
  applying,
  applyError,
  onApplyChange,
  onApply,
  editorOpen,
  editor,
  editorError,
  saving,
  onOpenEditor,
  importOpen,
  importForm,
  importError,
  importing,
  onOpenImport,
  onCloseImport,
  onImportChange,
  onImportGithub,
  onEditCapability,
  onCloseEditor,
  onEditorChange,
  onSaveCapability,
  testSkillId,
  testing,
  testInput,
  testResult,
  testError,
  onStartTest,
  onCancelTest,
  onTestInputChange,
  onRunTest,
  submittingId,
  onSubmitReview,
  onOffline,
  offlineId
}) {
  if (loading && !profile) {
    return (
      <div className="console-view">
        <section className="console-panel">
          <div className="console-loading">加载中…</div>
        </section>
      </div>
    );
  }

  if (error && !profile) {
    return (
      <div className="console-view">
        <div className="console-alert">{error}</div>
      </div>
    );
  }

  const developer = profile?.developer;
  const sandbox = profile?.sandbox || {};
  const pricing = profile?.pricing || {};
  const tracks = profile?.tracks || Object.keys(TRACK_LABELS);

  // 企业主体待审核 / 被驳回 / 被停用：只展示状态，不开放发布入口。
  if (developer && developer.status !== 'approved') {
    const statusText = {
      pending: '审核中',
      rejected: '未通过',
      suspended: '已停用'
    }[developer.status] || developer.status;
    return (
      <div className="console-view">
        <section className="console-panel">
          <div className="console-panel-head">
            <div>
              <h2>入驻状态：{statusText}</h2>
              <p>
                {developer.real_name} · {SUBJECT_LABELS[developer.subject_type] || developer.subject_type}
              </p>
            </div>
          </div>

          {developer.status === 'pending' ? (
            <p className="console-hint">
              企业主体资料已提交，平台会在 1-3 个工作日内完成审核；通过后即可创建技能、专家与连接器。
            </p>
          ) : null}

          {developer.status === 'rejected' ? (
            <>
              <div className="console-alert">
                审核未通过：{developer.review_note || '请联系平台了解详情'}
              </div>
              <p className="console-hint">
                修改下列资料后重新提交，将再次进入审核队列。审核依据：主体资质真实、用途合规、无侵权风险。
              </p>
            </>
          ) : null}

          {developer.status === 'suspended' ? (
            <p className="console-hint">账号已被平台暂停发布权限，请联系平台处理。</p>
          ) : null}

          <dl className="console-key-meta">
            <div>
              <dt>主体类型</dt>
              <dd>{SUBJECT_LABELS[developer.subject_type] || developer.subject_type}</dd>
            </div>
            <div>
              <dt>企业名称</dt>
              <dd>{developer.org_name || '—'}</dd>
            </div>
            <div>
              <dt>统一社会信用代码</dt>
              <dd className="mono">{developer.org_license_no || '—'}</dd>
            </div>
            <div>
              <dt>企业联系人</dt>
              <dd>{developer.org_contact || '—'}</dd>
            </div>
            <div>
              <dt>服务协议</dt>
              <dd className="mono">
                {profile?.agreement?.accepted ? `已同意 ${developer.agreement_version || ''}` : '未同意'}
              </dd>
            </div>
          </dl>

          {developer.status !== 'pending' ? (
            <>
              <p className="console-hint">修改下列资料后重新提交，将再次进入审核队列。</p>
              <div className="dev-apply-actions">
                <button
                  type="button"
                  className={
                    applyForm.subjectType === 'individual'
                      ? 'console-btn console-btn--primary'
                      : 'console-btn console-btn--ghost'
                  }
                  onClick={() => onApplyChange('subjectType', 'individual')}
                >
                  个人主体
                </button>
                <button
                  type="button"
                  className={
                    applyForm.subjectType === 'enterprise'
                      ? 'console-btn console-btn--primary'
                      : 'console-btn console-btn--ghost'
                  }
                  onClick={() => onApplyChange('subjectType', 'enterprise')}
                >
                  企业主体
                </button>
              </div>
              <label className="console-field">
                <span>姓名</span>
                <input
                  type="text"
                  value={applyForm.realName}
                  maxLength={32}
                  onChange={(event) => onApplyChange('realName', event.target.value)}
                />
              </label>
              {applyForm.subjectType === 'enterprise' ? (
                <>
                  <label className="console-field">
                    <span>企业名称</span>
                    <input
                      type="text"
                      value={applyForm.orgName}
                      maxLength={128}
                      onChange={(event) => onApplyChange('orgName', event.target.value)}
                    />
                  </label>
                  <label className="console-field">
                    <span>统一社会信用代码</span>
                    <input
                      type="text"
                      value={applyForm.orgLicenseNo}
                      maxLength={18}
                      onChange={(event) => onApplyChange('orgLicenseNo', event.target.value)}
                    />
                  </label>
                  <label className="console-field">
                    <span>企业联系人</span>
                    <input
                      type="text"
                      value={applyForm.orgContact}
                      maxLength={64}
                      onChange={(event) => onApplyChange('orgContact', event.target.value)}
                    />
                  </label>
                </>
              ) : null}
              <label className="console-field">
                <span>入驻用途</span>
                <textarea
                  rows={3}
                  value={applyForm.purpose}
                  maxLength={255}
                  onChange={(event) => onApplyChange('purpose', event.target.value)}
                />
              </label>
              <label className="dev-agreement">
                <input
                  type="checkbox"
                  checked={Boolean(applyForm.agreement)}
                  onChange={(event) => onApplyChange('agreement', event.target.checked)}
                />
                <span>
                  我已阅读并同意
                  <Link href="/docs/developer-agreement/">《OpenElf 开发者服务协议》</Link>
                  （版本 {AGREEMENT_VERSION}）
                </span>
              </label>
              {applyError ? <div className="console-alert">{applyError}</div> : null}
              <div className="dev-apply-actions">
                <button
                  type="button"
                  className="console-btn console-btn--primary"
                  onClick={onApply}
                  disabled={applying}
                >
                  {applying ? '提交中…' : '重新提交'}
                </button>
              </div>
            </>
          ) : null}
        </section>
      </div>
    );
  }

  if (!developer) {
    return (
      <div className="console-view">
        <section className="console-panel dev-apply">
          <div className="console-panel-head">
            <div>
              <h2>申请成为开发者</h2>
              <p>使用 App 同一账号入驻，无需注册第二套账号；个人自动通过，企业主体需人工审核</p>
            </div>
          </div>

          {applyError ? <div className="console-alert">{applyError}</div> : null}

          <div className="dev-apply-actions">
            <button
              type="button"
              className={
                applyForm.subjectType === 'individual'
                  ? 'console-btn console-btn--primary'
                  : 'console-btn console-btn--ghost'
              }
              onClick={() => onApplyChange('subjectType', 'individual')}
            >
              个人主体
            </button>
            <button
              type="button"
              className={
                applyForm.subjectType === 'enterprise'
                  ? 'console-btn console-btn--primary'
                  : 'console-btn console-btn--ghost'
              }
              onClick={() => onApplyChange('subjectType', 'enterprise')}
            >
              企业主体
            </button>
          </div>

          <label className="console-field">
            <span>姓名</span>
            <input
              type="text"
              value={applyForm.realName}
              maxLength={32}
              placeholder="用于后续收益结算与协议签署"
              onChange={(event) => onApplyChange('realName', event.target.value)}
            />
          </label>

          {applyForm.subjectType === 'enterprise' ? (
            <>
              <label className="console-field">
                <span>企业名称</span>
                <input
                  type="text"
                  value={applyForm.orgName}
                  maxLength={128}
                  placeholder="与营业执照一致"
                  onChange={(event) => onApplyChange('orgName', event.target.value)}
                />
              </label>
              <label className="console-field">
                <span>统一社会信用代码</span>
                <input
                  type="text"
                  value={applyForm.orgLicenseNo}
                  maxLength={18}
                  placeholder="18 位统一社会信用代码"
                  onChange={(event) => onApplyChange('orgLicenseNo', event.target.value)}
                />
              </label>
              <label className="console-field">
                <span>企业联系人</span>
                <input
                  type="text"
                  value={applyForm.orgContact}
                  maxLength={64}
                  placeholder="手机号或邮箱"
                  onChange={(event) => onApplyChange('orgContact', event.target.value)}
                />
              </label>
            </>
          ) : null}

          <label className="console-field">
            <span>入驻用途</span>
            <textarea
              rows={3}
              value={applyForm.purpose}
              maxLength={255}
              placeholder="说明你计划开发的能力方向，例如：写作类技能与专家，服务站内 AI 智能体"
              onChange={(event) => onApplyChange('purpose', event.target.value)}
            />
          </label>

          <label className="dev-agreement">
            <input
              type="checkbox"
              checked={Boolean(applyForm.agreement)}
              onChange={(event) => onApplyChange('agreement', event.target.checked)}
            />
            <span>
              我已阅读并同意
              <Link href="/docs/developer-agreement/">《OpenElf 开发者服务协议》</Link>
              （版本 {AGREEMENT_VERSION}）
            </span>
          </label>

          <div className="dev-apply-actions">
            <button
              type="button"
              className="console-btn console-btn--primary"
              onClick={onApply}
              disabled={applying}
            >
              {applying ? '提交中…' : '提交入驻申请'}
            </button>
            <Link className="console-btn console-btn--ghost" href="/developers/">
              了解开发者规则
            </Link>
          </div>

          <ul className="console-topup-tips">
            <li>能力销售分成：开发者 70%、平台 30%。</li>
            <li>技能被调用时按 token 从 AI 持有者钱包扣费，调用费 100% 归平台。</li>
            <li>个人主体提交即通过；企业主体需人工审核资质后开通。</li>
          </ul>
        </section>
      </div>
    );
  }

  if (section === 'stats') {
    const items = stats?.items || [];
    const totals = stats?.totals || {};
    return (
      <div className="console-view">
        <section className="console-panel">
          <div className="console-panel-head">
            <div>
              <h2>运营数据</h2>
              <p>能力安装、售出与调用次数；数据按 UTC+8 统计，存在约 5 分钟延迟。</p>
            </div>
          </div>

          {statsError ? <div className="console-alert">{statsError}</div> : null}
          {statsLoading && !stats ? <div className="console-loading">加载中…</div> : null}

          <dl className="console-key-meta">
            <div>
              <dt>已上架能力</dt>
              <dd className="mono">{items.filter((item) => item.status === 'approved').length}</dd>
            </div>
            <div>
              <dt>累计安装</dt>
              <dd className="mono">{formatNumber(totals.installs)}</dd>
            </div>
            <div>
              <dt>累计售出</dt>
              <dd className="mono">{formatNumber(totals.sales)}</dd>
            </div>
            <div>
              <dt>累计收益</dt>
              <dd className="mono">{formatCents(totals.earnings_cents)}</dd>
            </div>
          </dl>

          {!statsLoading && !items.length ? (
            <div className="console-empty">还没有能力数据，先到「发布管理」创建一个吧</div>
          ) : (
            <div className="console-table-wrap">
              <table className="console-table">
                <thead>
                  <tr>
                    <th>能力</th>
                    <th>类型</th>
                    <th className="is-num">安装</th>
                    <th className="is-num">售出</th>
                    <th className="is-num">调用</th>
                    <th className="is-num">收益</th>
                    <th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="dev-skill-name">{item.name}</div>
                        <code className="dev-skill-slug">{item.slug}</code>
                      </td>
                      <td>{CAP_KIND_LABELS[item.kind] || item.kind}</td>
                      <td className="is-num mono">{formatNumber(item.install_count)}</td>
                      <td className="is-num mono">{formatNumber(item.sales_count)}</td>
                      <td className="is-num mono">{formatNumber(item.call_count)}</td>
                      <td className="is-num mono">{formatCents(item.earnings_cents)}</td>
                      <td>
                        <span className={`dev-skill-status is-${item.status}`}>
                          {CAP_STATUS[item.status] || item.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  if (section === 'earnings') {
    const items = earnings?.items || [];
    const totals = earnings?.totals || {};
    return (
      <div className="console-view">
        <section className="console-panel">
          <div className="console-panel-head">
            <div>
              <h2>收益</h2>
              <p>能力销售按 70% 分成结算；收益先进入待结算，{earnings?.settle_days || 7} 天后转为可提现。</p>
            </div>
          </div>

          {earningsError ? <div className="console-alert">{earningsError}</div> : null}
          {earningsLoading && !earnings ? <div className="console-loading">加载中…</div> : null}

          <dl className="console-key-meta">
            <div>
              <dt>待结算</dt>
              <dd className="mono">{formatCents(totals.pending_cents)}</dd>
            </div>
            <div>
              <dt>可提现</dt>
              <dd className="mono">{formatCents(totals.available_cents)}</dd>
            </div>
            <div>
              <dt>累计收益</dt>
              <dd className="mono">{formatCents(totals.lifetime_cents)}</dd>
            </div>
          </dl>

          <p className="console-hint">
            收益由平台按劳务 / 服务协议以人民币结算，不是把收到的钻石兑换回钱；提现需完成实名、签署协议并达到
            {formatCents(earnings?.min_withdraw_cents || 1000)} 起提额度，统一在 App「创作者收益」中操作。
          </p>

          {!earningsLoading && !items.length ? (
            <div className="console-empty">还没有收益记录</div>
          ) : (
            <div className="console-table-wrap">
              <table className="console-table">
                <thead>
                  <tr>
                    <th>能力</th>
                    <th>类型</th>
                    <th className="is-num">钻石</th>
                    <th className="is-num">收益</th>
                    <th>状态</th>
                    <th>结算时间</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td>{item.capability_name || item.capability_id}</td>
                      <td>{CAP_KIND_LABELS[item.capability_kind] || item.capability_kind || '—'}</td>
                      <td className="is-num mono">{formatNumber(item.gross_diamonds)}</td>
                      <td className="is-num mono">{formatCents(item.developer_cents)}</td>
                      <td>
                        <span className={`dev-skill-status is-${item.status}`}>
                          {item.status === 'available' ? '可提现' : item.status === 'withdrawn' ? '已提现' : '待结算'}
                        </span>
                      </td>
                      <td>{formatDateTime(item.settle_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="console-view">
      {section === 'settings' ? (
      <section className="console-panel">
        <div className="console-panel-head">
          <div>
            <h2>入驻信息</h2>
            <p>
              {developer.real_name} · {developer.status === 'approved' ? '已通过' : developer.status}
            </p>
          </div>
          <span className={sandbox.enabled ? 'console-badge is-on' : 'console-badge is-off'}>
            沙箱{sandbox.enabled ? '已启用' : '未启用'}
          </span>
        </div>

        <dl className="console-key-meta">
          <div>
            <dt>技能书分成</dt>
            <dd className="mono">{Math.round(Number(pricing.developer_share_bp || 7000) / 100)}%</dd>
          </div>
          <div>
            <dt>定价区间</dt>
            <dd className="mono">
              {pricing.min_diamonds || 18}-{pricing.max_diamonds || 999} 钻石
            </dd>
          </div>
          <div>
            <dt>运行形态</dt>
            <dd className="mono">{sandbox.mode || 'disabled'}</dd>
          </div>
        </dl>

        {!sandbox.enabled ? (
          <p className="console-hint">
            当前环境未启用技能沙箱，可以创建与编辑技能，但暂时无法调试执行。
          </p>
        ) : null}

        <dl className="console-key-meta">
          <div>
            <dt>主体类型</dt>
            <dd>{SUBJECT_LABELS[developer.subject_type] || developer.subject_type}</dd>
          </div>
          <div>
            <dt>开发者状态</dt>
            <dd>
              {developer.status === 'approved'
                ? '已通过'
                : developer.status === 'pending'
                  ? '审核中'
                  : developer.status === 'rejected'
                    ? '未通过'
                    : '已停用'}
            </dd>
          </div>
          <div>
            <dt>服务协议</dt>
            <dd className="mono">
              {profile?.agreement?.accepted
                ? `已同意 ${developer.agreement_version || ''}`
                : '未同意'}
            </dd>
          </div>
          <div>
            <dt>开发者 ID</dt>
            <dd className="mono">{developer.user_id}</dd>
          </div>
        </dl>

        {developer.subject_type === 'enterprise' ? (
          <dl className="console-key-meta">
            <div>
              <dt>企业名称</dt>
              <dd>{developer.org_name || '—'}</dd>
            </div>
            <div>
              <dt>统一社会信用代码</dt>
              <dd className="mono">{developer.org_license_no || '—'}</dd>
            </div>
            <div>
              <dt>联系人</dt>
              <dd>{developer.org_contact || '—'}</dd>
            </div>
          </dl>
        ) : null}

        {developer.status === 'rejected' && developer.review_note ? (
          <div className="console-alert">
            审核未通过：{developer.review_note}
            <br />
            修改资料后重新提交即可再次进入审核。
          </div>
        ) : null}

        {developer.status === 'pending' ? (
          <p className="console-hint">
            企业主体资料已提交，平台会在 1-3 个工作日内完成审核；通过前无法创建能力。
          </p>
        ) : null}
      </section>
      ) : null}

      {section === 'publish' ? (
      <section className="console-panel">
        <div className="console-panel-head">
          <div>
            <h2>我的能力</h2>
            <p>技能走沙箱调试后提交；专家与连接器为声明式配置，提交后由平台审核上架</p>
          </div>
          <div className="console-panel-actions">
            <button
              type="button"
              className="console-btn console-btn--ghost"
              onClick={onOpenImport}
            >
              从 GitHub 导入
            </button>
            <button
              type="button"
              className="console-btn console-btn--primary"
              onClick={() => onOpenEditor(kindTab)}
            >
              新建{CAP_KIND_LABELS[kindTab] || '能力'}
            </button>
          </div>
        </div>

        <div className="dev-apply-actions">
          {Object.keys(CAP_KIND_LABELS).map((kind) => (
            <button
              type="button"
              key={kind}
              className={
                kindTab === kind
                  ? 'console-btn console-btn--primary'
                  : 'console-btn console-btn--ghost'
              }
              onClick={() => onKindTab(kind)}
            >
              {CAP_KIND_LABELS[kind]}
            </button>
          ))}
        </div>

        {importOpen ? (
          <div className="dev-editor">
            <header className="dev-editor-head">
              <div>
                <strong>从 GitHub 导入技能</strong>
                <p className="console-hint">读取仓库中的 SKILL.md，自动生成草稿技能；导入后仍需提交审核。</p>
              </div>
            </header>
            <div className="dev-editor-grid">
              <label className="console-field">
                <span>仓库地址</span>
                <input
                  type="text"
                  value={importForm.repoUrl}
                  placeholder="https://github.com/owner/repo 或 owner/repo"
                  onChange={(event) => onImportChange('repoUrl', event.target.value)}
                />
              </label>
              <label className="console-field">
                <span>目录路径（可选）</span>
                <input
                  type="text"
                  value={importForm.path}
                  maxLength={120}
                  placeholder="例如 packs/weather"
                  onChange={(event) => onImportChange('path', event.target.value)}
                />
              </label>
              <label className="console-field">
                <span>赛道</span>
                <select
                  value={importForm.track}
                  onChange={(event) => onImportChange('track', event.target.value)}
                >
                  {tracks.map((track) => (
                    <option value={track} key={track}>
                      {TRACK_LABELS[track] || track}
                    </option>
                  ))}
                </select>
              </label>
              <label className="console-field">
                <span>定价（钻石）</span>
                <input
                  type="number"
                  min={18}
                  max={999}
                  value={importForm.priceDiamonds}
                  onChange={(event) => onImportChange('priceDiamonds', event.target.value)}
                />
              </label>
            </div>
            {importError ? <div className="console-alert">{importError}</div> : null}
            <div className="dev-editor-actions">
              <button type="button" className="console-btn console-btn--ghost" onClick={onCloseImport} disabled={importing}>
                取消
              </button>
              <button type="button" className="console-btn console-btn--primary" onClick={onImportGithub} disabled={importing}>
                {importing ? '导入中…' : '导入并创建草稿'}
              </button>
            </div>
          </div>
        ) : null}

        {editorOpen ? (
          <div className="dev-editor">
            <div className="dev-editor-grid">
              <label className="console-field">
                <span>{CAP_KIND_LABELS[editor.kind] || '能力'}名称</span>
                <input
                  type="text"
                  value={editor.name}
                  maxLength={32}
                  placeholder="例如：天气播报"
                  onChange={(event) => onEditorChange('name', event.target.value)}
                />
              </label>
              <label className="console-field">
                <span>slug</span>
                <input
                  type="text"
                  value={editor.slug}
                  maxLength={32}
                  placeholder="小写字母/数字/中划线，例如 weather-brief"
                  onChange={(event) => onEditorChange('slug', event.target.value)}
                />
              </label>
              <label className="console-field">
                <span>赛道</span>
                <select
                  value={editor.track}
                  onChange={(event) => onEditorChange('track', event.target.value)}
                >
                  {tracks.map((track) => (
                    <option value={track} key={track}>
                      {TRACK_LABELS[track] || track}
                    </option>
                  ))}
                </select>
              </label>
              <label className="console-field">
                <span>定价（钻石）</span>
                <input
                  type="number"
                  min={pricing.min_diamonds || 18}
                  max={pricing.max_diamonds || 999}
                  value={editor.priceDiamonds}
                  onChange={(event) => onEditorChange('priceDiamonds', event.target.value)}
                />
              </label>
              {editor.kind === 'connector' ? (
                <>
                  <label className="console-field">
                    <span>请求方法</span>
                    <select
                      value={editor.method}
                      onChange={(event) => onEditorChange('method', event.target.value)}
                    >
                      <option value="POST">POST</option>
                      <option value="GET">GET</option>
                    </select>
                  </label>
                  <label className="console-field">
                    <span>鉴权方式</span>
                    <select
                      value={editor.auth}
                      onChange={(event) => onEditorChange('auth', event.target.value)}
                    >
                      <option value="none">无鉴权</option>
                      <option value="api_key">API Key（由平台统一保管）</option>
                    </select>
                  </label>
                </>
              ) : null}
            </div>

            <label className="console-field">
              <span>一句话介绍</span>
              <input
                type="text"
                value={editor.summary}
                maxLength={140}
                placeholder="告诉用户这个能力能做什么"
                onChange={(event) => onEditorChange('summary', event.target.value)}
              />
            </label>

            {editor.kind === 'skill' ? (
              <label className="console-field">
                <span>源码（node20 单文件，必须导出 exports.handler）</span>
                <textarea
                  className="dev-source"
                  rows={14}
                  spellCheck={false}
                  value={editor.source}
                  onChange={(event) => onEditorChange('source', event.target.value)}
                />
              </label>
            ) : null}

            {editor.kind === 'expert' ? (
              <>
                <label className="console-field">
                  <span>角色提示词（专家套用到 AI 后的人格与工作方式）</span>
                  <textarea
                    className="dev-source"
                    rows={10}
                    value={editor.prompt}
                    placeholder="描述专家的身份、专业边界与输出格式要求"
                    onChange={(event) => onEditorChange('prompt', event.target.value)}
                  />
                </label>
                <label className="console-field">
                  <span>开场白（可选）</span>
                  <input
                    type="text"
                    value={editor.greeting}
                    maxLength={200}
                    placeholder="套用后 AI 对该用户说的第一句话"
                    onChange={(event) => onEditorChange('greeting', event.target.value)}
                  />
                </label>
              </>
            ) : null}

            {editor.kind === 'connector' ? (
              <>
                <label className="console-field">
                  <span>服务地址（https:// 开头）</span>
                  <input
                    type="text"
                    value={editor.endpoint}
                    maxLength={255}
                    placeholder="https://api.example.com/v1/query"
                    onChange={(event) => onEditorChange('endpoint', event.target.value)}
                  />
                </label>
                <label className="console-field">
                  <span>接口说明</span>
                  <textarea
                    className="dev-source"
                    rows={8}
                    value={editor.description}
                    placeholder="说明请求参数、返回结构，以及 AI 在什么场景下调用它"
                    onChange={(event) => onEditorChange('description', event.target.value)}
                  />
                </label>
                <p className="dev-test-note">连接器定义中不能包含真实密钥，密钥由平台统一配置下发。</p>
              </>
            ) : null}

            {editorError ? <div className="console-alert">{editorError}</div> : null}

            <div className="dev-editor-actions">
              <button
                type="button"
                className="console-btn console-btn--primary"
                onClick={onSaveCapability}
                disabled={saving}
              >
                {saving ? '保存中…' : '保存能力'}
              </button>
              <button
                type="button"
                className="console-btn console-btn--ghost"
                onClick={onCloseEditor}
                disabled={saving}
              >
                取消
              </button>
            </div>
          </div>
        ) : null}

        {capsLoading ? (
          <div className="console-loading">加载中…</div>
        ) : !capabilities.length ? (
          <div className="console-empty">还没有{CAP_KIND_LABELS[kindTab] || '能力'}，先新建一个吧</div>
        ) : (
          <div className="console-table-wrap">
            <table className="console-table">
              <thead>
                <tr>
                  <th>能力</th>
                  <th>类型</th>
                  <th>赛道</th>
                  <th className="is-num">定价</th>
                  <th className="is-num">版本 / 调试</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {capabilities.map((cap) => (
                  <tr key={cap.id}>
                    <td>
                      <div className="dev-skill-name">{cap.name}</div>
                      <code className="dev-skill-slug">{cap.slug}</code>
                      {cap.review_note ? (
                        <div className="dev-test-error">驳回：{cap.review_note}</div>
                      ) : null}
                    </td>
                    <td>{CAP_KIND_LABELS[cap.kind] || cap.kind}</td>
                    <td>{TRACK_LABELS[cap.track] || cap.track}</td>
                    <td className="is-num mono">{cap.price_diamonds}</td>
                    <td className="is-num mono">
                      {cap.kind === 'skill' ? `v${cap.latest_version || 0} / ${cap.runs || 0}` : '—'}
                    </td>
                    <td>
                      <span className={`dev-skill-status is-${cap.status}`}>
                        {CAP_STATUS[cap.status] || cap.status}
                      </span>
                    </td>
                    <td>
                      <div className="dev-row-actions">
                        <button
                          type="button"
                          className="console-btn console-btn--ghost"
                          onClick={() => onEditCapability(cap)}
                          disabled={['submitted', 'approved'].includes(cap.status)}
                        >
                          编辑
                        </button>
                        {cap.kind === 'skill' ? (
                          <button
                            type="button"
                            className="console-btn console-btn--ghost"
                            onClick={() => onStartTest(cap)}
                            disabled={!sandbox.enabled || ['submitted', 'approved'].includes(cap.status)}
                          >
                            调试
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="console-btn console-btn--ghost"
                          onClick={() => onSubmitReview(cap)}
                          disabled={
                            submittingId === cap.id ||
                            ['submitted', 'approved'].includes(cap.status)
                          }
                        >
                          {submittingId === cap.id ? '提交中…' : '提交审核'}
                        </button>
                        {['submitted', 'approved'].includes(cap.status) ? (
                          <button
                            type="button"
                            className="console-btn console-btn--ghost"
                            onClick={() => onOffline(cap)}
                            disabled={offlineId === cap.id}
                          >
                            {offlineId === cap.id ? '处理中…' : '下架'}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {testSkillId ? (
          <div className="dev-test">
            <div className="dev-test-head">
              <h3>调试运行</h3>
              <button type="button" className="console-btn console-btn--ghost" onClick={onCancelTest}>
                收起
              </button>
            </div>
            <p className="dev-test-note">
              输入按 JSON 解析后作为 <code>event.input</code> 传入；大模型调用按 token 从你的余额扣费。
            </p>
            <textarea
              className="dev-source dev-test-input"
              rows={6}
              spellCheck={false}
              value={testInput}
              onChange={(event) => onTestInputChange(event.target.value)}
            />
            {testError ? <div className="console-alert">{testError}</div> : null}
            <div className="dev-test-actions">
              <button
                type="button"
                className="console-btn console-btn--primary"
                onClick={onRunTest}
                disabled={testing}
              >
                {testing ? '执行中…' : '运行'}
              </button>
            </div>
            {testResult ? (
              <div className="dev-test-result">
                <div className="dev-test-result-head">
                  <span className={testResult.ok ? 'console-badge is-on' : 'console-badge is-off'}>
                    {testResult.ok ? '成功' : '失败'}
                  </span>
                  <span className="mono">
                    {testResult.duration_ms}ms · LLM {testResult.llm_calls} 次 · {testResult.sandbox}
                  </span>
                </div>
                {testResult.error ? (
                  <p className="dev-test-error">{testResult.error}</p>
                ) : (
                  <pre className="dev-test-output">
                    {JSON.stringify(testResult.output, null, 2)}
                  </pre>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
      ) : null}
    </div>
  );
}

/* ── 控制台主页面 ───────────────────────────────────────── */

export default function ConsolePage() {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState(null);
  const [account, setAccount] = useState('');
  const [view, setView] = useState('usage');
  const [loginNotice, setLoginNotice] = useState('');

  const [overview, setOverview] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState('');

  const [days, setDays] = useState(30);
  const [usage, setUsage] = useState(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState('');

  const [keyInfo, setKeyInfo] = useState(null);
  const [keyLoading, setKeyLoading] = useState(false);
  const [keyError, setKeyError] = useState('');
  const [revealedKey, setRevealedKey] = useState('');
  const [revealing, setRevealing] = useState(false);
  const [copied, setCopied] = useState(false);

  const [topupCatalog, setTopupCatalog] = useState(null);
  const [topupLoading, setTopupLoading] = useState(false);
  const [topupError, setTopupError] = useState('');
  const [tierId, setTierId] = useState('');
  const [customOpen, setCustomOpen] = useState(false);
  const [customAmount, setCustomAmount] = useState('');
  const [paying, setPaying] = useState(false);
  const [topupNotice, setTopupNotice] = useState(null);

  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState('');

  const [ledgerItems, setLedgerItems] = useState([]);
  const [ledgerNext, setLedgerNext] = useState(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerError, setLedgerError] = useState('');
  const nextBeforeRef = useRef(null);

  const [devSection, setDevSection] = useState('publish');
  const [devProfile, setDevProfile] = useState(null);
  const [devProfileLoading, setDevProfileLoading] = useState(false);
  const [devProfileError, setDevProfileError] = useState('');
  const [devCapabilities, setDevCapabilities] = useState([]);
  const [devCapsLoading, setDevCapsLoading] = useState(false);
  const [devKindTab, setDevKindTab] = useState('skill');
  const [devStats, setDevStats] = useState(null);
  const [devStatsLoading, setDevStatsLoading] = useState(false);
  const [devStatsError, setDevStatsError] = useState('');
  const [devEarnings, setDevEarnings] = useState(null);
  const [devEarningsLoading, setDevEarningsLoading] = useState(false);
  const [devEarningsError, setDevEarningsError] = useState('');
  const [applyForm, setApplyForm] = useState({
    subjectType: 'individual',
    realName: '',
    purpose: '',
    orgName: '',
    orgLicenseNo: '',
    orgContact: '',
    agreement: false
  });
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState('');
  const [devEditorOpen, setDevEditorOpen] = useState(false);
  const [devEditorId, setDevEditorId] = useState('');
  const [devEditor, setDevEditor] = useState(newEditor);
  const [devEditorError, setDevEditorError] = useState('');
  const [devSaving, setDevSaving] = useState(false);
  const [devTestSkillId, setDevTestSkillId] = useState('');
  const [devTestInput, setDevTestInput] = useState('{\n  "text": "写一句关于上海的短文案"\n}');
  const [devTesting, setDevTesting] = useState(false);
  const [devTestResult, setDevTestResult] = useState(null);
  const [devTestError, setDevTestError] = useState('');
  const [devSubmittingId, setDevSubmittingId] = useState('');
  const [devOfflineId, setDevOfflineId] = useState('');
  const [devImportOpen, setDevImportOpen] = useState(false);
  const [devImportForm, setDevImportForm] = useState({ repoUrl: '', path: '', track: 'writing', priceDiamonds: 18 });
  const [devImportError, setDevImportError] = useState('');
  const [devImporting, setDevImporting] = useState(false);

  /* 启动时读取本地登录态 */
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(AUTH_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved?.accessToken) {
          setToken(saved.accessToken);
          if (saved?.user?.phone) setAccount(saved.user.phone);
        }
      }
      const wanted = new URLSearchParams(window.location.search).get('view');
      if (wanted && VIEW_ORDER.includes(wanted)) setView(wanted);
    } catch (_e) {
      /* 本地存储异常时保持未登录态 */
    }
    setReady(true);
  }, []);

  const clearAuth = useCallback((message = '') => {
    try {
      window.localStorage.removeItem(AUTH_KEY);
    } catch (_e) {
      /* 忽略存储失败 */
    }
    setToken(null);
    setOverview(null);
    setUsage(null);
    setKeyInfo(null);
    setRevealedKey('');
    setLedgerItems([]);
    setLedgerNext(null);
    nextBeforeRef.current = null;
    setTopupCatalog(null);
    setTopupNotice(null);
    setPaying(false);
    setDevProfile(null);
    setDevCapabilities([]);
    setDevStats(null);
    setDevEarnings(null);
    setDevEditorOpen(false);
    setDevEditorError('');
    setDevTestSkillId('');
    setDevTestResult(null);
    setDevTestError('');
    setLoginNotice(message);
  }, []);

  const fetchAuthed = useCallback(
    async (path, options = {}) => {
      try {
        return await apiRequest(path, { ...options, authToken: token });
      } catch (err) {
        if (err.status === 401) {
          clearAuth('登录已失效，请重新登录');
          const nextError = new Error('登录已失效，请重新登录');
          nextError.status = 401;
          throw nextError;
        }
        throw err;
      }
    },
    [token, clearAuth]
  );

  /* 概览 */
  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError('');
    try {
      const data = await fetchAuthed('/api/v1/platform/console/overview');
      setOverview(data);
      if (data?.user?.phone) setAccount(data.user.phone);
    } catch (err) {
      setOverviewError(err.message);
    } finally {
      setOverviewLoading(false);
    }
  }, [fetchAuthed]);

  useEffect(() => {
    if (!token) return;
    loadOverview();
  }, [token, loadOverview]);

  /* 用量 */
  useEffect(() => {
    if (!token || view !== 'usage') return undefined;
    let alive = true;
    setUsageLoading(true);
    setUsageError('');
    fetchAuthed(`/api/v1/platform/console/usage?days=${days}`)
      .then((data) => {
        if (alive) setUsage(data);
      })
      .catch((err) => {
        if (alive) setUsageError(err.message);
      })
      .finally(() => {
        if (alive) setUsageLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [token, view, days, fetchAuthed]);

  /* API Key */
  useEffect(() => {
    if (!token || view !== 'keys') return undefined;
    let alive = true;
    setKeyLoading(true);
    setKeyError('');
    setRevealedKey('');
    fetchAuthed('/api/v1/platform/my-key')
      .then((data) => {
        if (alive) setKeyInfo(data);
      })
      .catch((err) => {
        if (alive) setKeyError(err.message);
      })
      .finally(() => {
        if (alive) setKeyLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [token, view, fetchAuthed]);

  /* 账单 */
  const loadLedger = useCallback(
    async (reset) => {
      if (!token) return;
      setLedgerLoading(true);
      setLedgerError('');
      try {
        const before = reset ? null : nextBeforeRef.current;
        const query =
          '/api/v1/platform/console/ledger?limit=50' +
          (before !== null && before !== undefined
            ? `&before_id=${encodeURIComponent(before)}`
            : '');
        const data = await fetchAuthed(query);
        const items = Array.isArray(data?.items) ? data.items : [];
        setLedgerItems((prev) => (reset ? items : [...prev, ...items]));
        const next = data?.next_before_id ?? null;
        nextBeforeRef.current = next;
        setLedgerNext(next);
      } catch (err) {
        setLedgerError(err.message);
      } finally {
        setLedgerLoading(false);
      }
    },
    [token, fetchAuthed]
  );

  useEffect(() => {
    if (!token || view !== 'billing') return;
    nextBeforeRef.current = null;
    setLedgerNext(null);
    loadLedger(true);
  }, [token, view, loadLedger]);

  /* 充值档位 */
  useEffect(() => {
    if (!token || view !== 'topup') return undefined;
    let alive = true;
    setTopupLoading(true);
    setTopupError('');
    fetchAuthed('/api/v1/platform/topup/products')
      .then((data) => {
        if (!alive) return;
        setTopupCatalog(data);
        setTierId((prev) => prev || data?.products?.[0]?.id || '');
      })
      .catch((err) => {
        if (alive) setTopupError(err.message);
      })
      .finally(() => {
        if (alive) setTopupLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [token, view, fetchAuthed]);

  /* 支付宝回跳后轮询订单，确认到账并刷新余额 */
  const pollTopupOrder = useCallback(
    async (orderId) => {
      setPaying(true);
      setTopupNotice({ kind: 'info', text: '支付结果确认中，请稍候…' });
      try {
        for (let attempt = 0; attempt < 6; attempt += 1) {
          if (attempt > 0) {
            await new Promise((resolve) => window.setTimeout(resolve, 3000));
          }
          try {
            const data = await fetchAuthed(
              `/api/v1/platform/topup/orders/${encodeURIComponent(orderId)}`
            );
            if (data?.status === 'paid') {
              setTopupNotice({
                kind: 'success',
                text: `充值成功，已到账 ${formatCny(Number(data.amount_fen || 0) * 10000)}`
              });
              await loadOverview();
              return;
            }
            if (data?.status && data.status !== 'pending') {
              setTopupNotice({ kind: 'error', text: '订单未支付或已关闭，请重新发起充值' });
              return;
            }
          } catch (err) {
            if (attempt === 5) {
              setTopupNotice({
                kind: 'error',
                text: err.message || '支付结果暂未确认，请稍后刷新余额'
              });
              return;
            }
          }
        }
        setTopupNotice({ kind: 'error', text: '支付结果仍在确认中，请稍后刷新余额或查看账单' });
      } finally {
        setPaying(false);
      }
    },
    [fetchAuthed, loadOverview]
  );

  useEffect(() => {
    if (!token) return;
    let orderId = '';
    try {
      orderId = new URLSearchParams(window.location.search).get('order') || '';
    } catch (_e) {
      /* URL 解析失败时按普通进入处理 */
    }
    if (!orderId) return;
    setView('topup');
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch (_e) {
      /* 历史记录不可写时保留原地址 */
    }
    pollTopupOrder(orderId);
  }, [token, pollTopupOrder]);

  const handleTopupPay = async () => {
    const catalog = topupCatalog;
    if (!catalog?.enabled || paying) {
      if (catalog && !catalog.enabled) {
        setTopupNotice({ kind: 'error', text: '支付宝充值尚未配置完成' });
      }
      return;
    }

    const minYuan = Math.max(1, Math.ceil(Number(catalog.custom?.min_fen || 100) / 100));
    const maxYuan = Math.floor(Number(catalog.custom?.max_fen || 500000) / 100);
    const body = {
      tierId: customOpen ? 'custom' : tierId,
      requestId: newRequestId(),
      channel: 'web'
    };

    if (customOpen) {
      const amount = Number(customAmount);
      if (!Number.isInteger(amount) || amount < minYuan || amount > maxYuan) {
        setTopupNotice({ kind: 'error', text: `请输入 ${minYuan}-${maxYuan} 的整数金额` });
        return;
      }
      body.amountYuan = amount;
    } else if (!body.tierId) {
      setTopupNotice({ kind: 'error', text: '请选择充值金额' });
      return;
    }

    setPaying(true);
    setTopupNotice({ kind: 'info', text: '正在创建充值订单…' });
    try {
      let data;
      try {
        data = await fetchAuthed('/api/v1/platform/topup/orders', {
          method: 'POST',
          body
        });
      } catch (err) {
        const pendingId = err.payload?.error?.order_id || err.payload?.error?.orderId;
        if (err.code === 'TOPUP_PENDING_ORDER' && pendingId) {
          setTopupNotice({ kind: 'info', text: '你有一笔待支付订单，正在继续支付…' });
          data = await fetchAuthed(
            `/api/v1/platform/topup/orders/${encodeURIComponent(pendingId)}/pay`,
            { method: 'POST', body: { channel: 'web' } }
          );
        } else {
          throw err;
        }
      }

      if (data?.status === 'paid') {
        setTopupNotice({ kind: 'success', text: '充值成功，余额已到账' });
        await loadOverview();
        return;
      }
      if (!data?.payUrl) throw new Error('支付链接生成失败，请稍后再试');

      setTopupNotice({ kind: 'info', text: '正在跳转支付宝收银台…' });
      window.location.assign(data.payUrl);
    } catch (err) {
      setTopupNotice({ kind: 'error', text: err.message || '充值下单失败，请稍后重试' });
    } finally {
      setPaying(false);
    }
  };

  /* 开发者：入驻档案、能力、运营数据与收益 */
  const loadDevProfile = useCallback(async () => {
    setDevProfileLoading(true);
    setDevProfileError('');
    try {
      const data = await fetchAuthed('/api/v1/developer/profile');
      setDevProfile(data);
      // 已有入驻资料时把表单预填成当前值，便于被驳回后直接修改重提。
      if (data?.developer) {
        setApplyForm((prev) => (prev.realName ? prev : {
          ...prev,
          subjectType: data.developer.subject_type || 'individual',
          realName: data.developer.real_name || '',
          purpose: data.developer.purpose || '',
          orgName: data.developer.org_name || '',
          orgLicenseNo: data.developer.org_license_no || '',
          orgContact: data.developer.org_contact || '',
          agreement: Boolean(data.agreement?.accepted)
        }));
      }
      return data;
    } catch (err) {
      setDevProfileError(err.message);
      return null;
    } finally {
      setDevProfileLoading(false);
    }
  }, [fetchAuthed]);

  const loadDevCapabilities = useCallback(async (kind) => {
    setDevCapsLoading(true);
    try {
      const data = await fetchAuthed(
        `/api/v1/developer/capabilities?kind=${encodeURIComponent(kind)}`
      );
      setDevCapabilities(Array.isArray(data?.items) ? data.items : []);
    } catch (err) {
      setDevProfileError(err.message);
    } finally {
      setDevCapsLoading(false);
    }
  }, [fetchAuthed]);

  const loadDevStats = useCallback(async () => {
    setDevStatsLoading(true);
    setDevStatsError('');
    try {
      setDevStats(await fetchAuthed('/api/v1/developer/stats'));
    } catch (err) {
      setDevStatsError(err.message);
    } finally {
      setDevStatsLoading(false);
    }
  }, [fetchAuthed]);

  const loadDevEarnings = useCallback(async () => {
    setDevEarningsLoading(true);
    setDevEarningsError('');
    try {
      setDevEarnings(await fetchAuthed('/api/v1/developer/earnings'));
    } catch (err) {
      setDevEarningsError(err.message);
    } finally {
      setDevEarningsLoading(false);
    }
  }, [fetchAuthed]);

  useEffect(() => {
    if (!token || view !== 'developer') return undefined;
    let alive = true;
    loadDevProfile().then((data) => {
      if (alive && data?.developer?.status === 'approved') loadDevCapabilities(devKindTab);
    });
    return () => {
      alive = false;
    };
    // devKindTab 变化由 tab 切换单独触发，避免整页重载
  }, [token, view, loadDevProfile, loadDevCapabilities]);

  useEffect(() => {
    if (!token || view !== 'developer' || devSection !== 'publish') return undefined;
    if (devProfile?.developer?.status !== 'approved') return undefined;
    loadDevCapabilities(devKindTab);
    return undefined;
  }, [token, view, devSection, devKindTab, devProfile?.developer?.status, loadDevCapabilities]);

  useEffect(() => {
    if (!token || view !== 'developer' || devProfile?.developer?.status !== 'approved') return undefined;
    if (devSection === 'stats') loadDevStats();
    if (devSection === 'earnings') loadDevEarnings();
    return undefined;
  }, [token, view, devSection, devProfile?.developer?.status, loadDevStats, loadDevEarnings]);

  const handleApplyChange = (field, value) => {
    setApplyForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleApply = async () => {
    setApplyError('');
    const realName = applyForm.realName.trim();
    const purpose = applyForm.purpose.trim();
    if ([...realName].length < 2 || [...realName].length > 32) {
      setApplyError('请输入 2-32 个字符的真实姓名');
      return;
    }
    if ([...purpose].length < 10) {
      setApplyError('请用至少 10 个字说明入驻用途');
      return;
    }
    if (!applyForm.agreement) {
      setApplyError('请先阅读并同意《OpenElf 开发者服务协议》');
      return;
    }
    const body = { subjectType: applyForm.subjectType, realName, purpose, agreementVersion: AGREEMENT_VERSION };
    if (applyForm.subjectType === 'enterprise') {
      body.orgName = applyForm.orgName.trim();
      body.orgLicenseNo = applyForm.orgLicenseNo.trim();
      body.orgContact = applyForm.orgContact.trim();
      if (body.orgName.length < 2) {
        setApplyError('请填写与营业执照一致的企业名称');
        return;
      }
      if (!/^[0-9A-Z]{18}$/.test(body.orgLicenseNo.toUpperCase())) {
        setApplyError('请填写 18 位统一社会信用代码');
        return;
      }
      if (!body.orgContact) {
        setApplyError('请填写企业联系人手机号或邮箱');
        return;
      }
      body.orgLicenseNo = body.orgLicenseNo.toUpperCase();
    }

    setApplying(true);
    try {
      const data = await fetchAuthed('/api/v1/developer/apply', { method: 'POST', body });
      setDevProfile(data);
      if (data?.developer?.status === 'approved') await loadDevCapabilities(devKindTab);
    } catch (err) {
      setApplyError(err.message);
    } finally {
      setApplying(false);
    }
  };

  const handleOpenEditor = (kind = devKindTab) => {
    setDevImportOpen(false);
    setDevEditorId('');
    setDevEditor(newEditor(kind));
    setDevEditorError('');
    setDevEditorOpen(true);
  };

  const handleOpenImport = () => {
    setDevEditorOpen(false);
    setDevImportError('');
    setDevImportOpen(true);
  };

  const handleImportGithub = async () => {
    if (devImporting) return;
    setDevImportError('');
    const repoUrl = devImportForm.repoUrl.trim();
    const priceDiamonds = Number(devImportForm.priceDiamonds);
    if (!repoUrl) {
      setDevImportError('请填写 GitHub 仓库地址');
      return;
    }
    if (!Number.isInteger(priceDiamonds) || priceDiamonds < 18 || priceDiamonds > 999) {
      setDevImportError('定价需为 18-999 的整数钻石');
      return;
    }
    const body = { repoUrl, track: devImportForm.track, priceDiamonds };
    if (devImportForm.path.trim()) body.path = devImportForm.path.trim();

    setDevImporting(true);
    try {
      await fetchAuthed('/api/v1/developer/capabilities/import/github', { method: 'POST', body });
      setDevImportOpen(false);
      setDevImportForm({ repoUrl: '', path: '', track: 'writing', priceDiamonds: 18 });
      setDevKindTab('skill');
      await loadDevCapabilities('skill');
    } catch (err) {
      setDevImportError(err.message);
    } finally {
      setDevImporting(false);
    }
  };

  const handleEditCapability = (cap) => {
    const definition = cap.definition || {};
    setDevImportOpen(false);
    setDevEditorId(cap.id);
    setDevEditorError('');
    setDevEditor({
      ...newEditor(cap.kind),
      kind: cap.kind,
      name: cap.name || '',
      slug: cap.slug || '',
      track: cap.track || 'writing',
      summary: cap.summary || '',
      priceDiamonds: String(cap.price_diamonds ?? ''),
      prompt: definition.prompt || '',
      greeting: definition.greeting || '',
      endpoint: definition.endpoint || '',
      method: definition.method || 'POST',
      auth: definition.auth || 'none',
      description: definition.description || ''
    });
    setDevEditorOpen(true);
  };

  const handleCloseEditor = () => {
    setDevEditorOpen(false);
    setDevEditorId('');
    setDevEditorError('');
  };

  const handleEditorChange = (field, value) => {
    setDevEditor((prev) => ({ ...prev, [field]: value }));
  };

  const handleSaveCapability = async () => {
    setDevEditorError('');
    const name = devEditor.name.trim();
    const slug = devEditor.slug.trim();
    const summary = devEditor.summary.trim();
    const priceDiamonds = Number(devEditor.priceDiamonds);
    if (!name || !slug) {
      setDevEditorError('请填写名称与 slug');
      return;
    }
    if (!Number.isInteger(priceDiamonds) || priceDiamonds < 18 || priceDiamonds > 999) {
      setDevEditorError('定价需为 18-999 的整数钻石');
      return;
    }
    if (summary.length < 4) {
      setDevEditorError('请填写至少 4 个字的一句话介绍');
      return;
    }

    let body;
    if (devEditor.kind === 'skill') {
      body = {
        kind: 'skill',
        manifest: {
          slug,
          name,
          track: devEditor.track,
          summary,
          pricing: { book_diamonds: priceDiamonds }
        },
        source: devEditor.source
      };
    } else if (devEditor.kind === 'expert') {
      if (devEditor.prompt.trim().length < 10) {
        setDevEditorError('专家提示词至少 10 个字');
        return;
      }
      body = {
        kind: 'expert',
        priceDiamonds,
        definition: {
          slug,
          name,
          track: devEditor.track,
          summary,
          prompt: devEditor.prompt.trim(),
          greeting: devEditor.greeting.trim()
        }
      };
    } else {
      if (!/^https:\/\/\S{8,255}$/.test(devEditor.endpoint.trim())) {
        setDevEditorError('服务地址需为 https:// 开头的完整地址');
        return;
      }
      body = {
        kind: 'connector',
        priceDiamonds,
        definition: {
          slug,
          name,
          track: devEditor.track,
          summary,
          endpoint: devEditor.endpoint.trim(),
          method: devEditor.method,
          auth: devEditor.auth,
          description: devEditor.description.trim()
        }
      };
    }

    setDevSaving(true);
    try {
      if (devEditorId) {
        await fetchAuthed(`/api/v1/developer/capabilities/${encodeURIComponent(devEditorId)}`, {
          method: 'PUT',
          body
        });
      } else {
        await fetchAuthed('/api/v1/developer/capabilities', { method: 'POST', body });
      }
      handleCloseEditor();
      await loadDevCapabilities(devKindTab);
    } catch (err) {
      setDevEditorError(err.message);
    } finally {
      setDevSaving(false);
    }
  };

  const handleStartTest = (cap) => {
    setDevTestSkillId(cap.id);
    setDevTestResult(null);
    setDevTestError('');
  };

  const handleRunTest = async () => {
    if (!devTestSkillId || devTesting) return;
    setDevTestError('');
    setDevTestResult(null);

    let input = {};
    const raw = devTestInput.trim();
    if (raw) {
      try {
        input = JSON.parse(raw);
      } catch (_e) {
        setDevTestError('输入不是合法 JSON，请检查格式');
        return;
      }
    }

    setDevTesting(true);
    try {
      const data = await fetchAuthed(
        `/api/v1/developer/capabilities/${encodeURIComponent(devTestSkillId)}/test`,
        { method: 'POST', body: { input } }
      );
      setDevTestResult(data);
      await loadDevCapabilities(devKindTab);
    } catch (err) {
      setDevTestError(err.message);
    } finally {
      setDevTesting(false);
    }
  };

  const handleSubmitReview = async (cap) => {
    if (devSubmittingId) return;
    if (!window.confirm(`确认提交「${cap.name}」进入审核？提交后不能再编辑该能力。`)) return;

    setDevSubmittingId(cap.id);
    try {
      await fetchAuthed(
        `/api/v1/developer/capabilities/${encodeURIComponent(cap.id)}/submit`,
        { method: 'POST' }
      );
      await loadDevCapabilities(devKindTab);
    } catch (err) {
      window.alert(err.message);
    } finally {
      setDevSubmittingId('');
    }
  };

  const handleOffline = async (cap) => {
    if (devOfflineId) return;
    if (!window.confirm(`确认下架「${cap.name}」？下架后将不再出现在市场，可再次提交审核。`)) return;
    setDevOfflineId(cap.id);
    try {
      await fetchAuthed(
        `/api/v1/developer/capabilities/${encodeURIComponent(cap.id)}/offline`,
        { method: 'POST' }
      );
      await loadDevCapabilities(devKindTab);
    } catch (err) {
      window.alert(err.message);
    } finally {
      setDevOfflineId('');
    }
  };

  /* Escape 关闭重置弹层 */
  useEffect(() => {
    if (!resetOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !resetting) {
        setResetOpen(false);
        setResetError('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [resetOpen, resetting]);

  const handleLoggedIn = (data) => {
    setToken(data.accessToken);
    setAccount(data?.user?.phone || '');
    setLoginNotice('');
    setView('usage');
  };

  const handleExport = () => {
    const rows = usage?.days || [];
    if (!rows.length) return;
    const lines = ['日期,请求数,Tokens,消费(元)'];
    rows.forEach((item) => {
      lines.push(
        [
          item.date || '',
          Number(item.requests || 0),
          Number(item.tokens || 0),
          (Number(item.cost_micro || 0) / 1000000).toFixed(6)
        ].join(',')
      );
    });
    const blob = new Blob(['\uFEFF' + lines.join('\n')], {
      type: 'text/csv;charset=utf-8'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `openelf-usage-${days}d.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleToggleReveal = async () => {
    if (revealedKey) {
      setRevealedKey('');
      return;
    }
    setRevealing(true);
    setKeyError('');
    try {
      const data = await fetchAuthed('/api/v1/platform/my-key/reveal', {
        method: 'POST'
      });
      if (!data?.api_key) throw new Error('未能获取 Key，请稍后再试');
      setRevealedKey(data.api_key);
    } catch (err) {
      setKeyError(err.message);
    } finally {
      setRevealing(false);
    }
  };

  const handleCopyKey = async () => {
    setKeyError('');
    try {
      let value = revealedKey;
      if (!value) {
        const data = await fetchAuthed('/api/v1/platform/my-key/reveal', {
          method: 'POST'
        });
        value = data?.api_key || '';
        if (value) setRevealedKey(value);
      }
      if (!value) throw new Error('未能获取 Key，请稍后再试');
      await copyText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (err) {
      setKeyError(err.message);
    }
  };

  const handleResetKey = async () => {
    setResetting(true);
    setResetError('');
    try {
      await fetchAuthed('/api/v1/platform/my-key/reset', { method: 'POST' });
      setResetOpen(false);
      setRevealedKey('');
      const data = await fetchAuthed('/api/v1/platform/my-key');
      setKeyInfo(data);
    } catch (err) {
      setResetError(err.message);
    } finally {
      setResetting(false);
    }
  };

  if (!ready) {
    return (
      <div className="console-root">
        <div className="console-boot">加载中…</div>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="console-root console-root--login">
        <LoginView
          notice={loginNotice}
          onNoticeClear={() => setLoginNotice('')}
          onLoggedIn={handleLoggedIn}
        />
      </div>
    );
  }

  const meta = VIEW_META[view] || VIEW_META.usage;
  const hasMore = ledgerNext !== null && ledgerNext !== undefined && Boolean(ledgerItems.length);

  return (
    <div className="console-root">
      <div className="console-shell">
        <aside className="console-side">
          <Link className="console-brand" href="/platform/">
            <span className="console-brand-mark">
              <img src="/logo.png" alt="" />
            </span>
            <span className="console-brand-text">
              <b>OpenElf</b>
              <em>开放平台</em>
            </span>
          </Link>

          <nav className="console-nav" aria-label="控制台导航">
            {VIEW_ORDER.map((key) => (
              <button
                type="button"
                key={key}
                className={view === key ? 'is-active' : ''}
                aria-current={view === key ? 'page' : undefined}
                onClick={() => setView(key)}
              >
                {VIEW_META[key].label}
              </button>
            ))}
          </nav>

          <div className="console-side-bottom">
            <Link className="console-side-link" href="/platform/">
              接口文档
            </Link>
            <button
              type="button"
              className="console-side-link"
              onClick={() => clearAuth('')}
            >
              退出登录
            </button>
            <div className="console-account">
              <span className="console-account-label">当前账号</span>
              <span className="console-account-phone mono">
                {maskPhone(account || overview?.user?.phone)}
              </span>
            </div>
          </div>
        </aside>

        <main className="console-main">
          <div className="console-main-inner">
            <header className="console-head">
              <div>
                <h1>{meta.title}</h1>
                <p>{meta.note}</p>
              </div>
            </header>

            {view === 'usage' ? (
              <UsagePanel
                overview={overview}
                overviewLoading={overviewLoading}
                overviewError={overviewError}
                usage={usage}
                usageLoading={usageLoading}
                usageError={usageError}
                days={days}
                onDaysChange={setDays}
                onExport={handleExport}
              />
            ) : null}

            {view === 'keys' ? (
              <KeysPanel
                keyInfo={keyInfo}
                loading={keyLoading}
                error={keyError}
                revealedKey={revealedKey}
                revealing={revealing}
                copied={copied}
                onToggleReveal={handleToggleReveal}
                onCopy={handleCopyKey}
                onOpenReset={() => {
                  setResetError('');
                  setResetOpen(true);
                }}
              />
            ) : null}

            {view === 'topup' ? (
              <TopupPanel
                catalog={topupCatalog}
                loading={topupLoading}
                error={topupError}
                wallet={overview?.wallet}
                account={account || overview?.user?.phone}
                tierId={tierId}
                customOpen={customOpen}
                customAmount={customAmount}
                paying={paying}
                notice={topupNotice}
                onSelectTier={(id) => {
                  setTierId(id);
                  setCustomOpen(false);
                  setTopupNotice(null);
                }}
                onToggleCustom={() => {
                  setCustomOpen((prev) => !prev);
                  setTopupNotice(null);
                }}
                onCustomChange={(value) => {
                  setCustomAmount(value);
                  setTopupNotice(null);
                }}
                onSubmit={handleTopupPay}
              />
            ) : null}

            {view === 'billing' ? (
              <BillingPanel
                items={ledgerItems}
                loading={ledgerLoading}
                error={ledgerError}
                hasMore={hasMore}
                onLoadMore={() => loadLedger(false)}
              />
            ) : null}

            {view === 'developer' && devProfile?.developer?.status === 'approved' ? (
              <nav className="console-dev-nav">
                {DEV_SECTION_ORDER.map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={
                      devSection === key
                        ? 'console-dev-nav-item is-active'
                        : 'console-dev-nav-item'
                    }
                    onClick={() => setDevSection(key)}
                  >
                    {DEV_SECTIONS[key].label}
                  </button>
                ))}
              </nav>
            ) : null}

            {view === 'developer' ? (
              <DeveloperPanel
                section={devSection}
                profile={devProfile}
                loading={devProfileLoading}
                error={devProfileError}
                capabilities={devCapabilities}
                capsLoading={devCapsLoading}
                kindTab={devKindTab}
                onKindTab={setDevKindTab}
                stats={devStats}
                statsLoading={devStatsLoading}
                statsError={devStatsError}
                earnings={devEarnings}
                earningsLoading={devEarningsLoading}
                earningsError={devEarningsError}
                applyForm={applyForm}
                applying={applying}
                applyError={applyError}
                onApplyChange={handleApplyChange}
                onApply={handleApply}
                editorOpen={devEditorOpen}
                editor={devEditor}
                editorError={devEditorError}
                saving={devSaving}
                onOpenEditor={handleOpenEditor}
                importOpen={devImportOpen}
                importForm={devImportForm}
                importError={devImportError}
                importing={devImporting}
                onOpenImport={handleOpenImport}
                onCloseImport={() => {
                  setDevImportOpen(false);
                  setDevImportError('');
                }}
                onImportChange={(key, value) => setDevImportForm((prev) => ({ ...prev, [key]: value }))}
                onImportGithub={handleImportGithub}
                onEditCapability={handleEditCapability}
                onCloseEditor={handleCloseEditor}
                onEditorChange={handleEditorChange}
                onSaveCapability={handleSaveCapability}
                testSkillId={devTestSkillId}
                testing={devTesting}
                testInput={devTestInput}
                testResult={devTestResult}
                testError={devTestError}
                onStartTest={handleStartTest}
                onCancelTest={() => {
                  setDevTestSkillId('');
                  setDevTestResult(null);
                  setDevTestError('');
                }}
                onTestInputChange={setDevTestInput}
                onRunTest={handleRunTest}
                submittingId={devSubmittingId}
                onSubmitReview={handleSubmitReview}
                onOffline={handleOffline}
                offlineId={devOfflineId}
              />
            ) : null}
          </div>
        </main>
      </div>

      {resetOpen ? (
        <div
          className="console-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !resetting) {
              setResetOpen(false);
              setResetError('');
            }
          }}
        >
          <div
            className="console-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="console-reset-title"
          >
            <h3 id="console-reset-title">重置默认密钥？</h3>
            <p>重置后旧 Key 立即失效，正在使用旧 Key 的服务需要替换为新 Key。</p>
            {resetError ? <p className="console-modal-error">{resetError}</p> : null}
            <div className="console-modal-actions">
              <button
                type="button"
                className="console-btn console-btn--ghost"
                onClick={() => {
                  setResetOpen(false);
                  setResetError('');
                }}
                disabled={resetting}
              >
                取消
              </button>
              <button
                type="button"
                className="console-btn console-btn--danger"
                onClick={handleResetKey}
                disabled={resetting}
              >
                {resetting ? '重置中…' : '确认重置'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
