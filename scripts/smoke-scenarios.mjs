/**
 * 마일스톤별 스모크 시나리오. smoke.mjs 가 부팅 확인 후 호출한다.
 *   node scripts/smoke.mjs boot   — 빈 씬 실행 (M0)
 */
export async function runScenario(name, _page, _helpers) {
  switch (name) {
    case 'boot':
      return;
    default:
      throw new Error(`알 수 없는 시나리오: ${name}`);
  }
}
