/**
 * 멀티플레이 스모크 (M6): 서버 + 브라우저 창 3개 (방장 1, 손님 2) + 봇 5 = 8인 레이스.
 *   npm run build && npm run smoke:online
 *  - 방장: 방 만들기 → 코드 → 봇으로 채우기 → 랩 1 → 시작
 *  - 손님 2: 코드로 입장 → 준비
 *  - 전원: 카운트다운 → 레이스(자동 조향) → 결과 순위표가 모든 창에서 같음 → 방장 "다음 판" → 로비
 *  - 빠른 매칭 2명이 같은 방에 모이는지
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const WEB_PORT = 4175;
const WS_PORT = 2599;
const URL_BASE = `http://localhost:${WEB_PORT}`;
const outDir = new URL('./out/', import.meta.url).pathname;
mkdirSync(outDir, { recursive: true });

const preview = spawn('npx', ['vite', 'preview', '--port', String(WEB_PORT), '--strictPort'], { cwd: new URL('../client/', import.meta.url), stdio: 'ignore' });
const server = spawn('npx', ['tsx', 'src/index.ts'], { cwd: new URL('../server/', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: String(WS_PORT) } });
const serverLog = [];
server.stdout.on('data', (d) => serverLog.push(String(d)));
server.stderr.on('data', (d) => serverLog.push(String(d)));

async function waitHttp(url, label) {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* 아직 */
    }
    await sleep(250);
  }
  throw new Error(`${label} 가 뜨지 않았습니다.`);
}

// 창 세 개를 한 머신에서 소프트웨어 렌더링하므로 저품질로 (장식·파티클을 줄여 전송 주기를 지킨다)
const pageUrl = (name, extra = '') => `${URL_BASE}/?debug&autopilot&multi&quality=low&server=ws://localhost:${WS_PORT}&name=${encodeURIComponent(name)}${extra}`;

async function openPage(browser, name, errors) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`[${name}] pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`[${name}] console: ${m.text()}`);
  });
  await page.goto(pageUrl(name));
  await page.waitForFunction(() => window.__mochi?.screen === 'multiplayer', null, { timeout: 20000 });
  return page;
}

const waitFor = (page, fn, timeout = 20000, arg) => page.waitForFunction(fn, arg, { timeout, polling: 100 });
const netInfo = (page) =>
  page.evaluate(() => {
    const g = window.__mochi;
    const st = g.net?.state;
    return st
      ? {
          screen: g.screen,
          phase: st.phase,
          code: st.code,
          players: st.players.size,
          isHost: g.net.isHost,
          myId: g.net.sessionId,
          online: g.online ? { phase: g.online.phase, bots: g.online.bots.size, remotes: g.online.remotes.size, rank: g.online.rank, sent: g.online.stats.sent, events: g.online.stats.events, hits: g.online.stats.hits, offset: Math.round(g.online.clockOffset) } : null,
        }
      : { screen: g.screen, phase: null };
  });

let exitCode = 0;
const errors = [];
try {
  await waitHttp(URL_BASE, 'vite preview');
  await waitHttp(`http://localhost:${WS_PORT}/`, "게임 서버");
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

  // 1) 방장: 방 만들기
  const host = await openPage(browser, '호스트', errors);
  await host.click('.multi-create');
  await waitFor(host, () => window.__mochi.screen === 'lobby' && window.__mochi.net.state?.code, 20000);
  const code = await host.evaluate(() => window.__mochi.net.state.code);
  console.log('[online] 방 생성', { code });
  if (!/^[A-Z0-9]{4}$/.test(code)) throw new Error(`방 코드 형식 이상: ${code}`);
  await host.screenshot({ path: `${outDir}/smoke-online-lobby-host.png` });

  // 2) 손님 2: 코드로 입장 → 준비
  const guests = [];
  for (const name of ['손님A', '손님B']) {
    const g = await openPage(browser, name, errors);
    await g.fill('.multi-code', code.toLowerCase());
    await g.click('.multi-join-btn');
    await waitFor(g, () => window.__mochi.screen === 'lobby', 20000);
    await g.click('.lobby-ready');
    guests.push(g);
  }
  // 잘못된 코드는 실패해야 한다
  const wrong = await openPage(browser, '엉뚱', []); // 일부러 실패시키므로 콘솔 오류는 무시
  await wrong.fill('.multi-code', 'ZZZZ');
  await wrong.click('.multi-join-btn');
  await waitFor(wrong, () => document.querySelector('.multi-status')?.classList.contains('error'), 15000);
  console.log('[online] 잘못된 코드 입장 실패 확인:', await wrong.evaluate(() => document.querySelector('.multi-status').textContent));
  await wrong.context().close();

  await waitFor(host, () => window.__mochi.net.state.players.size === 3, 10000);
  // 3) 방장: 봇 채우기, 랩 1, 시작
  await host.click('.lobby-bots');
  await waitFor(host, () => window.__mochi.net.state.players.size === 8, 10000);
  await host.selectOption('.lobby-laps', '1');
  await waitFor(host, () => window.__mochi.net.state.laps === 1, 5000);
  const lobby = await netInfo(host);
  console.log('[online] 로비', lobby);
  await host.screenshot({ path: `${outDir}/smoke-online-lobby-full.png` });
  await waitFor(host, () => !document.querySelector('.lobby-start')?.disabled, 10000);
  await host.click('.lobby-start');

  // 4) 전원 레이스 진입
  const pages = [host, ...guests];
  for (const p of pages) await waitFor(p, () => window.__mochi.online && window.__mochi.online.phase === 'racing', 30000);
  // 방장이 상태를 20번 이상 보낼 때까지 (헤드리스 부하에 따라 4~20초)
  await waitFor(host, () => window.__mochi.online && window.__mochi.online.stats.sent >= 20, 30000);
  await sleep(1500);
  const racing = await Promise.all(pages.map(netInfo));
  console.log('[online] 레이스 중', racing.map((r) => ({ isHost: r.isHost, ...r.online })));
  await host.screenshot({ path: `${outDir}/smoke-online-race-host.png` });
  await guests[0].screenshot({ path: `${outDir}/smoke-online-race-guest.png` });
  const h = racing[0];
  if (h.online.bots !== 5 || h.online.remotes !== 2) throw new Error(`방장 카트 구성 이상: bots ${h.online.bots} remotes ${h.online.remotes}`);
  for (const r of racing.slice(1)) if (r.online.remotes !== 7 || r.online.bots !== 0) throw new Error(`손님 카트 구성 이상: ${JSON.stringify(r.online)}`);
  if (h.online.sent < 20) throw new Error('방장이 상태를 거의 보내지 않음');

  // 위치 동기화: 손님이 보는 방장 카트 vs 방장의 실제 위치
  const hostPos = await host.evaluate(() => ({ x: window.__mochi.player.sim.x, z: window.__mochi.player.sim.z, id: window.__mochi.net.sessionId }));
  const seen = await guests[0].evaluate((id) => {
    const r = window.__mochi.online.remotes.get(id);
    return r ? { x: r.sim.x, z: r.sim.z } : null;
  }, hostPos.id);
  const dist = seen ? Math.hypot(seen.x - hostPos.x, seen.z - hostPos.z) : Infinity;
  console.log('[online] 위치 동기화 오차(m)', dist.toFixed(1));
  if (dist > 12) throw new Error(`원격 카트 위치 오차가 큼: ${dist.toFixed(1)} m`);

  // 5) 결과: 모든 창에서 같은 순위표
  for (const p of pages) await waitFor(p, () => window.__mochi.screen === 'result' && document.querySelector('.result-standings.online'), 300000);
  const standings = await Promise.all(pages.map((p) => p.evaluate(() => Array.from(document.querySelectorAll('.result-standings.online li')).map((li) => li.children[1].textContent.trim()))));
  console.log('[online] 결과 순위표', standings[0]);
  await host.screenshot({ path: `${outDir}/smoke-online-result.png` });
  if (standings[0].length !== 8) throw new Error(`순위표가 8명이 아님: ${standings[0].length}`);
  for (const s of standings.slice(1)) if (JSON.stringify(s) !== JSON.stringify(standings[0])) throw new Error('창마다 순위표가 다름');
  const hostStats = await netInfo(host);
  console.log('[online] 방장 통계', hostStats.online);

  // 6) 다음 판 → 로비
  await host.click('.result-next');
  for (const p of pages) await waitFor(p, () => window.__mochi.screen === 'lobby', 20000);
  console.log('[online] 다음 판 → 로비 복귀 확인');
  await host.screenshot({ path: `${outDir}/smoke-online-lobby-again.png` });

  // 7) 빠른 매칭: 2명이 같은 방
  const q1 = await openPage(browser, '빠른1', errors);
  await q1.click('.multi-quick');
  await waitFor(q1, () => window.__mochi.screen === 'lobby', 20000);
  const q2 = await openPage(browser, '빠른2', errors);
  await q2.click('.multi-quick');
  await waitFor(q2, () => window.__mochi.screen === 'lobby' && window.__mochi.net.state.players.size === 2, 20000);
  const quick = await Promise.all([q1, q2].map((p) => p.evaluate(() => window.__mochi.net.room.roomId)));
  console.log('[online] 빠른 매칭 roomId', quick);
  if (quick[0] !== quick[1]) throw new Error('빠른 매칭이 같은 방에 모이지 않음');

  await browser.close();
  if (errors.length) {
    console.error('[online] 브라우저 오류:\n' + errors.join('\n'));
    exitCode = 1;
  } else console.log('[online] 통과');
} catch (e) {
  console.error('[online] 실패:', e);
  console.error('[online] 서버 로그 끝:\n' + serverLog.slice(-15).join(''));
  exitCode = 1;
} finally {
  preview.kill('SIGTERM');
  server.kill('SIGTERM');
}
process.exit(exitCode);
