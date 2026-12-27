/**
 * advisor.js — 신뢰성 공학 분석 모듈 안내 및 핵심 용어 사전
 */

export const SCENARIOS = [
  {
    id: 'sample_size',
    icon: 'planning',
    title: '신제품 보증·로트 검사에 필요한 최소 시료수 산정',
    desc: '목표 신뢰도·불량률 상한·수명을 통계적으로 보증하기 위한 최소 시료수(n)와 허용 고장수(c)를 계산합니다.',
    tab: 'planning',
    subTab: 'success_run',
    badge: '시료수 계획',
    quickLinks: [
      { label: '무고장 보증 (R, C)', subTab: 'success_run' },
      { label: '불량률 상한 (LTPD)', subTab: 'ltpd' },
      { label: '목표 Bx 수명 보증', subTab: 'weibull_bx' },
      { label: '고장률 / FIT 보증', subTab: 'ltfr' },
      { label: '로트 검사 (ISO AQL)', subTab: 'aql' },
    ],
  },
  {
    id: 'acceleration',
    icon: 'acceleration',
    title: '가속 시험 설계(AF) 및 가속 데이터 수명 추정 (ALT)',
    desc: 'Arrhenius·Peck 등 물리 모델로 가속 시험을 설계하고, 가속 고장 데이터를 동시 MLE(GLL)로 분석해 사용 조건 B10 수명을 추정합니다.',
    tab: 'acceleration',
    subTab: 'design',
    badge: '가속 시험 · ALT',
    quickLinks: [
      { label: 'Arrhenius (온도)', subTab: 'design', model: 'arrhenius' },
      { label: 'Peck (온도+습도)', subTab: 'design', model: 'peck' },
      { label: 'Coffin-Manson (열사이클)', subTab: 'design', model: 'coffin_manson' },
      { label: '전압/하중 (IPL)', subTab: 'design', model: 'inverse_power' },
      { label: 'ALT 데이터 분석 (MLE)', subTab: 'analysis' },
    ],
  },
  {
    id: 'life_data',
    icon: 'analysis',
    title: '수명·고장 데이터 분포 적합 및 고장 유형 진단',
    desc: 'Weibull 등 후보 분포의 적합도(AICc·BIC·수정 AD)를 비교하고, 확률지·신뢰구간·그룹 비교를 수행합니다.',
    tab: 'analysis',
    subTab: 'input',
    badge: '신뢰성 수명 분석',
    quickLinks: [
      { label: '고장·중단 데이터 입력', subTab: 'input' },
      { label: '번인(Burn-in) 최적화', subTab: 'burnin' },
    ],
  },
  {
    id: 'warranty',
    icon: 'warranty',
    title: '출하량·월별 반품 데이터 기반 보증(Warranty) 비용 예측',
    desc: 'Nevada 차트를 구간 관측중단 MLE로 분석해 월별 고장·예산 구간(CI/PI), 계절성, 이상 배치를 진단합니다.',
    tab: 'warranty',
    subTab: 'input',
    badge: 'Warranty 분석',
    quickLinks: [
      { label: 'Nevada 분석 시작', subTab: 'input' },
    ],
  },
  {
    id: 'degradation',
    icon: 'degradation',
    title: '성능 열화 측정값 기반 임계 수명 예측 (열화 / ADT)',
    desc: '저항·출력·마모량 등의 시간 추세를 회귀해 임계값 도달 수명과 가속 열화 외삽 분포를 추정합니다.',
    tab: 'degradation',
    subTab: 'general',
    badge: '열화 / ADT 분석',
    quickLinks: [
      { label: '일반 열화 분석', subTab: 'general' },
      { label: '가속 열화 (ADT)', subTab: 'adt' },
      { label: '파괴 열화 (Destructive)', subTab: 'destructive' },
    ],
  },
  {
    id: 'system_rbd',
    icon: 'system',
    title: '시스템 블록도(RBD) 신뢰도·목표 배분 및 성장 분석',
    desc: '직렬·병렬·k-out-of-n 시스템의 R(t)·B10·병목(Birnbaum 중요도)을 계산하고 부품 목표 수명을 배분합니다.',
    tab: 'system',
    subTab: 'rbd',
    badge: '시스템 · 성장',
    quickLinks: [
      { label: '시스템 RBD · 목표 배분', subTab: 'rbd' },
      { label: '신뢰성 성장 (Crow-AMSAA)', subTab: 'growth' },
    ],
  },
];

export const GLOSSARY = [
  {
    term: 'B10 수명 (Bx Life)',
    short: '전체 제품 중 10%가 고장나는 시점(90% 생존 시점)',
    analogy: '모집단 100대 중 누적 10번째 고장이 발생하는 시점에 해당합니다.',
    practicalTip: '보증기간과 수명 사양은 평균(MTTF)이 아니라 B1~B10 같은 하위 분위수 기준으로 설정합니다.',
  },
  {
    term: 'MTTF vs 중앙수명',
    short: 'MTTF는 기대 평균 수명, 중앙수명(B50)은 누적 50% 고장 시점',
    analogy: '분포가 한쪽으로 치우친 경우 소수의 장수명 시료가 평균을 끌어올려 MTTF 시점에 이미 50~63%가 고장난 상태가 됩니다.',
    practicalTip: '비대칭 수명 분포(Weibull·Lognormal)에서는 보증 설계에 MTTF를 단독 기준으로 사용하지 않습니다.',
  },
  {
    term: '형상모수 (β)',
    short: 'Weibull 분포에서 시간에 따른 고장률 변화 패턴을 규정하는 모수',
    analogy: '욕조 곡선(Bathtub Curve) 상의 초기·우발·마모 구간을 구분하는 지표입니다.',
    practicalTip: 'β < 1: 초기 결함(선별/공정개선), β ≈ 1: 우발 고장(스트레스 관리), β > 1: 마모 고장(예방교체/내구 설계).',
  },
  {
    term: '척도모수 (η, 에타)',
    short: 'Weibull 분포의 특성 수명 — 누적 63.2% 고장 시점',
    analogy: '제품군의 전반적인 수명 규모(스케일)를 결정하는 기준 값입니다.',
    practicalTip: 'β가 동일할 때 η가 2배 증가하면 B10 등 모든 Bx 분위수 수명도 정확히 2배 증가합니다.',
  },
  {
    term: '관측중단 (Censoring)',
    short: '시험·추적 종료 시점까지 고장이 발생하지 않은 생존 관측치',
    analogy: '특정 시점까지 정상 동작했다는 사실 자체도 모수 추정에 필수적인 통계 정보입니다.',
    practicalTip: '중단 데이터를 제외하고 고장 데이터만 적합하면 수명이 실제보다 과소 추정됩니다.',
  },
  {
    term: '신뢰수준 (Confidence Level, C)',
    short: '추정 구간 또는 보증 주장이 참값을 포함할 통계적 확신 수준',
    analogy: '동일한 표본 추출을 반복했을 때 지정 비율(예: 90%, 95%) 이상 참값을 포함하는 구간 기준입니다.',
    practicalTip: '신뢰수준을 상향하면 보증 안전도는 높아지지만 필요 시료수나 시험시간이 크게 증가합니다.',
  },
  {
    term: '가속계수 (AF)',
    short: '가속 시험 조건과 사용 조건 사이의 수명 비율(시간 단축 배수)',
    analogy: 'AF = 20이면 가속 조건 1시간이 사용 조건 20시간에 등가임을 의미합니다.',
    practicalTip: '과도한 AF(예: 100배 초과)는 현장과 다른 고장 메커니즘을 유발할 수 있으므로 물리 한계를 검토합니다.',
  },
  {
    term: '활성화 에너지 (Ea)',
    short: '온도 변화에 대한 고장 반응 속도의 민감도를 나타내는 물리 상수(eV)',
    analogy: 'Ea가 클수록 온도 상승에 따른 열화 속도 증가폭이 더 가파릅니다.',
    practicalTip: '반도체 마모 0.7 eV, 습기 부식 0.9 eV가 대표적이며 가능하면 실측 ALT 데이터로 추정합니다.',
  },
  {
    term: 'AQL vs LTPD',
    short: 'AQL은 양호 로트 합격 보호(생산자 위험), LTPD는 불량 로트 차단(소비자 위험)',
    analogy: 'AQL은 공정 평균 불량률의 합격 기준선이고, LTPD는 유출을 차단해야 하는 최대 허용 불량률 상한입니다.',
    practicalTip: '신뢰성 보증 시험에는 소비자 위험을 직접 통제하는 LTPD·Success Run 기준을 적용합니다.',
  },
  {
    term: '신뢰구간(CI) vs 예측구간(PI)',
    short: 'CI는 기대 평균의 모수 불확실성, PI는 미래 무작위 고장 변동까지 포함한 구간',
    analogy: '기대 고장수의 추정 범위가 CI이며, 실제 관측 가능한 고장 건수의 변동 범위가 PI입니다.',
    practicalTip: '보증 충당금과 예비품 상한 검토는 CI가 아닌 더 넓은 PI 상한을 기준으로 수행합니다.',
  },
  {
    term: 'AICc & 수정 AD',
    short: '후보 수명 분포의 적합도와 모델 복잡도를 함께 비교하는 지표(작을수록 우수)',
    analogy: '데이터 설명력과 과적합 억제를 동시에 평가하는 정보량 기준입니다.',
    practicalTip: '1위와 2위 AICc 차이가 2 미만이면 통계적 우열이 크지 않으므로 고장 메커니즘에 따라 선택합니다.',
  },
  {
    term: 'Profile LR CI',
    short: '우도비(Likelihood Ratio) 통계량 기반으로 산출한 정밀 신뢰구간',
    analogy: '대칭 정규 근사(Wald)와 달리 비대칭 우도 곡면의 형태를 그대로 반영합니다.',
    practicalTip: '고장 건수가 15건 이하인 소표본 분석에서는 Wald보다 Profile LR 신뢰구간을 우선 적용합니다.',
  },
  {
    term: '번인 (Burn-in) 스크리닝',
    short: '출하 전 제품에 열·전압 부하를 인가해 초기 결함품을 사전에 걸러내는 공정',
    analogy: '욕조 곡선 앞단의 초기 고장(β < 1)만 선택적으로 제거해 필드 보증 불량률을 낮춥니다.',
    practicalTip: '마모 고장형(β ≥ 1)에 번인을 적용하면 수명만 소모하는 역효과가 나므로 반드시 수명 분석 후 적용합니다.',
  },
  {
    term: '파괴 열화 (Destructive Degradation)',
    short: '전단강도·인장력처럼 시료당 1회만 측정 가능한 파괴 시험의 단면 열화 분석',
    analogy: '동일 시료를 반복 추적할 수 없을 때 시점·스트레스별 분포 N(μ(t,S), σ²)에 직접 MLE를 적합합니다.',
    practicalTip: '2단계 ADT와 달리 가속 파라미터(Ea, n)와 잔차 σ 불확실성이 최종 F(t) 신뢰구간에 직접 반영됩니다.',
  },
  {
    term: 'RBD & Birnbaum 중요도',
    short: '직렬·병렬·k-out-of-n 신뢰성 블록도 및 각 부품이 시스템 신뢰도에 미치는 민감도',
    analogy: 'Birnbaum 중요도(I_B)는 부품 1% 개선 시 시스템 개선폭이고, Criticality(I_CR)는 실제 고장 기여 비중입니다.',
    practicalTip: 'I_CR이 가장 높은 병목 블록부터 설계 개선 또는 이중화(병렬/k-of-n)를 적용하면 효율이 극대화됩니다.',
  },
  {
    term: 'Crow-AMSAA (신뢰성 성장)',
    short: '개발 시험 중 고장 수정·개선이 누적될 때 MTBF가 향상되는 속도를 정량화하는 NHPP 모형',
    analogy: '형상모수 β < 1이면 고장 간격이 점점 길어지는 성장 상태이며, 성장률은 α = 1 - β입니다.',
    practicalTip: 'β ≥ 1이면 단순 시험 연장으로 목표 MTBF에 도달할 수 없으므로 근본 원인 개선(FRACAS)이 우선입니다.',
  },
];
