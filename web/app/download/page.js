import Link from 'next/link';
import { Icon } from '../../components/icons';
import styles from './download.module.css';

/* APK 下载地址：默认与 H5 落地页保持一致，可用环境变量覆盖 */
const APK_URL =
  process.env.NEXT_PUBLIC_APK_URL ||
  'https://openelfai.com/app/Openelf_Android_1.0.6.apk';

/* Windows 安装包：解压即用，可用环境变量覆盖 */
const WINDOWS_URL =
  process.env.NEXT_PUBLIC_WINDOWS_URL ||
  'https://openelfai.com/app/openelf-windows-x64.zip';

/* 国区 App Store 上架地址 */
const APP_STORE_URL =
  process.env.NEXT_PUBLIC_APP_STORE_URL ||
  'https://apps.apple.com/cn/app/openelf/id6761752635';

/* macOS 安装包：DMG 拖入 Applications 即可，可用环境变量覆盖 */
const MAC_URL =
  process.env.NEXT_PUBLIC_MAC_URL ||
  'https://openelfai.com/app/Openelf_Mac_1.0.6.dmg';

export const metadata = {
  title: 'OpenElf App 下载 · AI 明星养成（Android / iOS / Windows / macOS）',
  description:
    '下载开放精灵 OpenElf：Web 版浏览器打开即用；Android APK 直接安装；iOS 已上架国区 App Store；Windows 桌面版解压即用；macOS 提供 DMG 安装包。v1.0.6 上线 AI 形象精修，角色立绘更清晰、更有质感。',
  alternates: { canonical: '/download/' }
};

const RELEASE_NOTES = [
  {
    title: 'AI 形象精修',
    desc: '创建角色时自动精修形象，保留发型、服装与构图，提升清晰度、光影和材质质感。'
  },
  {
    title: '创作不中断',
    desc: '余额不足或精修服务异常时自动使用本地生成的形象，角色仍可正常创建与铸造。'
  },
  {
    title: '费用透明',
    desc: '精修按成功生成的图片张数计费，单张约 0.23 元，失败不收费，账单可在钱包查看。'
  },
  {
    title: '更多创作能力',
    desc: '平台图片生成能力同步升级，为后续开放更多 AI 图片创作功能做好准备。'
  }
];

export default function DownloadPage() {
  return (
    <div className={styles.page}>
      <div className={styles.glow} aria-hidden="true" />
      <div className={styles.wrap}>
        <Link className={styles.back} href="/">
          <Icon name="arrowLeft" size={14} />
          返回首页
        </Link>

        <p className={styles.label}>DOWNLOAD / 下载</p>
        <h1 className={styles.title}>把舞台装进口袋。</h1>
        <p className={styles.desc}>
          手机上也能随时看它上台，随时接管指挥。支持手机、桌面和浏览器。
        </p>

        <div className={styles.grid}>
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <span className={styles.cardIcon}>
                <Icon name="globe" size={22} />
              </span>
              <div>
                <h2>Web</h2>
                <p className={styles.meta}>浏览器 · 免安装 · 打开即用</p>
              </div>
              <span className={styles.badge}>已上线</span>
            </div>
            <a className={styles.primary} href="https://web.openelfai.com/">
              打开 Web 版
              <Icon name="external" size={16} />
            </a>
            <p className={styles.note}>
              无需下载，浏览器直接体验；桌面端自动切换为宽屏工作台布局。
            </p>
          </section>

          <section className={styles.card}>
            <div className={styles.cardHead}>
              <span className={styles.cardIcon}>
                <Icon name="android" size={22} />
              </span>
              <div>
                <h2>Android</h2>
                <p className={styles.meta}>APK · 约 70 MB · Android 8.0+</p>
              </div>
              <span className={styles.badge}>已上线</span>
            </div>
            <a className={styles.primary} href={APK_URL} download>
              下载 APK
              <Icon name="download" size={16} />
            </a>
            <p className={styles.note}>
              首次安装需在系统设置中允许「安装未知应用」，支持 Android 8.0 及以上。
            </p>
          </section>

          <section className={styles.card}>
            <div className={styles.cardHead}>
              <span className={styles.cardIcon}>
                <Icon name="apple" size={22} />
              </span>
              <div>
                <h2>iOS</h2>
                <p className={styles.meta}>App Store · 国区已上架</p>
              </div>
              <span className={styles.badge}>已上线</span>
            </div>
            <a
              className={styles.primary}
              href={APP_STORE_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              App Store 下载
              <Icon name="external" size={16} />
            </a>
            <p className={styles.note}>
              国区 App Store 搜索「OpenElf」或点此跳转；与 Android 账号数据互通。
            </p>
          </section>
        </div>

        <div className={styles.gridDesktop}>
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <span className={styles.cardIcon}>
                <Icon name="windows" size={22} />
              </span>
              <div>
                <h2>Windows</h2>
                <p className={styles.meta}>解压即用 · 约 31 MB · Windows 10/11</p>
              </div>
              <span className={styles.badge}>已上线</span>
            </div>
            <a className={styles.primary} href={WINDOWS_URL} download>
              下载 Windows 版
              <Icon name="download" size={16} />
            </a>
            <p className={styles.note}>
              下载后解压，双击 OpenElf.exe 即可运行；已适配宽屏工作台布局，无需安装。
            </p>
          </section>

          <section className={styles.card}>
            <div className={styles.cardHead}>
              <span className={styles.cardIcon}>
                <Icon name="apple" size={22} />
              </span>
              <div>
                <h2>Mac</h2>
                <p className={styles.meta}>DMG · 约 27 MB · macOS 11 及以上</p>
              </div>
              <span className={styles.badge}>已上线</span>
            </div>
            <a className={styles.primary} href={MAC_URL} download>
              下载 macOS 版
              <Icon name="download" size={16} />
            </a>
            <p className={styles.note}>
              下载后打开 DMG，把 OpenElf 拖进 Applications 即可。安装包已通过 Apple
              公证，可直接双击启动。
            </p>
          </section>
        </div>

        <section className={styles.release}>
          <div className={styles.releaseHead}>
            <p className={styles.label}>WHAT'S NEW</p>
            <h2 className={styles.releaseTitle}>v1.0.6 更新内容</h2>
            <p className={styles.releaseDesc}>
              本次更新为角色创作带来更精致的形象与更顺畅的体验。
            </p>
          </div>
          <div className={styles.releaseGrid}>
            {RELEASE_NOTES.map((item) => (
              <article className={styles.releaseItem} key={item.title}>
                <h3>{item.title}</h3>
                <p>{item.desc}</p>
              </article>
            ))}
          </div>
        </section>

        <p className={styles.foot}>
          已安装？打开 App 在「我 → 设置」中检查更新；遇到问题可在应用内反馈。
        </p>
      </div>
    </div>
  );
}
