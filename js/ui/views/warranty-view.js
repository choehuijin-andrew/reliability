/**
 * warranty-view.js — 필드 Warranty 분석 탭 (JMP Reliability Forecast 기준)
 * - JMP 표준 Nevada 인덱싱(익월 = 1개월 [0,1]) 기본 및 단순 기준 전환
 * - Multinomial 정밀 시뮬레이션(기본) / Poisson 근사 전환
 * - Prediction Interval / Plug-in Interval / Expected CI 및 Random Seed
 */

import {
  preprocessNevada,
  fitDistributions,
  forecastWithCI,
  analyzeSeasonality,
  generateBatchHeatmap,
  analyzeWarrantySensitivity,
  formatCohortLabel,
  formatCalendarColLabel,
} from '../../engines/warranty.js';
import { parseRawTabularLines, parseNumericCell, buildNevadaFromDates, normalizeNevadaPasteRows } from '../../core/parser.js?v=404';
import { explainWarranty } from '../../insights/explainer.js?v=405';
import {
  escHtml,
  fmtNum,
  fmtInt,
  labelWithHelp,
  termHelp,
  renderBetaBadge,
  downloadCSV,
  renderMetricStrip,
  renderInsightCard,
  renderAuditMeta,
  renderConfidenceBar,
  bindConfidenceBar,
  getGridRowHeight,
  initSegmentTabs,
  formulaStep,
  renderInlineError,
  clearInlineError,
  bindCommonInteractions,
  bindStaleResultGuard,
  openPasteModal,
  showToast,
  notifyDraftDirty,
  scrollToResultOnMobile,
  syncTableScrollHints,
} from '../components.js?v=407';
import { Charts } from '../charts.js?v=407';

let _hot = null;

function makeSampleNevada() {
  // JMP 표준 Nevada (col 1 = 출하 당월, col 2 = 익월 age 1, ...)
  return [
    [10000, '', 8, 12, 18, 25, 31, 38, 44],
    [12000, '', '', 10, 15, 21, 29, 36, 45],
    [11000, '', '', '', 9, 14, 20, 28, 35],
    [13000, '', '', '', '', 11, 17, 25, 33],
    [15000, '', '', '', '', '', 14, 22, 31],
    [14000, '', '', '', '', '', '', 12, 19],
    [16000, '', '', '', '', '', '', '', 15],
  ];
}

function makeBigSampleNevada() {
  return [
    [20000, 0, 1, 2, 3, 4, 5],
    [20000, '', 0, 1, 2, 3, 4],
    [20000, '', '', 0, 1, 2, 3],
    [20000, '', '', '', 0, 1, 2],
    [20000, '', '', '', '', 0, 1],
  ];
}

function makeSeasonalSampleNevada() {
  // 15개 출하 코호트 × 15개월 (2024-01 시작, 여름철 7~8월 반품 상승 계절성 반영)
  const n = 15;
  const cols = 16;
  const mat = [];
  const seasonMult = [0.85, 0.85, 0.9, 0.95, 1.05, 1.25, 1.65, 1.75, 1.2, 0.95, 0.85, 0.8];
  for (let i = 0; i < n; i++) {
    const row = Array(cols).fill('');
    row[0] = 10000 + (i % 3) * 1000;
    for (let j = i + 2; j < cols; j++) {
      const age = j - (i + 1);
      const calM = (j - 1) % 12;
      const baseRate = 0.0007 * Math.pow(age, 0.45);
      row[j] = Math.max(1, Math.round(row[0] * baseRate * seasonMult[calM]));
    }
    mat.push(row);
  }
  return mat;
}

const localState = {
  step: 'input',
  ageMode: 'jmp_next_month',
  salesLagMonths: 0,
  confidence: 95,
  warrantyMonths: 24,
  forecastMonths: 12,
  unitCost: 50000,
  futureMonthly: 12000,
  chartMode: 'failures',
  intervalType: 'prediction',
  usePoissonApprox: false,
  applySeasonality: false,
  cdfAutoZoom: true,
  fcAutoZoom: false,
  nSims: 2000,
  futureSameMonth: false,
  startYearMonth: '',
  seed: '',
  isSampleData: true,
  isDirty: false,
  fcPane: 'trend',
  matrix: makeSampleNevada(),
  preprocessed: null,
  sales: [],
  returnsMatrix: [],
  fits: [],
  selectedFit: null,
  forecastRes: null,
  seasonality: null,
  heatmap: null,
};

function flushGrid() {
  if (_hot) {
    try {
      localState.matrix = _hot.getData().map(r => r.slice());
    } catch {
      // 그리드 정리 중 오류 무시
    }
  }
}

export function getSessionSnapshot() {
  flushGrid();
  return {
    step: localState.step,
    ageMode: localState.ageMode,
    salesLagMonths: localState.salesLagMonths,
    confidence: localState.confidence,
    warrantyMonths: localState.warrantyMonths,
    forecastMonths: localState.forecastMonths,
    unitCost: localState.unitCost,
    futureMonthly: localState.futureMonthly,
    chartMode: localState.chartMode,
    fcPane: localState.fcPane,
    intervalType: localState.intervalType,
    usePoissonApprox: localState.usePoissonApprox,
    applySeasonality: localState.applySeasonality,
    nSims: localState.nSims,
    futureSameMonth: localState.futureSameMonth,
    startYearMonth: localState.startYearMonth,
    seed: localState.seed,
    isSampleData: localState.isSampleData,
    matrix: (localState.matrix || []).map(r => r.slice()),
  };
}

export function restoreSessionSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  const { matrix, isDirty, sales, returnsMatrix, ...rest } = snap;
  Object.assign(localState, rest);
  if (Array.isArray(matrix) && matrix.length > 0) {
    const clean = matrix.filter(Array.isArray).map(r => r.slice());
    if (clean.length > 0) localState.matrix = clean;
  }
  const conf = Number(localState.confidence);
  localState.confidence = Number.isFinite(conf) && conf >= 50 && conf <= 99.9 ? conf : 95;
  const lag = Number(localState.salesLagMonths);
  localState.salesLagMonths = Number.isFinite(lag) ? Math.max(0, Math.min(24, Math.round(lag))) : 0;
  if (!['trend', 'monthly', 'season', 'heatmap'].includes(localState.fcPane)) {
    localState.fcPane = 'trend';
  }
  localState.isDirty = false;
  localState.sales = [];
  localState.returnsMatrix = [];
  localState.preprocessed = null;
  localState.fits = [];
  localState.selectedFit = null;
  localState.forecastRes = null;
  localState.seasonality = null;
  localState.heatmap = null;
}

export function mountWarrantyView(container, ctx, subTab = null) {
  if (!localState.preprocessed) {
    localState.step = 'input';
    if (subTab && subTab !== 'input' && ctx.syncSubTab) ctx.syncSubTab('warranty', 'input');
  } else if (['input', 'fitted', 'forecast'].includes(subTab)) {
    localState.step = subTab;
  }
  renderShell(container, ctx);
}

export function unmountWarrantyView() {
  flushGrid();
  if (_hot) { _hot.destroy(); _hot = null; }
  Charts.destroyAll();
}

function renderShell(container, ctx) {
  flushGrid();
  if (_hot) { _hot.destroy(); _hot = null; }
  Charts.destroyAll();

  container.innerHTML = `
    <div class="sub-tabs">
      <button type="button" class="sub-tab-btn${localState.step === 'input' ? ' active' : ''}" data-step="input">1. Nevada 데이터 입력</button>
      <button type="button" class="sub-tab-btn${localState.step === 'fitted' ? ' active' : ''}" data-step="fitted">2. 분포 적합 (무손실 구간 MLE)</button>
      <button type="button" class="sub-tab-btn${localState.step === 'forecast' ? ' active' : ''}" data-step="forecast">3. JMP 예측 시뮬레이션 &amp; 심화 분석</button>
    </div>
    <div id="war-body"></div>
  `;

  container.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      flushGrid();
      localState.step = btn.dataset.step;
      if (ctx.syncSubTab) ctx.syncSubTab('warranty', localState.step);
      renderShell(container, ctx);
    });
  });

  const body = container.querySelector('#war-body');
  if (localState.step === 'input') renderInputStep(body, container, ctx);
  else if (localState.step === 'fitted') renderFittedStep(body, container, ctx);
  else renderForecastStep(body, container, ctx);
}

function refitCurrentMatrix() {
  const raw = localState.matrix || [];
  const sales = [];
  const returnsMatrix = [];
  let lastActiveIdx = -1;
  for (let i = 0; i < raw.length; i++) {
    const sVal = parseNumericCell(raw[i][0]);
    const hasReturn = raw[i].slice(1).some(v => {
      const n = parseNumericCell(v);
      return Number.isFinite(n) && n > 0;
    });
    if ((Number.isFinite(sVal) && sVal > 0) || hasReturn) lastActiveIdx = i;
  }
  for (let i = 0; i <= lastActiveIdx; i++) {
    const rawSale = parseNumericCell(raw[i][0]);
    const sVal = Number.isFinite(rawSale) && rawSale > 0 ? rawSale : 0;
    sales.push(sVal);
    returnsMatrix.push(raw[i].map((v, colIdx) => {
      if (colIdx === 0) return sVal;
      if (colIdx - 1 < i) return null;
      if (v === '' || v === null || v === undefined) return null;
      const n = parseNumericCell(v);
      return Number.isFinite(n) && n >= 0 ? n : null;
    }));
  }
  const prep = preprocessNevada(sales, returnsMatrix, localState.warrantyMonths, { ageMode: localState.ageMode, salesLagMonths: localState.salesLagMonths });
  const fits = fitDistributions(prep, localState.confidence / 100);
  localState.sales = sales;
  localState.returnsMatrix = returnsMatrix;
  localState.preprocessed = prep;
  localState.fits = fits;
  localState.selectedFit = fits[0];
  localState.seasonality = analyzeSeasonality(sales, returnsMatrix, fits[0], { ageMode: localState.ageMode, startYearMonth: localState.startYearMonth || null, salesLagMonths: localState.salesLagMonths, warrantyMonths: localState.warrantyMonths });
  localState.heatmap = generateBatchHeatmap(sales, returnsMatrix, { ageMode: localState.ageMode, startYearMonth: localState.startYearMonth || null, salesLagMonths: localState.salesLagMonths });
  localState.isDirty = false;
}

function renderInputStep(body, shellContainer, ctx) {
  const ageTxt = localState.ageMode === 'jmp_next_month' ? 'JMP 표준' : '단순 기준';
  body.innerHTML = `
    <div class="glass-card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.65rem">
        <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
          <h3 class="section-title" style="margin:0">Nevada 차트 (1열: 출하량, 2열~: 월별 반품량)</h3>
          <span class="sample-state-badge" id="war-sample-badge" style="display:${localState.isSampleData ? 'inline-flex' : 'none'}">예제 샘플 적용 중</span>
        </div>
        <div class="toolbar-compact" style="margin-top:0">
          <button type="button" id="war-paste-top" class="btn btn-secondary btn-xs">엑셀 붙여넣기</button>
          <button type="button" id="war-clear-sheet" class="btn btn-secondary btn-xs">시트 비우기</button>
          <details class="compact-menu">
            <summary class="btn btn-secondary btn-xs">샘플 ▾</summary>
            <div class="menu-popover">
              <button type="button" id="war-sample" class="menu-item">기본 샘플 (7개월)</button>
              <button type="button" id="war-sample-seasonal" class="menu-item">계절성 샘플 (15개월)</button>
              <button type="button" id="war-sample-big" class="menu-item">10만 대 샘플 (극저고장률)</button>
            </div>
          </details>
          <details class="compact-menu">
            <summary class="btn btn-secondary btn-xs">가져오기 ▾</summary>
            <div class="menu-popover">
              <button type="button" id="war-paste" class="menu-item">클립보드 붙여넣기</button>
              <button type="button" id="war-date-modal" class="menu-item">날짜 로그로 Nevada 생성</button>
              <label class="menu-item">Excel / CSV 파일<input type="file" id="war-file" accept=".xlsx,.xls,.csv" style="display:none"></label>
              <button type="button" id="war-csv-tpl" class="menu-item">샘플 양식(CSV) 다운로드</button>
            </div>
          </details>
          <div class="btn-group-inline">
            <button type="button" id="war-add-row" class="btn btn-secondary btn-xs">행 +</button>
            <button type="button" id="war-del-row" class="btn btn-secondary btn-xs">행 −</button>
            <button type="button" id="war-add-col" class="btn btn-secondary btn-xs">열 +</button>
            <button type="button" id="war-del-col" class="btn btn-secondary btn-xs">열 −</button>
          </div>
        </div>
      </div>

      <div id="war-step1-res" class="grid-3" style="align-items:end;margin-bottom:0.5rem">
        <div>${labelWithHelp('보증 기간 (개월)', '비워두면 전체 기간 기준 분석', 'war-wm')}<input type="number" id="war-wm" value="${localState.warrantyMonths ?? ''}" min="1" step="1" placeholder="제한 없음"></div>
        <div>${labelWithHelp('시작 연월 (선택)', '예: 2024-01. 입력 시 달력 계절성·표 헤더에 실제 연월이 표시됩니다.', 'war-ym')}<input type="month" id="war-ym" value="${escHtml(localState.startYearMonth || '')}"></div>
        <div><button type="button" id="war-run" class="btn btn-primary" style="width:100%">무손실 분포 적합 →</button></div>
      </div>

      <details class="adv-panel" style="margin-bottom:0.75rem">
        <summary>전처리 옵션 (<span id="war-adv-sum">${ageTxt}${localState.salesLagMonths > 0 ? ` · Lag ${localState.salesLagMonths}개월` : ''} · 신뢰수준 ${localState.confidence}%</span>)</summary>
        <div class="adv-panel-body">
          <div class="grid-3">
            <div>
              ${labelWithHelp('Nevada 경과월 기준', 'JMP Reliability Forecast 기본은 출하 익월을 1개월([0,1])로 계산합니다.', 'war-agemode')}
              <select id="war-agemode">
                <option value="jmp_next_month"${localState.ageMode === 'jmp_next_month' ? ' selected' : ''}>JMP 표준 (익월=1개월)</option>
                <option value="same_month_age1"${localState.ageMode === 'same_month_age1' ? ' selected' : ''}>단순 기준 (출하 당월=0개월)</option>
              </select>
            </div>
            <div>${labelWithHelp('출하~실사용 지연 (Lag)', '출하 후 고객 설치/판매까지 걸리는 평균 개월 수 (0 = 즉시 사용)', 'war-lag')}<div class="input-with-unit"><input type="number" inputmode="numeric" id="war-lag" value="${localState.salesLagMonths ?? 0}" min="0" max="24" step="1"><span class="input-unit">개월</span></div></div>
            <div>${labelWithHelp('신뢰수준 (JMP 기본 95%)', '예측 구간 수준', 'war-conf')}<div class="input-with-unit"><input type="number" id="war-conf" value="${localState.confidence}" min="50" max="99.9" step="1"><span class="input-unit">%</span></div></div>
          </div>
        </div>
      </details>

      <div id="war-hot" style="max-width:100%;overflow:hidden"></div>
      <p class="muted-text" style="font-size:0.74rem;margin:0.35rem 0 0">※ 회색 셀: 출하 이전 시점(입력 불가) · 출하 당월 대각선 셀: 초기 반품(DOA) 입력 가능</p>
      <div id="war-err" style="display:none;margin-top:0.75rem"></div>
    </div>
  `;

  const initGrid = (mat) => {
    if (_hot) { _hot.destroy(); _hot = null; }
    const el = body.querySelector('#war-hot');
    const maxCols = Math.max(...mat.map(r => r.length), 6);
    const norm = mat.map(r => [...r, ...Array(Math.max(0, maxCols - r.length)).fill('')]);
    const ym = localState.startYearMonth || null;
    const colHeaders = ['출하량', ...Array.from({ length: maxCols - 1 }, (_, i) => formatCalendarColLabel(i + 1, ym))];
    if (typeof window.Handsontable !== 'undefined') {
      const isMobileW = typeof window !== 'undefined' && window.innerWidth <= 768;
      _hot = new window.Handsontable(el, {
        data: norm,
        colHeaders,
        rowHeaders: (idx) => formatCohortLabel(idx, ym),
        rowHeaderWidth: isMobileW ? 56 : 82,
        fixedColumnsStart: isMobileW ? 0 : 1,
        rowHeights: getGridRowHeight(),
        height: 300,
        width: '100%',
        stretchH: 'all',
        licenseKey: 'non-commercial-and-evaluation',
        type: 'numeric',
        cells(row, col) {
          // 출하 이전 월(col <= row)만 잠그고, jmp_next_month의 당월 대각셀(col === row + 1)은 DOA 입력 허용
          if (col >= 1 && col <= row) {
            return { readOnly: true, className: 'nevada-disabled-cell' };
          }
          return {};
        },
        afterChange(changes, source) {
          if (source === 'loadData' || !changes) return;
          setSampleBadge(false);
          if (localState.fits && localState.fits.length > 0) localState.isDirty = true;
          notifyDraftDirty();
        },
        afterCreateRow() {
          if (!_hot) return;
          localState.matrix = _hot.getData().map(r => r.slice());
          setSampleBadge(false);
          if (localState.fits && localState.fits.length > 0) localState.isDirty = true;
          notifyDraftDirty();
        },
        afterRemoveRow() {
          if (!_hot) return;
          localState.matrix = _hot.getData().map(r => r.slice());
          setSampleBadge(false);
          if (localState.fits && localState.fits.length > 0) localState.isDirty = true;
          notifyDraftDirty();
        },
      });
      syncTableScrollHints(body);
    }
  };
  const setSampleBadge = (flag) => {
    localState.isSampleData = Boolean(flag);
    const b = body.querySelector('#war-sample-badge');
    if (b) b.style.display = localState.isSampleData ? 'inline-flex' : 'none';
  };
  const markDirtyIfFitted = () => {
    if (localState.fits && localState.fits.length > 0) localState.isDirty = true;
  };
  initGrid(localState.matrix);

  body.querySelector('#war-paste-top')?.addEventListener('click', () => {
    body.querySelector('#war-paste')?.click();
  });
  body.querySelector('#war-clear-sheet')?.addEventListener('click', () => {
    localState.matrix = Array.from({ length: 5 }, () => Array(6).fill(''));
    setSampleBadge(false);
    markDirtyIfFitted();
    initGrid(localState.matrix);
    notifyDraftDirty();
    showToast('Nevada 시트를 비웠습니다. 데이터를 직접 입력하거나 붙여넣으세요.');
  });
  body.querySelector('#war-sample').addEventListener('click', () => { localState.matrix = makeSampleNevada(); setSampleBadge(true); markDirtyIfFitted(); initGrid(localState.matrix); notifyDraftDirty(); });
  body.querySelector('#war-csv-tpl').addEventListener('click', () => {
    const sample = makeSampleNevada();
    const cols = ['출하량', ...Array.from({ length: sample[0].length - 1 }, (_, i) => `M${i + 1}`)];
    downloadCSV('rea-warranty-nevada-template.csv', cols, sample);
    showToast('Nevada CSV 샘플 양식을 다운로드했습니다.');
  });
  body.querySelector('#war-wm').addEventListener('change', (e) => {
    const raw = String(e.target.value ?? '').trim();
    if (raw === '') {
      localState.warrantyMonths = null;
    } else {
      const wmVal = parseFloat(raw);
      if (Number.isFinite(wmVal) && wmVal >= 1) {
        const rounded = Math.max(1, Math.round(wmVal));
        localState.warrantyMonths = rounded;
        e.target.value = String(rounded);
      } else {
        localState.warrantyMonths = null;
        e.target.value = '';
        showToast('보증 기간은 1개월 이상의 정수로 입력하세요 (비워두면 제한 없음).');
      }
    }
    markDirtyIfFitted();
    notifyDraftDirty();
  });
  body.querySelector('#war-ym').addEventListener('change', (e) => {
    localState.startYearMonth = (e.target.value || '').trim();
    markDirtyIfFitted();
    if (_hot) {
      localState.matrix = _hot.getData().map(r => r.slice());
      initGrid(localState.matrix);
    }
  });
  const syncWarAdvSummary = () => {
    const sumEl = body.querySelector('#war-adv-sum');
    if (!sumEl) return;
    const modeEl = body.querySelector('#war-agemode');
    const confEl = body.querySelector('#war-conf');
    const mTxt = (modeEl?.value || localState.ageMode) === 'jmp_next_month' ? 'JMP 표준' : '단순 기준';
    const cVal = parseFloat(confEl?.value);
    const cTxt = Number.isFinite(cVal) ? cVal : localState.confidence;
    const lagVal = Math.max(0, parseInt(body.querySelector('#war-lag')?.value, 10) || 0);
    sumEl.textContent = `${mTxt}${lagVal > 0 ? ` · Lag ${lagVal}개월` : ''} · 신뢰수준 ${cTxt}%`;
  };
  body.querySelector('#war-lag')?.addEventListener('change', (e) => {
    const raw = parseFloat(e.target.value);
    const lv = Number.isFinite(raw) ? Math.max(0, Math.min(24, Math.round(raw))) : 0;
    if (Number.isFinite(raw) && raw !== lv) {
      showToast(`출하~실사용 지연(Lag)은 0~24개월 정수로 보정되었습니다 (${lv}개월).`);
    }
    localState.salesLagMonths = lv;
    e.target.value = String(lv);
    if (localState.fits && localState.fits.length > 0) localState.isDirty = true;
    syncWarAdvSummary();
  });
  body.querySelector('#war-agemode').addEventListener('change', (e) => {
    localState.ageMode = e.target.value;
    if (localState.fits && localState.fits.length > 0) localState.isDirty = true;
    syncWarAdvSummary();
    if (_hot) {
      localState.matrix = _hot.getData();
      initGrid(localState.matrix);
    }
  });
  body.querySelector('#war-conf').addEventListener('input', syncWarAdvSummary);
  body.querySelector('#war-conf').addEventListener('change', (e) => {
    const cVal = parseFloat(e.target.value);
    if (Number.isFinite(cVal) && cVal >= 50 && cVal <= 99.9) {
      localState.confidence = cVal;
      markDirtyIfFitted();
      notifyDraftDirty();
    }
    syncWarAdvSummary();
  });
  body.querySelector('#war-sample-big').addEventListener('click', () => { localState.matrix = makeBigSampleNevada(); setSampleBadge(true); markDirtyIfFitted(); initGrid(localState.matrix); notifyDraftDirty(); });
  body.querySelector('#war-sample-seasonal').addEventListener('click', () => {
    localState.matrix = makeSeasonalSampleNevada();
    localState.startYearMonth = '2024-01';
    const ymEl = body.querySelector('#war-ym');
    if (ymEl) ymEl.value = '2024-01';
    setSampleBadge(true);
    markDirtyIfFitted();
    initGrid(localState.matrix);
    notifyDraftDirty();
    showToast('15개월 계절성 샘플(2024-01 시작)을 불러왔습니다.');
  });
  body.querySelector('#war-add-row').addEventListener('click', () => {
    if (!_hot) return;
    const lastIdx = Math.max(0, _hot.countRows() - 1);
    _hot.alter('insert_row_below', lastIdx, 1);
    localState.matrix = _hot.getData().map(r => r.slice());
    markDirtyIfFitted();
    notifyDraftDirty();
  });
  body.querySelector('#war-del-row').addEventListener('click', () => {
    if (!_hot || _hot.countRows() <= 2) return;
    _hot.alter('remove_row', _hot.countRows() - 1, 1);
    localState.matrix = _hot.getData().map(r => r.slice());
    markDirtyIfFitted();
    notifyDraftDirty();
  });
  body.querySelector('#war-add-col').addEventListener('click', () => {
    if (!_hot) return;
    localState.matrix = _hot.getData().map(r => [...r, '']);
    markDirtyIfFitted();
    initGrid(localState.matrix);
    notifyDraftDirty();
  });
  body.querySelector('#war-del-col').addEventListener('click', () => {
    if (!_hot || _hot.countCols() <= 3) return;
    localState.matrix = _hot.getData().map(r => r.slice(0, -1));
    markDirtyIfFitted();
    initGrid(localState.matrix);
    notifyDraftDirty();
  });
  body.querySelector('#war-date-modal').addEventListener('click', () => {
    const existing = document.getElementById('rea-nevada-date-modal');
    if (existing) existing.remove();
    const modal = document.createElement('div');
    modal.id = 'rea-nevada-date-modal';
    modal.className = 'modal-backdrop';
    modal.innerHTML = `<div class="modal-dialog" style="max-width:640px">
      <div class="modal-head">
        <h3>날짜 로그로 Nevada 차트 자동 생성</h3>
        <button type="button" class="btn btn-secondary btn-xs js-close" aria-label="닫기">×</button>
      </div>
      <p class="muted-text" style="margin:0.45rem 0 0.65rem;font-size:0.8rem">출하 내역과 반품 로그(<code>YYYY-MM-DD</code> 또는 <code>YYYY-MM</code>)를 붙여넣으면 월별 Nevada 상삼각 표와 시작 연월이 자동 생성됩니다.</p>
      <div class="field-label" style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap">
        <span>1. 월별 출하 내역 (출하연월/일자, 출하수량)</span>
        <label class="btn btn-secondary btn-xs" style="margin:0;cursor:pointer">CSV 불러오기<input type="file" class="js-ship-csv" accept=".csv,.txt" style="display:none"></label>
      </div>
      <textarea class="paste-area js-ship-txt" style="height:110px" placeholder="2024-01&#9;10000&#10;2024-02&#9;12000&#10;2024-03&#9;11000"></textarea>
      <div class="field-label" style="margin-top:0.65rem;display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap">
        <span>2. 반품/고장 로그 (출하일, 고장/반품일, [수량=1])</span>
        <label class="btn btn-secondary btn-xs" style="margin:0;cursor:pointer">CSV 불러오기<input type="file" class="js-ret-csv" accept=".csv,.txt" style="display:none"></label>
      </div>
      <textarea class="paste-area js-ret-txt" style="height:125px" placeholder="2024-01-12&#9;2024-02-18&#9;5&#10;2024-01-20&#9;2024-03-04&#9;8&#10;2024-02-05&#9;2024-03-11&#9;7"></textarea>
      <div id="war-date-preview" class="muted-text" style="font-size:0.76rem;margin-top:0.4rem">미리보기: 출하 0건 · 반품 로그 0건</div>
      <div id="war-date-err" style="display:none;margin-top:0.5rem"></div>
      <div class="modal-actions" style="justify-content:space-between;flex-wrap:wrap;gap:0.45rem">
        <button type="button" class="btn btn-secondary btn-xs js-fill-sample">예시 데이터 채우기</button>
        <div style="display:flex;gap:0.45rem">
          <button type="button" class="btn btn-secondary js-close">취소</button>
          <button type="button" class="btn btn-primary js-build">Nevada 생성 및 적용</button>
        </div>
      </div>
    </div>`;
    document.body.appendChild(modal);
    const onKeyDown = (e) => {
      if (e.key === 'Escape') close();
    };
    const close = () => {
      document.removeEventListener('keydown', onKeyDown);
      modal.remove();
    };
    document.addEventListener('keydown', onKeyDown);
    const shipTa = modal.querySelector('.js-ship-txt');
    const retTa = modal.querySelector('.js-ret-txt');
    const previewEl = modal.querySelector('#war-date-preview');
    const updatePreview = () => {
      const sCnt = shipTa.value.split(/\r?\n/).map(l => l.trim()).filter(Boolean).length;
      const rCnt = retTa.value.split(/\r?\n/).map(l => l.trim()).filter(Boolean).length;
      previewEl.textContent = `미리보기: 출하 입력 ${sCnt}행 · 반품 로그 ${rCnt}행`;
    };
    shipTa.addEventListener('input', updatePreview);
    retTa.addEventListener('input', updatePreview);
    const bindCsvUpload = (sel, targetTa) => {
      modal.querySelector(sel)?.addEventListener('change', async (ev) => {
        const f = ev.target.files?.[0];
        if (!f) return;
        targetTa.value = (await f.text()).replace(/^\uFEFF/, '');
        updatePreview();
        ev.target.value = '';
      });
    };
    bindCsvUpload('.js-ship-csv', shipTa);
    bindCsvUpload('.js-ret-csv', retTa);
    modal.querySelector('.js-fill-sample')?.addEventListener('click', () => {
      shipTa.value = '2024-01\t10000\n2024-02\t12000\n2024-03\t11000\n2024-04\t13000';
      retTa.value = '2024-01-12\t2024-02-18\t8\n2024-01-20\t2024-03-04\t12\n2024-01-25\t2024-04-10\t16\n2024-02-05\t2024-03-11\t10\n2024-02-14\t2024-04-20\t15\n2024-03-08\t2024-04-25\t9';
      updatePreview();
    });
    modal.querySelectorAll('.js-close').forEach(b => b.addEventListener('click', close));
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    modal.querySelector('.js-build').addEventListener('click', () => {
      const errBox = modal.querySelector('#war-date-err');
      clearInlineError(errBox);
      try {
        const res = buildNevadaFromDates(
          modal.querySelector('.js-ship-txt').value,
          modal.querySelector('.js-ret-txt').value,
          localState.ageMode
        );
        localState.startYearMonth = res.startYearMonth;
        localState.matrix = res.matrix.map(r => r.map(v => v === null ? '' : v));
        setSampleBadge(false);
        markDirtyIfFitted();
        const ymInput = body.querySelector('#war-ym');
        if (ymInput) ymInput.value = res.startYearMonth;
        initGrid(localState.matrix);
        const doaNote = (localState.ageMode === 'jmp_next_month' && res.summary.sameMonthReturns > 0)
          ? ` (참고: 출하 당월 반품 ${fmtInt(res.summary.sameMonthReturns)}건은 JMP 표준에서 (0, 0.5]개월 좌측 관측중단으로 반영됩니다.)`
          : '';
        showToast(`${res.summary.nCohorts}개 출하월 × ${res.summary.nMonths}개월 Nevada 표를 생성했습니다 (총 반품 ${fmtInt(res.summary.totalReturns)}건).${doaNote}`);
        close();
      } catch (err) {
        renderInlineError(errBox, err.message);
      }
    });
  });
  body.querySelector('#war-paste').addEventListener('click', () => {
    openPasteModal({
      title: 'Nevada 차트 붙여넣기',
      placeholder: '10000\t\t8\t12\t18\n12000\t\t\t10\t15',
      onApply: (text) => {
        const parsed = parseRawTabularLines(text);
        const norm = normalizeNevadaPasteRows(parsed.rawRows);
        if (norm.rows.length > 0) {
          localState.matrix = norm.rows;
          setSampleBadge(false);
          markDirtyIfFitted();
          if (norm.detectedStartYearMonth) {
            localState.startYearMonth = norm.detectedStartYearMonth;
            const ymEl = body.querySelector('#war-ym');
            if (ymEl) ymEl.value = norm.detectedStartYearMonth;
          }
          initGrid(localState.matrix);
          showToast(norm.strippedLabelCol
            ? `${norm.rows.length}개 출하 코호트를 불러왔습니다 (1열 라벨 자동 분리${norm.detectedStartYearMonth ? `, 시작월 ${norm.detectedStartYearMonth}` : ''}).`
            : `${norm.rows.length}개 출하 코호트를 불러왔습니다.`);
        }
      },
    });
  });
  body.querySelector('#war-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || typeof window.XLSX === 'undefined') {
      e.target.value = '';
      return;
    }
    const wb = window.XLSX.read(await file.arrayBuffer());
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    const norm = normalizeNevadaPasteRows(rows);
    if (norm.rows.length > 0) {
      localState.matrix = norm.rows;
      setSampleBadge(false);
      markDirtyIfFitted();
      if (norm.detectedStartYearMonth) {
        localState.startYearMonth = norm.detectedStartYearMonth;
        const ymEl = body.querySelector('#war-ym');
        if (ymEl) ymEl.value = norm.detectedStartYearMonth;
      }
      initGrid(localState.matrix);
      showToast(norm.strippedLabelCol
        ? `${file.name}에서 ${norm.rows.length}개 행을 불러왔습니다 (1열 라벨 자동 분리).`
        : `${file.name}에서 ${norm.rows.length}개 행을 불러왔습니다.`);
    }
    e.target.value = '';
  });

  body.querySelector('#war-run').addEventListener('click', () => {
    const errEl = body.querySelector('#war-err');
    clearInlineError(errEl);
    try {
      if (!_hot) throw new Error('입력표가 준비되지 않았습니다.');
      const raw = _hot.getData();
      localState.matrix = raw;
      localState.ageMode = body.querySelector('#war-agemode').value;
      const wmRawStr = (body.querySelector('#war-wm').value ?? '').trim();
      if (wmRawStr !== '') {
        const wmNum = Number(wmRawStr);
        if (!Number.isInteger(wmNum) || wmNum < 1) {
          throw new Error(`보증 기간은 1개월 이상의 정수를 입력하세요 (입력값: ${wmRawStr}, 미입력 시 전체 기간).`);
        }
        localState.warrantyMonths = wmNum;
      } else {
        localState.warrantyMonths = null;
      }
      const rawConf = parseFloat(body.querySelector('#war-conf').value);
      localState.confidence = Number.isFinite(rawConf) ? Math.min(99.9, Math.max(50, rawConf)) : 95;
      const warConfEl = body.querySelector('#war-conf');
      if (warConfEl && Number.isFinite(rawConf) && rawConf !== localState.confidence) {
        warConfEl.value = String(localState.confidence);
        showToast(`신뢰수준은 50% ~ 99.9% 범위로 보정되었습니다 (${localState.confidence}%).`);
      }

      const sales = [];
      const returnsMatrix = [];
      let lastActiveIdx = -1;
      for (let i = 0; i < raw.length; i++) {
        const sVal = parseNumericCell(raw[i][0]);
        const hasReturn = raw[i].slice(1).some(v => {
          const n = parseNumericCell(v);
          return Number.isFinite(n) && n > 0;
        });
        if ((Number.isFinite(sVal) && sVal > 0) || hasReturn) lastActiveIdx = i;
      }
      for (let i = 0; i <= lastActiveIdx; i++) {
        const rawSale = parseNumericCell(raw[i][0]);
        const sVal = Number.isFinite(rawSale) && rawSale > 0 ? rawSale : 0;
        sales.push(sVal);
        returnsMatrix.push(raw[i].map((v, colIdx) => {
          if (colIdx === 0) return sVal;
          if (colIdx - 1 < i) return null;
          // 빈 후행 열('')은 null로 유지해 maxJ 과대 확장 및 B10 폭증 방지
          if (v === '' || v === null || v === undefined) return null;
          const n = parseNumericCell(v);
          return Number.isFinite(n) && n >= 0 ? n : null;
        }));
      }

      const lagIn = body.querySelector('#war-lag');
      if (lagIn) localState.salesLagMonths = Math.max(0, Math.min(24, parseInt(lagIn.value, 10) || 0));
      const prep = preprocessNevada(sales, returnsMatrix, localState.warrantyMonths, { ageMode: localState.ageMode, salesLagMonths: localState.salesLagMonths });
      const fits = fitDistributions(prep, localState.confidence / 100);
      localState.sales = sales;
      localState.returnsMatrix = returnsMatrix;
      localState.preprocessed = prep;
      localState.fits = fits;
      localState.selectedFit = fits[0];
      localState.seasonality = analyzeSeasonality(sales, returnsMatrix, fits[0], { ageMode: localState.ageMode, startYearMonth: localState.startYearMonth || null, salesLagMonths: localState.salesLagMonths, warrantyMonths: localState.warrantyMonths });
      localState.heatmap = generateBatchHeatmap(sales, returnsMatrix, { ageMode: localState.ageMode, startYearMonth: localState.startYearMonth || null, salesLagMonths: localState.salesLagMonths });
      localState.isDirty = false;
      localState.step = 'fitted';
      if (ctx.syncSubTab) ctx.syncSubTab('warranty', localState.step);
      renderShell(shellContainer, ctx);
    } catch (e) {
      renderInlineError(errEl, e.message, {
        resetLabel: '기본 샘플로 초기화',
        onReset: () => {
          localState.matrix = makeSampleNevada();
          initGrid(localState.matrix);
          clearInlineError(errEl);
        },
      });
    }
  });
  bindCommonInteractions(body);
}

function renderFittedStep(body, shellContainer, ctx) {
  const prep = localState.preprocessed;
  const fit = localState.selectedFit;
  if (!prep || !fit) {
    body.innerHTML = `<div class="glass-card empty-state">먼저 "1. Nevada 데이터 입력"에서 데이터를 분석해 주세요.</div>`;
    return;
  }
  const s = prep.summary;
  const insight = explainWarranty(prep, fit, null, localState.seasonality, localState.heatmap);
  const fmtMttf = (v) => {
    if (!Number.isFinite(v)) return '발산';
    if (v > 1e5) return '> 100,000개월 (외삽)';
    return `${fmtNum(v, 1)}개월`;
  };
  const compRows = localState.fits.map(f => {
    const statusBadge = f.convergenceFailed
      ? ' <span class="goal-badge goal-fail">⚠ 수렴 실패</span>'
      : f.leftTailDistortion
      ? ' <span class="goal-badge goal-warn">⚠ 좌측 꼬리 왜곡</span>'
      : f.extremeExtrapolation
      ? ' <span class="goal-badge goal-warn">⚠ 장기 외삽</span>'
      : '';
    return `
    <tr class="js-war-dist${f.name === fit.name ? ' row-selected' : ''}" data-dist="${escHtml(f.name)}" style="cursor:pointer">
      <td class="nowrap-cell"><strong>${escHtml(f.displayName)}</strong>${f.best ? ' <span class="badge-star">최적</span>' : ''}${statusBadge}</td>
      <td class="nowrap-cell">${Number.isFinite(f.aicc) ? fmtNum(f.aicc, 2) : '—'}</td>
      <td class="nowrap-cell">${fmtMttf(f.mttf)}</td>
      <td class="nowrap-cell">${f.b10 && Number.isFinite(f.b10) ? (f.b10 > 1e5 ? '> 100,000개월' : fmtNum(f.b10, 1) + '개월') : '—'}</td>
    </tr>`;
  }).join('');

  const formatFitParams = (f) => {
    const p = f.params || {};
    if (f.name === 'weibull') return `η = ${fmtNum(p.eta ?? p.alpha, 2)}개월, β = ${fmtNum(p.beta, 3)}`;
    if (f.name === 'weibull3p') return `η = ${fmtNum(p.eta ?? p.alpha, 2)}개월, β = ${fmtNum(p.beta, 3)}, γ = ${fmtNum(p.gamma ?? 0, 2)}개월`;
    if (f.name === 'lognormal') return `μ = ${fmtNum(p.mu, 3)}, σ = ${fmtNum(p.sigma, 3)}`;
    if (f.name === 'normal') return `μ = ${fmtNum(p.mean ?? p.mu, 2)}개월, σ = ${fmtNum(p.std ?? p.sigma, 2)}개월`;
    if (f.name === 'exponential') return `λ = ${p.lambda ? p.lambda.toExponential(3) : '—'}/개월`;
    return '—';
  };
  const failedDists = localState.fits.filter(f => f.convergenceFailed).map(f => f.displayName);
  const fm = fit.metrics;
  const stdRateHtml = fm ? `
    <div class="std-rate-strip">
      <span>${fm.horizonMonths}개월 누적: <strong>${fmtNum(fm.ppmAtHorizon, 0)} ppm</strong></span>
      <span>연간 AFR: <strong>${fm.afrPct.toFixed(3)}%</strong></span>
      <span>등가 평균 FIT: <strong>${fmtNum(fm.avgFit, 1)} FIT</strong></span>
      <span class="rate-note">1개월 = 730h 환산 기준</span>
    </div>` : '';
  const auditHtml = renderAuditMeta([
    `Nevada 기준: ${prep.ageMode === 'jmp_next_month' ? 'JMP 표준(익월=1개월)' : '단순 기준(출하 당월=0개월)'}`,
    `신뢰수준: ${Math.round(localState.confidence)}% (Wald Fisher)`,
    failedDists.length > 0 ? `수렴 실패 제외: ${failedDists.join(', ')}` : '후보 분포 전량 수렴',
  ]);

  const dirtyBannerHtml = localState.isDirty
    ? `<div class="ana-dirty-banner stale-badge-action" style="margin-bottom:0.85rem"><span>※ 1단계 Nevada 입력 데이터 또는 전처리 옵션이 변경되었습니다.</span><button type="button" class="btn btn-primary btn-xs" id="war-fit-refit">재적합 실행</button></div>`
    : '';

  body.innerHTML = `
    ${dirtyBannerHtml}
    <div id="war-fit-res" class="glass-card" style="margin-bottom:1rem">
      <div style="display:flex;justify-content:flex-end;margin-bottom:0.55rem">${renderConfidenceBar('war-fit-res', localState.confidence)}</div>
      ${renderMetricStrip([
        { label: '총 출하 대수', value: fmtInt(s.totalUnits) },
        { label: '누적 반품(고장)', value: fmtInt(s.totalFailures), tone: 'danger' },
        { label: '현재 고장률', value: `${s.failureRatePct.toFixed(2)}%`, tone: 'warning' },
        { label: '선택 분포 B10', value: Number.isFinite(fit.b10) ? (fit.b10 > 1e5 ? '> 100,000개월' : `${fmtNum(fit.b10, 1)}개월`) : '—', tone: 'accent' },
      ])}
      ${renderInsightCard(insight, 'war-fit')}
    </div>
    <div class="grid-2">
      <div class="glass-card">
        <h3 class="section-title">분포 적합도 비교 (${prep.ageMode === 'jmp_next_month' ? 'JMP 표준 Nevada' : '단순 기준'})</h3>
        <div class="table-wrapper">
          <table class="compact-ci-table" data-export-table="warranty-distribution-comparison.csv">
            <thead><tr><th class="nowrap-cell">분포 (행 클릭으로 변경)</th><th class="nowrap-cell">${termHelp('AICc ↓', '표본 크기를 보정한 정보량 기준입니다. 값이 작을수록 데이터에 더 잘 적합합니다.')}</th><th class="nowrap-cell">MTTF</th><th class="nowrap-cell">B10</th></tr></thead>
            <tbody>${compRows}</tbody>
          </table>
        </div>
        <div class="muted-text" style="margin-top:0.75rem;font-size:0.8rem;display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap">
          <span><strong>선택 분포 모수 (${escHtml(fit.displayName)}):</strong> ${escHtml(formatFitParams(fit))}</span>
          ${(fit.name === 'weibull' || fit.name === 'weibull3p') ? renderBetaBadge(fit.params?.beta) : ''}
        </div>
        ${fit.name === 'normal' ? `<p class="muted-text" style="font-size:0.75rem;margin:0.35rem 0 0">※ 예측 시 음수 수명 꼬리를 제외한 양수 절단 정규분포 F₊(t) = P(T ≤ t | T &gt; 0)을 적용합니다.</p>` : ''}
        ${s.earlyLagReturns > 0 ? `<div class="info-box warning" style="margin-top:0.65rem;font-size:0.78rem"><div><strong>Sales Lag 대기 구간 내 반품 감지 (${fmtInt(s.earlyLagReturns)}건):</strong> 출하 후 설치/판매 지연(${prep.salesLagMonths}개월) 이전 반품은 초기 구간 (0, 0.5] 좌측 관측중단으로 보존했습니다.</div></div>` : ''}
        ${stdRateHtml}
        ${auditHtml}
        <button type="button" id="war-go-fc" class="btn btn-primary" style="width:100%;margin-top:0.9rem">JMP 예측 시뮬레이션 →</button>
      </div>
      <div class="glass-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.45rem">
          <h4 class="chart-title" style="margin:0">누적 불신뢰도 F(t) — ${escHtml(fit.displayName)} (${Math.round(localState.confidence)}% CI)</h4>
          <label style="display:flex;align-items:center;gap:0.3rem;font-size:0.75rem;cursor:pointer;margin:0;white-space:nowrap">
            <input type="checkbox" id="war-cdf-zoom"${localState.cdfAutoZoom ? ' checked' : ''} style="width:auto">
            Y축 자동 확대
          </label>
        </div>
        <div class="chart-container" style="height:260px"><canvas id="war-cdf"></canvas></div>
      </div>
    </div>
  `;

  body.querySelector('#war-fit-refit')?.addEventListener('click', () => {
    try {
      refitCurrentMatrix();
      showToast('수정된 Nevada 데이터로 재적합을 완료했습니다.');
      renderFittedStep(body, shellContainer, ctx);
    } catch (err) {
      showToast(`재적합 오류: ${err.message}`);
    }
  });
  bindConfidenceBar(body, 'war-fit-res', (num) => {
    localState.confidence = num;
    const fits = fitDistributions(prep, num / 100);
    localState.fits = fits;
    localState.selectedFit = fits.find(f => f.name === fit.name) || fits[0];
    localState.seasonality = analyzeSeasonality(localState.sales, localState.returnsMatrix, localState.selectedFit, { ageMode: localState.ageMode, startYearMonth: localState.startYearMonth || null, salesLagMonths: localState.salesLagMonths, warrantyMonths: localState.warrantyMonths });
    renderFittedStep(body, shellContainer, ctx);
  });
  bindCommonInteractions(body);
  const pd = fit.analysisResult?.plotData;
  const empPts = (prep.empiricalCDF || []).map(pt => ({ x: pt.age, y: pt.f }));
  const firstEmpAge = empPts.length > 0 ? Math.min(...empPts.map(pt => pt.x).filter(v => Number.isFinite(v) && v > 0)) : NaN;
  const warXMin = Number.isFinite(firstEmpAge) && firstEmpAge >= 1 ? firstEmpAge * 0.8 : null;
  const vMarker = localState.warrantyMonths ? { x: localState.warrantyMonths, label: `보증 기간 (${localState.warrantyMonths}개월)` } : null;
  const drawWarCdf = () => {
    if (!pd) return;
    Charts.drawLifeCurve('war-cdf', {
      x: pd.x, y: pd.cdf, lower: pd.cdfLower, upper: pd.cdfUpper,
      label: 'F(t) 누적 고장률', color: '#ef4444', unit: '개월', yAsPercent: true, yTitle: 'F(t) (%)',
      empiricalPoints: empPts, verticalMarker: vMarker, yMaxAuto: localState.cdfAutoZoom, xMin: warXMin,
    });
  };
  drawWarCdf();
  body.querySelector('#war-cdf-zoom')?.addEventListener('change', (e) => {
    localState.cdfAutoZoom = Boolean(e.target.checked);
    drawWarCdf();
  });

  body.querySelectorAll('.js-war-dist').forEach(tr => {
    tr.addEventListener('click', () => {
      localState.selectedFit = localState.fits.find(f => f.name === tr.dataset.dist) || fit;
      localState.seasonality = analyzeSeasonality(localState.sales, localState.returnsMatrix, localState.selectedFit, { ageMode: localState.ageMode, startYearMonth: localState.startYearMonth || null, salesLagMonths: localState.salesLagMonths, warrantyMonths: localState.warrantyMonths });
      renderFittedStep(body, shellContainer, ctx);
    });
  });
  body.querySelector('#war-go-fc').addEventListener('click', () => {
    localState.step = 'forecast';
    if (ctx.syncSubTab) ctx.syncSubTab('warranty', localState.step);
    renderShell(shellContainer, ctx);
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
  });
}

function renderForecastStep(body, shellContainer, ctx) {
  const prep = localState.preprocessed;
  const fit = localState.selectedFit;
  if (!prep || !fit) {
    body.innerHTML = `<div class="glass-card empty-state">먼저 데이터 입력 및 분포 적합을 완료해 주세요.</div>`;
    return;
  }

  const intTxt = localState.intervalType === 'plugin' ? 'Plug-in' : localState.intervalType === 'expected_ci' ? 'Expected CI' : 'PI';
  const simTxt = localState.usePoissonApprox ? 'Poisson' : 'Multinomial';
  const seedTxt = localState.seed ? ` · 시드 ${localState.seed}` : '';
  const fcDirtyBanner = localState.isDirty
    ? `<div class="ana-dirty-banner stale-badge-action" style="margin-bottom:0.85rem"><span>※ 1단계 Nevada 입력 데이터 또는 전처리 옵션이 변경되었습니다.</span><button type="button" class="btn btn-primary btn-xs" id="war-fc-refit">재적합 실행</button></div>`
    : '';

  body.innerHTML = `
    ${fcDirtyBanner}
    <div id="war-fc-panel" class="glass-card" style="margin-bottom:1rem">
      <div class="grid-5" style="align-items:end">
        <div>${labelWithHelp('예측 기간 (개월)', '향후 몇 개월을 예측할지 설정합니다.', 'fc-months')}<input type="number" id="fc-months" value="${localState.forecastMonths}" min="1" max="120" step="1"></div>
        <div>${labelWithHelp('보증 기간 (개월)', '1단계와 동기화됩니다. 비워두면 제한 없음으로 예측합니다.', 'fc-wm')}<input type="number" id="fc-wm" value="${localState.warrantyMonths || ''}" min="1" step="1" placeholder="제한 없음"></div>
        <div>${labelWithHelp('향후 월 생산량', '매월 추가 출하될 예상 대수입니다.', 'fc-prod')}<input type="number" id="fc-prod" value="${localState.futureMonthly}" min="0" step="100"></div>
        <div>${labelWithHelp('건당 AS 비용 (원)', '수리·교체 1건당 평균 비용입니다.', 'fc-cost')}<input type="number" id="fc-cost" value="${localState.unitCost}" min="0" step="1000"></div>
        <div><button type="button" id="fc-run" class="btn btn-primary" style="width:100%">예측 실행</button></div>
      </div>
      <div style="display:flex;justify-content:flex-end;margin-top:0.65rem">${renderConfidenceBar('war-fc-res', localState.confidence)}</div>

      <details class="adv-panel">
        <summary>시뮬레이션 옵션 (<span id="fc-adv-sum">${intTxt} · ${simTxt} · ${localState.confidence}% · N=${fmtInt(localState.nSims)}${seedTxt}</span>)</summary>
        <div class="adv-panel-body">
          <div class="grid-5">
            <div>
              ${labelWithHelp('구간 유형 (JMP)', 'PI는 모수 오차+미래 랜덤성, Plug-in은 분포 고정 랜덤성만 반영합니다.', 'fc-inttype')}
              <select id="fc-inttype">
                <option value="prediction"${localState.intervalType === 'prediction' ? ' selected' : ''}>Prediction Interval (JMP 기본)</option>
                <option value="plugin"${localState.intervalType === 'plugin' ? ' selected' : ''}>Plug-in Interval (분포 고정)</option>
                <option value="expected_ci"${localState.intervalType === 'expected_ci' ? ' selected' : ''}>Expected CI (기대값 모수)</option>
              </select>
            </div>
            <div>
              ${labelWithHelp('시뮬레이션 분포', 'JMP 기본은 정확한 Multinomial(순차 이항)이며 Poisson 근사로 전환 가능합니다.', 'fc-simdist')}
              <select id="fc-simdist">
                <option value="multinomial"${!localState.usePoissonApprox ? ' selected' : ''}>Multinomial (JMP 정밀)</option>
                <option value="poisson"${localState.usePoissonApprox ? ' selected' : ''}>Poisson 근사</option>
              </select>
            </div>
            <div>${labelWithHelp('신뢰수준 (%)', '예측 구간(PI/Plug-in/CI) 신뢰수준입니다.', 'fc-conf')}<div class="input-with-unit"><input type="number" id="fc-conf" value="${localState.confidence}" min="50" max="99.9" step="0.5"><span class="input-unit">%</span></div></div>
            <div>
              ${labelWithHelp('반복 횟수 (N_sim)', '반복 횟수가 클수록 PI/CI 상한 실행 간 변동이 줄어듭니다.', 'fc-nsims')}
              <select id="fc-nsims">
                <option value="1000"${localState.nSims === 1000 ? ' selected' : ''}>1,000회 (빠름)</option>
                <option value="2000"${localState.nSims === 2000 ? ' selected' : ''}>2,000회 (기본)</option>
                <option value="5000"${localState.nSims === 5000 ? ' selected' : ''}>5,000회 (정밀)</option>
              </select>
            </div>
            <div>${labelWithHelp('고정 시드 (재현용, 선택)', '비워두면 고정 기본 시드(20260401)로 항상 동일한 재현 결과를 계산합니다.', 'fc-seed')}<input type="number" id="fc-seed" value="${escHtml(localState.seed)}" placeholder="20260401 (고정 기본)"></div>
          </div>
          <div style="margin-top:0.65rem;display:flex;align-items:center;gap:1rem;flex-wrap:wrap">
            <label style="display:flex;align-items:center;gap:0.4rem;font-size:0.82rem;cursor:pointer;margin:0">
              <input type="checkbox" id="fc-use-season"${localState.applySeasonality && localState.seasonality?.canApplySeasonality ? ' checked' : ''}${localState.seasonality?.canApplySeasonality ? '' : ' disabled'} style="width:auto">
              연령 보정 계절성 반영 (기본 OFF: 순수 JMP 예측)
            </label>
            ${prep.ageMode === 'jmp_next_month' ? `
            <label style="display:flex;align-items:center;gap:0.4rem;font-size:0.82rem;cursor:pointer;margin:0">
              <input type="checkbox" id="fc-future-same"${localState.futureSameMonth ? ' checked' : ''} style="width:auto">
              향후 신규 생산분 월초 출하 (당월 1개월 노출, 보수적)
            </label>` : ''}
            ${localState.seasonality?.canApplySeasonality ? '' : `<span id="fc-season-hint" class="muted-text" style="font-size:0.74rem">(계절성: 관측 12개월 이상 시 활성화)</span>`}
          </div>
        </div>
      </details>
      <div id="fc-err" style="display:none;margin-top:0.65rem"></div>
    </div>
    <div id="fc-output"></div>
  `;

  let lastFittedConf = Math.round(((localState.selectedFit?.analysisResult?.confidence ?? (localState.confidence / 100)) * 100) * 1000) / 1000;
  const runForecast = () => {
    const fcErrEl = body.querySelector('#fc-err');
    clearInlineError(fcErrEl);
    const prevWM = (localState.preprocessed || prep).fittedWarrantyMonths ?? null;
    try {
    const mRawStr = String(body.querySelector('#fc-months')?.value ?? '').trim();
    const mNum = Number(mRawStr);
    if (mRawStr === '' || !Number.isFinite(mNum) || !Number.isInteger(mNum) || mNum < 1 || mNum > 120) {
      throw new Error(`예측 기간은 1~120개월 사이의 정수여야 합니다 (입력값: ${mRawStr || '미입력'}).`);
    }
    localState.forecastMonths = mNum;
    const wmRaw = (body.querySelector('#fc-wm')?.value ?? '').trim();
    let nextWM = null;
    if (wmRaw !== '') {
      const wmNum = Number(wmRaw);
      if (!Number.isInteger(wmNum) || wmNum < 1) {
        throw new Error(`보증 기간은 1개월 이상의 정수를 입력하세요 (입력값: ${wmRaw}).`);
      }
      nextWM = wmNum;
    }
    const prodRawStr = String(body.querySelector('#fc-prod')?.value ?? '').trim();
    const prodNum = prodRawStr === '' ? NaN : Number(prodRawStr);
    if (!Number.isFinite(prodNum) || prodNum < 0) {
      throw new Error(`향후 월 생산량은 0 이상의 숫자여야 합니다 (입력값: ${prodRawStr || '미입력'}).`);
    }
    const costRawStr = String(body.querySelector('#fc-cost')?.value ?? '').trim();
    const costNum = costRawStr === '' ? NaN : Number(costRawStr);
    if (!Number.isFinite(costNum) || costNum < 0) {
      throw new Error(`건당 AS 비용은 0 이상의 숫자여야 합니다 (입력값: ${costRawStr || '미입력'}).`);
    }
    localState.futureMonthly = prodNum;
    localState.unitCost = costNum;
    localState.intervalType = body.querySelector('#fc-inttype').value;
    localState.usePoissonApprox = body.querySelector('#fc-simdist').value === 'poisson';
    localState.nSims = parseInt(body.querySelector('#fc-nsims')?.value, 10) || 2000;
    localState.applySeasonality = Boolean(body.querySelector('#fc-use-season')?.checked);
    localState.futureSameMonth = Boolean(body.querySelector('#fc-future-same')?.checked);
    localState.seed = body.querySelector('#fc-seed').value.trim();
    const fcConfEl = body.querySelector('#fc-conf');
    const newConf = parseFloat(fcConfEl?.value);
    const nextConf = (Number.isFinite(newConf) && newConf >= 50 && newConf <= 99.9)
      ? newConf
      : (Number.isFinite(newConf) ? Math.min(99.9, Math.max(50, newConf)) : localState.confidence);
    if (fcConfEl && Number.isFinite(newConf) && newConf !== nextConf) {
      fcConfEl.value = String(nextConf);
      showToast(`신뢰수준은 50% ~ 99.9% 범위로 보정되었습니다 (${nextConf}%).`);
    }
    const curPrep = localState.preprocessed || prep;
    const wmChanged = (curPrep.fittedWarrantyMonths ?? null) !== (nextWM ?? null);
    const confChanged = Math.abs(nextConf - lastFittedConf) > 1e-6;
    if ((wmChanged || confChanged) && localState.sales && localState.returnsMatrix) {
      // 보증기간 변경 시 절단된 cohorts.age 재전처리 + 분포 재적합으로 과거 기간 이중 예측 차단
      const newPrep = wmChanged
        ? preprocessNevada(localState.sales, localState.returnsMatrix, nextWM, { ageMode: localState.ageMode, salesLagMonths: localState.salesLagMonths })
        : curPrep;
      const refitted = fitDistributions(newPrep, nextConf / 100);
      localState.warrantyMonths = nextWM;
      localState.confidence = nextConf;
      localState.preprocessed = newPrep;
      localState.fits = refitted;
      const curFitName = (localState.selectedFit || fit).name;
      const hit = refitted.find(f => f.name === curFitName);
      if (hit) localState.selectedFit = hit;
      else localState.selectedFit = refitted[0];
      lastFittedConf = nextConf;
      if (wmChanged) {
        localState.seasonality = analyzeSeasonality(localState.sales, localState.returnsMatrix, localState.selectedFit, { ageMode: localState.ageMode, startYearMonth: localState.startYearMonth || null, salesLagMonths: localState.salesLagMonths, warrantyMonths: localState.warrantyMonths });
        const seasonChk = body.querySelector('#fc-use-season');
        const canSeason = Boolean(localState.seasonality?.canApplySeasonality);
        if (seasonChk) {
          seasonChk.disabled = !canSeason;
          if (!canSeason) {
            seasonChk.checked = false;
            localState.applySeasonality = false;
          }
        }
        const seasonHint = body.querySelector('#fc-season-hint');
        if (seasonHint) seasonHint.style.display = canSeason ? 'none' : '';
      }
    } else {
      localState.warrantyMonths = nextWM;
      localState.confidence = nextConf;
    }
    const barConfIn = body.querySelector('#war-fc-res-conf');
    if (barConfIn) barConfIn.value = String(localState.confidence);
    body.querySelectorAll('.conf-inline-bar .js-conf-preset').forEach(btn => {
      btn.classList.toggle('active-preset', Math.abs(Number(btn.dataset.conf) - localState.confidence) < 0.01);
    });
    const activePrep = localState.preprocessed || prep;
    const activeFit = localState.selectedFit || fit;
    const seedVal = localState.seed === '' ? null : parseInt(localState.seed, 10);
    const activeSeason = (localState.applySeasonality && localState.seasonality?.canApplySeasonality)
      ? localState.seasonality.seasonalIndices
      : null;
    const futureStartNextMonth = (activePrep.ageMode === 'jmp_next_month') && !localState.futureSameMonth;

    const futureArr = Array(localState.forecastMonths).fill(localState.futureMonthly);
    const fc = forecastWithCI(activeFit, activePrep.summary.totalCensored, futureArr, localState.forecastMonths, localState.unitCost, {
      confidence: localState.confidence / 100,
      intervalType: localState.intervalType,
      usePoissonApprox: localState.usePoissonApprox,
      warrantyMonths: localState.warrantyMonths,
      cohortsData: activePrep.cohorts,
      seasonalIndices: activeSeason,
      lastCalendarCol: activePrep.maxJ,
      futureStartNextMonth,
      startYearMonth: localState.startYearMonth || null,
      salesLagMonths: localState.salesLagMonths || 0,
      nSims: localState.nSims,
      seed: Number.isFinite(seedVal) ? seedVal : null,
    });
    localState.forecastRes = fc;
    const sens = analyzeWarrantySensitivity(
      activeFit.name,
      activeFit.params,
      activePrep.summary.totalCensored,
      futureArr,
      localState.forecastMonths,
      localState.unitCost,
      null,
      activePrep.cohorts,
      [6, 12, 18, 24, 36, 48],
      activeSeason,
      activePrep.maxJ,
      futureStartNextMonth,
      localState.startYearMonth || null,
      localState.salesLagMonths || 0
    );
    const insight = explainWarranty(activePrep, activeFit, fc, localState.seasonality, localState.heatmap);

    const activeF = localState.intervalType === 'plugin' ? fc.totalFailures_Plugin
      : localState.intervalType === 'expected_ci' ? fc.totalFailures_CI : fc.totalFailures_PI;
    const activeC = localState.intervalType === 'plugin' ? fc.totalCost_Plugin
      : localState.intervalType === 'expected_ci' ? fc.totalCost_CI : fc.totalCost_PI;
    const bandName = localState.intervalType === 'plugin' ? 'Plug-in' : localState.intervalType === 'expected_ci' ? 'CI' : 'PI';

    const hm = localState.heatmap;
    const hmMaxRate = hm ? Math.max(0.01, ...hm.heatmapData.flatMap(c => c.rates.filter(r => r.isActive && r.rate !== null).map(r => r.rate))) : 1;
    const hmHtml = hm ? `<div class="table-wrapper"><table class="heatmap-table" data-export-table="warranty-batch-heatmap.csv"><thead><tr><th class="nowrap-cell">배치</th><th class="nowrap-cell">출하</th>${Array.from({ length: hm.maxServiceAge }, (_, i) => `<th>M${i + 1}</th>`).join('')}</tr></thead><tbody>${
      hm.heatmapData.map(c => `<tr><td class="nowrap-cell">${escHtml(c.cohortName)}</td><td class="nowrap-cell">${fmtInt(c.sales)}</td>${
        c.rates.map(rt => {
          if (!rt.isActive) return '<td class="hm-empty">—</td>';
          const intensity = Math.min(1, rt.rate / hmMaxRate);
          const alpha = (0.06 + intensity * 0.44).toFixed(2);
          const bgStyle = rt.anomaly ? '' : ` style="background:rgba(239,68,68,${alpha})"`;
          return `<td class="${rt.anomaly ? 'hm-anomaly' : ''}"${bgStyle} title="${rt.anomaly ? '이상 배치 (평균+3σ 초과)' : ''}">${rt.anomaly ? `▲ ${rt.rate.toFixed(2)}%` : `${rt.rate.toFixed(2)}%`}</td>`;
        }).join('')
      }</tr>`).join('')
    }</tbody></table></div>` : '';

    const fcAdv = body.querySelector('#fc-adv-sum');
    if (fcAdv) {
      const sTxt = localState.usePoissonApprox ? 'Poisson' : 'Multinomial';
      fcAdv.textContent = `${bandName} · ${sTxt} · ${localState.confidence}% · N=${fmtInt(fc.nSims)}${localState.seed ? ` · 시드 ${localState.seed}` : ''}`;
    }

    const formulaHtml = formulaStep('기존 생존 코호트 조건부 구간 고장 확률', `p_{i,m} = \\frac{F(T_i + m) - F(T_i + m - 1)}{1 - F(T_i)}`) +
      formulaStep('다항분포 예측 시뮬레이션', `(N_{i,1},\\dots,N_{i,M},\\text{surv}) \\sim \\text{Multinomial}(n_i^*;\\, p_{i,1},\\dots,p_{i,M}, 1-\\textstyle\\sum p_{i,m})`);

    const activePane = ['trend', 'monthly', 'season', 'heatmap'].includes(localState.fcPane) ? localState.fcPane : 'trend';
    const outEl = body.querySelector('#fc-output');
    outEl.innerHTML = `
      <div class="glass-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.65rem">
          <span class="info-pill"><strong>적용 분포:</strong> ${escHtml(activeFit.displayName)}</span>
          <span class="muted-text" style="font-size:0.78rem">보증 ${localState.warrantyMonths ? `${localState.warrantyMonths}개월` : '전체'} · 예측 ${localState.forecastMonths}개월${localState.salesLagMonths > 0 ? ` · Sales Lag ${localState.salesLagMonths}개월` : ''} · ${bandName} ${Math.round(fc.confidence * 100)}%</span>
        </div>
        ${localState.salesLagMonths > 0 ? `<div class="info-box info" style="margin-bottom:0.65rem;font-size:0.8rem"><div><strong>Sales Lag(${localState.salesLagMonths}개월) 보정 적용:</strong> 출하~실사용 지연 반영 시 초기 경과월이 단축되므로 2단계(분포 적합)에서 보정 후 최적 분포 및 모수가 적절한지 함께 확인하세요.</div></div>` : ''}
        ${renderMetricStrip([
          { label: '예상 총 고장 (기대치)', value: `${fmtNum(fc.totalFailures, 1)}건`, sub: (fc.totalFutureFailures || 0) > 0 ? `기출하 ${fmtNum(fc.totalExistingFailures, 1)}건(확정) + 신규 ${fmtNum(fc.totalFutureFailures, 1)}건` : '', tone: 'accent' },
          { label: `고장 ${bandName} 상한 (${Math.round(fc.confidence * 100)}%)`, value: `${fmtInt(activeF[1])}건`, sub: `안전재고 버퍼 +${fmtInt(Math.max(0, activeF[1] - fc.totalFailures))}건`, tone: 'danger' },
          { label: '예상 총 비용', value: `${fmtInt(fc.totalCost)}원` },
          { label: `비용 ${bandName} 상한`, value: `${fmtInt(activeC[1])}원`, tone: 'warning' },
        ])}
        ${renderInsightCard(insight, 'war-fc')}

        <div class="seg-tabs">
          <button type="button" class="seg-btn${activePane === 'trend' ? ' active' : ''}" data-pane="trend">예측 추이</button>
          <button type="button" class="seg-btn${activePane === 'monthly' ? ' active' : ''}" data-pane="monthly">월별 상세 표</button>
          <button type="button" class="seg-btn${activePane === 'season' ? ' active' : ''}" data-pane="season">계절성 · 보증 민감도</button>
          <button type="button" class="seg-btn${activePane === 'heatmap' ? ' active' : ''}" data-pane="heatmap">배치 히트맵</button>
        </div>

        <div class="seg-pane${activePane === 'trend' ? ' active' : ''}" data-pane="trend">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.65rem">
            <h4 class="chart-title" style="margin:0">예측 추이 (${bandName === 'PI' ? termHelp('PI', 'Prediction Interval: 모수 추정 불확실성과 미래 우발 변동을 모두 반영한 실제 발생 범위입니다.') : bandName === 'Plug-in' ? termHelp('Plug-in', '분포 모수를 고정한 상태에서 미래 고장수의 우발 변동만 반영한 구간입니다.') : termHelp('CI', 'Expected CI: 모수 추정 불확실성만 반영한 기대값 범위입니다.')} / 기대값 ${termHelp('CI', '모수 추정 불확실성만 반영한 기대 고장수 범위입니다.')})</h4>
            <div style="display:flex;align-items:center;gap:0.65rem;flex-wrap:wrap">
              <label style="display:flex;align-items:center;gap:0.3rem;font-size:0.75rem;cursor:pointer;margin:0;white-space:nowrap">
                <input type="checkbox" id="fc-y-zoom"${localState.fcAutoZoom ? ' checked' : ''} style="width:auto">
                Y축 자동 확대
              </label>
              <select id="fc-mode" style="width:auto">
                <option value="failures"${localState.chartMode === 'failures' ? ' selected' : ''}>월별 고장 건수</option>
                <option value="cost"${localState.chartMode === 'cost' ? ' selected' : ''}>월별 비용</option>
                <option value="cumFailures"${localState.chartMode === 'cumFailures' ? ' selected' : ''}>누적 고장 건수</option>
                <option value="cumCost"${localState.chartMode === 'cumCost' ? ' selected' : ''}>누적 비용</option>
              </select>
            </div>
          </div>
          <div class="chart-container" style="height:290px"><canvas id="war-fc-chart"></canvas></div>
          <details class="accordion-details js-katex-accordion" style="margin-top:0.85rem">
            <summary class="accordion-summary">조건부 보증 고장 확률 &amp; Multinomial 수식</summary>
            <div class="accordion-content">
              <div class="formula-section">${formulaHtml}</div>
              <p class="muted-text" style="font-size:0.76rem;margin-top:0.55rem">
                시뮬레이션 설정: Monte Carlo <strong>${fmtInt(fc.nSims)}회</strong> 반복 · 관측 Fisher 정보행렬의 Cholesky 분해 기반 다변량 정규 모수 샘플링 · 향후 신규 생산분은 <strong>${fc.futureStartNextMonth ? 'JMP 표준 익월=1개월(출하 당월 0건)' : '월초 출하(당월 1개월 노출, 보수적)'}</strong> 기준 적용.
              </p>
            </div>
          </details>
        </div>

        <div class="seg-pane${activePane === 'monthly' ? ' active' : ''}" data-pane="monthly">
          <div class="table-wrapper">
            <table class="war-sticky-first" data-export-table="warranty-monthly-forecast.csv">
              <thead>
                <tr>
                  <th class="nowrap-cell">월</th>
                  ${(fc.totalFutureFailures || 0) > 0 ? '<th class="nowrap-cell">기출하(건)</th><th class="nowrap-cell">신규(건)</th>' : ''}
                  <th class="nowrap-cell">예상 고장</th>
                  <th class="nowrap-cell">${bandName} 하한~상한</th>
                  <th class="nowrap-cell">누적 고장</th>
                  <th class="nowrap-cell">예상 비용 (원)</th>
                  <th class="nowrap-cell">누적 비용 (원)</th>
                </tr>
              </thead>
              <tbody>
                ${fc.monthly.map(m => {
                  const rngF = localState.intervalType === 'plugin' ? m.failures_Plugin
                    : localState.intervalType === 'expected_ci' ? m.failures_CI : m.failures_PI;
                  const splitCols = (fc.totalFutureFailures || 0) > 0
                    ? `<td class="nowrap-cell">${fmtNum(m.existingFailures ?? m.failures, 1)}</td><td class="nowrap-cell">${fmtNum(m.futureFailures ?? 0, 1)}</td>`
                    : '';
                  return `<tr>
                    <td class="nowrap-cell"><strong>${escHtml(m.calendarLabel || `${m.month}개월`)}</strong></td>
                    ${splitCols}
                    <td class="nowrap-cell">${fmtNum(m.failures, 1)}건</td>
                    <td class="nowrap-cell">${fmtInt(rngF[0])} ~ ${fmtInt(rngF[1])}건</td>
                    <td class="nowrap-cell">${fmtNum(m.cumulativeFailures, 1)}건</td>
                    <td class="nowrap-cell">${fmtInt(m.cost)}</td>
                    <td class="nowrap-cell">${fmtInt(m.cumulativeCost)}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="seg-pane${activePane === 'season' ? ' active' : ''}" data-pane="season">
          <div class="grid-2">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.25rem">
                <h4 class="chart-title" style="margin:0">연령 보정 계절성 (O/E 비율)</h4>
                ${localState.seasonality?.chi2Test?.available
                  ? `<span class="goal-badge ${localState.seasonality.chi2Test.significant ? 'goal-warn' : 'goal-pass'}" style="padding:0.08rem 0.45rem;font-size:0.71rem">χ²=${localState.seasonality.chi2Test.stat.toFixed(2)}, ${localState.seasonality.chi2Test.pValue < 0.0001 ? 'p < 0.0001' : `p = ${localState.seasonality.chi2Test.pValue.toFixed(4)}`}</span>`
                  : ''}
              </div>
              <div class="chart-container" style="height:240px"><canvas id="war-season-chart"></canvas></div>
            </div>
            <div>
              <h4 class="chart-title">보증 기간별 민감도</h4>
              <div class="table-wrapper"><table data-export-table="warranty-sensitivity.csv"><thead><tr><th>보증 기간</th><th>예상 고장</th><th>예상 비용</th></tr></thead><tbody>${
                sens.map(x => `<tr><td>${x.period}개월</td><td>${fmtNum(x.totalFailures, 1)}건</td><td>${fmtInt(x.totalCost)}원</td></tr>`).join('')
              }</tbody></table></div>
              <p class="muted-text" style="font-size:0.75rem;margin-top:0.5rem">※ 장기 보증(36~48개월) 차이를 정확히 비교하려면 상단 예측 기간을 함께 늘려 확인하세요.</p>
            </div>
          </div>
        </div>

        <div class="seg-pane${activePane === 'heatmap' ? ' active' : ''}" data-pane="heatmap">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.35rem">
            <h4 class="chart-title" style="margin:0">배치(Cohort)별 누적 고장률 (진한 음영: 고장률 높음 · ▲ 빨간 테두리: 평균+3σ 이상치)</h4>
            ${hm?.homogeneityTest?.available
              ? `<span class="goal-badge ${hm.homogeneityTest.significant ? 'goal-warn' : 'goal-pass'}" style="padding:0.08rem 0.45rem;font-size:0.71rem">배치 이질성 χ²=${hm.homogeneityTest.stat.toFixed(2)}, ${hm.homogeneityTest.pValue < 0.0001 ? 'p < 0.0001' : `p = ${hm.homogeneityTest.pValue.toFixed(4)}`}</span>`
              : ''}
          </div>
          ${hmHtml}
        </div>
        ${renderAuditMeta([
          `적합 분포: ${activeFit.displayName}`,
          `구간 방식: ${bandName} (${Math.round(fc.confidence * 100)}%, ${localState.usePoissonApprox ? 'Poisson 근사' : 'Multinomial 정밀'})`,
          `시뮬레이션: N=${fmtInt(fc.nSims)}${localState.seed ? `, 시드=${localState.seed}` : ''}`,
          `보증 기간: ${localState.warrantyMonths ? `${localState.warrantyMonths}개월` : '전체'}`,
        ])}
      </div>
    `;

    bindCommonInteractions(outEl);
    initSegmentTabs(outEl, (paneId) => {
      localState.fcPane = paneId;
      if (paneId === 'trend' || paneId === 'season') Charts.resizeAll();
    });
    Charts.drawWarrantyForecast('war-fc-chart', fc.monthly, localState.chartMode, localState.intervalType, { autoZoomY: localState.fcAutoZoom });
    if (localState.seasonality) Charts.drawSeasonality('war-season-chart', localState.seasonality);
    outEl.querySelector('#fc-mode').addEventListener('change', (e) => {
      localState.chartMode = e.target.value;
      Charts.drawWarrantyForecast('war-fc-chart', fc.monthly, localState.chartMode, localState.intervalType, { autoZoomY: localState.fcAutoZoom });
    });
    outEl.querySelector('#fc-y-zoom')?.addEventListener('change', (e) => {
      localState.fcAutoZoom = Boolean(e.target.checked);
      Charts.drawWarrantyForecast('war-fc-chart', fc.monthly, localState.chartMode, localState.intervalType, { autoZoomY: localState.fcAutoZoom });
    });
    fcStaleGuard?.clearStale();
    } catch (e) {
      localState.warrantyMonths = prevWM;
      Charts.destroy('war-fc-chart');
      Charts.destroy('war-season-chart');
      renderInlineError(fcErrEl, e.message);
      const outClean = body.querySelector('#fc-output');
      if (outClean) outClean.innerHTML = '';
    }
  };

  // 3단계 입력 변경 즉시 표시 옵션 동기화 (신뢰수준·보증기간은 재적합 시점인 runForecast에서만 반영)
  const syncForecastInputs = () => {
    const m = parseInt(body.querySelector('#fc-months')?.value, 10);
    if (Number.isFinite(m) && m >= 1) localState.forecastMonths = m;
    const prod = parseFloat(body.querySelector('#fc-prod')?.value);
    if (Number.isFinite(prod) && prod >= 0) localState.futureMonthly = prod;
    const cost = parseFloat(body.querySelector('#fc-cost')?.value);
    if (Number.isFinite(cost) && cost >= 0) localState.unitCost = cost;
    const it = body.querySelector('#fc-inttype')?.value;
    if (it) localState.intervalType = it;
    const sd = body.querySelector('#fc-simdist')?.value;
    if (sd) localState.usePoissonApprox = sd === 'poisson';
    const ns = parseInt(body.querySelector('#fc-nsims')?.value, 10);
    if (Number.isFinite(ns) && ns > 0) localState.nSims = ns;
    const us = body.querySelector('#fc-use-season');
    if (us) localState.applySeasonality = Boolean(us.checked);
    const fs = body.querySelector('#fc-future-same');
    if (fs) localState.futureSameMonth = Boolean(fs.checked);
    const seedEl = body.querySelector('#fc-seed');
    if (seedEl) localState.seed = seedEl.value.trim();
  };
  let fcStaleGuard = null;
  const AUTO_RUN_SELS = new Set(['#fc-inttype', '#fc-simdist', '#fc-use-season', '#fc-future-same']);
  ['#fc-months', '#fc-wm', '#fc-prod', '#fc-cost', '#fc-conf', '#fc-seed', '#fc-inttype', '#fc-simdist', '#fc-nsims', '#fc-use-season', '#fc-future-same'].forEach(sel => {
    const el = body.querySelector(sel);
    if (!el) return;
    el.addEventListener('change', () => {
      syncForecastInputs();
      if (AUTO_RUN_SELS.has(sel)) runForecast();
    });
    if (sel === '#fc-wm') el.addEventListener('input', syncForecastInputs);
    if (el.tagName === 'INPUT' && el.type !== 'checkbox') {
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); runForecast(); }
      });
    }
  });

  body.querySelector('#war-fc-refit')?.addEventListener('click', () => {
    try {
      refitCurrentMatrix();
      showToast('수정된 Nevada 데이터로 재적합을 완료했습니다.');
      renderForecastStep(body, shellContainer, ctx);
    } catch (err) {
      showToast(`재적합 오류: ${err.message}`);
    }
  });
  bindConfidenceBar(body, 'war-fc-res', (num) => {
    localState.confidence = num;
    const cIn = body.querySelector('#fc-conf');
    if (cIn) cIn.value = String(num);
    runForecast();
  });
  body.querySelector('#fc-run').addEventListener('click', () => {
    runForecast();
    scrollToResultOnMobile(body.querySelector('#fc-output'));
  });
  fcStaleGuard = bindStaleResultGuard(body, '#fc-run', '#fc-output', { onRun: runForecast });
  bindCommonInteractions(body);
  runForecast();
}
