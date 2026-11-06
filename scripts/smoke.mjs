/**
 * 실행 확인용 스모크 테스트 (Playwright 필요: `npx playwright install chromium` 또는 사전 설치된 환경).
 *
 * 사용: `npm run build && npm run smoke`
 *  - vite preview 를 띄우고 헤드리스 크로미움으로 접속
 *  - 콘솔 에러가 없고, WebGL 캔버스가 그려지며, window.__mochi 가 살아있는지 확인
 *  - 스크린샷을 scripts/out/smoke.png 에 저장
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const PORT = 4173;
const URL_BASE = `http://localhost:${PORT}`;
const scenario = process.argv[2] ?? 'boot';

mkdirSync(new URL('./out/', import.meta.url), { recursive: true });

const preview = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
  cwd: new URL('../client/', import.meta.url),
  stdio: 'pipe',
  env: { ...process.env, BROWSER: 'none' },
});

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(URL_BASE);
      if (res.ok) return;
    } catch {
      /* 아직 안 뜸 */
    }
    await sleep(250);
  }
  throw new Error('vite preview 가 뜨지 않았습니다.');
}

let exitCode = 0;
try {
  await waitForServer();
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const { runScenario, scenarioQuery, scenarioContext } = await import('./smoke-scenarios.mjs');
  const context = await browser.newContext(scenarioContext(scenario));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await page.goto(`${URL_BASE}/?debug${scenarioQuery(scenario)}`);
  await page.waitForFunction(() => Boolean(window.__mochi), null, { timeout: 15000 });
  await sleep(1500);

  const stats = await page.evaluate(() => ({ drawCalls: window.__mochi.drawCalls, quality: window.__mochi.quality.level }));
  console.log('[smoke] boot ok', stats);
  if (stats.drawCalls <= 0) throw new Error('드로우콜이 0 — 렌더링되지 않음');
  if (stats.drawCalls > 150) throw new Error(`드로우콜 ${stats.drawCalls} > 150 (기획서 §10.4)`);
  await page.screenshot({ path: new URL('./out/smoke-boot.png', import.meta.url).pathname });

  await runScenario(scenario, page, { sleep, outDir: new URL('./out/', import.meta.url).pathname });

  if (errors.length) {
    console.error('[smoke] 브라우저 오류:\n' + errors.join('\n'));
    exitCode = 1;
  } else {
    console.log('[smoke] 통과');
  }
  await browser.close();
} catch (e) {
  console.error('[smoke] 실패:', e);
  exitCode = 1;
} finally {
  preview.kill('SIGTERM');
}
process.exit(exitCode);
