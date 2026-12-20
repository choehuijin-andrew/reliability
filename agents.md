# REA v2.0 (Reliability Engineering Analytics) — 프로젝트 헌법 (`agents.md`)

> **이 문서는 프로젝트의 최상위 기준 문서입니다.**
> 모든 AI 에이전트와 개발자는 코드 작성, 수정, 검증 전에 반드시 이 문서를 준수해야 합니다.

---

## 1. 프로젝트 정체성 및 배포 아키텍처

- **이름:** REA v2.0 (Reliability Engineering Analytics)
- **목적:** 제조업 신뢰성·품질 엔지니어 및 입문자가 정확한 수식 기반의 신뢰성 분석과 의사결정을 수행할 수 있는 무서버 정적 웹 애플리케이션
- **배포 환경:** **GitHub Pages (100% 정적 파일 호스팅, 백엔드 서버 없음)**
- **핵심 철학:** 정확한 계산(SciPy / ReliaSoft 교차검증) → 쉬운 한 줄 결론 & Implication → 시각화 → 필요시 수식(KaTeX)

---

## 2. 기술 스택 및 계층 구조 (Pure ES Modules)

- **런타임:** 빌드 도구 없는 표준 ES Modules (`<script type="module" src="js/ui/main.js">`)
- **스타일:** Vanilla CSS (CSS Variables, White / Black 테마, 반응형)
- **수학/통계 코어:** 외부 `jStat` 의존성 완전 제거 → 자체 고정밀 `js/core/special-math.js`
- **차트/그리드/수식/파일:** Chart.js 4, Handsontable CE, KaTeX, SheetJS (CDN)
- **자동 검증 환경 (개발 전용):** Node.js v24 + Python (`py`, `scipy`, `numpy`, `reliability`)

```text
Reliability Engineering Analytics/
├── index.html                  # 단일 진입 HTML (6개 탭)
├── css/main.css                # 테마 토큰 + 반응형 + Insight Card / Guide 스타일
├── package.json                # Node.js ES Module 테스트용 최소 설정
├── run_app.bat                 # 로컬 정적 서버 실행 (py -m http.server 8000)
├── agents.md                   # 이 문서
├── js/
│   ├── core/                   # [계층 1-A] 순수 수학·통계 코어 (DOM 의존 0%)
│   │   ├── constants.js
│   │   ├── special-math.js     # 정규/χ²/이항/포아송/감마/t 고정밀 함수
│   │   ├── optimizer.js        # 중앙차분 Hessian, BFGS, Nelder-Mead, Brent, Cholesky
│   │   ├── distributions.js    # Weibull/Lognormal/Normal/Exp/Mixture (4종 중단 지원)
│   │   ├── inference.js        # KM(동점), Median Ranks, Modified AD, Fisher/LR CI, Contour
│   │   └── parser.js           # 구분자 자동 감지 텍스트 파서 & 품질 진단
│   ├── engines/                # [계층 1-B] 5대 신뢰성 공학 엔진
│   │   ├── sample-planning.js  # Success Run, Binomial, LTPD, Weibull Bx, LTFR, ISO 2859-1
│   │   ├── acceleration.js     # 7개 가속 모델 + 실제 수치 문헌 검증기
│   │   ├── alt-analysis.js     # 스트레스 표준화 동시 MLE (Weibull/Lognormal, GLL)
│   │   ├── life-analysis.js    # 수명 분석 통합 파이프라인 & customCalculate
│   │   ├── warranty.js         # 무손실 구간중단 Nevada MLE, CI/PI, 연령보정 계절성
│   │   └── degradation.js      # 일반 열화(전 모델 방향성) & ADT(개별 AF 외삽)
│   ├── insights/               # [계층 2] 동적 해설·Implication·용어 가이드
│   │   ├── advisor.js          # 초보자 상황별 6대 도구 추천 & 12개 용어 사전
│   │   ├── explainer.js        # 결과 기반 3단 인사이트 생성기
│   │   └── report-text.js      # 보고서/이메일 복사용 구조화 요약문
│   └── ui/                     # [계층 3] ES Module UI 계층 (alert / inline onclick 금지)
│       ├── main.js             # 라우터, 테마, 글로벌 수명 단위(시간/일/월/사이클/km)
│       ├── components.js       # 3단 인사이트 카드, 툴팁, KaTeX, 인라인 검증, 모달
│       ├── charts.js           # Chart.js 래퍼 (테마 연동, 줌/팬, CI/PI 밴드)
│       └── views/              # guide, planning, acceleration, analysis, warranty, degradation
└── tests/                      # [개발용] 자동 교차검증 스위트
    ├── run_js_engines.mjs
    ├── verify_all.py           # py tests/verify_all.py (138개 수학 검증)
    └── verify_insights_and_ui.mjs # node tests/verify_insights_and_ui.mjs (해설 + 정적 무결성)
```

---

## 3. 자동 검증 명령어 (필수 품질 게이트)

수식·엔진·UI 변경 후 반드시 아래 두 명령어를 실행해 모두 PASS해야 합니다.

```powershell
# Python은 반드시 'py' 사용 ('python' 금지)
py tests/verify_all.py
node tests/verify_insights_and_ui.mjs
node tests/verify_adversarial.mjs
```

---

## 4. 구현된 기능 목록 및 검증 상태 (v2.0)

| 영역 | 주요 기능 | 상태 |
|---|---|---|
| **시작 가이드** | 상황별 6대 도구 추천 카드, 12개 핵심 용어 사전 | ✅ 완료 |
| **시료수 계획** | Success Run, Exact Binomial, LTPD(+역산), Weibull Bx(Type-I 정밀/Type-II χ²), LTFR(4개 단위), ISO 2859-1 표 I/II-A/II-B(코드 S 포함)/II-C(833셀 전수 검증) | ✅ 검증 완료 |
| **가속 수명 시험** | 7개 가속 모델 + 실제 수치 문헌 검증(6개) + 실시간 시료수 슬라이더 + ALT 동시 MLE(스트레스 표준화, Weibull/Lognormal, 단독 IPL·다차원 GLL) | ✅ 검증 완료 |
| **신뢰성 분석** | 5개 분포 MLE, 4종 관측중단, Modified AD, Median Ranks 확률지, Fisher Wald vs Profile LR CI, 전 2모수 Contour Plot, 구간중단 일관 `customCalculate` | ✅ 검증 완료 |
| **Warranty 분석** | 10만 대 이상 무손실 빈도 가중 `[age-1, age]` 구간 MLE, Cholesky Monte Carlo CI/PI, 연령보정 계절성(`O/E`), 배치 이상치 히트맵, 보증기간 민감도 | ✅ 검증 완료 |
| **열화 / ADT** | 7개 경로 모델(도함수 기반 단조성 판정: Lloyd-Lipow/Gompertz 정상), ADT 개별 시료 Arrhenius OLS + Student-t Ea CI + 개별 물리 AF 외삽 | ✅ 검증 완료 |
| **해설 & UX** | 모든 분석 결과 3단 동적 Insight Card(결론/Implication/주의 신호등), 보고서 요약 복사, 글로벌 단위 전환, 인라인 오류 안내 | ✅ 완료 |

---

## 5. 절대 규칙

1. **모든 답변·경과·문서·UI 문구는 한글로 작성한다.**
2. **Python 실행은 `py`만 사용한다.** (`python` 금지)
3. **브라우저 자동화(Playwright / DOM 테스트) 도구를 실행하지 않는다.** UI 검증이 필요할 때는 사용자의 캡처/콘솔 로그를 분석한다.
4. `js/ui/` 내부에 `alert()` 및 인라인 `onclick=` 핸들러를 사용하지 않는다.
5. `jStat` 등 외부 수치 라이브러리에 재의존하지 않는다.
6. 모든 신뢰성 수식은 참고 문헌 출처를 주석으로 남기고 `tests/verify_all.py`에 검증 케이스를 유지한다.

---

## 6. 변경 이력

| 날짜 | 버전 | 내용 |
|---|---|---|
| 2026-03-28 | v1.0 | 초기 헌법 작성 |
| 2026-12-20 | v2.0 | 순수 정적 ES Module 전면 재설계, 치명적 수식 오류 전량 수정, SciPy/ReliaSoft 138개 교차검증 및 동적 해설/가이드 엔진 통합 |
