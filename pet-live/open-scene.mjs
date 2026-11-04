// 打开直播场景页（允许自动播放声音），可选截图后退出
// 用法: node open-scene.mjs [--shot=秒数]
import puppeteer from 'puppeteer-core';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const shotArg = process.argv.find(a => a.startsWith('--shot='));
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: false,
  args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox', '--window-size=470,890', '--window-position=1560,120'],
  defaultViewport: { width: 450, height: 800 },
});
const page = await browser.newPage();
await page.goto('http://127.0.0.1:7722/scene', { waitUntil: 'load' });
if (shotArg) {
  const wait = Number(shotArg.split('=')[1]) * 1000;
  await new Promise(r => setTimeout(r, wait));
  await page.screenshot({ path: 'scene-shot.png' });
  console.log('shot saved');
  await browser.close();
} else {
  console.log('scene opened, keep running');
}
