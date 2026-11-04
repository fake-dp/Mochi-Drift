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
    case 'bots':
      return botsScenario(page, helpers);
    case 'stages':
      return stagesScenario(page, helpers);
    case 'touch':
      return touchScenario(page, helpers);
    case 'stages2':
      return stages2Scenario(page, helpers);
    case 'm8':
      return m8Scenario(page, helpers);
    case 'm9':
      return m9Scenario(page, helpers);
    case 'stages3':
      return stages3Scenario(page, helpers);
    default:
      throw new Error(`알 수 없는 시나리오: ${name}`);
  }
}

// ------------------------------------------------------------------ M10

/** 월드 2 (스테이지 13~22) 를 자동 조향으로 1랩 완주. 낙하·대포·점프·드로우콜을 기록한다 */
async function stages3Scenario(page, { sleep, outDir }) {
  const base = page.url().split('?')[0];
  const from = Number(process.env.SMOKE_FROM ?? 13);
  const to = Number(process.env.SMOKE_TO ?? 22);
  const results = [];
  for (let id = from; id <= to; id++) {
    await page.goto(`${base}?debug&autopilot&bots=3&laps=1&seed=10&stage=${id}`);
    await page.waitForFunction(() => window.__mochi?.race && window.__mochi.race.phase === 'racing', null, { timeout: 30000, polling: 100 });
    await sleep(2000);
    const start = await page.evaluate(() => ({ draw: window.__mochi.drawCalls, track: window.__mochi.race.options.track.id, hazards: window.__mochi.race.hazards.debugCounts, L: window.__mochi.track.path.totalLength }));
    await page.screenshot({ path: `${outDir}/smoke-stage${id}-race.png` });
    let maxDraw = start.draw;
    let shots = 0;
    const t0 = Date.now();
    let done = false;
    let lastProg = -1;
    while (Date.now() - t0 < 360000) {
      await sleep(400);
      const s = await page.evaluate(() => ({ screen: window.__mochi.screen, draw: window.__mochi.drawCalls, prog: window.__mochi.player?.progress ?? 0, flight: Boolean(window.__mochi.player?.flight), y: window.__mochi.player?.sim.y ?? 0 }));
      maxDraw = Math.max(maxDraw, s.draw);
      if ((s.flight || (shots === 0 && s.prog > start.L * 0.45)) && shots < 2) {
        shots++;
        await page.screenshot({ path: `${outDir}/smoke-stage${id}-mid${shots}.png` });
      }
      lastProg = s.prog;
      if (s.screen === 'result') {
        done = true;
        break;
      }
    }
    if (!done) throw new Error(`스테이지 ${id} 를 제한 시간 안에 완주하지 못함 (progress ${lastProg.toFixed(0)}/${start.L.toFixed(0)})`);
    await sleep(300);
    const r = await page.evaluate(() => {
      const lr = window.__mochi.lastResult;
      return { stageId: lr.stageId, rank: lr.summary.rank, stars: lr.stars, time: lr.summary.totalTime, stats: lr.summary.stats, laps: lr.summary.lapTimes.length };
    });
    await page.screenshot({ path: `${outDir}/smoke-stage${id}-result.png` });
    const row = { stage: id, track: start.track, hazards: start.hazards, rank: r.rank, stars: r.stars, time: r.time.toFixed(1), falls: r.stats.falls, jumps: r.stats.jumps, cannons: r.stats.cannons, pads: r.stats.boostPads, bumpers: r.stats.bumperHits, hazardHits: r.stats.hazardHits, maxDraw, seconds: ((Date.now() - t0) / 1000).toFixed(0) };
    console.log(`[smoke] stage ${id}`, row);
    results.push(row);
    if (r.stageId !== id) throw new Error(`결과 스테이지가 ${id} 가 아님`);
    if (r.laps !== 1) throw new Error(`스테이지 ${id} 랩 수 ${r.laps} (체크포인트 오판?)`);
    if (maxDraw > 150) throw new Error(`스테이지 ${id} 드로우콜 ${maxDraw} > 150`);
    if (r.stats.falls > 3) throw new Error(`스테이지 ${id} 낙하 ${r.stats.falls}회 — 점프·틈 간격 조정 필요`);
  }
  console.log('[smoke] stages3 요약', results.map((r) => `${r.stage}:${r.rank}위/${r.time}s/낙하${r.falls}/대포${r.cannons}/점프${r.jumps}`).join('  '));
}

// ------------------------------------------------------------------ M9

/** 새 아이템 4종·부스트 패드·범퍼·뱅킹·교차 다리·새 스테이지 11·12 확인 */
async function m9Scenario(page, { sleep, outDir }) {
  const base = page.url().split('?')[0];
  const waitRacing = () => page.waitForFunction(() => window.__mochi?.race && window.__mochi.race.phase === 'racing', null, { timeout: 30000, polling: 100 });

  // 1) 새 아이템 4종: 들판 피크닉에서 봇 3과 달리며 직접 지급·사용
  await page.goto(`${base}?debug&autopilot&bots=3&laps=1&seed=9&stage=1&difficulty=5`);
  await waitRacing();
  await page.waitForFunction(() => window.__mochi.race.raceTime > 2.5, null, { timeout: 60000, polling: 200 });
  const items = await page.evaluate(async () => {
    const g = window.__mochi;
    const r = g.race;
    const me = g.player;
    const out = {};
    const step = (ms) => new Promise((res) => setTimeout(res, ms));
    const total = r.karts.length;
    // 비눗방울 총: 세 발
    r.items.grant(me, 'bubble-gun');
    r.items.use(me, r.rank, total);
    await step(100);
    out.bubbles = r.items.activeProjectiles;
    await step(2500);
    // 꿀단지: 착지해 웅덩이
    r.items.grant(me, 'honey-pot');
    r.items.use(me, r.rank, total);
    await step(2500);
    const honey = r.items.projectiles.find((p) => p.active && p.kind === 'honey');
    out.honeyLanded = Boolean(honey?.landed);
    // 자석: 켜지고, 앞 차가 있으면 대상
    r.items.grant(me, 'magnet');
    r.items.use(me, r.rank, total);
    await step(300);
    out.magnet = me.sim.magnetActive;
    out.magnetTarget = me.sim.magnetHasTarget;
    await step(3200);
    // 소나기: 나보다 앞 순위 전부 wet
    r.items.grant(me, 'rain-shower');
    r.items.use(me, r.rank, total);
    await step(200);
    out.rank = r.rank;
    out.wetAhead = r.karts.filter((k) => k !== me && k.rank < r.rank && k.sim.wet).length;
    out.aheadCount = r.karts.filter((k) => k !== me && k.rank < r.rank).length;
    out.wetBehind = r.karts.filter((k) => k !== me && k.rank > r.rank && k.sim.wet).length;
    // 직접 피격: 둥둥·끈적 상태
    me.sim.applyHit('float', 1.5);
    await step(200);
    out.floating = me.sim.floating;
    out.statusText = document.querySelector('.hud-status')?.textContent ?? '';
    return out;
  });
  console.log('[smoke] m9 items', items);
  if (items.bubbles !== 3) throw new Error(`비눗방울이 3발이 아님: ${items.bubbles}`);
  if (!items.honeyLanded) throw new Error('꿀단지가 착지하지 않음');
  if (!items.magnet) throw new Error('자석이 켜지지 않음');
  if (items.aheadCount > 0 && items.wetAhead !== items.aheadCount) throw new Error(`소나기: 앞 ${items.aheadCount}대 중 ${items.wetAhead}대만 wet`);
  if (items.wetBehind > 0) throw new Error('소나기가 뒤 차에도 걸림');
  if (!items.floating) throw new Error('둥둥 상태가 걸리지 않음');
  await page.screenshot({ path: `${outDir}/smoke-m9-items.png` });

  // 2) 스테이지 11 꿀벌 농장: 뱅킹·부스트 패드·범퍼·장식, 드로우콜 ≤150
  for (const id of [11, 12]) {
    await page.goto(`${base}?debug&autopilot&bots=3&laps=1&seed=9&stage=${id}`);
    await waitRacing();
    await sleep(2500);
    const start = await page.evaluate(() => ({ draw: window.__mochi.drawCalls, hazards: window.__mochi.race.hazards.debugCounts }));
    await page.screenshot({ path: `${outDir}/smoke-m9-stage${id}-race.png` });
    let maxDraw = start.draw;
    let maxY = -Infinity;
    const t0 = Date.now();
    let done = false;
    while (Date.now() - t0 < 300000) {
      await sleep(400);
      const s = await page.evaluate(() => ({ screen: window.__mochi.screen, draw: window.__mochi.drawCalls, y: window.__mochi.player?.sim.y ?? 0 }));
      maxDraw = Math.max(maxDraw, s.draw);
      maxY = Math.max(maxY, s.y);
      if (s.screen === 'result') {
        done = true;
        break;
      }
    }
    if (!done) throw new Error(`스테이지 ${id} 를 제한 시간 안에 완주하지 못함`);
    await sleep(300);
    const r = await page.evaluate(() => {
      const lr = window.__mochi.lastResult;
      return { stageId: lr.stageId, rank: lr.summary.rank, stars: lr.stars, time: lr.summary.totalTime, stats: lr.summary.stats, laps: lr.summary.lapTimes.length };
    });
    await page.screenshot({ path: `${outDir}/smoke-m9-stage${id}-result.png` });
    const row = { stage: id, hazards: start.hazards, rank: r.rank, stars: r.stars, time: r.time.toFixed(1), pads: r.stats.boostPads, bumpers: r.stats.bumperHits, falls: r.stats.falls, laps: r.laps, maxDraw, maxY: maxY.toFixed(1) };
    console.log(`[smoke] m9 stage ${id}`, row);
    if (r.stageId !== id) throw new Error(`결과 스테이지가 ${id} 가 아님`);
    if (r.laps !== 1) throw new Error(`스테이지 ${id} 랩이 1이 아님 (교차 다리 체크포인트 오판?)`);
    if (maxDraw > 150) throw new Error(`스테이지 ${id} 드로우콜 ${maxDraw} > 150`);
    if (id === 11 && r.stats.boostPads < 1) throw new Error('꿀벌 농장에서 부스트 패드를 한 번도 밟지 않음');
    if (id === 12 && maxY < 5) throw new Error(`달빛 항구 다리 위를 지나지 않음 (max y ${maxY.toFixed(1)})`);
    if (id === 12 && r.stats.falls > 0) throw new Error('달빛 항구에서 낙하 발생');
  }
}

// ------------------------------------------------------------------ M8

/** 스킨·스피드전 게이지·타임어택 고스트·오디오·표정·수동 되돌리기 제거 확인 */
async function m8Scenario(page, { sleep, outDir }) {
  const base = page.url().split('?')[0];
  const waitResult = async (label) => {
    await page.waitForFunction(() => window.__mochi.screen === 'result', null, { timeout: 300000, polling: 300 });
    await sleep(300);
    await page.screenshot({ path: `${outDir}/smoke-m8-${label}.png` });
  };

  // 1) 스피드전(스테이지 9) + 체커 스킨
  await page.goto(`${base}?debug&autopilot&bots=3&laps=1&seed=8&stage=9&skin=checker`);
  await page.waitForFunction(() => window.__mochi?.race && window.__mochi.race.phase === 'racing', null, { timeout: 30000, polling: 100 });
  // 오디오: 키 입력(사용자 제스처) 뒤 unlock 되는지
  await page.keyboard.press('Space');
  await sleep(300);
  const speed = await page.evaluate(() => {
    const g = window.__mochi;
    const r = g.race;
    return {
      gauge: g.player.sim.gaugeEnabled,
      items: r.options.items,
      skin: r.options.playerSkin?.id,
      gaugeHud: Boolean(document.querySelector('.hud-gauge')),
      audioReady: g.audio.ready,
      inputHasReset: 'reset' in g.input,
    };
  });
  console.log('[smoke] m8 speed', speed);
  if (!speed.gauge) throw new Error('스테이지 9 에서 부스터 게이지가 꺼져 있음');
  if (speed.items) throw new Error('스피드전에서 아이템이 켜져 있음');
  if (speed.skin !== 'checker') throw new Error(`스킨이 checker 가 아님: ${speed.skin}`);
  if (!speed.gaugeHud) throw new Error('게이지 HUD 없음');
  if (!speed.audioReady) throw new Error('키 입력 후에도 오디오가 unlock 되지 않음');
  if (speed.inputHasReset) throw new Error('수동 되돌리기(reset) 입력이 아직 남아 있음');
  await sleep(1500);
  await page.screenshot({ path: `${outDir}/smoke-m8-speed-race.png` });
  // 표정 API
  const face = await page.evaluate(async () => {
    const v = window.__mochi.player.view;
    v.setExpression('first', 2);
    await new Promise((r) => setTimeout(r, 200));
    return v.expression;
  });
  if (face !== 'first') throw new Error(`표정이 바뀌지 않음: ${face}`);
  // R 키는 아무 것도 하지 않아야 한다 (위치 점프 없음)
  const before = await page.evaluate(() => ({ x: window.__mochi.player.sim.x, z: window.__mochi.player.sim.z, falls: window.__mochi.player.stats.falls }));
  await page.keyboard.press('KeyR');
  await sleep(250);
  const after = await page.evaluate(() => ({ x: window.__mochi.player.sim.x, z: window.__mochi.player.sim.z, falls: window.__mochi.player.stats.falls }));
  const jump = Math.hypot(after.x - before.x, after.z - before.z);
  if (jump > 15) throw new Error(`R 키로 위치가 점프함 (${jump.toFixed(1)} m)`);
  await waitResult('speed-result');
  const sr = await page.evaluate(() => ({ stage: window.__mochi.lastResult.stageId, gaugeBoosts: window.__mochi.lastResult.summary.stats.gaugeBoosts, rank: window.__mochi.lastResult.summary.rank }));
  console.log('[smoke] m8 speed result', sr);
  if (sr.gaugeBoosts < 1) throw new Error('스피드전에서 게이지 부스터를 한 번도 쓰지 않음');

  // 2) 타임어택: 첫 주행 = 신기록·고스트 저장
  await page.goto(`${base}?debug&autopilot&laps=1&seed=8&stage=1&timeattack`);
  await page.waitForFunction(() => window.__mochi?.race && window.__mochi.race.phase === 'racing', null, { timeout: 30000, polling: 100 });
  const ta1 = await page.evaluate(() => ({ karts: window.__mochi.race.karts.length, items: window.__mochi.race.options.items, taHud: Boolean(document.querySelector('.hud-ta')), ghost: Boolean(window.__mochi.race.ghost) }));
  console.log('[smoke] m8 time attack #1', ta1);
  if (ta1.karts !== 1) throw new Error(`타임어택인데 카트가 ${ta1.karts}대`);
  if (ta1.items) throw new Error('타임어택에 아이템이 켜져 있음');
  if (!ta1.taHud) throw new Error('타임어택 HUD 모드가 아님');
  if (ta1.ghost) throw new Error('첫 주행인데 고스트가 있음');
  await waitResult('ta1-result');
  const r1 = await page.evaluate(() => {
    const g = window.__mochi;
    const rec = g.save.state.timeAttack?.[1];
    return { newRecord: g.lastResult.timeAttack?.newRecord, best: rec?.bestTime, samples: rec?.ghost?.samples.length ?? 0, text: document.querySelector('.result-screen')?.textContent ?? '' };
  });
  console.log('[smoke] m8 time attack #1 result', { newRecord: r1.newRecord, best: r1.best?.toFixed(2), samples: r1.samples });
  if (!r1.newRecord) throw new Error('첫 타임어택이 신기록으로 저장되지 않음');
  if (r1.samples < 40) throw new Error(`고스트 샘플이 너무 적음: ${r1.samples}`);
  if (!r1.text.includes('신기록')) throw new Error('결과 화면에 신기록 표시 없음');

  // 3) 타임어택 재주행: 저장된 고스트가 달린다
  await page.goto(`${base}?debug&autopilot&laps=1&seed=8&stage=1&timeattack`);
  await page.waitForFunction(() => window.__mochi?.race && window.__mochi.race.phase === 'racing', null, { timeout: 30000, polling: 100 });
  await sleep(3000);
  const ta2 = await page.evaluate(() => {
    const r = window.__mochi.race;
    const g = r.ghost;
    return { ghost: Boolean(g), inScene: g ? g.view.root.parent === r.world.scene : false, x: g?.sim.x, z: g?.sim.z, px: window.__mochi.player.sim.x, pz: window.__mochi.player.sim.z };
  });
  console.log('[smoke] m8 time attack #2', ta2);
  if (!ta2.ghost || !ta2.inScene) throw new Error('재주행에서 고스트가 씬에 없음');
  await page.screenshot({ path: `${outDir}/smoke-m8-ghost.png` });
  await waitResult('ta2-result');
  const r2 = await page.evaluate(() => ({ ta: window.__mochi.lastResult.timeAttack, plays: window.__mochi.save.state.stages?.[1]?.plays ?? 0 }));
  console.log('[smoke] m8 time attack #2 result', r2);
  if (!r2.ta) throw new Error('재주행 결과에 타임어택 정보 없음');
  if (r2.plays !== 0) throw new Error('타임어택이 스테이지 기록(plays)을 건드림');

  // 4) 스테이지 선택 화면에 타임어택 버튼이 보이는지 (별 1 이상 스테이지)
  await page.evaluate(() => {
    const g = window.__mochi;
    g.save.recordStage(1, { rank: 1, time: 60, stars: 1, bestLap: 60 });
  });
  await page.goto(`${base}?debug`);
  await page.waitForFunction(() => Boolean(window.__mochi), null, { timeout: 15000 });
  await page.evaluate(() => window.__mochi.showStageSelect());
  await sleep(300);
  const taBtn = await page.evaluate(() => document.querySelector('.stage-ta')?.textContent ?? '');
  console.log('[smoke] m8 stage select TA button:', JSON.stringify(taBtn));
  if (!taBtn.includes('타임어택') || !taBtn.includes('베스트')) throw new Error('스테이지 선택에 타임어택 베스트 표시 없음');
  await page.screenshot({ path: `${outDir}/smoke-m8-stage-select.png` });
}

// ------------------------------------------------------------------ M7

/** 스테이지 4~10 을 자동 조향으로 완주 (봇 3·1랩). 기믹 통계와 드로우콜을 기록한다 */
async function stages2Scenario(page, { sleep, outDir }) {
  const base = page.url().split('?')[0];
  const results = [];
  for (let id = 4; id <= 10; id++) {
    await page.goto(`${base}?debug&autopilot&bots=3&laps=1&seed=4&stage=${id}`);
    await page.waitForFunction(() => window.__mochi?.race && window.__mochi.race.phase === 'racing', null, { timeout: 30000, polling: 100 });
    await sleep(2500);
    const start = await page.evaluate(() => ({ draw: window.__mochi.drawCalls, track: window.__mochi.race.options.track.id, hazards: window.__mochi.race.hazards.debugCounts }));
    await page.screenshot({ path: `${outDir}/smoke-stage${id}-race.png` });
    let maxDraw = start.draw;
    let flipSeen = false;
    const t0 = Date.now();
    let done = false;
    while (Date.now() - t0 < 300000) {
      await sleep(400);
      const s = await page.evaluate(() => ({ screen: window.__mochi.screen, draw: window.__mochi.drawCalls, flip: window.__mochi.player?.flipped ?? false }));
      maxDraw = Math.max(maxDraw, s.draw);
      if (s.flip && !flipSeen) {
        flipSeen = true;
        await page.screenshot({ path: `${outDir}/smoke-stage${id}-flip.png` });
      }
      if (s.screen === 'result') {
        done = true;
        break;
      }
    }
    if (!done) throw new Error(`스테이지 ${id} 를 제한 시간 안에 완주하지 못함`);
    await sleep(300);
    const r = await page.evaluate(() => {
      const lr = window.__mochi.lastResult;
      return { stageId: lr.stageId, rank: lr.summary.rank, stars: lr.stars, time: lr.summary.totalTime, stats: lr.summary.stats, skin: Boolean(window.__mochi.save.state.specialSkin), unlocked: [...window.__mochi.save.state.unlockedCharacters] };
    });
    await page.screenshot({ path: `${outDir}/smoke-stage${id}-result.png` });
    const row = { stage: id, track: start.track, hazards: start.hazards, rank: r.rank, stars: r.stars, time: r.time.toFixed(1), hazardHits: r.stats.hazardHits, pressHits: r.stats.pressHits, shortcut: r.stats.shortcutTaken, falls: r.stats.falls, jumps: r.stats.jumps, maxDraw, flipSeen, seconds: ((Date.now() - t0) / 1000).toFixed(0) };
    console.log(`[smoke] stage ${id}`, row);
    results.push({ ...row, skin: r.skin, unlocked: r.unlocked });
    if (r.stageId !== id) throw new Error(`결과 스테이지가 ${id} 가 아님`);
    if (r.stars < 1) throw new Error(`스테이지 ${id} 별 0`);
    if (maxDraw > 150) throw new Error(`스테이지 ${id} 드로우콜 ${maxDraw} > 150`);
  }
  const last = results[results.length - 1];
  console.log('[smoke] stages2: 해금 캐릭터', last.unlocked, '특별 스킨', last.skin);
  // 이 시나리오는 스테이지 4부터 새 저장소로 시작하므로 기본 3명 + 누룽(4)·뽀짝(6)·꼬물(8) = 6명이어야 한다
  for (const id of ['nurung', 'bbojjak', 'kkomul']) if (!last.unlocked.includes(id)) throw new Error(`${id} 가 해금되지 않음`);
  if (!last.skin) throw new Error('스테이지 10 클리어 후 특별 스킨이 저장되지 않음');
  if (!results.find((r) => r.stage === 10).flipSeen) throw new Error('스테이지 10 중력 반전 구간이 감지되지 않음');
}

/** 시나리오별 브라우저 컨텍스트 (모바일 에뮬레이션 등) */
export function scenarioContext(name) {
  if (name === 'touch') {
    // 중급 안드로이드폰 가로 모드 비슷하게
    return { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 6) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36' };
  }
  return { viewport: { width: 1280, height: 720 } };
}

/** 시나리오별 추가 쿼리 (`?debug` 뒤에 붙는다) */
export function scenarioQuery(name) {
  switch (name) {
    case 'drive':
    case 'race':
      return '&race&bots=0';
    case 'bots':
      return '&race&bots=7&difficulty=3&laps=2&autopilot&seed=7';
    case 'stages':
      return '&autopilot&bots=3&laps=1&seed=3';
    case 'touch':
      return '&race&bots=3&laps=1&seed=5';
    case 'stages2':
      return '&autopilot&bots=3&laps=1&seed=4&stage=4';
    case 'm8':
      return '&autopilot&bots=3&laps=1&seed=8&stage=9&skin=checker';
    case 'm9':
      return '&autopilot&bots=3&laps=1&seed=9&stage=1&difficulty=5';
    case 'stages3':
      return '&autopilot&bots=3&laps=1&seed=10&stage=13';
    default:
      return '';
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

// ------------------------------------------------------------------ M4

async function stagesScenario(page, { sleep, outDir }) {
  const waitFor = (fn, timeout = 20000) => page.waitForFunction(fn, null, { timeout, polling: 100 });
  const click = async (sel) => {
    await page.waitForSelector(sel, { timeout: 15000 });
    await page.click(sel);
  };
  const shot = (name) => page.screenshot({ path: `${outDir}/smoke-stages-${name}.png` });

  // 1) 타이틀 → 첫 실행이면 튜토리얼 안내
  await waitFor(() => window.__mochi?.screen === 'title');
  await sleep(600);
  await shot('title');
  await click('.title-start');
  await page.waitForSelector('.dialog-screen', { timeout: 10000 });
  await shot('tutorial-prompt');
  await click('.dialog-screen button[data-i="0"]');

  // 2) 튜토리얼 T1~T5: 자동 조향으로 진행. 단계마다 제한 시간이 지나면 강제 성공 (흐름 확인용, 로그에 남김)
  await waitFor(() => window.__mochi?.tutorial && window.__mochi.tutorial.race, 20000);
  await sleep(500);
  await shot('tutorial-t1');
  const forced = [];
  for (let i = 0; i < 5; i++) {
    const t0 = Date.now();
    const limit = [60000, 120000, 90000, 90000, 120000][i];
    let advanced = false;
    while (Date.now() - t0 < limit) {
      await sleep(400);
      const st = await page.evaluate(() => (window.__mochi.tutorial ? { idx: window.__mochi.tutorial.stepIndex, done: window.__mochi.tutorial.done } : null));
      if (!st) break;
      if (st.idx > i) {
        advanced = true;
        break;
      }
    }
    if (!advanced) {
      forced.push(`T${i + 1}`);
      await page.evaluate(() => window.__mochi.tutorial.forceStep());
      await page.waitForFunction((i2) => window.__mochi.tutorial && window.__mochi.tutorial.stepIndex > i2, i, { timeout: 10000 }).catch(() => {});
    }
    const now = await page.evaluate(() => ({ idx: window.__mochi.tutorial?.stepIndex, step: window.__mochi.tutorial?.step?.id }));
    console.log(`[smoke] stages: tutorial T${i + 1} ${advanced ? 'cleared' : 'FORCED'} in ${((Date.now() - t0) / 1000).toFixed(0)}s → now ${now.step}`);
    if (i === 2) await shot('tutorial-t3');
  }
  // T6 미니 레이스 (봇 3, 1랩) → 완료 대화상자
  await waitFor(() => window.__mochi.tutorial && window.__mochi.tutorial.race && window.__mochi.tutorial.race.bots.length === 3, 30000);
  await sleep(500);
  await shot('tutorial-t6');
  await waitFor(() => document.querySelector('.dialog-screen') && window.__mochi.screen === 'result', 300000);
  await shot('tutorial-done');
  const afterTutorial = await page.evaluate(() => ({ tutorialDone: window.__mochi.save.state.tutorialDone, todo: window.__mochi.save.isUnlocked('todo') }));
  console.log('[smoke] stages: tutorial complete', { ...afterTutorial, forced });
  if (!afterTutorial.tutorialDone) throw new Error('튜토리얼 완료가 저장되지 않음');
  if (!afterTutorial.todo) throw new Error('토도가 해금되지 않음');

  // 3) 메뉴 → 1인 모드 → 캐릭터 선택(토도 열림) → 스테이지 선택(1만 열림)
  await click('.dialog-screen button[data-i="0"]');
  await page.waitForSelector('.menu-screen', { timeout: 10000 });
  await shot('menu');
  await click('.menu-solo');
  await page.waitForSelector('.character-screen', { timeout: 10000 });
  const todoLocked = await page.evaluate(() => document.querySelector('.char-card[data-id="todo"]').classList.contains('locked'));
  const bangulLocked = await page.evaluate(() => document.querySelector('.char-card[data-id="bangul"]').classList.contains('locked'));
  console.log('[smoke] stages: character select', { todoLocked, bangulLocked });
  if (todoLocked || !bangulLocked) throw new Error('캐릭터 잠금 상태가 틀림');
  await shot('characters');
  await click('.char-card[data-id="todo"]');
  await click('.character-screen .confirm');
  await page.waitForSelector('.stage-screen', { timeout: 10000 });
  const stageLocks = await page.evaluate(() => [1, 2, 3, 4].map((i) => document.querySelector(`.stage-card[data-id="${i}"]`).classList.contains('locked')));
  console.log('[smoke] stages: stage select locks', stageLocks);
  if (stageLocks[0] || !stageLocks[1] || !stageLocks[2] || !stageLocks[3]) throw new Error('스테이지 잠금 상태가 틀림');
  await shot('stages');

  // 4) 스테이지 1 → 2 → 3 (자동 조향, 봇 3·1랩)
  await click('.stage-card[data-id="1"]');
  for (const id of [1, 2, 3]) {
    await waitFor((sid) => window.__mochi.screen === 'race' && window.__mochi.stage?.id === sid, 20000, id).catch(() => {});
    await waitFor(() => window.__mochi.race && window.__mochi.race.phase === 'racing', 20000);
    await sleep(1500);
    await shot(`stage${id}-race`);
    const t0 = Date.now();
    await waitFor(() => window.__mochi.screen === 'result' && document.querySelector('.result-screen'), 400000);
    await sleep(300);
    const r = await page.evaluate(() => {
      const lr = window.__mochi.lastResult;
      return { stageId: lr.stageId, rank: lr.summary.rank, stars: lr.stars, jumps: lr.summary.stats.jumps, wallHits: lr.summary.stats.wallHits, record: window.__mochi.save.state.stages[lr.stageId], bangul: window.__mochi.save.isUnlocked('bangul'), next: Boolean(document.querySelector('.result-next')) };
    });
    console.log(`[smoke] stages: stage ${id} result`, { ...r, seconds: ((Date.now() - t0) / 1000).toFixed(0) });
    await shot(`stage${id}-result`);
    if (r.stageId !== id) throw new Error(`결과 스테이지가 ${id} 가 아님`);
    if (r.stars < 1) throw new Error('완주했는데 별이 0');
    if (!r.record || r.record.stars < r.stars) throw new Error('스테이지 기록이 저장되지 않음');
    if (id === 2 && r.jumps < 1) throw new Error('점프대를 한 번도 타지 않음');
    if (id === 2 && !r.bangul) throw new Error('스테이지 2 클리어 후 방울이 해금되지 않음');
    if (id < 3) {
      if (!r.next) throw new Error('다음 스테이지 버튼이 없음');
      await click('.result-next');
    }
  }
  await click('.result-exit');
  await page.waitForSelector('.stage-screen', { timeout: 10000 });
  const saved = await page.evaluate(() => {
    let raw;
    try {
      raw = JSON.parse(window.localStorage.getItem('mochi-drift.save'));
    } catch {
      raw = null;
    }
    return raw && { stages: Object.keys(raw.stages), unlocked: raw.unlockedCharacters, tutorialDone: raw.tutorialDone };
  });
  console.log('[smoke] stages: saved', saved);
  await shot('stages-after');
  if (!saved || saved.stages.length !== 3 || !saved.unlocked.includes('bangul') || !saved.unlocked.includes('todo')) throw new Error('localStorage 저장 내용이 틀림');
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
  if (lap.stats.driftBoosts < 1) throw new Error('한 바퀴 동안 드리프트 부스트가 없음');
  if (Math.max(maxLevelSeen, lap.stats.maxDriftLevel) < 2) throw new Error('드리프트 2단계 이상에 도달하지 못함');
  if (lap.stats.instantBoosts < 1) throw new Error('순간 부스터가 한 번도 성공하지 못함');
  if (maxImpact > 12) throw new Error(`벽에 세게 충돌 (속도 손실 ${maxImpact.toFixed(1)} m/s)`);

  // 4) 낙하 복귀 경로 확인 (수동 되돌리기 키는 없음 — 내부 API 로 복귀 지점 이동)
  await page.evaluate(() => {
    window.__mochi.autopilot = false;
    window.__mochi.player.requestRespawn();
  });
  await sleep(300);
  const reset = await readSim(page);
  const dist = Math.hypot(reset.x - reset.respawnPose.x, reset.z - reset.respawnPose.z);
  console.log('[smoke] drive: reset dist from checkpoint', dist.toFixed(1));
  if (dist > 2) throw new Error('복귀 지점 이동이 동작하지 않음');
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
  await page.evaluate(() => window.__mochi.startQuickRace());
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
  // 헤드리스는 한 프레임이 100 ms 를 넘을 수 있어 조건 대기
  await waitSim(() => window.__mochi.race.paused, 5000);
  const p1 = await readSim(page);
  if (!p1.paused || !(await hasEl('.pause'))) throw new Error('일시정지가 동작하지 않음');
  await sleep(400);
  const p2 = await readSim(page);
  if (p2.raceTime !== p1.raceTime) throw new Error('일시정지 중 시간이 흐름');
  await page.screenshot({ path: `${outDir}/smoke-pause.png` });
  await page.keyboard.press('Escape');
  await waitSim(() => !window.__mochi.race.paused, 5000);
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

// ------------------------------------------------------------------ M3

async function botsScenario(page, { sleep, outDir }) {
  await waitForRace(page);
  const waitSim = waitSimFactory(page);
  const readRace = () =>
    page.evaluate(() => {
      const g = window.__mochi;
      const r = g.race;
      return {
        phase: r.phase,
        karts: r.karts.length,
        bots: r.bots.length,
        rank: r.rank,
        ranking: r.ranking.map((i) => r.karts[i].name),
        itemStats: { ...r.itemStats },
        playerStats: { ...g.player.stats },
        playerHeld: r.items ? r.items.heldItem(g.player) : null,
        botSpeeds: r.bots.map((b) => Number(b.kart.sim.speed.toFixed(1))),
        botLaps: r.bots.map((b, i) => r.trackers[i].lap),
        drawCalls: g.drawCalls,
        raceTime: r.raceTime,
        lapTimes: [...r.playerTracker.lapTimes],
      };
    });

  const s0 = await readRace();
  console.log('[smoke] bots: grid', { karts: s0.karts, bots: s0.bots, drawCalls: s0.drawCalls });
  if (s0.karts !== 8 || s0.bots !== 7) throw new Error(`카트 수가 8/봇 7 이 아님: ${s0.karts}/${s0.bots}`);
  if (s0.drawCalls > 150) throw new Error(`드로우콜 ${s0.drawCalls} > 150`);
  await page.screenshot({ path: `${outDir}/smoke-bots-grid.png` });

  // GO 후 봇이 움직인다
  await waitSim(() => window.__mochi.race.phase === 'racing', 15000);
  await waitSim(() => window.__mochi.race.raceTime > 3, 15000);
  const s1 = await readRace();
  console.log('[smoke] bots: after 3s', { botSpeeds: s1.botSpeeds, rank: s1.rank, drawCalls: s1.drawCalls });
  if (s1.botSpeeds.filter((v) => v > 8).length < 6) throw new Error('봇이 움직이지 않음');
  if (s1.drawCalls > 150) throw new Error(`드로우콜 ${s1.drawCalls} > 150`);
  await page.screenshot({ path: `${outDir}/smoke-bots-start.png` });

  // 플레이어가 아이템 상자를 먹고 슬롯이 채워지는지 (룰렛 포함)
  await waitSim(() => window.__mochi.race.items && window.__mochi.race.items.heldItem(window.__mochi.player) !== null, 90000);
  const s2 = await readRace();
  console.log('[smoke] bots: player item', { held: s2.playerHeld, pickups: s2.itemStats.pickups });
  await sleep(200);
  await page.screenshot({ path: `${outDir}/smoke-bots-item.png` });

  // 2랩 완주까지 (봇 포함 아이템 사용·적중 집계)
  let maxDraw = 0;
  let minRank = 99;
  let maxRank = 0;
  const t0 = Date.now();
  let finished = false;
  let hitShot = false;
  while (Date.now() - t0 < 420000) {
    await sleep(250);
    const s = await readRace();
    maxDraw = Math.max(maxDraw, s.drawCalls);
    minRank = Math.min(minRank, s.rank);
    maxRank = Math.max(maxRank, s.rank);
    if (!hitShot && (await page.evaluate(() => window.__mochi.player.sim.crying || window.__mochi.player.sim.stunned))) {
      hitShot = true;
      await page.screenshot({ path: `${outDir}/smoke-bots-hit.png` });
    }
    if (s.phase === 'finished') {
      finished = true;
      break;
    }
  }
  const fin = await readRace();
  console.log('[smoke] bots: finished', {
    finished,
    seconds: ((Date.now() - t0) / 1000).toFixed(0),
    rank: fin.rank,
    rankRange: [minRank, maxRank],
    itemStats: fin.itemStats,
    playerItemsUsed: fin.playerStats.itemsUsed,
    playerHits: fin.playerStats.hitsTaken,
    botLaps: fin.botLaps,
    maxDraw,
    lapTimes: fin.lapTimes.map((t) => t.toFixed(1)),
  });
  if (!finished) throw new Error('제한 시간 안에 완주하지 못함');
  if (fin.rank < 1 || fin.rank > 8) throw new Error(`순위가 1~8 밖: ${fin.rank}`);
  if (fin.itemStats.pickups < 8) throw new Error('아이템 상자 획득이 너무 적음');
  if (fin.itemStats.uses < 4) throw new Error('아이템 사용이 너무 적음');
  if (fin.itemStats.hits + fin.itemStats.eats + fin.itemStats.shieldPops < 1) throw new Error('아이템 적중이 한 번도 없음');
  if (fin.botLaps.filter((l) => l >= 2).length < 5) throw new Error('봇 대부분이 2랩에 도달하지 못함 (봇 주행 문제)');
  if (maxDraw > 150) throw new Error(`드로우콜 최대 ${maxDraw} > 150`);

  // 결과 화면 순위표 8명
  await page.waitForSelector('.result', { timeout: 10000 });
  await sleep(200);
  const rows = await page.evaluate(() => document.querySelectorAll('.result-standings li').length);
  console.log('[smoke] bots: standings rows', rows, 'ranking', fin.ranking);
  await page.screenshot({ path: `${outDir}/smoke-bots-result.png` });
  if (rows !== 8) throw new Error(`결과 순위표가 8명이 아님: ${rows}`);
}


// ------------------------------------------------------------------ M5

async function touchScenario(page, { sleep, outDir }) {
  await waitForRace(page);
  const waitSim = waitSimFactory(page);
  const shot = (name) => page.screenshot({ path: `${outDir}/smoke-touch-${name}.png` });
  const info = await page.evaluate(() => ({
    isTouch: window.__mochi.isTouch,
    touchVisible: window.getComputedStyle(document.querySelector('.touch')).display !== 'none',
    rotateHint: window.getComputedStyle(document.querySelector('.rotate-hint')).display,
    autoAccel: window.__mochi.input.autoAccelerate,
    quality: window.__mochi.quality.level,
    pixelRatio: window.__mochi.renderer.getPixelRatio(),
    hintHidden: window.getComputedStyle(document.querySelector('.controls-hint')).display === 'none',
  }));
  console.log('[smoke] touch: setup', info);
  if (!info.isTouch || !info.touchVisible) throw new Error('터치 조작 UI 가 보이지 않음');
  if (info.rotateHint !== 'none') throw new Error('가로 모드인데 회전 안내가 보임');
  if (!info.autoAccel) throw new Error('터치 기기 첫 실행인데 자동 가속이 꺼져 있음');
  if (!info.hintHidden) throw new Error('터치 모드에서 키보드 안내가 숨겨지지 않음');
  if (info.pixelRatio > 1.5) throw new Error(`모바일인데 픽셀 비율 ${info.pixelRatio} > 1.5`);

  // 세로로 돌리면 안내가 뜬다
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(300);
  const portrait = await page.evaluate(() => window.getComputedStyle(document.querySelector('.rotate-hint')).display);
  await shot('portrait');
  if (portrait === 'none') throw new Error('세로 화면에서 회전 안내가 보이지 않음');
  await page.setViewportSize({ width: 844, height: 390 });
  await sleep(300);

  // GO 후 자동 가속으로 달리고, 스틱을 오른쪽으로 끌면 오른쪽으로 돈다
  await waitSim(() => window.__mochi.race.phase === 'racing', 15000);
  await waitSim(() => window.__mochi.player.sim.speed > 15, 20000);
  const before = await page.evaluate(() => ({ heading: window.__mochi.player.sim.heading }));
  const stick = await page.$('.touch-stick');
  const box = await stick.boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.touchscreen.tap(cx, cy); // 터치 지원 확인용 탭 (영향 없음)
  // 포인터 이벤트로 드래그 (헤드리스 터치 드래그 대체)
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + box.width * 0.45, cy, { steps: 5 });
  await sleep(500);
  const during = await page.evaluate(() => ({ steer: window.__mochi.input.touch.state.steer, heading: window.__mochi.player.sim.heading }));
  await shot('steer');
  await page.mouse.up();
  console.log('[smoke] touch: stick', { steer: during.steer.toFixed(2), headingBefore: before.heading.toFixed(2), headingDuring: during.heading.toFixed(2) });
  if (during.steer < 0.5) throw new Error('스틱 조향값이 반영되지 않음');
  let dh = during.heading - before.heading;
  while (dh > Math.PI) dh -= Math.PI * 2;
  while (dh < -Math.PI) dh += Math.PI * 2;
  if (dh > -0.05) throw new Error('오른쪽 조향인데 heading 이 감소하지 않음');

  // 드리프트 버튼: 누르고 있으면 드리프트
  const drift = await page.$('.touch-drift');
  const db = await drift.boundingBox();
  await page.mouse.move(db.x + db.width / 2, db.y + db.height / 2);
  await page.mouse.down();
  await page.mouse.move(cx, cy); // (스틱은 안 잡힘 — 버튼이 포인터를 캡처)
  await sleep(200);
  const driftHeld = await page.evaluate(() => window.__mochi.input.touch.state.drift);
  await page.mouse.up();
  console.log('[smoke] touch: drift button held', driftHeld);
  if (!driftHeld) throw new Error('드리프트 버튼이 유지되지 않음');

  // 일시정지 버튼
  const pause = await page.$('.touch-pause');
  const pb = await pause.boundingBox();
  await page.mouse.click(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await sleep(200);
  const paused = await page.evaluate(() => window.__mochi.race.paused);
  console.log('[smoke] touch: pause', paused);
  if (!paused) throw new Error('터치 일시정지가 동작하지 않음');
  await page.mouse.click(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await sleep(200);

  // 품질 자동 조절: 강제 FPS 저하 상황을 흉내 내기 어려우므로 API 로 단계 전환이 동작하는지 확인
  const q = await page.evaluate(() => {
    const g = window.__mochi;
    const from = g.quality.level;
    g.qualityCtl.apply('low');
    const low = { level: g.quality.level, shadows: g.renderer.shadowMap.enabled, pr: g.renderer.getPixelRatio(), far: g.world.camera.far };
    g.qualityCtl.apply(from);
    return { from, low, auto: g.qualityCtl.auto, changes: g.qualityCtl.changes };
  });
  console.log('[smoke] touch: quality switch', q);
  if (q.low.level !== 'low' || q.low.shadows || q.low.pr !== 1) throw new Error('품질 단계 전환이 적용되지 않음');
  await shot('race');
}
