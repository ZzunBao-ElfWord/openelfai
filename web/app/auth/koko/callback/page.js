export const metadata = {
  title: '返回 Openelf',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function KokoCallbackPage() {
  return (
    <main style={{ maxWidth: '36rem', margin: '4rem auto', padding: '1rem' }}>
      <h1>请返回 Openelf</h1>
      <p>如果手机没有自动打开 Openelf，请在 Openelf 中重新发起 KOKO 空空授权。</p>
    </main>
  );
}
