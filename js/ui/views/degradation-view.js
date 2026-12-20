/**
 * degradation-view.js — 열화 분석 탭 (일반 열화 + 가속열화 ADT)
 */

import {
  analyzeGeneral,
  analyzeADT,
  predictDegradationPath,
} from '../../engines/degradation.js';
import { parseTabularText } from '../../core/parser.js';
import { explainDegradation, explainADT } from '../../insights/explainer.js';
import {
  escHtml,
  fmtNum,
  fmtInt,
  fmtCI,
  labelWithHelp,
  downloadCSV,
  renderMetricStrip,
  renderInsightCard,
  initSegmentTabs,
  renderKaTeX,
  formulaStep,
  renderInlineError,
  clearInlineError,
  bindCommonInteractions,
  openPasteModal,
  showToast,
} from '../components.js';
import { Charts } from '../charts.js';

let _hot = null;
let _hotTab = null;

const GENERAL_SAMPLES = {
  linear: {
    label: '선형 마모 (증가형)',
    threshold: 100,
    direction: 'increasing',
    rows: [
      ['U1', 0, 10], ['U1', 200, 26], ['U1', 400, 43], ['U1', 600, 59], ['U1', 800, 76],
      ['U2', 0, 11], ['U2', 200, 24], ['U2', 400, 38], ['U2', 600, 51], ['U2', 800, 65],
      ['U3', 0, 9], ['U3', 200, 28], ['U3', 400, 48], ['U3', 600, 68], ['U3', 800, 86],
      ['U4', 0, 10], ['U4', 200, 22], ['U4', 400, 35], ['U4', 600, 49], ['U4', 800, 61],
    ],
  },
  lloyd: {
    label: 'Lloyd-Lipow 포화형 (증가형)',
    threshold: 100,
    direction: 'increasing',
    rows: [
      ['U1', 10, 72], ['U1', 20, 96], ['U1', 40, 108], ['U1', 80, 114], ['U1', 120, 116],
      ['U2', 10, 68], ['U2', 20, 94], ['U2', 40, 107], ['U2', 80, 113.5], ['U2', 120, 115.7],
      ['U3', 10, 64], ['U3', 20, 92], ['U3', 40, 106], ['U3', 80, 113], ['U3', 120, 115.3],
      ['U4', 10, 76], ['U4', 20, 98], ['U4', 40, 109], ['U4', 80, 114.5], ['U4', 120, 116.3],
    ],
  },
  battery: {
    label: '배터리 용량 열화 (감소형)',
    threshold: 80,
    direction: 'decreasing',
    rows: [
      ['B1', 0, 100], ['B1', 200, 96.4], ['B1', 400, 92.6], ['B1', 600, 88.9], ['B1', 800, 85.2],
      ['B2', 0, 100], ['B2', 200, 95.8], ['B2', 400, 91.5], ['B2', 600, 87.1], ['B2', 800, 82.9],
      ['B3', 0, 100], ['B3', 200, 96.9], ['B3', 400, 93.8], ['B3', 600, 90.6], ['B3', 800, 87.5],
      ['B4', 0, 100], ['B4', 200, 95.3], ['B4', 400, 90.7], ['B4', 600, 86.2], ['B4', 800, 81.6],
    ],
  },
};

function makeADTSample() {
  const K_B = 8.617333262145e-5;
  const rows = [];
  const specs = [
    ['L1', 85, 0.90], ['L2', 85, 1.00], ['L3', 85, 1.12],
    ['L4', 105, 0.92], ['L5', 105, 1.05], ['L6', 105, 1.08],
    ['L7', 125, 0.94], ['L8', 125, 1.00], ['L9', 125, 1.10],
  ];
  for (const [id, temp, mult] of specs) {
    const b = 5e5 * Math.exp(-0.6 / (K_B * (temp + 273.15))) * mult;
    for (const t of [0, 100, 200, 300, 400]) {
      rows.push([id, temp, t, parseFloat((10 + b * t).toFixed(3))]);
    }
  }
  return rows;
}

const localState = {
  subTab: 'general',
  sampleKey: 'linear',
  threshold: 100,
  direction: 'increasing',
  model: 'auto',
  dist: 'weibull',
  generalRows: GENERAL_SAMPLES.linear.rows.map(r => r.slice()),
  useTemp: 25,
  adtThreshold: 50,
  adtDirection: 'increasing',
  adtPath: 'linear',
  adtDist: 'weibull',
  adtRows: makeADTSample(),
  confidence: 95,
};

function flushGrid() {
  if (!_hot || !_hotTab) return;
  try {
    const data = _hot.getData().map(r => r.slice());
    if (_hotTab === 'general') localState.generalRows = data;
    else if (_hotTab === 'adt') localState.adtRows = data;
  } catch {
    // 그리드 정리 중 오류 무시
  }
}

export function getSessionSnapshot() {
  flushGrid();
  return {
    ...localState,
    generalRows: localState.generalRows.map(r => r.slice()),
    adtRows: localState.adtRows.map(r => r.slice()),
  };
}

export function restoreSessionSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  const { generalRows, adtRows, ...rest } = snap;
  Object.assign(localState, rest);
  if (Array.isArray(generalRows) && generalRows.length > 0) {
    localState.generalRows = generalRows.map(r => r.slice());
  }
  if (Array.isArray(adtRows) && adtRows.length > 0) {
    localState.adtRows = adtRows.map(r => r.slice());
  }
}

export function mountDegradationView(container, ctx, subTab = null) {
  if (subTab === 'general' || subTab === 'adt') localState.subTab = subTab;
  renderShell(container, ctx);
}

export function unmountDegradationView() {
  flushGrid();
  if (_hot) { _hot.destroy(); _hot = null; _hotTab = null; }
  Charts.destroyAll();
}

function renderShell(container, ctx) {
  flushGrid();
  if (_hot) { _hot.destroy(); _hot = null; _hotTab = null; }
  Charts.destroyAll();

  container.innerHTML = `
    <div class="sub-tabs">
      <button type="button" class="sub-tab-btn${localState.subTab === 'general' ? ' active' : ''}" data-sub="general">일반 열화 분석</button>
      <button type="button" class="sub-tab-btn${localState.subTab === 'adt' ? ' active' : ''}" data-sub="adt">가속 열화 분석 (ADT)</button>
    </div>
    <div id="deg-body"></div>
  `;
  container.querySelectorAll('.sub-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      flushGrid();
      localState.subTab = btn.dataset.sub;
      if (ctx.syncSubTab) ctx.syncSubTab('degradation', localState.subTab);
      renderShell(container, ctx);
    });
  });

  const body = container.querySelector('#deg-body');
  if (localState.subTab === 'general') renderGeneral(body, ctx);
  else renderADT(body, ctx);
}

function renderGeneral(body, ctx) {
  const unit = ctx.state.unit;
  const sample = GENERAL_SAMPLES[localState.sampleKey];

  body.innerHTML = `<div class="grid-cols-1-2">
    <div class="glass-card">
      <h3 class="section-title">일반 열화 데이터 입력</h3>
      <div class="grid-2">
        <div>${labelWithHelp('고장 임계값', '이 값에 도달하면 고장으로 판정합니다.', 'deg-thr')}<input type="number" id="deg-thr" value="${localState.threshold}" step="1"></div>
        <div>${labelWithHelp('변화 방향', '증가 열화(저항 증가 등) 또는 감소 열화(출력 저하 등)', 'deg-dir')}
          <select id="deg-dir">
            <option value="increasing"${localState.direction === 'increasing' ? ' selected' : ''}>증가 열화 (↑)</option>
            <option value="decreasing"${localState.direction === 'decreasing' ? ' selected' : ''}>감소 열화 (↓)</option>
          </select>
        </div>
      </div>

      <details class="adv-panel">
        <summary>모델 옵션 (<span id="deg-adv-sum">${escHtml(localState.model)} · ${escHtml(localState.dist)} · ${localState.confidence}%</span>)</summary>
        <div class="adv-panel-body">
          <div class="grid-3">
            <div>${labelWithHelp('경로 모델', '자동(R² 최고) 또는 특정 모델 선택', 'deg-mod')}
              <select id="deg-mod">
                <option value="auto"${localState.model === 'auto' ? ' selected' : ''}>자동 (공통 최적 AICc)</option>
                <option value="linear"${localState.model === 'linear' ? ' selected' : ''}>Linear</option>
                <option value="sqrt"${localState.model === 'sqrt' ? ' selected' : ''}>Square Root</option>
                <option value="log"${localState.model === 'log' ? ' selected' : ''}>Logarithmic</option>
                <option value="power"${localState.model === 'power' ? ' selected' : ''}>Power</option>
                <option value="exponential"${localState.model === 'exponential' ? ' selected' : ''}>Exponential</option>
                <option value="lloyd"${localState.model === 'lloyd' ? ' selected' : ''}>Lloyd-Lipow</option>
                <option value="gompertz"${localState.model === 'gompertz' ? ' selected' : ''}>Gompertz</option>
              </select>
            </div>
            <div>${labelWithHelp('추정 수명 분포', '가상 수명에 적합할 분포입니다.', 'deg-dist')}
              <select id="deg-dist">
                <option value="weibull"${localState.dist === 'weibull' ? ' selected' : ''}>Weibull 2P</option>
                <option value="lognormal"${localState.dist === 'lognormal' ? ' selected' : ''}>Lognormal 2P</option>
                <option value="normal"${localState.dist === 'normal' ? ' selected' : ''}>Normal 2P</option>
                <option value="exponential"${localState.dist === 'exponential' ? ' selected' : ''}>Exponential 1P</option>
              </select>
            </div>
            <div>${labelWithHelp('신뢰수준 (CI)', '수명 분포 신뢰구간 수준입니다.', 'deg-conf')}<div class="input-with-unit"><input type="number" id="deg-conf" value="${localState.confidence}" min="50" max="99.9" step="1"><span class="input-unit">%</span></div></div>
          </div>
        </div>
      </details>

      <div class="toolbar-compact">
        <select id="deg-sample-sel" class="toolbar-select" style="min-width:150px">
          ${Object.entries(GENERAL_SAMPLES).map(([k, s]) => `<option value="${k}"${k === localState.sampleKey ? ' selected' : ''}>${escHtml(s.label)}</option>`).join('')}
        </select>
        <button type="button" id="deg-load-sample" class="btn btn-secondary btn-xs">적용</button>
        <details class="compact-menu">
          <summary class="btn btn-secondary btn-xs">가져오기 ▾</summary>
          <div class="menu-popover">
            <button type="button" id="deg-paste" class="menu-item">클립보드 붙여넣기</button>
            <label class="menu-item">Excel / CSV 파일<input type="file" id="deg-file" accept=".xlsx,.xls,.csv" style="display:none"></label>
            <button type="button" id="deg-csv-tpl" class="menu-item">샘플 양식(CSV) 다운로드</button>
          </div>
        </details>
        <div class="btn-group-inline">
          <button type="button" id="deg-add-row" class="btn btn-secondary btn-xs">행 +</button>
          <button type="button" id="deg-del-row" class="btn btn-secondary btn-xs">행 −</button>
        </div>
      </div>

      <div id="deg-hot" style="margin-top:0.7rem;max-width:100%;overflow:hidden"></div>
      <div id="deg-err" style="display:none;margin-top:0.75rem"></div>
      <button type="button" id="deg-run" class="btn btn-primary" style="width:100%;margin-top:1rem">열화 분석 실행</button>
    </div>
    <div id="deg-result" class="glass-card"></div>
  </div>`;

  const initGrid = (rows) => {
    if (_hot) { _hot.destroy(); _hot = null; _hotTab = null; }
    const el = body.querySelector('#deg-hot');
    if (typeof window.Handsontable === 'undefined') return;
    _hot = new window.Handsontable(el, {
      data: rows.map(r => r.slice()),
      colHeaders: ['시료ID', unit === '시간' ? '시간 (h)' : `시간(${unit})`, '측정값'],
      rowHeaders: true,
      height: 270,
      width: '100%',
      stretchH: 'all',
      minSpareRows: 2,
      licenseKey: 'non-commercial-and-evaluation',
    });
    _hotTab = 'general';
  };
  initGrid(localState.generalRows || sample.rows);

  const run = () => {
    const errEl = body.querySelector('#deg-err');
    clearInlineError(errEl);
    try {
      localState.threshold = parseFloat(body.querySelector('#deg-thr').value);
      localState.direction = body.querySelector('#deg-dir').value;
      localState.model = body.querySelector('#deg-mod').value;
      localState.dist = body.querySelector('#deg-dist').value;
      localState.confidence = parseFloat(body.querySelector('#deg-conf').value) || 95;
      flushGrid();

      const rows = (localState.generalRows || sample.rows)
        .filter(r => r[0] && r[1] !== null && r[2] !== null && r[1] !== '' && r[2] !== '')
        .map(r => ({ id: String(r[0]), time: parseFloat(r[1]), value: parseFloat(r[2]) }))
        .filter(r => Number.isFinite(r.time) && Number.isFinite(r.value));

      const res = analyzeGeneral(rows, {
        threshold: localState.threshold,
        direction: localState.direction,
        selectedModel: localState.model,
        lifetimeDistModel: localState.dist,
        confidence: localState.confidence / 100,
      });
      const insight = explainDegradation(res, unit);
      const b10 = res.lifetimeDist?.bxLife?.B10;

      const degAdv = body.querySelector('#deg-adv-sum');
      if (degAdv) degAdv.textContent = `${localState.model} · ${localState.dist} · ${localState.confidence}%`;

      const degFormula = formulaStep('최적 글로벌 모델', `D(t) \\approx ${res.globalModels[0] ? `${res.globalModels[0].a.toFixed(3)} + ${res.globalModels[0].b.toFixed(4)}\\,g(t)\\; (R^2=${res.globalModels[0].r2.toFixed(4)})` : '-'}`);

      const resEl = body.querySelector('#deg-result');
      resEl.innerHTML = `
        ${renderMetricStrip([
          { label: '시료 / 추정 수', value: `${res.summary.nUnits} / ${res.summary.nLifetimesEstimated}` },
          { label: '중앙 수명', value: fmtNum(res.summary.medianLifetime, 1), tone: 'accent' },
          { label: 'B10 수명', value: b10 ? fmtNum(b10.estimate, 1) : '—', tone: 'success' },
          { label: '최적 R²', value: res.globalModels[0] ? res.globalModels[0].r2.toFixed(4) : '—' },
        ])}
        ${renderInsightCard(insight, 'deg')}

        <div class="seg-tabs">
          <button type="button" class="seg-btn active" data-pane="paths">열화 경로 · 추정 F(t)</button>
          <button type="button" class="seg-btn" data-pane="models">모델 비교 · 시료별 수명</button>
        </div>

        <div class="seg-pane active" data-pane="paths">
          <h4 class="chart-title">시료별 열화 경로 및 임계값 도달 예측</h4>
          <div class="chart-container" style="height:270px"><canvas id="deg-chart"></canvas></div>
          ${res.lifetimeDist?.plotData ? `
          <div style="margin-top:1rem">
            <h4 class="chart-title">추정 수명 분포 F(t) (${escHtml(localState.dist)})</h4>
            <div class="chart-container" style="height:230px"><canvas id="deg-cdf-chart"></canvas></div>
          </div>` : ''}
        </div>

        <div class="seg-pane" data-pane="models">
          <h4 class="chart-title">7개 열화 경로 모델 비교 (동일 로트 공통 적용 · 행 클릭으로 전환)</h4>
          <div class="table-wrapper" style="margin-bottom:0.9rem"><table class="compact-ci-table">
            <thead><tr><th>모델</th><th>절편 (a)</th><th>기울기 (b)</th><th>R²</th><th>수정 R²</th></tr></thead>
            <tbody>${res.globalModels.map(m => {
              const active = m.model === (localState.model === 'auto' ? res.selectedCommonModel : localState.model);
              return `<tr class="js-deg-model${active ? ' row-selected' : ''}" data-model="${escHtml(m.model)}" style="cursor:pointer">
                <td><strong>${escHtml(m.label)}</strong>${m.best ? ' <span class="badge-star">최적</span>' : ''}</td>
                <td>${fmtNum(m.a, 3)}</td>
                <td>${fmtNum(m.b, 4)}</td>
                <td>${(m.meanR2 ?? m.r2).toFixed(4)}</td>
                <td><strong>${Number.isFinite(m.meanAdjR2 ?? m.adjR2) ? (m.meanAdjR2 ?? m.adjR2).toFixed(4) : '—'}</strong></td>
              </tr>`;
            }).join('')}</tbody>
          </table></div>
          <h4 class="chart-title">시료별 적합 결과 및 추정 수명 (공통 모델: ${escHtml(res.selectedCommonModel || localState.model)})</h4>
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table class="compact-ci-table">
              <thead><tr><th>시료</th><th>적용 모델</th><th>R²</th><th>추정 수명 (${escHtml(unit === '시간' ? 'h' : unit)})</th></tr></thead>
              <tbody>${res.units.map(u => `<tr>
                <td><strong>${escHtml(u.id)}</strong></td>
                <td>${escHtml(u.bestModel?.label || '—')}</td>
                <td>${u.bestModel ? u.bestModel.r2.toFixed(4) : '—'}</td>
                <td>${u.lifetime !== null ? fmtNum(u.lifetime, 1) : (u.status === 'already_failed' ? '초기 고장' : '미도달 (중단)')}</td>
              </tr>`).join('')}</tbody>
            </table>
          </div>
          <div class="formula-section">${degFormula}</div>
        </div>
      `;
      bindCommonInteractions(resEl);
      initSegmentTabs(resEl, (paneId) => {
        if (paneId === 'paths') Charts.resizeAll();
        if (paneId === 'models') renderKaTeX(resEl);
      });
      const maxT = Math.max(...rows.map(d => d.time), ...res.lifetimes.filter(t => t < Math.max(...rows.map(d => d.time)) * 4)) * 1.15;
      Charts.drawDegradationPaths('deg-chart', res.units, localState.threshold, maxT, predictDegradationPath, unit);
      if (res.lifetimeDist?.plotData) {
        const pd = res.lifetimeDist.plotData;
        Charts.drawLifeCurve('deg-cdf-chart', { x: pd.x, y: pd.cdf, lower: pd.cdfLower, upper: pd.cdfUpper, label: 'F(t) 추정 불신뢰도', color: '#ef4444', unit, yAsPercent: true, yTitle: 'F(t) (%)' });
      }
      resEl.querySelectorAll('.js-deg-model').forEach(tr => {
        tr.addEventListener('click', () => {
          localState.model = tr.dataset.model;
          body.querySelector('#deg-mod').value = localState.model;
          run();
        });
      });
    } catch (e) {
      renderInlineError(errEl, e.message, {
        resetLabel: '기본 샘플로 초기화',
        onReset: () => {
          const s = GENERAL_SAMPLES.linear;
          localState.sampleKey = 'linear';
          localState.threshold = s.threshold;
          localState.direction = s.direction;
          localState.generalRows = s.rows.map(r => r.slice());
          body.querySelector('#deg-thr').value = s.threshold;
          body.querySelector('#deg-dir').value = s.direction;
          initGrid(localState.generalRows);
          run();
        },
      });
    }
  };

  body.querySelector('#deg-csv-tpl').addEventListener('click', () => {
    const unitShort = unit === '시간' ? 'h' : unit;
    downloadCSV('rea-degradation-template.csv', ['시료ID', `시간(${unitShort})`, '측정값'], GENERAL_SAMPLES[localState.sampleKey].rows);
    showToast('일반 열화 CSV 샘플 양식을 다운로드했습니다.');
  });

  body.querySelector('#deg-load-sample').addEventListener('click', () => {
    localState.sampleKey = body.querySelector('#deg-sample-sel').value;
    const s = GENERAL_SAMPLES[localState.sampleKey];
    localState.threshold = s.threshold;
    localState.direction = s.direction;
    localState.generalRows = s.rows.map(r => r.slice());
    body.querySelector('#deg-thr').value = s.threshold;
    body.querySelector('#deg-dir').value = s.direction;
    initGrid(localState.generalRows);
    run();
  });
  body.querySelector('#deg-add-row').addEventListener('click', () => {
    if (!_hot) return;
    localState.generalRows = [..._hot.getData(), ['', '', '']];
    _hot.loadData(localState.generalRows);
  });
  body.querySelector('#deg-del-row').addEventListener('click', () => {
    if (!_hot || _hot.countRows() <= 2) return;
    localState.generalRows = _hot.getData().slice(0, -1);
    _hot.loadData(localState.generalRows);
  });
  body.querySelector('#deg-paste').addEventListener('click', () => {
    openPasteModal({
      title: '열화 데이터 붙여넣기',
      placeholder: 'U1\t0\t10\nU1\t200\t26\nU2\t0\t11',
      onApply: (text) => {
        const parsed = parseTabularText(text);
        if (parsed.rows.length > 0 && _hot) {
          const loadedCount = parsed.rows.length;
          const copy = parsed.rows.map(r => r.slice());
          localState.generalRows = copy.map(r => r.slice());
          _hot.loadData(copy);
          showToast(`${loadedCount}개 행을 불러와 분석했습니다.`);
          run();
        }
      },
    });
  });
  body.querySelector('#deg-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || typeof window.XLSX === 'undefined' || !_hot) {
      e.target.value = '';
      return;
    }
    const wb = window.XLSX.read(await file.arrayBuffer());
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    const dataOnly = rows.filter(r => r.length >= 3 && !Number.isNaN(Number(r[1])));
    if (dataOnly.length > 0) {
      const loadedCount = dataOnly.length;
      const copy = dataOnly.map(r => r.slice());
      localState.generalRows = copy.map(r => r.slice());
      _hot.loadData(copy);
      showToast(`${file.name}에서 ${loadedCount}개 행을 불러와 분석했습니다.`);
      run();
    }
    e.target.value = '';
  });
  ['#deg-dir', '#deg-mod', '#deg-dist', '#deg-conf'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('change', run);
  });
  ['#deg-thr', '#deg-conf'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); run(); }
    });
  });
  body.querySelector('#deg-run').addEventListener('click', run);
  bindCommonInteractions(body);
  run();
}

function renderADT(body, ctx) {
  const unit = ctx.state.unit;
  body.innerHTML = `<div class="grid-cols-1-2">
    <div class="glass-card">
      <h3 class="section-title">가속 열화(ADT) 데이터 입력</h3>
      <div class="grid-2">
        <div>${labelWithHelp('고장 임계값', '성능이 이 값에 도달하면 고장으로 봅니다.', 'adt-thr')}<input type="number" id="adt-thr" value="${localState.adtThreshold}" step="1"></div>
        <div>${labelWithHelp('사용 온도 (°C)', '외삽할 현장 온도입니다.', 'adt-use')}<input type="number" id="adt-use" value="${localState.useTemp}" step="1"></div>
      </div>

      <details class="adv-panel">
        <summary>모델 옵션 (<span id="adt-adv-sum">${escHtml(localState.adtPath)} · ${escHtml(localState.adtDist)} · ${localState.confidence}%</span>)</summary>
        <div class="adv-panel-body">
          <div class="grid-2">
            <div>${labelWithHelp('열화 경로 모델', '시료별 시간에 따른 열화 형태', 'adt-path')}
              <select id="adt-path">
                <option value="linear"${localState.adtPath === 'linear' ? ' selected' : ''}>Linear</option>
                <option value="exponential"${localState.adtPath === 'exponential' ? ' selected' : ''}>Exponential</option>
                <option value="sqrt"${localState.adtPath === 'sqrt' ? ' selected' : ''}>Square Root</option>
              </select>
            </div>
            <div>${labelWithHelp('방향', '증가 또는 감소 열화', 'adt-dir')}
              <select id="adt-dir">
                <option value="increasing"${localState.adtDirection === 'increasing' ? ' selected' : ''}>증가 열화 (↑)</option>
                <option value="decreasing"${localState.adtDirection === 'decreasing' ? ' selected' : ''}>감소 열화 (↓)</option>
              </select>
            </div>
          </div>
          <div class="grid-2" style="margin-top:0.65rem">
            <div>${labelWithHelp('수명 분포', '사용조건 가상 수명 분포', 'adt-dist')}
              <select id="adt-dist">
                <option value="weibull"${localState.adtDist === 'weibull' ? ' selected' : ''}>Weibull 2P</option>
                <option value="lognormal"${localState.adtDist === 'lognormal' ? ' selected' : ''}>Lognormal 2P</option>
              </select>
            </div>
            <div>${labelWithHelp('신뢰수준 (CI)', 'Ea 및 수명 분포 신뢰구간 수준입니다.', 'adt-conf')}<div class="input-with-unit"><input type="number" id="adt-conf" value="${localState.confidence}" min="50" max="99.9" step="1"><span class="input-unit">%</span></div></div>
          </div>
        </div>
      </details>

      <div class="toolbar-compact">
        <details class="compact-menu compact-menu-left">
          <summary class="btn btn-secondary btn-xs">가져오기 ▾</summary>
          <div class="menu-popover">
            <button type="button" id="adt-paste" class="menu-item">클립보드 붙여넣기</button>
            <label class="menu-item">Excel / CSV 파일<input type="file" id="adt-file" accept=".xlsx,.xls,.csv" style="display:none"></label>
            <button type="button" id="adt-csv-tpl" class="menu-item">샘플 양식(CSV) 다운로드</button>
          </div>
        </details>
        <button type="button" id="adt-sample" class="btn btn-secondary btn-xs">샘플 복원</button>
        <div class="btn-group-inline" style="margin-left:auto">
          <button type="button" id="adt-add-row" class="btn btn-secondary btn-xs">행 +</button>
          <button type="button" id="adt-del-row" class="btn btn-secondary btn-xs">행 −</button>
        </div>
      </div>
      <div id="adt-hot" style="margin-top:0.65rem;max-width:100%;overflow:hidden"></div>
      <div id="adt-err" style="display:none;margin-top:0.75rem"></div>
      <button type="button" id="adt-run" class="btn btn-primary" style="width:100%;margin-top:1rem">ADT 가속 열화 분석 실행</button>
    </div>
    <div id="adt-result" class="glass-card"></div>
  </div>`;

  if (!Array.isArray(localState.adtRows) || localState.adtRows.length === 0) {
    localState.adtRows = makeADTSample();
  }
  if (typeof window.Handsontable !== 'undefined') {
    _hot = new window.Handsontable(body.querySelector('#adt-hot'), {
      data: localState.adtRows.map(r => r.slice()),
      colHeaders: ['시료ID', '온도(°C)', unit === '시간' ? '시간 (h)' : `시간(${unit})`, '열화량'],
      rowHeaders: true,
      height: 280,
      width: '100%',
      stretchH: 'all',
      minSpareRows: 2,
      licenseKey: 'non-commercial-and-evaluation',
    });
    _hotTab = 'adt';
  }

  const run = () => {
    const errEl = body.querySelector('#adt-err');
    clearInlineError(errEl);
    try {
      localState.adtThreshold = parseFloat(body.querySelector('#adt-thr').value);
      localState.useTemp = parseFloat(body.querySelector('#adt-use').value);
      localState.confidence = parseFloat(body.querySelector('#adt-conf').value) || 95;
      localState.adtPath = body.querySelector('#adt-path').value;
      localState.adtDist = body.querySelector('#adt-dist').value;
      localState.adtDirection = body.querySelector('#adt-dir').value;
      flushGrid();

      const data = localState.adtRows
        .filter(r => r[0] && r[1] !== null && r[2] !== null && r[3] !== null)
        .map(r => ({ id: String(r[0]), stress: parseFloat(r[1]), time: parseFloat(r[2]), value: parseFloat(r[3]) }))
        .filter(r => Number.isFinite(r.stress) && Number.isFinite(r.time) && Number.isFinite(r.value));

      const res = analyzeADT(data, {
        threshold: localState.adtThreshold,
        direction: localState.adtDirection,
        useTemp: localState.useTemp,
        pathModel: localState.adtPath,
        lifetimeDist: localState.adtDist,
        confidence: localState.confidence / 100,
      });
      const insight = explainADT(res, unit);
      const b10 = res.distributionFit?.bxLife?.B10;

      const adtAdv = body.querySelector('#adt-adv-sum');
      if (adtAdv) adtAdv.textContent = `${localState.adtPath} · ${localState.adtDist} · ${localState.confidence}%`;

      const adtFormula = localState.adtPath === 'sqrt'
        ? formulaStep('개별 시료 Arrhenius OLS (확산 √t 시간 가속)', `\\ln|b_i| = ${res.intercept.toFixed(4)} ${res.slope >= 0 ? '+' : ''}${res.slope.toFixed(4)}\\left(\\frac{1000}{T_{K,i}}\\right) \\Rightarrow E_a = -2\\cdot\\text{slope}\\cdot 1000 k_B = ${res.Ea.toFixed(4)}\\,\\text{eV}`) +
          formulaStep(`사용 온도(${res.useTemp}°C) 외삽`, `b_{\\text{use}} = ${res.b_use.toExponential(4)}/\\sqrt{\\text{${escHtml(unit)}}},\\quad b_{\\text{use},i} = \\frac{b_i}{\\sqrt{AF(T_i \\to ${res.useTemp}^\\circ\\text{C})}}`)
        : formulaStep('개별 시료 Arrhenius OLS', `\\ln|b_i| = ${res.intercept.toFixed(4)} ${res.slope >= 0 ? '+' : ''}${res.slope.toFixed(4)}\\left(\\frac{1000}{T_{K,i}}\\right) \\Rightarrow E_a = ${res.Ea.toFixed(4)}\\,\\text{eV}`) +
          formulaStep(`사용 온도(${res.useTemp}°C) 외삽`, `b_{\\text{use}} = ${res.b_use.toExponential(4)}/\\text{${escHtml(unit)}},\\quad b_{\\text{use},i} = \\frac{b_i}{AF(T_i \\to ${res.useTemp}^\\circ\\text{C})}`);

      const resEl = body.querySelector('#adt-result');
      const unitShort = unit === '시간' ? 'h' : unit;
      resEl.innerHTML = `
        ${renderMetricStrip([
          { label: '활성화 에너지 (Ea)', value: `${res.Ea.toFixed(3)} eV`, tone: 'accent', sub: `CI ${fmtCI(res.EaCI[0], res.EaCI[1], 3)}` },
          { label: 'Arrhenius R²', value: res.altR2.toFixed(4) },
          { label: `B10 / B50 (${res.useTemp}°C)`, value: b10 ? `${fmtInt(b10.estimate)} ${unitShort}` : '—', tone: 'success', sub: res.medianLifetime ? `중앙수명(B50): ${fmtInt(res.medianLifetime)} ${unitShort}` : '' },
          { label: '보수적 B10 (Ea 하한)', value: res.conservativeB10 ? `${fmtInt(res.conservativeB10)} ${unitShort}` : '—', tone: 'warning', sub: Number.isFinite(res.conservativeEa) ? `Ea 하한 ${res.conservativeEa.toFixed(3)} eV` : '' },
        ])}
        ${renderInsightCard(insight, 'adt')}

        <div class="seg-tabs">
          <button type="button" class="seg-btn active" data-pane="charts">3단계 분석 차트</button>
          <button type="button" class="seg-btn" data-pane="table">시료별 외삽 수명 · 수식</button>
        </div>

        <div class="seg-pane active" data-pane="charts">
          <div style="margin-bottom:1rem">
            <h4 class="chart-title">① 온도별 원본 열화 경로 (시간 vs 열화량)</h4>
            <div class="chart-container" style="height:230px"><canvas id="adt-raw-chart"></canvas></div>
          </div>
          <div class="grid-2">
            <div>
              <h4 class="chart-title">② Arrhenius 적합선 (1000/T vs ln|b|)</h4>
              <div class="chart-container" style="height:240px"><canvas id="adt-arr-chart"></canvas></div>
            </div>
            <div>
              <h4 class="chart-title">③ 사용 조건(${res.useTemp}°C) F(t) (${escHtml(localState.adtDist)})</h4>
              <div class="chart-container" style="height:240px"><canvas id="adt-cdf-chart"></canvas></div>
            </div>
          </div>
          <p class="muted-text" style="font-size:0.75rem;margin-top:0.65rem">※ 2단계 근사법 특성상 <code>Ea</code> 추정 불확실성은 <code>F(t)</code> 신뢰구간에 직접 전파되지 않습니다. 보수적 설계 시 상단의 <strong>Ea 하한 기준 보수적 B10</strong>을 함께 참고하세요.</p>
        </div>

        <div class="seg-pane" data-pane="table">
          <div class="table-wrapper" style="margin-bottom:0.85rem">
            <table class="compact-ci-table">
              <thead><tr><th>시료</th><th>온도</th><th>열화 속도 (bᵢ)</th><th>AF</th><th>예측 가상 수명 (${escHtml(unitShort)})</th></tr></thead>
              <tbody>${res.unitsWithLifetimes.map(u => `<tr>
                <td><strong>${escHtml(u.id)}</strong></td>
                <td>${u.stress}°C</td>
                <td>${u.b_est.toExponential(3)}</td>
                <td>${fmtNum(u.af, 1)}×</td>
                <td>${fmtInt(u.tPseudo)}</td>
              </tr>`).join('')}</tbody>
            </table>
          </div>
          <div class="formula-section">${adtFormula}</div>
        </div>
        <div style="margin-top:0.85rem;display:flex;justify-content:flex-end">
          <button type="button" id="adt-to-acc" class="btn btn-secondary btn-sm">
            추정 Ea·β로 가속 시험 설계 →
          </button>
        </div>
      `;
      bindCommonInteractions(resEl);
      initSegmentTabs(resEl, (paneId) => {
        if (paneId === 'charts') Charts.resizeAll();
        if (paneId === 'table') renderKaTeX(resEl);
      });
      resEl.querySelector('#adt-to-acc')?.addEventListener('click', () => {
        ctx.navigateTo('acceleration', 'design', {
          fromADT: {
            ea: res.Ea,
            beta: res.distributionFit?.params?.beta,
            useTemp: res.useTemp,
            targetLife: b10?.estimate,
          },
        });
      });
      Charts.drawADTRawPaths('adt-raw-chart', res, unit);
      Charts.drawADTArrhenius('adt-arr-chart', res);
      if (res.distributionFit?.plotData) {
        const pd = res.distributionFit.plotData;
        Charts.drawLifeCurve('adt-cdf-chart', { x: pd.x, y: pd.cdf, lower: pd.cdfLower, upper: pd.cdfUpper, label: `F(t) 예측 불신뢰도 (${Math.round(localState.confidence)}% CI)`, color: Charts.getAccentColor(), unit, yAsPercent: true, yTitle: 'F(t) (%)' });
      }
    } catch (e) {
      renderInlineError(errEl, e.message, {
        resetLabel: '기본 샘플로 초기화',
        onReset: () => {
          localState.adtRows = makeADTSample();
          if (_hot) _hot.loadData(localState.adtRows.map(r => r.slice()));
          run();
        },
      });
    }
  };

  body.querySelector('#adt-csv-tpl').addEventListener('click', () => {
    const unitShort = unit === '시간' ? 'h' : unit;
    downloadCSV('rea-adt-template.csv', ['시료ID', '온도(°C)', `시간(${unitShort})`, '열화량'], makeADTSample());
    showToast('ADT CSV 샘플 양식을 다운로드했습니다.');
  });

  body.querySelector('#adt-sample').addEventListener('click', () => {
    localState.adtRows = makeADTSample();
    if (_hot) _hot.loadData(localState.adtRows.map(r => r.slice()));
    run();
  });
  body.querySelector('#adt-add-row').addEventListener('click', () => {
    if (!_hot) return;
    localState.adtRows = [..._hot.getData(), ['', '', '', '']];
    _hot.loadData(localState.adtRows);
  });
  body.querySelector('#adt-del-row').addEventListener('click', () => {
    if (!_hot || _hot.countRows() <= 2) return;
    localState.adtRows = _hot.getData().slice(0, -1);
    _hot.loadData(localState.adtRows);
  });
  body.querySelector('#adt-paste').addEventListener('click', () => {
    openPasteModal({
      title: 'ADT 가속 열화 데이터 붙여넣기',
      placeholder: 'L1\t85\t0\t10\nL1\t85\t100\t12.5',
      onApply: (text) => {
        const parsed = parseTabularText(text);
        if (parsed.rows.length > 0 && _hot) {
          const loadedCount = parsed.rows.length;
          const copy = parsed.rows.map(r => r.slice());
          localState.adtRows = copy.map(r => r.slice());
          _hot.loadData(copy);
          showToast(`${loadedCount}개 행을 불러와 분석했습니다.`);
          run();
        }
      },
    });
  });
  body.querySelector('#adt-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || typeof window.XLSX === 'undefined' || !_hot) {
      e.target.value = '';
      return;
    }
    const wb = window.XLSX.read(await file.arrayBuffer());
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
    const dataOnly = rows.filter(r => r.length >= 4 && !Number.isNaN(Number(r[1])));
    if (dataOnly.length > 0) {
      const loadedCount = dataOnly.length;
      const copy = dataOnly.map(r => r.slice());
      localState.adtRows = copy.map(r => r.slice());
      _hot.loadData(copy);
      showToast(`${file.name}에서 ${loadedCount}개 행을 불러와 분석했습니다.`);
      run();
    }
    e.target.value = '';
  });
  ['#adt-path', '#adt-dir', '#adt-dist', '#adt-conf'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('change', run);
  });
  ['#adt-thr', '#adt-use', '#adt-conf'].forEach(sel => {
    body.querySelector(sel)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); run(); }
    });
  });
  body.querySelector('#adt-run').addEventListener('click', run);
  bindCommonInteractions(body);
  run();
}
