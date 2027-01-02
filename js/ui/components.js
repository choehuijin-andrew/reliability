/**
 * components.js — 공용 UI 컴포넌트, 포맷터, 인사이트 카드, KaTeX & 클립보드 헬퍼
 */

const _boundTooltips = new WeakSet();
const _boundMenuItems = new WeakSet();
const _boundMenuDetails = new WeakSet();
const _boundInputs = new WeakSet();
const _boundSelects = new WeakSet();
const _boundTooltipContainers = new WeakSet();
const _boundCopyReport = new WeakSet();
const _boundCopyOneLine = new WeakSet();
const _boundPresetChips = new WeakSet();

const PARAM_PRESETS = {
  ea: [
    { val: 0.7, label: '0.7 eV', desc: '반도체 고온 마모 (HTOL)' },
    { val: 0.9, label: '0.9 eV', desc: '수분·전극 부식 (HAST/THB)' },
    { val: 0.6, label: '0.6 eV', desc: '일렉트로마이그레이션 (EM)' },
    { val: 0.5, label: '0.5 eV', desc: '솔더 크리프 (HTSL)' },
    { val: 1.0, label: '1.0 eV', desc: '산화막 파괴 (TDDB)' },
  ],
  beta: [
    { val: 0.7, label: 'β = 0.7', desc: '초기 고장 (번인·불량 유출)' },
    { val: 1.0, label: 'β = 1.0', desc: '우발 고장 (지수분포)' },
    { val: 1.5, label: 'β = 1.5', desc: '초기 마모 (보수적 설계)' },
    { val: 2.0, label: 'β = 2.0', desc: '일반 마모·열화' },
    { val: 3.0, label: 'β = 3.0', desc: '피로·베어링·기계 마모' },
  ],
  m: [
    { val: 1.5, label: 'm = 1.5', desc: '보수적 설계 기본값' },
    { val: 1.9, label: 'm = 1.9', desc: '유연 솔더 (SnPb)' },
    { val: 2.2, label: 'm = 2.2', desc: '무연 솔더 (SAC305)' },
    { val: 2.5, label: 'm = 2.5', desc: '고신뢰 무연 솔더' },
    { val: 3.5, label: 'm = 3.5', desc: '와이어 본딩·금속 피로' },
  ],
  n_peck: [
    { val: 1.5, label: 'n = 1.5', desc: '보수적 설계 기본값' },
    { val: 2.7, label: 'n = 2.7', desc: '표준 습도 가속 (보수)' },
    { val: 3.0, label: 'n = 3.0', desc: '에폭시 패키지 표준 (Peck)' },
    { val: 4.0, label: 'n = 4.0', desc: '고습 민감 센서/보호막' },
  ],
};

const NEGATIVE_ALLOWED_IDS = new Set([
  'acc-tu', 'acc-ts', 'acc-tmu', 'acc-tms', 'acc-ey-b', 'acc-ey-su', 'acc-ey-ss', 'deg-thr', 'adt-thr', 'dest-thr',
]);

function closeAllTooltips() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.tooltip-popup.show').forEach(p => p.classList.remove('show'));
}

export function clampPopoverToViewport(det) {
  if (!det || typeof window === 'undefined') return;
  const pop = det.querySelector('.menu-popover');
  if (!pop) return;
  pop.style.left = '';
  pop.style.right = '';
  pop.style.top = '';
  pop.style.bottom = '';
  pop.style.transform = '';
  if (!det.open) return;
  const pad = 8;
  const vw = window.innerWidth || 360;
  const vh = window.innerHeight || 640;
  const detRect = det.getBoundingClientRect();
  const rect = pop.getBoundingClientRect();
  if (rect.width <= 0) return;
  if (rect.left < pad) {
    pop.style.right = 'auto';
    pop.style.left = `${Math.max(-detRect.left + pad, 0)}px`;
    const r2 = pop.getBoundingClientRect();
    if (r2.right > vw - pad) {
      pop.style.left = `${Math.round(pad - detRect.left)}px`;
    }
  } else if (rect.right > vw - pad) {
    pop.style.left = 'auto';
    pop.style.right = `${Math.max(detRect.right - (vw - pad), 0)}px`;
    const r2 = pop.getBoundingClientRect();
    if (r2.left < pad) {
      pop.style.left = `${Math.round(pad - detRect.left)}px`;
      pop.style.right = 'auto';
    }
  }
  const rV = pop.getBoundingClientRect();
  const spaceAbove = detRect.top - pad;
  const spaceBelow = vh - detRect.bottom - pad;
  if (rV.bottom > vh - pad && spaceAbove > spaceBelow) {
    pop.style.top = 'auto';
    pop.style.bottom = 'calc(100% + 5px)';
  }
}

export function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtNum(v, digits = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs > 0 && (abs < 1e-4 || abs >= 1e7)) return v.toExponential(3);
  if (abs >= 1000) return v.toLocaleString('ko-KR', { maximumFractionDigits: Math.min(digits, 1) });
  return v.toFixed(digits);
}

export function fmtInt(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return Math.round(v).toLocaleString('ko-KR');
}

export function fmtPct(v, digits = 1) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(digits)}%`;
}

export function fmtCI(lo, hi, digits = 1, unit = '') {
  if (lo === null || hi === null || !Number.isFinite(lo) || !Number.isFinite(hi)) return '—';
  return `[${fmtNum(lo, digits)} ~ ${fmtNum(hi, digits)}]${unit}`;
}

/**
 * 현업 체감 번역 헬퍼 — 비전공/임원 보고용 직관 환산 1줄
 */
export function formatLifeTranslation(hours, unit = '시간') {
  if (unit !== '시간' || !Number.isFinite(hours) || hours < 48) return '';
  const contYears = hours / 8760;
  const dutyYears = hours / (8 * 365);
  const contTxt = contYears >= 1
    ? `연속 ${contYears.toFixed(1)}년`
    : `연속 ${(hours / 730).toFixed(1)}개월`;
  return `${contTxt} · 1일 8h 기준 ${dutyYears.toFixed(1)}년`;
}

export function formatAFTranslation(af, isCycle = false) {
  if (isCycle || !Number.isFinite(af) || af <= 1) return '';
  const eqMonths = af / 30;
  return eqMonths >= 12
    ? `시험 1일 ≈ 실사용 ${(eqMonths / 12).toFixed(1)}년`
    : `시험 1일 ≈ 실사용 ${eqMonths.toFixed(1)}개월`;
}

export function formatFITTranslation(afrPct) {
  if (!Number.isFinite(afrPct) || afrPct < 0) return '';
  const per1k = afrPct * 10;
  return `연간 1,000대당 약 ${per1k >= 10 ? Math.round(per1k) : per1k.toFixed(1)}대`;
}

/**
 * 단측 보증 상한 기준 1,000대당 최대 고장 대수 환산 (예상 기대값이 아님을 명확히 표기)
 */
export function formatPer1000Bound(maxDefectRate, confPct = null) {
  if (!Number.isFinite(maxDefectRate) || maxDefectRate < 0 || maxDefectRate > 1) return '';
  const per1k = maxDefectRate * 1000;
  const countTxt = per1k < 0.1
    ? '0.1대 미만'
    : per1k < 10
      ? `${per1k.toFixed(1)}대 이하`
      : `${Math.round(per1k).toLocaleString('ko-KR')}대 이하`;
  const confPrefix = Number.isFinite(confPct) ? `신뢰수준 ${confPct}% 기준 ` : '';
  return `${confPrefix}출하 1,000대당 최대 ${countTxt}`;
}

/**
 * Ea / β / m / n_peck 대표 물리 상수 원클릭 추천 팝오버
 */
export function renderParamPresetBtn(targetInputId, kind) {
  const items = PARAM_PRESETS[kind];
  if (!items || !items.length) return '';
  return `<details class="param-preset-pop"><summary class="param-preset-btn" title="대표 물성 추천값 선택" aria-label="추천값 선택">?</summary><div class="menu-popover param-preset-menu">${items.map(it => `<button type="button" class="param-preset-item js-preset-chip" data-target="${escHtml(targetInputId)}" data-val="${escHtml(it.val)}"><strong>${escHtml(it.label)}</strong><span>${escHtml(it.desc)}</span></button>`).join('')}</div></details>`;
}

export function notifyDraftDirty() {
  if (typeof document !== 'undefined') {
    document.dispatchEvent(new CustomEvent('rea:dirty'));
  }
}

export function scrollToResultOnMobile(el) {
  if (typeof window === 'undefined' || window.innerWidth > 1023) return;
  if (el && typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

export function bindStaleResultGuard(root, runBtnSel, resCardSel, { onRun = null, inputRoot = null } = {}) {
  if (!root) return;
  const runBtn = root.querySelector(runBtnSel);
  const resCard = root.querySelector(resCardSel);
  const scope = inputRoot || root;
  if (typeof scope.__reaStaleCleanup === 'function') {
    scope.__reaStaleCleanup();
  }
  const cleanValues = new WeakMap();
  const readFieldVal = (el) => (el.type === 'checkbox' || el.type === 'radio') ? el.checked : el.value;
  const snapshotClean = () => {
    scope.querySelectorAll('input, select').forEach(el => {
      if (el.type === 'file') return;
      if (resCardSel && el.closest(resCardSel)) return;
      cleanValues.set(el, readFieldVal(el));
    });
  };
  snapshotClean();
  const clearStale = () => {
    snapshotClean();
    if (runBtn) runBtn.classList.remove('btn-dirty');
    const card = root.querySelector(resCardSel);
    if (card) card.querySelectorAll('.stale-badge').forEach(b => b.remove());
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('rea:stale', { detail: { dirty: false } }));
    }
  };
  const markStale = (e) => {
    if (!root.isConnected) return;
    if (e?.target && !e.target.isConnected) return;
    if (runBtn) runBtn.classList.add('btn-dirty');
    const card = root.querySelector(resCardSel);
    if (card && !card.querySelector('.stale-badge')) {
      const badge = document.createElement('div');
      badge.className = 'stale-badge stale-badge-action';
      badge.innerHTML = '<span>입력값이 변경되었습니다.</span><button type="button" class="btn btn-secondary btn-xs js-stale-rerun">다시 계산</button>';
      badge.querySelector('.js-stale-rerun')?.addEventListener('click', () => {
        clearStale();
        if (typeof onRun === 'function') onRun();
        else if (runBtn) runBtn.click();
      });
      card.prepend(badge);
    }
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('rea:stale', { detail: { dirty: true } }));
    }
  };
  const onFieldEvent = (e) => {
    const t = e.target;
    if (!t || typeof t.matches !== 'function' || !t.matches('input, select')) return;
    if (t.type === 'file') return;
    if (resCardSel && t.closest(resCardSel)) return;
    if (e.type === 'change' && cleanValues.has(t) && cleanValues.get(t) === readFieldVal(t)) return;
    markStale(e);
  };
  if (runBtn) runBtn.addEventListener('click', clearStale);
  scope.addEventListener('input', onFieldEvent, true);
  scope.addEventListener('change', onFieldEvent, true);
  scope.__reaStaleCleanup = () => {
    if (runBtn) runBtn.removeEventListener('click', clearStale);
    scope.removeEventListener('input', onFieldEvent, true);
    scope.removeEventListener('change', onFieldEvent, true);
  };
  scope.__reaClearStale = clearStale;
  return { markStale, clearStale };
}

export function positionTooltipPopup(popup) {
  if (!popup || typeof window === 'undefined') return;
  popup.classList.remove('tooltip-below', 'tooltip-fixed');
  popup.style.setProperty('--tip-shift-x', '0px');
  popup.style.left = '';
  popup.style.top = '';
  const isCompactTip = Boolean(
    window.matchMedia?.('(pointer: coarse)')?.matches || window.innerWidth <= 1023
  );
  if ((popup.closest('.table-wrapper, .table-wrap') || isCompactTip) && popup.parentElement) {
    popup.classList.add('tooltip-fixed');
    const wr = popup.parentElement.getBoundingClientRect();
    const w = popup.offsetWidth || 260;
    const h = popup.offsetHeight || 80;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, wr.left + wr.width / 2 - w / 2));
    let top = wr.top - h - 8;
    if (top < 8) {
      top = Math.min(window.innerHeight - h - 8, wr.bottom + 8);
    }
    popup.style.left = `${Math.round(left)}px`;
    popup.style.top = `${Math.round(Math.max(8, top))}px`;
    return;
  }
  const rect = popup.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return;
  const topBarH = (typeof document !== 'undefined' && document.querySelector('.topbar')?.offsetHeight) || 54;
  const topSafe = topBarH + 8;
  if (rect.top < topSafe) {
    popup.classList.add('tooltip-below');
  }
  const margin = 8;
  if (rect.left < margin) {
    popup.style.setProperty('--tip-shift-x', `${Math.ceil(margin - rect.left)}px`);
  } else if (rect.right > window.innerWidth - margin) {
    popup.style.setProperty('--tip-shift-x', `${Math.floor(window.innerWidth - margin - rect.right)}px`);
  }
}

export function helpTooltip(text) {
  return `<span class="tooltip-container">
    <button class="help-btn" type="button" tabindex="-1" aria-label="도움말">?</button>
    <div class="tooltip-popup">${escHtml(text)}</div>
  </span>`;
}

export function labelWithHelp(labelText, helpText, forId = '') {
  return `<div class="label-row">
    <span class="tooltip-container">
      <label class="label-help-trigger"${forId ? ` for="${escHtml(forId)}"` : ''}>${escHtml(labelText)}</label>
      <button type="button" class="help-btn help-btn-mini" tabindex="-1" aria-label="${escHtml(labelText)} 도움말">?</button>
      <div class="tooltip-popup">${escHtml(helpText)}</div>
    </span>
  </div>`;
}

/**
 * 인라인 용어 점선 밑줄 툴팁 (표 헤더/라벨 내부용, ? 아이콘 없이 미니멀 표시)
 */
export function termHelp(labelText, tipText) {
  return `<span class="tooltip-container term-tip-wrap"><span class="term-tip-trigger" aria-label="${escHtml(tipText)}">${escHtml(labelText)}</span><div class="tooltip-popup">${escHtml(tipText)}</div></span>`;
}

/**
 * Weibull 형상모수(β) 기반 고장 유형 직관 배지
 */
export function renderBetaBadge(beta) {
  if (!Number.isFinite(beta)) return '';
  if (beta < 0.9) return `<span class="mech-badge mech-infant">초기고장형 (β=${beta.toFixed(2)} &lt; 1)</span>`;
  if (beta <= 1.1) return `<span class="mech-badge mech-random">우발고장형 (β=${beta.toFixed(2)} ≈ 1)</span>`;
  return `<span class="mech-badge mech-wearout">마모고장형 (β=${beta.toFixed(2)} &gt; 1)</span>`;
}

/**
 * UTF-8 BOM 포함 CSV 샘플 양식 다운로드 (Excel 한글 호환)
 */
export function downloadCSV(filename, headers = [], rows = []) {
  const escCell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [];
  if (Array.isArray(headers) && headers.length > 0) lines.push(headers.map(escCell).join(','));
  for (const r of rows || []) lines.push(r.map(escCell).join(','));
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * HTML 테이블 DOM → 2차원 문자열 행렬
 */
export function tableToMatrix(tableEl) {
  if (!tableEl) return [];
  const rawRows = [];
  tableEl.querySelectorAll('tr').forEach(tr => {
    const cells = [];
    let allActionBtns = [];
    tr.querySelectorAll('th, td').forEach(cell => {
      const hasInput = cell.querySelector('input, select');
      const hasBtn = Boolean(cell.querySelector('button:not(.help-btn)'));
      const clone = cell.cloneNode(true);
      clone.querySelectorAll('.tooltip-popup, .help-btn').forEach(n => n.remove());
      if (hasInput) {
        const inputs = cell.querySelectorAll('input, select');
        const cInputs = clone.querySelectorAll('input, select');
        inputs.forEach((orig, idx) => {
          const val = orig.type === 'checkbox' ? (orig.checked ? 'Y' : 'N') : String(orig.value ?? '');
          const txtNode = document.createTextNode(val);
          cInputs[idx]?.replaceWith(txtNode);
        });
      }
      const txt = (clone.textContent || '').replace(/\s+/g, ' ').trim();
      cells.push(txt);
      allActionBtns.push(hasBtn && !hasInput);
    });
    if (cells.length > 0) rawRows.push({ cells, allActionBtns });
  });
  if (rawRows.length === 0) return [];
  const colCount = Math.max(...rawRows.map(r => r.cells.length));
  const dropCols = new Set();
  for (let c = 0; c < colCount; c++) {
    const bodyRows = rawRows.slice(1);
    if (bodyRows.length > 0 && bodyRows.every(r => r.allActionBtns[c])) {
      dropCols.add(c);
    }
  }
  return rawRows.map(r => r.cells.filter((_, c) => !dropCols.has(c)));
}

export function exportTableCSV(tableEl, filename = 'rea-table.csv') {
  const mat = tableToMatrix(tableEl);
  if (mat.length === 0) return;
  downloadCSV(filename, mat[0], mat.slice(1));
  showToast('표 데이터가 CSV 파일로 저장되었습니다.');
}

export async function copyTableTSV(tableEl) {
  const mat = tableToMatrix(tableEl);
  if (mat.length === 0) return;
  const tsv = mat.map(r => r.join('\t')).join('\n');
  await copyTextToClipboard(tsv);
}

/**
 * [data-export-table] 속성을 가진 테이블 상단에 경량 [CSV 저장] [엑셀 복사] 툴바 자동 부착
 */
export function attachTableExportTools(root) {
  if (!root || typeof document === 'undefined') return;
  root.querySelectorAll('table[data-export-table]').forEach(table => {
    if (table.dataset.exportAttached === '1') return;
    table.dataset.exportAttached = '1';
    const filename = table.getAttribute('data-export-table') || 'rea-table.csv';
    const bar = document.createElement('div');
    bar.className = 'table-export-bar';
    bar.innerHTML = `<button type="button" class="btn btn-secondary btn-xs js-tbl-csv">CSV 저장</button><button type="button" class="btn btn-secondary btn-xs js-tbl-tsv">엑셀 복사</button>`;
    const host = table.closest('.table-wrapper, .table-wrap') || table;
    if (host.parentElement) {
      host.parentElement.insertBefore(bar, host);
    }
    bar.querySelector('.js-tbl-csv').addEventListener('click', () => exportTableCSV(table, filename));
    bar.querySelector('.js-tbl-tsv').addEventListener('click', () => copyTableTSV(table));
  });
}

/**
 * 단일 가로 KPI 요약 바 (얇은 1px 세로 구분선)
 * @param {Array<{label:string, value:string, sub?:string, tone?:string}>} items
 */
export function renderMetricStrip(items = []) {
  if (!items.length) return '';
  const gridCls = items.length >= 5 ? ' metric-strip-grid' : '';
  return `<div class="metric-strip${gridCls}">
    ${items.map(it => {
      const valStr = String(it.value ?? '');
      const isRange = valStr.includes('~') || valStr.length > 14;
      return `
      <div class="metric-item">
        <div class="metric-label" title="${escHtml(it.label)}">${escHtml(it.label)}</div>
        <div class="metric-value${it.tone ? ` ${escHtml(it.tone)}` : ''}${isRange ? ' metric-value-range' : ''}" title="${escHtml(it.value)}">${escHtml(it.value)}</div>
        ${it.sub ? `<div class="metric-sub">${escHtml(it.sub)}</div>` : ''}
        ${it.sub2 ? `<div class="metric-sub">${escHtml(it.sub2)}</div>` : ''}
      </div>`;
    }).join('')}
  </div>`;
}

/**
 * 감사(Audit) 대응 1~2줄 메타 요약 바
 */
export function renderAuditMeta(items = []) {
  const valid = (items || []).filter(Boolean);
  if (!valid.length) return '';
  return `<div class="audit-meta-bar">${valid.map(x => `<span>${escHtml(x)}</span>`).join('<span class="audit-sep">·</span>')}</div>`;
}

/**
 * 단위 시간을 기준 시간(hours)으로 환산해 누적 PPM / 연간 AFR(%) / 등가 평균 FIT 계산
 * (β ≠ 1 마모형에서는 해당 기준 구간의 등가 평균 고장률임을 UI에 병기)
 */
export function computeReliabilityRates(cdfFn, unit = '시간', horizonUnits = null) {
  if (typeof cdfFn !== 'function') return null;
  const uToHours = unit === '시간' ? 1 : (unit === '일' ? 24 : (unit === '월' ? 730 : null));
  const defaultHorizon = unit === '시간' ? 8760 : (unit === '일' ? 365 : (unit === '월' ? 12 : 1000));
  const T = Number.isFinite(horizonUnits) && horizonUnits > 0 ? horizonUnits : defaultHorizon;
  const fT = Number(cdfFn(T));
  if (!Number.isFinite(fT) || fT < 0) return null;
  const fClamped = Math.max(0, Math.min(0.999999999, fT));
  const ppm = fClamped * 1e6;
  const afrPct = uToHours !== null
    ? Math.max(0, Math.min(1, Number(cdfFn(8760 / uToHours)) || 0)) * 100
    : fClamped * 100;
  const avgFit = uToHours !== null
    ? (-Math.log1p(-fClamped) / (T * uToHours)) * 1e9
    : null;
  return { horizon: T, f: fClamped, ppm, afrPct, avgFit, hasHourBasis: uToHours !== null };
}

/**
 * 좌우 분할 카드의 [입력표 넓게 보기 ⤢] 토글 바인딩
 */
export function bindExpandGridToggle(root, onResize = null) {
  if (!root) return;
  root.querySelectorAll('.js-expand-grid').forEach(btn => {
    btn.addEventListener('click', () => {
      const grid = btn.closest('.grid-cols-1-2');
      if (!grid) return;
      const expanded = grid.classList.toggle('grid-expanded');
      btn.textContent = expanded ? '원래 크기로 ⤡' : '입력표 넓게 보기 ⤢';
      if (typeof onResize === 'function') setTimeout(onResize, 30);
    });
  });
}

const RISK_META = {
  ok: { icon: '✓', label: '정상' },
  info: { icon: 'i', label: '참고' },
  warning: { icon: '!', label: '주의' },
  danger: { icon: '!', label: '경고' },
};

/**
 * 슬림 3단 동적 인사이트 카드
 * - 핵심 결론(1~2줄) + 주의/경고 배너
 * - ok/info는 1줄 컴팩트 칩
 * - 실무 시사점 목록은 클릭 전개(<details>)
 */
export function renderInsightCard(insight, copyKey = 'insight') {
  if (!insight) return '';
  const imps = insight.implications || [];
  const impItems = imps.map(line => `<li>${escHtml(line)}</li>`).join('');

  const risks = insight.risks || [];
  const urgentRisks = risks.filter(r => r.level === 'warning' || r.level === 'danger');
  const calmRisks = risks.filter(r => r.level === 'ok' || r.level === 'info');

  const urgentHtml = urgentRisks.map(r => {
    const meta = RISK_META[r.level] || RISK_META.warning;
    return `<div class="risk-item risk-${escHtml(r.level)}">
      <span class="risk-badge">${meta.icon}</span>
      <div>
        <strong>${escHtml(r.title)}</strong>
        <p>${escHtml(r.detail)}</p>
      </div>
    </div>`;
  }).join('');

  const calmHtml = calmRisks.length > 0
    ? `<div class="risk-chips-row">${calmRisks.map(r => {
        const meta = RISK_META[r.level] || RISK_META.info;
        return `<span class="risk-chip risk-chip-${escHtml(r.level)}" title="${escHtml(r.detail)}"><b>${meta.icon}</b> ${escHtml(r.title)}</span>`;
      }).join('')}</div>`
    : '';

  return `<section class="insight-card" data-copy-key="${escHtml(copyKey)}">
    <div class="insight-header">
      <span class="insight-tag">핵심 결론</span>
      <div class="insight-actions">
        <button type="button" class="btn btn-secondary btn-xs js-copy-oneline" data-copy-oneline="${escHtml(insight.oneLineText || insight.headline || '')}">
          1줄 복사
        </button>
        <button type="button" class="btn btn-secondary btn-xs js-copy-report" data-copy-text="${escHtml(insight.reportText || '')}">
          보고서 요약 복사
        </button>
      </div>
    </div>
    <p class="insight-headline">${escHtml(insight.headline)}</p>
    ${calmHtml}
    ${urgentHtml ? `<div class="insight-risks">${urgentHtml}</div>` : ''}
    ${impItems ? `<details class="insight-details">
      <summary>실무 시사점 및 권장 조치 (${imps.length}건)</summary>
      <ul class="insight-list">${impItems}</ul>
    </details>` : ''}
  </section>`;
}

/**
 * 결과 영역 세그먼트 탭 바인딩
 */
export function initSegmentTabs(root, onActivate = null) {
  if (!root) return;
  root.querySelectorAll('.seg-tabs').forEach(tabBar => {
    const buttons = tabBar.querySelectorAll('.seg-btn');
    const scope = tabBar.parentElement || root;
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        const paneId = btn.dataset.pane;
        buttons.forEach(b => b.classList.toggle('active', b === btn));
        scope.querySelectorAll(':scope > .seg-pane').forEach(p => {
          p.classList.toggle('active', p.dataset.pane === paneId);
        });
        syncTableScrollHints(scope);
        if (typeof onActivate === 'function') onActivate(paneId);
      });
    });
  });
}

export function sanitizeLatexSci(latex) {
  const s = String(latex ?? '');
  // \text{...} 블록 내부 영숫자 코드(예: 20E5)는 치환하지 않음
  return s.split(/(\\text\{[^}]*\})/g).map((seg, idx) => {
    if (idx % 2 === 1) return seg;
    return seg.replace(/(^|[^a-zA-Z_\\])(\d+(?:\.\d+)?)[eE]([+-])0*(\d+)/g, (_, prefix, mant, sign, exp) => {
      const expNum = parseInt(exp, 10);
      if (expNum === 0) return `${prefix}${mant}`;
      const cleanSign = sign === '-' ? '-' : '';
      return `${prefix}${mant} \\times 10^{${cleanSign}${expNum}}`;
    });
  }).join('');
}

export function formulaStep(label, latex) {
  const cleanLatex = sanitizeLatexSci(latex);
  let rendered = `<span class="katex-pending">${escHtml(cleanLatex)}</span>`;
  if (typeof window !== 'undefined' && window.katex) {
    try {
      rendered = window.katex.renderToString(cleanLatex, { throwOnError: false, displayMode: true });
    } catch {
      rendered = `<span class="katex-pending">${escHtml(cleanLatex)}</span>`;
    }
  }
  return `<div class="formula-step">
    ${label ? `<div class="formula-step-label">${escHtml(label)}</div>` : ''}
    <div class="formula-step-math" data-latex="${escHtml(cleanLatex)}">${rendered}</div>
  </div>`;
}

export function renderFormulaAccordion(title, stepsHtml, sectionId = '') {
  return `<details class="accordion-details js-katex-accordion">
    <summary class="accordion-summary">${escHtml(title)}</summary>
    <div class="accordion-content">
      <div${sectionId ? ` id="${escHtml(sectionId)}"` : ''} class="formula-section">${stepsHtml}</div>
    </div>
  </details>`;
}

export function downloadJSON(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function readJSONFile(file) {
  const text = await file.text();
  return JSON.parse(text);
}

export function renderKaTeX(el) {
  if (!el || typeof window === 'undefined') return;
  if (!window.katex) {
    window.addEventListener('load', () => renderKaTeX(el), { once: true });
    return;
  }
  el.querySelectorAll('[data-latex]').forEach(node => {
    if (node.querySelector('.katex')) return;
    try {
      window.katex.render(node.dataset.latex, node, { throwOnError: false, displayMode: true });
    } catch {
      // 렌더링 실패 시 원문 유지
    }
  });
  if (typeof window.renderMathInElement === 'function') {
    try {
      window.renderMathInElement(el, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
        ],
        throwOnError: false,
      });
    } catch {
      // 보조 렌더링 실패 시 원문 유지
    }
  }
}

export function renderInlineError(el, msg, { onReset = null, resetLabel = '기본값으로 초기화' } = {}) {
  if (!el) return;
  const resetHtml = typeof onReset === 'function'
    ? `<button type="button" class="btn btn-secondary btn-xs js-err-reset">${escHtml(resetLabel)}</button>`
    : '';
  el.innerHTML = `<div class="field-error" role="alert"><span class="field-error-text"><strong>입력 오류:</strong> ${escHtml(msg)}</span>${resetHtml}</div>`;
  el.style.display = 'block';
  if (typeof onReset === 'function') {
    const btn = el.querySelector('.js-err-reset');
    if (btn) btn.addEventListener('click', onReset);
  }
}

export function clearInlineError(el) {
  if (!el) return;
  el.innerHTML = '';
  el.style.display = 'none';
}

export function showToast(msg) {
  if (typeof document === 'undefined') return;
  let el = document.getElementById('rea-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'rea-toast';
    el.className = 'toast-banner';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove('show'), 2200);
}

export async function copyTextToClipboard(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast('클립보드에 복사되었습니다.');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast('클립보드에 복사되었습니다.');
    } catch {
      showToast('복사에 실패했습니다. 텍스트를 직접 선택해 복사해 주세요.');
    }
    ta.remove();
  }
}

const REPORT_META_KEY = 'rea_v3_report_meta';

export function getReportMeta() {
  try {
    if (typeof localStorage === 'undefined') return { model: '', spec: '', lot: '', author: '' };
    const raw = JSON.parse(localStorage.getItem(REPORT_META_KEY) || '{}');
    return {
      model: String(raw?.model || '').trim(),
      spec: String(raw?.spec || '').trim(),
      lot: String(raw?.lot || '').trim(),
      author: String(raw?.author || '').trim(),
    };
  } catch {
    return { model: '', spec: '', lot: '', author: '' };
  }
}

export function setReportMeta(meta) {
  const clean = {
    model: String(meta?.model || '').trim(),
    spec: String(meta?.spec || '').trim(),
    lot: String(meta?.lot || '').trim(),
    author: String(meta?.author || '').trim(),
  };
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(REPORT_META_KEY, JSON.stringify(clean));
  } catch { /* ignore storage errors */ }
  return clean;
}

export function formatReportWithMeta(text) {
  const m = getReportMeta();
  const parts = [];
  if (m.model) parts.push(`모델: ${m.model}`);
  if (m.spec) parts.push(`규격: ${m.spec}`);
  if (m.lot) parts.push(`로트: ${m.lot}`);
  if (m.author) parts.push(`작성자: ${m.author}`);
  if (parts.length === 0) return text || '';
  return `[${parts.join(' | ')}]\n${text || ''}`;
}

export function openReportMetaModal() {
  if (typeof document === 'undefined') return;
  const existing = document.getElementById('rea-report-meta-modal');
  if (existing) existing.remove();
  const cur = getReportMeta();
  const modal = document.createElement('div');
  modal.id = 'rea-report-meta-modal';
  modal.className = 'modal-backdrop';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.innerHTML = `<div class="modal-dialog" style="max-width:440px">
    <div class="modal-head">
      <h3>보고서 기본정보 설정</h3>
      <button type="button" class="btn btn-secondary btn-xs js-close">닫기</button>
    </div>
    <p class="muted-text" style="margin:0.4rem 0 0.7rem;font-size:0.8rem">입력한 항목은 모든 분석 탭의 <strong>보고서 요약 복사</strong> 최상단에 자동으로 포함됩니다. 비워두면 생략됩니다.</p>
    <div style="display:flex;flex-direction:column;gap:0.55rem">
      <label style="font-size:0.82rem;display:flex;flex-direction:column;gap:0.25rem">모델명 / 품명
        <input type="text" id="rm-model" value="${escHtml(cur.model)}" placeholder="예: EV-INV-2026A">
      </label>
      <label style="font-size:0.82rem;display:flex;flex-direction:column;gap:0.25rem">시험 규격
        <input type="text" id="rm-spec" value="${escHtml(cur.spec)}" placeholder="예: AEC-Q100 / JEDEC JESD22-A108">
      </label>
      <label style="font-size:0.82rem;display:flex;flex-direction:column;gap:0.25rem">로트 / 시료 번호
        <input type="text" id="rm-lot" value="${escHtml(cur.lot)}" placeholder="예: LOT-2612-01 (n=30)">
      </label>
      <label style="font-size:0.82rem;display:flex;flex-direction:column;gap:0.25rem">작성자 (선택)
        <input type="text" id="rm-author" value="${escHtml(cur.author)}" placeholder="예: 홍길동 (품질신뢰성팀)">
      </label>
    </div>
    <div class="modal-actions" style="margin-top:0.9rem">
      <button type="button" class="btn btn-secondary js-clear">비우기</button>
      <button type="button" class="btn btn-primary js-save">저장</button>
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
  modal.querySelectorAll('.js-close').forEach(b => b.addEventListener('click', close));
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  modal.querySelector('.js-clear').addEventListener('click', () => {
    setReportMeta({ model: '', spec: '', lot: '', author: '' });
    showToast('보고서 기본정보를 비웠습니다.');
    close();
  });
  modal.querySelector('.js-save').addEventListener('click', () => {
    const saved = setReportMeta({
      model: modal.querySelector('#rm-model').value,
      spec: modal.querySelector('#rm-spec').value,
      lot: modal.querySelector('#rm-lot').value,
      author: modal.querySelector('#rm-author').value,
    });
    const hasAny = saved.model || saved.spec || saved.lot || saved.author;
    showToast(hasAny ? '보고서 기본정보를 저장했습니다.' : '보고서 기본정보를 비웠습니다.');
    close();
  });
}

/**
 * 공통 확인 모달 (브라우저 confirm() 대체, Escape 닫기 지원)
 */
export function openConfirmModal({
  title = '확인',
  message = '',
  confirmLabel = '확인',
  cancelLabel = '취소',
  danger = false,
  onConfirm = null,
} = {}) {
  if (typeof document === 'undefined') return;
  const existing = document.getElementById('rea-confirm-modal');
  if (existing) existing.remove();
  const modal = document.createElement('div');
  modal.id = 'rea-confirm-modal';
  modal.className = 'modal-backdrop';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  const confirmCls = danger ? 'btn btn-danger' : 'btn btn-primary';
  modal.innerHTML = `<div class="modal-dialog" style="max-width:420px">
    <div class="modal-head">
      <h3>${escHtml(title)}</h3>
      <button type="button" class="btn btn-secondary btn-xs js-close" aria-label="닫기">×</button>
    </div>
    <p class="muted-text" style="margin:0.65rem 0 0.85rem;font-size:0.86rem;line-height:1.55;white-space:pre-line">${escHtml(message)}</p>
    <div class="modal-actions">
      <button type="button" class="btn btn-secondary js-close">${escHtml(cancelLabel)}</button>
      <button type="button" class="${confirmCls} js-confirm">${escHtml(confirmLabel)}</button>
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
  modal.querySelectorAll('.js-close').forEach(b => b.addEventListener('click', close));
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  modal.querySelector('.js-confirm').addEventListener('click', () => {
    close();
    if (typeof onConfirm === 'function') onConfirm();
  });
  modal.querySelector('.js-confirm')?.focus();
}

/**
 * 컨테이너 내 공통 인터랙션 바인딩 (툴팁 터치 토글, 보고서 복사 버튼)
 */
export function bindCommonInteractions(root) {
  if (!root) return;
  root.querySelectorAll('.js-copy-oneline').forEach(btn => {
    if (_boundCopyOneLine.has(btn)) return;
    _boundCopyOneLine.add(btn);
    btn.addEventListener('click', () => {
      copyTextToClipboard(btn.getAttribute('data-copy-oneline') || '');
    });
  });
  root.querySelectorAll('.js-copy-report').forEach(btn => {
    if (_boundCopyReport.has(btn)) return;
    _boundCopyReport.add(btn);
    btn.addEventListener('click', () => {
      copyTextToClipboard(formatReportWithMeta(btn.getAttribute('data-copy-text') || ''));
    });
  });
  root.querySelectorAll('.js-preset-chip').forEach(btn => {
    if (_boundPresetChips.has(btn)) return;
    _boundPresetChips.add(btn);
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.target;
      const target = root.querySelector(`#${targetId}`) || document.getElementById(targetId);
      if (target) {
        target.value = btn.dataset.val;
        target.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const det = btn.closest('.param-preset-pop');
      if (det) det.removeAttribute('open');
    });
  });
  root.querySelectorAll('.js-katex-accordion').forEach(det => {
    if (det.open) renderKaTeX(det);
    det.addEventListener('toggle', () => {
      if (det.open) renderKaTeX(det);
    });
  });
  if (root.querySelector('[data-latex] .katex-pending')) {
    renderKaTeX(root);
  }
  attachTableExportTools(root);
  syncTableScrollHints(root);
  root.querySelectorAll('.compact-menu .menu-item').forEach(item => {
    if (_boundMenuItems.has(item)) return;
    _boundMenuItems.add(item);
    item.addEventListener('click', () => {
      const det = item.closest('.compact-menu');
      if (det) det.removeAttribute('open');
    });
  });
  root.querySelectorAll('.compact-menu, #header-menu, .param-preset-pop').forEach(det => {
    if (_boundMenuDetails.has(det)) return;
    _boundMenuDetails.add(det);
    det.addEventListener('toggle', () => {
      if (det.open) {
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(() => clampPopoverToViewport(det));
        } else {
          clampPopoverToViewport(det);
        }
      }
    });
  });
  root.querySelectorAll('.tooltip-container').forEach(wrap => {
    if (_boundTooltipContainers.has(wrap)) return;
    const popup = wrap.querySelector('.tooltip-popup');
    if (!popup) return;
    _boundTooltipContainers.add(wrap);
    wrap.addEventListener('mouseenter', () => positionTooltipPopup(popup));
    wrap.addEventListener('focusin', () => positionTooltipPopup(popup));
  });
  const toggleTooltip = (trigger, e) => {
    e.stopPropagation();
    const popup = trigger.closest('.tooltip-container')?.querySelector('.tooltip-popup');
    if (!popup) return;
    const isOpen = popup.classList.contains('show');
    closeAllTooltips();
    if (!isOpen) {
      popup.classList.add('show');
      positionTooltipPopup(popup);
    }
  };
  root.querySelectorAll('.tooltip-container .help-btn').forEach(btn => {
    if (_boundTooltips.has(btn)) return;
    _boundTooltips.add(btn);
    btn.addEventListener('click', (e) => toggleTooltip(btn, e));
  });
  root.querySelectorAll('.tooltip-container .term-tip-trigger').forEach(trig => {
    if (_boundTooltips.has(trig)) return;
    _boundTooltips.add(trig);
    trig.addEventListener('click', (e) => toggleTooltip(trig, e));
  });
  root.querySelectorAll('input[type="number"]').forEach(inp => {
    if (_boundInputs.has(inp)) return;
    _boundInputs.add(inp);
    // 전역 마우스 휠 스크롤로 인한 숫자 무단 증감 및 자동저장 오염 차단
    inp.addEventListener('wheel', (e) => {
      if (document.activeElement === inp) {
        e.preventDefault();
        inp.blur();
      }
    }, { passive: false });
    const minAttr = inp.getAttribute('min');
    const maxAttr = inp.getAttribute('max');
    const stepAttr = inp.getAttribute('step');
    const allowNegative = inp.dataset.allowNegative === '1'
      || NEGATIVE_ALLOWED_IDS.has(inp.id)
      || inp.classList.contains('js-mp-t')
      || (minAttr !== null && parseFloat(minAttr) < 0);
    if (allowNegative) {
      // iOS Safari는 numeric/decimal 키패드에 '-' 키가 없으므로 기본 키패드 유지
      if (inp.getAttribute('inputmode')) inp.removeAttribute('inputmode');
    } else if (!inp.getAttribute('inputmode')) {
      const hasDecimalHint = (stepAttr !== null && stepAttr !== '1')
        || (maxAttr !== null && maxAttr.includes('.'))
        || (minAttr !== null && minAttr.includes('.'))
        || inp.id.includes('conf')
        || inp.classList.contains('js-bx-in');
      inp.setAttribute('inputmode', hasDecimalHint ? 'decimal' : 'numeric');
    }
  });
  root.querySelectorAll('.input-with-unit').forEach(wrap => {
    const unitEl = wrap.querySelector('.input-unit');
    const txt = (unitEl?.textContent || '').trim();
    if (txt && txt.length <= 2) {
      wrap.classList.add('unit-sm');
    } else {
      wrap.classList.remove('unit-sm');
    }
  });
  root.querySelectorAll('select').forEach(sel => {
    if (_boundSelects.has(sel)) return;
    _boundSelects.add(sel);
    const syncTitle = () => {
      const opt = sel.options[sel.selectedIndex];
      sel.title = opt ? opt.text.trim() : '';
    };
    syncTitle();
    sel.addEventListener('change', syncTitle);
  });
}

if (typeof document !== 'undefined') {
  const closeOutside = (e) => {
    if (!e.target?.closest?.('.tooltip-container')) {
      closeAllTooltips();
    }
    document.querySelectorAll('.compact-menu[open], #header-menu[open], .param-preset-pop[open]').forEach(det => {
      if (!det.contains(e.target)) det.removeAttribute('open');
    });
  };
  // iOS Safari는 일반 배경 div 탭 시 document click이 버블링되지 않으므로 pointerdown 병행
  document.addEventListener('pointerdown', closeOutside, { passive: true });
  document.addEventListener('click', (e) => {
    if (!e.target?.closest?.('.tooltip-container')) closeAllTooltips();
    document.querySelectorAll('.compact-menu[open], #header-menu[open], .param-preset-pop[open]').forEach(det => {
      if (!det.contains(e.target)) det.removeAttribute('open');
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllTooltips();
      document.querySelectorAll('.compact-menu[open], #header-menu[open], .param-preset-pop[open]').forEach(det => det.removeAttribute('open'));
    }
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('scroll', closeAllTooltips, { passive: true, capture: true });
  }
}

/**
 * 인라인 붙여넣기 모달 헬퍼 (브라우저 prompt/alert 대체)
 */
export function openPasteModal({ title, placeholder, onApply }) {
  const existing = document.getElementById('rea-paste-modal');
  if (existing) existing.remove();

  const modal = document.createElement('div');
  modal.id = 'rea-paste-modal';
  modal.className = 'modal-backdrop';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.innerHTML = `<div class="modal-dialog">
    <div class="modal-head">
      <h3>${escHtml(title)}</h3>
      <button type="button" class="btn btn-secondary btn-xs js-close">닫기</button>
    </div>
    <p class="muted-text" style="margin:0.5rem 0 0.25rem;">엑셀·CSV에서 복사한 데이터를 그대로 붙여넣으세요. 탭·쉼표·세미콜론·공백을 자동 인식합니다.</p>
    <p class="muted-text" style="margin:0 0 0.5rem;font-size:0.78rem;">첫 행이 열 제목(헤더)이면 자동으로 건너뜁니다. 이벤트 표기: <code>F/Fail/Failure/고장/1</code>(고장), <code>C/Censored/S/중단/생존/0</code>(관측중단)</p>
    <textarea class="paste-area" placeholder="${escHtml(placeholder)}"></textarea>
    <div class="modal-actions">
      <button type="button" class="btn btn-secondary js-close">취소</button>
      <button type="button" class="btn btn-primary js-apply">그리드에 적용</button>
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
  modal.querySelectorAll('.js-close').forEach(b => b.addEventListener('click', close));
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  modal.querySelector('.js-apply').addEventListener('click', () => {
    const text = modal.querySelector('.paste-area').value;
    if (text.trim()) {
      onApply(text);
      notifyDraftDirty();
    }
    close();
  });
  const isTouch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches;
  if (!isTouch) modal.querySelector('.paste-area').focus();
}

export function getGridRowHeight() {
  return (typeof window !== 'undefined' && window.innerWidth <= 768) ? 36 : 24;
}

export function syncTableScrollHints(root) {
  if (!root || typeof window === 'undefined') return;
  const update = () => {
    root.querySelectorAll('.table-wrapper, .rbd-svg-wrap').forEach(wrap => {
      const parent = wrap.parentElement;
      if (!parent) return;
      const isRbd = wrap.classList.contains('rbd-svg-wrap');
      let hint = wrap.previousElementSibling;
      if (!hint || !hint.classList.contains('table-scroll-hint')) {
        hint = document.createElement('div');
        hint.className = isRbd ? 'table-scroll-hint rbd-scroll-hint' : 'table-scroll-hint';
        hint.textContent = '← 좌우로 밀어 보기 →';
        parent.insertBefore(hint, wrap);
      }
      const isOverflowing = wrap.clientWidth > 0 && wrap.scrollWidth > wrap.clientWidth + 4;
      hint.classList.toggle('is-visible', isOverflowing);
    });
    root.querySelectorAll('.handsontable .wtHolder').forEach(holder => {
      const hotEl = holder.closest('.handsontable');
      const parent = hotEl?.parentElement;
      if (!hotEl || !parent) return;
      let hint = hotEl.previousElementSibling;
      if (!hint || !hint.classList.contains('table-scroll-hint')) {
        hint = document.createElement('div');
        hint.className = 'table-scroll-hint hot-scroll-hint';
        hint.textContent = '← 표 좌우로 밀어 보기 →';
        parent.insertBefore(hint, hotEl);
      }
      const isOverflowing = holder.clientWidth > 0 && holder.scrollWidth > holder.clientWidth + 6;
      hint.classList.toggle('is-visible', isOverflowing);
    });
  };
  if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(update);
  else update();
}

/**
 * 결과 카드 상단 공통 인라인 신뢰수준 빠른 전환 바
 */
export function renderConfidenceBar(idPrefix, currentConf, { disabled = false, disabledTitle = '' } = {}) {
  const disAttr = disabled ? ` disabled${disabledTitle ? ` title="${escHtml(disabledTitle)}"` : ''}` : '';
  return `<div class="conf-inline-bar"${disabled ? ` style="opacity:0.6"${disabledTitle ? ` title="${escHtml(disabledTitle)}"` : ''}` : ''}>
    <span class="muted-text" style="font-size:0.78rem">신뢰수준:</span>
    <div class="btn-group-inline">
      ${[90, 95, 99].map(v => `<button type="button" class="btn btn-secondary btn-xs js-conf-preset${Math.abs(currentConf - v) < 0.01 ? ' active-preset' : ''}" data-conf="${v}"${disAttr}>${v}%</button>`).join('')}
    </div>
    <div class="input-with-unit" style="width:82px">
      <input type="number" inputmode="decimal" id="${escHtml(idPrefix)}-conf" value="${currentConf}" min="50" max="99.9" step="0.5" style="height:30px;padding:0.2rem 1.7rem 0.2rem 0.45rem;font-size:0.8rem"${disAttr}>
      <span class="input-unit" style="font-size:0.75rem;right:0.4rem">%</span>
    </div>
  </div>`;
}

export function bindConfidenceBar(root, idPrefix, onApply) {
  if (!root) return;
  const input = root.querySelector(`#${idPrefix}-conf`);
  let lastValid = input ? parseFloat(input.value) : 95;
  if (!Number.isFinite(lastValid) || lastValid < 50 || lastValid > 99.9) lastValid = 95;
  const trigger = (val) => {
    const num = parseFloat(val);
    if (!Number.isFinite(num) || num < 50 || num > 99.9) {
      if (input) input.value = String(lastValid);
      showToast('신뢰수준은 50% ~ 99.9% 범위여야 합니다.');
      return;
    }
    lastValid = num;
    if (input) input.value = String(num);
    onApply(num);
  };
  root.querySelectorAll('.js-conf-preset').forEach(btn => {
    btn.addEventListener('click', () => trigger(btn.dataset.conf));
  });
  if (input) {
    input.addEventListener('change', () => trigger(input.value));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); trigger(input.value); }
    });
  }
}
