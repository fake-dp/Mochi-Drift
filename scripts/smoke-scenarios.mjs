/**
 * 마일스톤별 스모크 시나리오. smoke.mjs 가 부팅 확인 후 호출한다.
 *   node scripts/smoke.mjs boot   — 빈 씬 실행 (M0)
 *   node scripts/smoke.mjs drive  — 키보드 가속·드리프트·부스트 확인 후 자동 조향으로 한 바퀴 (M1)
 *   node scripts/smoke.mjs race   — 카운트다운(출발 부스터) → 일시정지 → 3랩 완주 → 결과 화면 → 다시 하기 (M2)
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
    case 'race':
      return raceScenario(page, helpers);
    default:
      throw new Error(`알 수 없는 시나리오: ${name}`);
  }
}

const readSim = (page) =>
  page.evaluate(() => {
    const g = window.__mochi;
    const p = g.player;
    const s = p.sim;
    const t = g.race.playerTracker;
    return {
      phase: g.race.phase,
      paused: g.race.paused,
      lap: t.lap,
      nextCheckpoint: t.nextCheckpoint,
      lapTimes: [...t.lapTimes],
      rank: g.race.rank,
      raceTime: g.race.raceTime,
      speed: s.speed,
      x: s.x,
      z: s.z,
      drifting: s.drifting,
      driftLevel: s.driftLevel,
      boostTimer: s.boostTimer,
      offTrack: s.offTrack,
      progress: p.progress,
      impact: p.lastImpact,
      stats: { ...p.stats },
      respawnPose: { ...p.respawnPose },
      trackLength: g.track.path.totalLength,
    };
  });

const waitSimFactory = (page) => (fn, timeout = 20000) => page.waitForFunction(fn, null, { timeout, polling: 50 });

async function waitForRace(page) {
  await page.waitForFunction(() => Boolean(window.__mochi?.race && window.__mochi?.player && window.__mochi?.track), null, { timeout: 15000 });
}

// ------------------------------------------------------------------ M1

async function driveScenario(page, { sleep, outDir }) {
  await waitForRace(page);
  const waitSim = waitSimFactory(page);
  const start = await readSim(page);
  console.log('[smoke] drive: start', { x: start.x.toFixed(1), z: start.z.toFixed(1), length: start.trackLength.toFixed(0) });

  // 1) 키보드: GO 후 출발 직선에서 가속 → 25 m/s 이상, 충돌 없음
  await waitSim(() => window.__mochi.race.phase === 'racing');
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
  });
  await page.screenshot({ path: `${outDir}/smoke-lap.png` });
  if (!lapDone) throw new Error('180초 안에 한 바퀴를 돌지 못함');
  if (lap.stats.driftBoosts < 2) throw new Error('한 바퀴 동안 드리프트 부스트가 2회 미만');
  if (Math.max(maxLevelSeen, lap.stats.maxDriftLevel) < 2) throw new Error('드리프트 2단계 이상에 도달하지 못함');
  if (lap.stats.instantBoosts < 1) throw new Error('순간 부스터가 한 번도 성공하지 못함');
  if (maxImpact > 12) throw new Error(`벽에 세게 충돌 (속도 손실 ${maxImpact.toFixed(1)} m/s)`);

  // 4) R 로 되돌리기 → 마지막 체크포인트(복귀 지점)
  await page.evaluate(() => {
    window.__mochi.autopilot = false;
  });
  await page.keyboard.press('KeyR');
  await sleep(300);
  const reset = await readSim(page);
  const dist = Math.hypot(reset.x - reset.respawnPose.x, reset.z - reset.respawnPose.z);
  console.log('[smoke] drive: reset dist from checkpoint', dist.toFixed(1));
  if (dist > 2) throw new Error('되돌리기가 동작하지 않음');
}

// ------------------------------------------------------------------ M2

async function raceScenario(page, { sleep, outDir }) {
  await waitForRace(page);
  const waitSim = waitSimFactory(page);
  const hasEl = (sel) => page.evaluate((s) => Boolean(document.querySelector(s)), sel);
  const text = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? '', sel);

  // 1) 카운트다운: HUD 가 있고 조작이 잠겨 있다
  const c0 = await readSim(page);
  if (c0.phase !== 'countdown') throw new Error(`시작 단계가 countdown 이 아님: ${c0.phase}`);
  if (!(await hasEl('.hud'))) throw new Error('HUD 가 없음');
  await page.keyboard.down('ArrowUp');
  await sleep(200);
  await page.keyboard.up('ArrowUp');
  if ((await readSim(page)).speed !== 0) throw new Error('카운트다운 중 조작이 잠기지 않음');
  await waitSim(() => window.__mochi.race.countdown.number !== null, 8000);
  await page.screenshot({ path: `${outDir}/smoke-countdown.png` });

  // 2) 출발 부스터: 새 레이스를 시작해 "1" 이 끝나기 직전에 가속을 누르기 시작 (프레임 단위 폴링)
  await page.evaluate(() => window.__mochi.startRace());
  await waitSim(() => window.__mochi.race?.phase === 'countdown' && window.__mochi.race.countdown.number === null, 8000);
  await page.waitForFunction(
    () => window.__mochi.race.countdown.number === 1 && window.__mochi.race.countdown.numberProgress > 0.72,
    null,
    { timeout: 15000, polling: 'raf' },
  );
  await page.keyboard.down('ArrowUp');
  await waitSim(() => window.__mochi.race.phase === 'racing', 5000);
  const startBoost = await page.evaluate(() => window.__mochi.race.countdown.startBoost);
  const afterGo = await readSim(page);
  console.log('[smoke] race: GO', { startBoost, boostTimer: afterGo.boostTimer.toFixed(2) });
  if (!startBoost) throw new Error('출발 부스터가 판정되지 않음');
  if (afterGo.boostTimer <= 0) throw new Error('출발 부스터가 적용되지 않음');
  await sleep(100);
  await page.screenshot({ path: `${outDir}/smoke-go.png` });

  // 3) 일시정지: Esc → 멈춤, 오버레이 표시, 다시 Esc → 재개
  await page.keyboard.press('Escape');
  await sleep(150);
  const p1 = await readSim(page);
  if (!p1.paused || !(await hasEl('.pause'))) throw new Error('일시정지가 동작하지 않음');
  await sleep(400);
  const p2 = await readSim(page);
  if (p2.raceTime !== p1.raceTime) throw new Error('일시정지 중 시간이 흐름');
  await page.screenshot({ path: `${outDir}/smoke-pause.png` });
  await page.keyboard.press('Escape');
  await sleep(150);
  if ((await readSim(page)).paused || (await hasEl('.pause'))) throw new Error('일시정지 해제가 동작하지 않음');
  await page.keyboard.up('ArrowUp');

  // 4) 자동 조향으로 3랩 완주. 랩마다 HUD 랩 표시 확인
  await page.evaluate(() => {
    window.__mochi.autopilot = true;
  });
  const t0 = Date.now();
  let lastLap = 1;
  let maxRank = 1;
  let finished = false;
  while (Date.now() - t0 < 420000) {
    await sleep(250);
    const s = await readSim(page);
    maxRank = Math.max(maxRank, s.rank);
    if (s.lap !== lastLap) {
      lastLap = s.lap;
      const hudLap = await text('.hud-lap-num');
      console.log('[smoke] race: lap', { lap: s.lap, hudLap, lapTimes: s.lapTimes.map((t) => t.toFixed(2)), seconds: ((Date.now() - t0) / 1000).toFixed(0) });
      if (hudLap !== String(s.lap)) throw new Error(`HUD 랩 표시 불일치: ${hudLap} vs ${s.lap}`);
      await sleep(300);
      await page.screenshot({ path: `${outDir}/smoke-lap${s.lap}.png` });
    }
    if (s.phase === 'finished') {
      finished = true;
      break;
    }
  }
  const fin = await readSim(page);
  console.log('[smoke] race: finished', {
    finished,
    lapTimes: fin.lapTimes.map((t) => t.toFixed(2)),
    raceTime: fin.raceTime.toFixed(2),
    rank: fin.rank,
    seconds: ((Date.now() - t0) / 1000).toFixed(0),
  });
  if (!finished) throw new Error('제한 시간 안에 완주하지 못함');
  if (fin.lapTimes.length !== 3) throw new Error(`랩 타임이 3개가 아님: ${fin.lapTimes.length}`);
  if (fin.rank !== 1 || maxRank !== 1) throw new Error('혼자 달리는데 1위가 아님');

  // 5) 결과 화면: 순위·총 시간·랩 3개
  await page.waitForSelector('.result', { timeout: 10000 });
  await sleep(200);
  const lapRows = await page.evaluate(() => document.querySelectorAll('.result-laps li').length);
  const rankText = await text('.result-rank');
  const totalText = await text('.result-total b');
  console.log('[smoke] race: result', { lapRows, rankText: rankText.trim(), totalText });
  await page.screenshot({ path: `${outDir}/smoke-result.png` });
  if (lapRows !== 3) throw new Error('결과 화면 랩 수가 3이 아님');
  if (!rankText.includes('1위')) throw new Error('결과 화면 순위가 1위가 아님');
  if (await hasEl('.hud:not([style*="display: none"])')) throw new Error('결과 화면에서 HUD 가 숨겨지지 않음');

  // 6) 다시 하기 (Enter) → 새 레이스 카운트다운
  await page.keyboard.press('Enter');
  await waitSim(() => window.__mochi.race && window.__mochi.race.phase === 'countdown' && !document.querySelector('.result'), 10000);
  const again = await readSim(page);
  console.log('[smoke] race: restarted', { phase: again.phase, lap: again.lap });
  if (again.lapTimes.length !== 0) throw new Error('다시 시작 후 랩 타임이 남아 있음');
}
