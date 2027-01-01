---
name: rea-qa
description: >-
  REA (Reliability Engineering Analytics) 프로젝트 전용 10축 종합 QA, 배포 전 점검,
  수식·상태·차트·UX·모바일 감사 시 사용하는 워크스페이스 스킬입니다.
---

# REA 10축 종합 QA 스킬 (`rea-qa`)

글로벌 `webapp-analytics-qa` 스킬의 10축 체계를 기반으로 REA 프로젝트의 `AGENTS.md` 절대 규칙과 자동 검증 스위트를 결합해 한 번에 점검합니다.

- 범용 상세 체크리스트: `C:\Users\Huijina\.gemini\config\skills\webapp-analytics-qa\references\10-axis-checklist.md`
- 프로젝트 최상위 헌법: [AGENTS.md](../../../AGENTS.md)

## 절대 준수 규칙
1. 모든 답변·경과·리포트·UI 문구는 **한글**로 작성한다.
2. Python 실행은 반드시 **`py`**만 사용한다 (`python` 금지).
3. PowerShell 5.1 문법을 사용한다 (`&&`/`||` 대신 `;` 사용).
4. **브라우저 자동화(Playwright / DOM 테스트)를 실행하지 않는다.** 픽셀 겹침·한글 줄바꿈·실기기 터치 감각 등 정적 분석 한계 항목은 리포트 하단에 **수동 확인 체크리스트**로 분리한다.
5. `js/ui/` 내 `alert()`, `confirm()`, 인라인 `onclick=` 및 `jStat` 재의존 금지, `css/main.css`는 **LF(`\n`)** 유지.

## Phase 1. 필수 자동 검증 게이트 (5종)
```powershell
py tests/verify_all.py
node tests/verify_insights_and_ui.mjs
node tests/verify_adversarial.mjs
node tests/verify_smoke_e2e.mjs
$scan = "$env:USERPROFILE\.gemini\config\skills\webapp-analytics-qa\scripts\qa_static_scan.mjs"
if (Test-Path $scan) { node $scan --root "." }
$crlf = ([regex]::Matches([System.IO.File]::ReadAllText('css/main.css'), "`r`n")).Count
Write-Host "css/main.css CRLF count: $crlf"
```
- `verify_all.py`, `verify_insights_and_ui.mjs`, `verify_adversarial.mjs`, `verify_smoke_e2e.mjs`는 모두 `0 FAILED`, `css/main.css` CRLF는 `0`이어야 합니다.

## Phase 2. REA 7개 모듈 4조 병렬 감사 배정
글로벌 10축 체크리스트를 기준으로 `research` 서브에이전트 4조가 병렬 점검합니다.

| 조 | 담당 모듈 / 파일 | 집중 확인 포인트 |
|---|---|---|
| **1조** | 가이드 · 시료수 계획 · 가속 설계 / ALT (`guide-view.js`, `planning-view.js`, `acceleration-view.js`, `sample-planning.js`, `acceleration.js`, `alt-analysis.js`) | ISO 2859-1/Z1.4, `%` vs 소수 단위, `AF < 1` 가드, 슬라이더 터치/아코디언 보존, ALT `altPane`/유의성 검정 |
| **2조** | 수명 분석 · Warranty (`analysis-view.js`, `warranty-view.js`, `life-analysis.js`, `warranty.js`) | `lastFittedRows`/`isDirty`/재분석 배너, `invalidCellCoords` 초기화, `weibull3p`/수렴실패 제외, `fcPane`/`.war-sticky-first`/결정론적 Seed |
| **3조** | 열화 / ADT / 파괴 열화 · 시스템 RBD / 성장 (`degradation-view.js`, `system-view.js`, `degradation.js`, `destructive.js`, `rbd.js`, `reliability-growth.js`) | `renderGeneral` vs `renderADT` 상태 변수 오참조 금지, `destRowsByMode` 메타 복원, RBD SVG 라벨/`CCF β_ccf`, Crow-AMSAA `β ≥ 1` 가드·2열 자동 인식 |
| **4조** | 차트 · 공통 UX · CSS · 모바일 (`charts.js`, `components.js`, `main.js`, `css/main.css`, `index.html`, `advisor.js`) | `baseOptions` deep merge, 확대 토글 시 줌/데이터셋 복원, `applyTheme` 팔레트, `.unit-sm`/모바일 44px/`16px`/`dvh`, `@media print`, `localStorage` 안전 래퍼, `?v=` 캐시 버스팅 |

## Phase 3. REA 핵심 회귀 체크포인트
- 전역 단위 5종(`시간`, `일`, `월`, `사이클`, `km`) 전환 시 헤더·KPI·차트 축·오류 문구 일관성(월 고정 Warranty 안내 포함).
- `localState` 내 타 탭 전용 변수 오참조 여부 (예: `renderGeneral`에서 `adtConfidence` 사용 금지).
- 외부 연계(handoff) 후 출처 태그·축소 경고·`selectedDist = 'auto'` 초기화 정합성.
- **수식·차트 핵심 불변식 (v3.9.3 감사 반영):**
  - Chart.js 4 우연속 계단선(KM, Crow-AMSAA $N(t)$)은 반드시 `stepped: 'before'` 사용 (`'after'` 금지).
  - 신뢰도 차트(`R(t)`, `R_LCB(t)`, `R_sys(t)`)의 `B10` 기준선은 `R = 90%`, `drawALTPlot` 툴팁 역변환은 모델 타입(`spec0.type === 'reciprocal_k'`)으로 직접 분기.
  - 구간/좌측 관측중단이 섞인 다중 그룹 비교는 표준 Log-Rank/Wilcoxon 차단(`available: false`), Exponential AD 근사 p-value는 D'Agostino & Stephens Table 4.11 단조 보간 사용.
  - Warranty `Normal` 분포는 Step 2(`b10`, `mttf`, `war-cdf` 차트)·지표 스트립(AFR/PPM)·Step 3 예측 모두 양수 절단 정규분포 $F_+(t)$ 기준 일관 유지.
  - ADT Parametric Bootstrap B10/B50 CI는 선택된 수명 분포(`lifetimeDist`)와 일치하며 스트레스 수준 간 인공 분산 증폭 없이 계산.
  - Weibull/Exp ALT 잔차 이상치 판정과 `drawResidualPlot` 경고선은 동일한 비대칭 SEV 경계 적용.
  - ANSI/ASQ Z1.4 Reduced 공백 규칙(`Re > Ac+1`) 적용 시 AOQ/AOQL·LTPD 역산에 현 로트 합격 기준 `Re - 1` 적용, 무고장 OC 곡선은 동적 `maxP` 사용.
  - Exponential 확률지 Y축·줌 하한 `min: 0`, 선형 시간축 확률지 비례 여백, 영하 온도 가속 곡선 범위, KaTeX 역산 수식 및 `X_j = 1000/T_K` 스케일 명시.
- `index.html`의 `css/main.css?v=` 및 `js/ui/main.js?v=` 캐시 버스팅 최신 여부.
- 리포트는 모든 항목에 `파일:라인`, `축 / 심각도(P0~P3)`, `재현 경로`, `기대 vs 실제`, `수정안`을 기재하고, 정적 QA 한계 항목을 별도 표로 안내합니다.

## Phase 4. 수정 후 회귀 잠금
수정된 결함은 반드시 [verify_insights_and_ui.mjs](../../../tests/verify_insights_and_ui.mjs) (또는 엔진 결함 시 `verify_all.py`/`verify_adversarial.mjs`)에 영구 검증 케이스를 추가하고 Phase 1 전체를 재실행해 `0 FAILED`를 확인합니다.
