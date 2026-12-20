/**
 * parser.js — 클립보드/CSV/TSV 텍스트 파서 및 데이터 품질 사전 진단
 * REA v2.0 (Pure ES Module, Zero DOM dependency)
 */

const FAIL_TERMS = new Set(['f', 'failed', 'fail', 'failure', 'f.', '고장', '실패', '1', 'event']);
const CENSOR_TERMS = new Set(['c', 'censored', 'cens', 'c.', 's', 'suspended', 'susp', '중단', '중지', '관측중단', '생존', '0']);

/**
 * 이벤트 셀 값을 표준 코드('F' | 'C')로 정규화 (숫자 0/1 포함)
 */
export function normalizeEventCode(val) {
  if (val === 0) return 'C';
  if (val === 1) return 'F';
  const s = String(val ?? '').trim();
  if (s === '0') return 'C';
  if (s === '1') return 'F';
  const lower = s.toLowerCase();
  if (CENSOR_TERMS.has(lower)) return 'C';
  if (FAIL_TERMS.has(lower)) return 'F';
  return 'F';
}

/**
 * 구분자 자동 감지 후 텍스트를 헤더 + 행 배열로 변환
 */
export function parseTabularText(text) {
  if (!text || typeof text !== 'string') {
    return { headers: null, rows: [] };
  }

  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length > 0);
  if (lines.length === 0) return { headers: null, rows: [] };

function splitDelimitedLine(line, delim) {
  if (delim === ' ') return line.split(/\s+/);
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseNumericCell(cell) {
  if (cell === '' || cell === null || cell === undefined) return NaN;
  const s = String(cell).trim();
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    return Number(s.replace(/,/g, ''));
  }
  return Number(s);
}

  const delimiters = ['\t', ',', ';', ' '];
  let bestDelim = '\t';
  let maxCols = 0;
  for (const delim of delimiters) {
    const cols = splitDelimitedLine(lines[0], delim).length;
    if (cols > maxCols) {
      maxCols = cols;
      bestDelim = delim;
    }
  }

  const tokenized = lines.map(line => splitDelimitedLine(line, bestDelim));

  const first = tokenized[0];
  let nonNumeric = 0;
  for (const cell of first) {
    if (cell === '' || Number.isNaN(parseNumericCell(cell))) nonNumeric++;
  }
  const hasHeader = first.length > 0 && nonNumeric / first.length > 0.5;
  const headers = hasHeader ? first : null;
  const startIdx = hasHeader ? 1 : 0;

  const rows = [];
  for (let i = startIdx; i < tokenized.length; i++) {
    const row = tokenized[i].map(cell => {
      if (cell === '') return null;
      const num = parseNumericCell(cell);
      if (!Number.isNaN(num)) return num;
      const lower = cell.toLowerCase();
      if (FAIL_TERMS.has(lower)) return 'F';
      if (CENSOR_TERMS.has(lower)) return 'C';
      return cell;
    });
    rows.push(row);
  }

  return { headers, rows };
}

/**
 * 수명 데이터 품질 사전 진단 (초보자 친화 경고 목록 반환)
 */
export function diagnoseLifeData({ nTotal, nFailures, nCensored, nInterval = 0, nLeft = 0 }) {
  const warnings = [];
  if (nTotal < 3) {
    warnings.push({ level: 'danger', code: 'TOO_FEW_TOTAL', message: `전체 시료가 ${nTotal}개로 너무 적습니다. 최소 3개 이상이 필요합니다.` });
  }
  if (nFailures < 1) {
    warnings.push({ level: 'danger', code: 'NO_FAILURES', message: '고장 데이터가 없어 분포 적합이 불가능합니다. 무고장 보증 시료수 계산기를 이용해 주세요.' });
  } else if (nFailures < 5) {
    warnings.push({ level: 'warning', code: 'FEW_FAILURES', message: `고장 건수가 ${nFailures}건으로 적어 신뢰구간이 매우 넓어질 수 있습니다.` });
  }
  const censorRatio = nTotal > 0 ? nCensored / nTotal : 0;
  if (censorRatio >= 0.8) {
    warnings.push({ level: 'warning', code: 'HIGH_CENSORING', message: `우측 관측중단 비율이 ${(censorRatio * 100).toFixed(1)}%로 매우 높습니다. 장기 수명 외삽에 주의하세요.` });
  }
  if (nInterval > 0 || nLeft > 0) {
    warnings.push({ level: 'info', code: 'INTERVAL_DATA', message: `구간/좌측 관측중단 데이터(${nInterval + nLeft}건)가 포함되어 정확한 구간 우도 MLE로 추정했습니다.` });
  }
  return warnings;
}
