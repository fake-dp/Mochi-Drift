/**
 * 마일스톤별 스모크 시나리오. smoke.mjs 가 부팅 확인 후 호출한다.
 *   node scripts/smoke.mjs boot   — 빈 씬 실행 (M0)
 *   node scripts/smoke.mjs drive  — 키보드 가속·드리프트·부스트 확인 후 자동 조향으로 한 바퀴 (M1)
 *
 * 헤드리스 소프트웨어 렌더링에서는 시뮬레이션이 실시간보다 느리게 돌 수 있으므로
 * 고정 대기 대신 상태 조건 대기(waitForFunction)를 쓴다.
 */
export async function runScenario(name, page, helpers) {
  switch (name) {
    case 'boot':
      return;
    case 'drive':
      return driveScenario(page, helpers);
    default:
      throw new Error(`알 수 없는 시나리오: ${name}`);
  }
}

const readSim = (page) =>
  page.evaluate(() => {
    const p = window.__mochi.player;
    const s = p.sim;
    return {
      speed: s.speed,
      x: s.x,
      z: s.z,
      heading: s.heading,
      drifting: s.drifting,
      driftLevel: s.driftLevel,
      driftCharge: s.driftCharge,
      boostTimer: s.boostTimer,
      offTrack: s.offTrack,
      progress: p.progress,
      impact: p.lastImpact,
      stats: { ...p.stats },
      trackLength: window.__mochi.track.path.totalLength,
    };
  });

async function driveScenario(page, { sleep, outDir }) {
  await page.waitForFunction(() => Boolean(window.__mochi?.player && window.__mochi?.track), null, { timeout: 15000 });
  const waitSim = (fn, timeout = 20000) => page.waitForFunction(fn, null, { timeout, polling: 50 });
  const start = await readSim(page);
  console.log('[smoke] drive: start', { x: start.x.toFixed(1), z: start.z.toFixed(1), length: start.trackLength.toFixed(0) });

  // 1) 키보드: 출발 직선에서 가속 → 25 m/s 이상, 충돌 없음
  await page.keyboard.down('ArrowUp');
  await waitSim(() => window.__mochi.player.sim.speed >= 25);
  const accel = await readSim(page);
  console.log('[smoke] drive: keyboard accel', { speed: accel.speed.toFixed(1), offTrack: accel.offTrack, impact: accel.impact.toFixed(1) });
  if (Math.hypot(accel.x - start.x, accel.z - start.z) < 10) throw new Error('카트가 움직이지 않음');
  if (accel.offTrack) throw new Error('출발 직후 트랙 밖 판정');
  if (accel.impact > 1) throw new Error('직선 주행 중 충돌');

  // 2) 키보드: Shift+→ 로 드리프트가 시작되는지 (방향 오른쪽)
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('ShiftLeft');
  await waitSim(() => window.__mochi.player.sim.drifting, 5000);
  const drift = await readSim(page);
  console.log('[smoke] drive: keyboard drift started', { dir: await page.evaluate(() => window.__mochi.player.sim.driftDir) });
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('ArrowRight');
  await page.keyboard.up('ArrowUp');
  if (!drift.drifting) throw new Error('드리프트가 시작되지 않음');

  // 3) 자동 조향으로 한 바퀴: 코너에서 드리프트 충전 → 부스트 → 순간 부스터, 벽에 세게 박히지 않아야 함
  await page.evaluate(() => {
    window.__mochi.player.requestRespawn();
    window.__mochi.autopilot = true;
  });
  await sleep(300);
  const lapStart = await readSim(page);
  let prevProgress = lapStart.progress;
  let travelled = 0;
  let maxImpact = 0;
  let maxLevelSeen = 0;
  let boostSeen = false;
  let screenshotTaken = false;
  const t0 = Date.now();
  let lapDone = false;
  while (Date.now() - t0 < 180000) {
    await sleep(100);
    const s = await readSim(page);
    let d = s.progress - prevProgress;
    if (d < -s.trackLength / 2) d += s.trackLength;
    travelled += d;
    prevProgress = s.progress;
    maxImpact = Math.max(maxImpact, s.impact);
    maxLevelSeen = Math.max(maxLevelSeen, s.driftLevel);
    if (s.boostTimer > 0) boostSeen = true;
    if (!screenshotTaken && s.drifting && s.driftLevel >= 2) {
      await page.screenshot({ path: `${outDir}/smoke-drift.png` });
      screenshotTaken = true;
    }
    if (travelled >= s.trackLength) {
      lapDone = true;
      break;
    }
  }
  const lap = await readSim(page);
  console.log('[smoke] drive: autopilot lap', {
    lapDone,
    seconds: ((Date.now() - t0) / 1000).toFixed(1),
    maxImpact: maxImpact.toFixed(1),
    maxDriftLevel: Math.max(maxLevelSeen, lap.stats.maxDriftLevel),
    driftBoosts: lap.stats.driftBoosts,
    instantBoosts: lap.stats.instantBoosts,
    wallHits: lap.stats.wallHits,
    boostSeen,
  });
  await page.screenshot({ path: `${outDir}/smoke-lap.png` });
  if (!lapDone) throw new Error('180초 안에 한 바퀴를 돌지 못함');
  if (lap.stats.driftBoosts < 2) throw new Error('한 바퀴 동안 드리프트 부스트가 2회 미만');
  if (Math.max(maxLevelSeen, lap.stats.maxDriftLevel) < 2) throw new Error('드리프트 2단계 이상에 도달하지 못함');
  if (lap.stats.instantBoosts < 1) throw new Error('순간 부스터가 한 번도 성공하지 못함');
  if (maxImpact > 12) throw new Error(`벽에 세게 충돌 (속도 손실 ${maxImpact.toFixed(1)} m/s)`);

  // 4) R 로 되돌리기 → 복귀 지점
  await page.evaluate(() => {
    window.__mochi.autopilot = false;
  });
  await page.keyboard.press('KeyR');
  await sleep(300);
  const reset = await readSim(page);
  const dist = Math.hypot(reset.x - start.x, reset.z - start.z);
  console.log('[smoke] drive: reset dist from start', dist.toFixed(1));
  if (dist > 2) throw new Error('되돌리기가 동작하지 않음');
}
