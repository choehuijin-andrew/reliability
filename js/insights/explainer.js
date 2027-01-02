/**
 * explainer.js — 계산 결과 기반 동적 3단 해설 및 시사점 생성기
 *
 * 반환 형식(공통):
 * {
 *   headline: string,
 *   implications: string[],
 *   risks: Array<{ level: 'ok'|'info'|'warning'|'danger', title: string, detail: string }>,
 *   reportText: string,
 * }
 */

import { formatReportSummary } from './report-text.js';

function fmtVal(v, digits = 1) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs > 0 && (abs < 0.001 || abs >= 1e7)) return v.toExponential(3);
  if (abs >= 1000) return Math.round(v).toLocaleString('ko-KR');
  return v.toFixed(digits);
}

function fmtKRW(v) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${Math.round(v).toLocaleString('ko-KR')}원`;
}

function fmtPct(v, digits = 1) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(digits)}%`;
}

// ──────────────────────────────────────────────────────────────
// 1. 시료수 계획 해설
// ──────────────────────────────────────────────────────────────
export function explainSamplePlan(mode, inputs, result, unit = '시간') {
  const risks = [];
  const implications = [];
  let headline = '';
  let metrics = [];
  let title = '시료수 계획 분석 요약';

  if (mode === 'success_run') {
    const { confidence, reliability, allowedFailures, nextCN } = inputs;
    const n = result.n;
    title = '무고장 보증 시료수 계획';
    if (n <= 0) {
      headline = `신뢰수준 ${confidence}%로 목표 신뢰도 ${reliability}%를 보증하려면 탐색 한도(100,000개)를 초과하여 시료수를 산출할 수 없습니다. 목표 신뢰도나 신뢰수준을 완화하세요.`;
      risks.push({
        level: 'danger',
        title: '시료수 탐색 한도 초과',
        detail: '100,000개 초과 조건은 무고장/이항 시험으로 현실적인 검증이 어렵습니다. 가속 시험이나 수명 분포 기반(Weibull Bx) 설계를 검토하세요.',
      });
    } else {
      headline = `신뢰수준 ${confidence}%로 목표 신뢰도 ${reliability}%를 보증하려면 최소 ${n.toLocaleString('ko-KR')}개를 시험해 고장이 ${allowedFailures}개 이하여야 합니다.`;
      implications.push(
        allowedFailures === 0
          ? '무고장(c=0) 설계는 최소 시료수로 보증이 가능하지만, 시험 중 단 1건의 고장만 발생해도 즉시 불합격 처리됩니다.'
          : `허용 고장수(c=${allowedFailures})를 두어 우발 고장 리스크를 일부 흡수하는 대신 더 많은 시료가 필요합니다.`
      );
      if (Number.isFinite(nextCN) && nextCN > n) {
        implications.push(
          `만약 허용 고장수를 c=${allowedFailures + 1}로 1건 완화하면 필요 시료수는 ${n.toLocaleString('ko-KR')}개 → ${nextCN.toLocaleString('ko-KR')}개(+${(nextCN - n).toLocaleString('ko-KR')}개)로 늘어납니다.`
        );
      }
      if (n > 100) {
        risks.push({
          level: 'warning',
          title: '대규모 시료 부담',
          detail: `시료 ${n.toLocaleString('ko-KR')}개는 비용·시간 부담이 큽니다. Weibull 분포 기반 가속 시험(Weibull Bx)으로 시험 시간을 늘려 시료수를 줄이는 방안을 검토하세요.`,
        });
      } else {
        risks.push({
          level: 'ok',
          title: '실무 적용 적합',
          detail: 'Exact Binomial(이항분포 정밀 계산) 기준으로 포아송 근사 오차가 없습니다.',
        });
      }
    }
    metrics = [
      { label: '신뢰수준(C) / 목표 신뢰도(R)', value: `${confidence}% / ${reliability}%` },
      { label: '허용 고장수(c)', value: `${allowedFailures}개` },
      { label: '필요 시료수(n)', value: n > 0 ? `${n.toLocaleString('ko-KR')}개` : '100,000개 초과' },
    ];
  } else if (mode === 'success_run_rev') {
    const { confidence, n, allowedFailures } = inputs;
    const { reliabilityPct, maxDefectPct } = result;
    title = '무고장 보증 신뢰도(R) 역산';
    if (allowedFailures >= n) {
      headline = `허용 고장수(c=${allowedFailures})가 시료수(n=${n}) 이상이므로 신뢰도를 보증할 수 없습니다.`;
      risks.push({
        level: 'danger',
        title: '보증 불가 조건',
        detail: '허용 고장수는 시험 시료수보다 작아야 합니다.',
      });
    } else {
      const per1k = (maxDefectPct / 100) * 1000;
      const per1kTxt = per1k < 0.1 ? '0.1대 미만' : (per1k < 10 ? `${per1k.toFixed(1)}대 이하` : `${Math.round(per1k).toLocaleString('ko-KR')}대 이하`);
      headline = `시료 ${n.toLocaleString('ko-KR')}개 시험에서 고장이 ${allowedFailures}개 이하이면, 신뢰수준 ${confidence}%로 신뢰도 ${reliabilityPct.toFixed(2)}% 이상(상한 불량률 ${maxDefectPct.toFixed(2)}% 이하)을 보증할 수 있습니다.`;
      implications.push(`신뢰수준 ${confidence}% 기준 출하 1,000대당 최대 ${per1kTxt} 수준을 통계적으로 보증합니다(단측 신뢰하한, 기대 평균이 아님).`);
      implications.push(allowedFailures === 0
        ? '무고장(c=0) 조건은 R = (1 - C)^(1/n) 정밀 공식으로 산출되며 단 1건이라도 고장나면 보증에 실패합니다.'
        : `허용 고장(c=${allowedFailures}) 조건은 Exact Binomial(Clopper-Pearson 단측 하한)로 보증 신뢰도를 산출합니다.`);
      if (reliabilityPct < 80) {
        risks.push({
          level: 'warning',
          title: '보증 신뢰도 낮음 (< 80%)',
          detail: `현재 시료수(${n.toLocaleString('ko-KR')}개)로는 충분한 신뢰도를 보증하기 어렵습니다. 시료수를 늘리거나 가속 수명 시험을 검토하세요.`,
        });
      } else {
        risks.push({
          level: 'ok',
          title: 'Clopper-Pearson 정밀 역산',
          detail: '포아송 근사 오차 없이 Exact Binomial 기준으로 단측 신뢰하한을 계산했습니다.',
        });
      }
    }
    metrics = [
      { label: '시험 조건 (n / c / C)', value: `${n.toLocaleString('ko-KR')}개 / ${allowedFailures}개 / ${confidence}%` },
      { label: '보증 신뢰도 하한 (R)', value: `${reliabilityPct.toFixed(2)}%` },
      { label: '상한 불량률 (1 - R)', value: `${maxDefectPct.toFixed(2)}%` },
    ];
  } else if (mode === 'ltpd') {
    const { ltpdPercent, betaPercent, allowedFailures } = inputs;
    const { n, nPoisson } = result;
    title = 'LTPD 샘플링 검사 계획';
    if (n <= 0) {
      headline = `불량률 ${ltpdPercent}%·소비자 위험 ${betaPercent}% 조건은 탐색 한도(100,000개)를 초과하여 검사 수량을 산출할 수 없습니다. LTPD 또는 β 조건을 완화하세요.`;
      risks.push({
        level: 'danger',
        title: '검사 수량 탐색 한도 초과',
        detail: `포아송 근사 기준 약 ${nPoisson.toLocaleString('ko-KR')}개가 필요해 전수검사 또는 가속 수명 시험을 검토해야 합니다.`,
      });
    } else {
      headline = `불량률이 ${ltpdPercent}%인 나쁜 로트를 잘못 합격시킬 확률을 ${betaPercent}% 이하로 차단하려면 최소 ${n.toLocaleString('ko-KR')}개를 검사해 불량 ${allowedFailures}개 이하여야 합니다.`;
      implications.push(
        `이 기준은 소비자 관점의 보증선(제2종 오류 β=${betaPercent}%)을 Exact Binomial(정밀 이항분포)로 엄격히 통제합니다.`
      );
      if (nPoisson !== n) {
        implications.push(`참고: 포아송 근사값은 ${nPoisson.toLocaleString('ko-KR')}개로, 정밀 이항분포 대비 ${nPoisson - n > 0 ? '+' : ''}${nPoisson - n}개 차이가 납니다.`);
      }
      risks.push({
        level: n > 300 ? 'warning' : 'ok',
        title: n > 300 ? '검사 비용 주의' : '정밀 계산 완료',
        detail: n > 300
          ? '전수검사 대비 실효성과 허용 고장수(c)를 조정하거나 로트 품질 관리(AQL)와의 연계를 검토하세요.'
          : '정밀 이항분포 누적확률(Exact Binomial CDF)로 산출되어 소표본에서도 정확합니다.',
      });
    }
    metrics = [
      { label: 'LTPD / 소비자 위험(β)', value: `${ltpdPercent}% / ${betaPercent}%` },
      { label: '허용 불량수(c)', value: `${allowedFailures}개` },
      { label: '필요 검사 수량(n)', value: n > 0 ? `${n.toLocaleString('ko-KR')}개 (포아송 참고: ${nPoisson.toLocaleString('ko-KR')}개)` : `100,000개 초과 (포아송 참고: ${nPoisson.toLocaleString('ko-KR')}개)` },
    ];
  } else if (mode === 'weibull_bx') {
    const { beta, targetBxLife, bxPercent, testTime, confidence, allowedFailures, testType } = inputs;
    const { n, nExactBinomial, nChi2Approx, eta, pTest } = result;
    title = 'Weibull Bx 수명 보증 시료수';
    headline = n > 0
      ? `B${bxPercent} 수명 ${fmtVal(targetBxLife, 0)}${unit}을 신뢰수준 ${Number((confidence * 100).toFixed(2))}%로 보증하기 위해, ${fmtVal(testTime, 0)}${unit} 시험 시 최소 ${n.toLocaleString('ko-KR')}개(허용 고장 ${allowedFailures}개)가 필요합니다.`
      : `B${bxPercent} 수명 ${fmtVal(targetBxLife, 0)}${unit}을 ${fmtVal(testTime, 0)}${unit} 시험으로 보증하려면 필요 시료수가 탐색 한도(100,000개)를 초과합니다. 시험 시간을 늘리거나 가속 시험을 설계하세요.`;
    implications.push(
      `가정한 Weibull 분포(β=${beta})에서 목표 수명에 대응하는 특성 수명(η)은 약 ${fmtVal(eta, 0)}${unit}이며, 시험 종료 시점의 허용 가능 누적 고장확률은 ${fmtPct(pTest, 2)}입니다.`
    );
    if (allowedFailures > 0 && nExactBinomial > 0 && nExactBinomial !== nChi2Approx) {
      implications.push(
        `비복원 고정시간(Type-I 정밀 이항분포) 기준 ${nExactBinomial.toLocaleString('ko-KR')}개 vs 복원/Type-II(χ² 근사) 기준 ${nChi2Approx.toLocaleString('ko-KR')}개입니다. 일반 시험은 Type-I(${nExactBinomial.toLocaleString('ko-KR')}개)이 더 안전합니다.`
      );
    }
    if (beta > 1.5) {
      implications.push(`형상모수 β=${beta}가 높아 시험 시간을 조금만 늘려도 필요 시료수가 크게 줄어듭니다. 아래 트레이드오프 차트를 확인하세요.`);
    }
    if (result.chi2ApproxWarning) {
      risks.push({
        level: 'warning',
        title: `Type-II χ² 근사 오차 주의 (누적위험도 ${result.cumHazard.toFixed(2)} > 0.2)`,
        detail: '시험 시간이 길어 고장 확률이 높아진 구간에서는 χ² 근사가 실제 필요 시료수와 괴리가 커집니다. Type-I Exact Binomial 기준을 권장합니다.',
      });
    }
    risks.push({
      level: beta < 1 ? 'warning' : 'info',
      title: testType === 'type1_binomial' ? 'Type-I 정밀 계산 적용' : 'Type-II χ² 근사 적용',
      detail: beta < 1
        ? 'β < 1(초기 고장형) 가정에서는 시험 시간을 늘려도 시료수 절감 효과가 작습니다. 실제 β 근거를 반드시 확인하세요.'
        : '계산 결과는 입력한 형상모수(β)가 정확하다는 전제 위에 성립합니다. 과거 유사 제품이나 ALT 데이터를 참조하세요.',
    });
    if (n <= 0) {
      risks.push({
        level: 'danger',
        title: '탐색 한도 초과',
        detail: `시험 시간(${fmtVal(testTime, 0)}${unit})이 목표 수명 대비 너무 짧아 필요 시료수가 100,000개를 초과합니다. 시험 시간을 늘리거나 가속 시험을 설계하세요.`,
      });
    }
    metrics = [
      { label: '목표 수명 / β', value: `B${bxPercent} = ${fmtVal(targetBxLife, 0)}${unit} / β = ${beta}` },
      { label: '추정 특성수명(η)', value: `${fmtVal(eta, 0)}${unit}` },
      { label: '필요 시료수(n)', value: `${n > 0 ? n.toLocaleString('ko-KR') + '개' : '100,000개 초과'}` },
    ];
  } else if (mode === 'ltfr') {
    const { targetFR, frUnit, testTime, confidence } = inputs;
    const { n, totalTime, mtbf } = result;
    const unitShort = unit === '시간' ? 'h' : unit;
    const cumUnit = `대·${unitShort === 'h' ? '시간' : unitShort}`;
    const unitMap = { pct1kh: '%/1,000h', pct1h: '%/h', FIT: 'FIT', perHour: `/${unitShort}` };
    title = 'LTFR 고장률 보증 시료수';
    headline = `목표 고장률 ${targetFR} ${unitMap[frUnit] || frUnit} 이하(MTBF ≥ ${fmtVal(mtbf, 0)}${unitShort})를 신뢰수준 ${Number((confidence * 100).toFixed(2))}%로 입증하려면 총 누적 시험시간 ${fmtVal(totalTime, 0)} ${cumUnit}, 시료 최소 ${n.toLocaleString('ko-KR')}개가 필요합니다.`;
    implications.push(
      `고장률이 일정하다는 전제 하에 시료수(n)와 시험시간(t)을 곱한 누적 시간(n × t ≥ ${fmtVal(totalTime, 0)}${unitShort})만 채우면 되므로 일정에 맞게 유연하게 조정할 수 있습니다.`
    );
    risks.push({
      level: 'warning',
      title: '지수분포(β = 1) 가정 주의',
      detail: 'LTFR 공식은 마모 고장(β > 1)이나 초기 고장(β < 1)이 없는 일정 고장률 구간에서만 유효합니다. 마모형 부품은 Weibull Bx를 사용하세요.',
    });
    metrics = [
      { label: '목표 고장률 / MTBF', value: `${targetFR} ${unitMap[frUnit] || frUnit} / ${fmtVal(mtbf, 0)}${unitShort}` },
      { label: '총 필요 누적 시간', value: `${fmtVal(totalTime, 0)} ${cumUnit}` },
      { label: '필요 시료수(n)', value: `${n.toLocaleString('ko-KR')}개 (${fmtVal(testTime, 0)}${unitShort} 기준)` },
    ];
  } else if (mode === 'aql') {
    const { lotSize, level, aql, type } = inputs;
    const std = inputs.standard || result.standard || 'iso1999';
    const isZ14 = std === 'z14';
    const stdLabel = result.standardRef || (isZ14
      ? 'ANSI/ASQ Z1.4 / MIL-STD-105E'
      : 'ISO 2859-1:1999 / KS Q ISO 2859-1');
    title = `${stdLabel} AQL 샘플링 (${type})`;
    headline = `로트 ${lotSize.toLocaleString('ko-KR')}개(${level}, AQL ${aql}%) 검사 시 ${result.effectiveN.toLocaleString('ko-KR')}개를 뽑아 불량이 ${result.ac}개 이하면 합격, ${result.re}개 이상이면 불합격입니다.`;
    if (result.hasGap && result.gapNote) {
      implications.push(`[공백 구간 규칙] ${result.gapNote}`);
    } else if (type === 'Reduced' && !isZ14) {
      implications.push('현행 국제표준(ISO 2859-1:1999 / KS Q ISO 2859-1) 표 2-C는 구판(ANSI/ASQ Z1.4)의 Ac–Re 공백 구간을 폐지하여 Re = Ac + 1로 판정합니다. 불합격이 발생하면 다음 로트부터 보통검사(Normal)로 복귀합니다.');
    }
    implications.push(
      `이 계획은 평균 불량률이 ${aql}% 이하인 양호한 로트가 부당하게 거절되지 않도록 보호하는 생산자 중심 기준입니다. 소비자 유출 위험(LTPD)을 알고 싶다면 "LTPD 연계 검증" 버튼을 눌러 확인하세요.`
    );
    if (result.arrowDir) {
      risks.push({
        level: 'info',
        title: `화살표 전환 적용 (${result.arrowPath})`,
        detail: `코드 ${result.code} 위치에 직접 계획이 없어 규격 화살표 규칙에 따라 코드 ${result.usedCode}(n=${result.n})의 기준을 채택했습니다.`,
      });
    }
    if (result.hasGap) {
      risks.push({
        level: 'warning',
        title: '수월한검사 공백 구간 규칙',
        detail: result.gapNote,
      });
    }
    if (result.fullInspectionRequired) {
      risks.push({
        level: 'warning',
        title: '전수검사 필요',
        detail: `규격 시료수(${result.n.toLocaleString('ko-KR')}개)가 로트 크기(${lotSize.toLocaleString('ko-KR')}개) 이상이므로 전수검사를 수행해야 합니다.`,
      });
    } else {
      risks.push({
        level: 'ok',
        title: isZ14 ? 'ANSI/ASQ Z1.4 / MIL-STD-105E 규격 일치' : 'ISO 2859-1:1999 규격 일치',
        detail: isZ14
          ? '표 I 및 표 II-A/II-B(코드 S 포함)/II-C(수월한검사 공백 규칙) 기준이 적용되었습니다.'
          : '표 1 및 표 2-A/2-B(코드 S 포함)/2-C(공백 폐지 · Re=Ac+1) 기준이 적용되었습니다.',
      });
    }
    metrics = [
      { label: '로트 크기 / 코드', value: `${lotSize.toLocaleString('ko-KR')} / ${result.code}${result.arrowDir ? ' → ' + result.usedCode : ''}` },
      { label: '샘플 수(n) / Ac / Re', value: `${result.effectiveN.toLocaleString('ko-KR')} / ${result.ac} / ${result.re}` },
    ];
  }

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title, metrics, headline, implications, risks }),
  };
}

// ──────────────────────────────────────────────────────────────
// 2. 가속 시험 설계 해설
// ──────────────────────────────────────────────────────────────
export function explainAccelerationDesign(model, params, af, designRes, refCheck, unit = '시간', invRes = null) {
  const risks = [];
  const implications = [];
  const bx = params.bxPercent ?? 10;
  const C = Number(((params.confidence ?? 0.9) * 100).toFixed(2));
  const c = designRes.allowedFailures ?? 0;

  let headline = '';
  if (designRes.goal === 'test_time') {
    headline = `가속계수 ${fmtVal(af, 2)}배 조건에서 시료 ${designRes.n}개로 ${fmtVal(designRes.requiredTestTime, 1)}${unit} 동안 고장 ${c}개 이하를 유지하면 B${bx} 수명 ${fmtVal(params.targetLife, 0)}${unit}(신뢰수준 ${C}%)이 보증됩니다.`;
    const speedup = (1 - Math.pow(0.5, 1 / params.beta)) * 100;
    implications.push(
      `시료수를 2배(${designRes.n}개 → ${designRes.n * 2}개)로 늘리면 필요 시험시간이 약 ${speedup.toFixed(1)}% 단축됩니다(β=${params.beta} 기준).`
    );
  } else if (designRes.goal === 'sample_size') {
    const nReq = designRes.requiredSampleSize;
    if (nReq <= 0) {
      headline = `가속계수 ${fmtVal(af, 2)}배로 ${fmtVal(designRes.testTime, 0)}${unit} 시험하여 B${bx} 수명 ${fmtVal(params.targetLife, 0)}${unit}(신뢰수준 ${C}%)을 보증하려면 필요 시료수가 탐색 한도(100,000개)를 초과합니다. 시험 시간 또는 가속 스트레스를 높이세요.`;
      risks.push({
        level: 'danger',
        title: '시료수 탐색 한도 초과',
        detail: '현재 조건으로는 현실적인 시료수로 보증이 불가능합니다. 시험 시간을 늘리거나 허용 범위 내에서 가속 스트레스를 상향하세요.',
      });
    } else {
      headline = `가속계수 ${fmtVal(af, 2)}배로 ${fmtVal(designRes.testTime, 0)}${unit} 시험하여 B${bx} 수명 ${fmtVal(params.targetLife, 0)}${unit}(신뢰수준 ${C}%)을 보증하려면 최소 ${nReq.toLocaleString('ko-KR')}개의 시료(고장 ${c}개 이하)가 필요합니다.`;
      implications.push(
        c === 0
          ? '시험 중 고장 0건을 가정할 때(c=0) 최소 시료수로 검증되지만, 단 1대 고장에도 불합격하므로 여유 시료를 확보해 두는 것이 실무적으로 안전합니다.'
          : `허용 고장수(c=${c})를 설정해 우발 고장 리스크를 완화하는 대신 무고장(c=0) 대비 더 많은 시료가 필요합니다.`
      );
    }
  } else if (designRes.goal === 'required_af') {
    const reqAf = designRes.requiredAF ?? af;
    if (invRes?.alreadyMet) {
      if (reqAf <= 1) {
        headline = `시료 ${designRes.n}개 · ${fmtVal(designRes.testTime, 0)}${unit} 조건은 필요 가속계수 AF_req = ${fmtVal(reqAf, 2)}배(≤ 1)로 가속 없이도 B${bx} 수명 ${fmtVal(params.targetLife, 0)}${unit}(신뢰수준 ${C}%, c=${c}) 보증이 가능합니다.`;
      } else {
        const cleanNote = (invRes.note && !invRes.note.includes('AF ≤ 1'))
          ? invRes.note
          : '현재 가동률(Duty Cycle) 및 고정 스트레스 조건만으로 추가 가속 없이 충족됩니다.';
        headline = `시료 ${designRes.n}개 · ${fmtVal(designRes.testTime, 0)}${unit} 조건의 필요 가속계수는 AF_req = ${fmtVal(reqAf, 2)}배이며, ${cleanNote}`;
      }
    } else if (invRes && Number.isFinite(invRes.requiredValue)) {
      const unitStr = invRes.unit ? ` ${invRes.unit}` : '';
      headline = `시료 ${designRes.n}개 · ${fmtVal(designRes.testTime, 0)}${unit} 고정 조건으로 B${bx} 수명 ${fmtVal(params.targetLife, 0)}${unit}(신뢰수준 ${C}%, c=${c})을 보증하려면 필요 가속계수 AF_req = ${fmtVal(reqAf, 2)}배, ${invRes.stressLabel} = ${fmtVal(invRes.requiredValue, 1)}${unitStr}가 필요합니다.`;
    } else {
      headline = `시료 ${designRes.n}개 · ${fmtVal(designRes.testTime, 0)}${unit} 고정 조건으로 B${bx} 수명 ${fmtVal(params.targetLife, 0)}${unit}(신뢰수준 ${C}%, c=${c})을 보증하려면 필요 가속계수 AF_req = ${fmtVal(reqAf, 2)}배가 필요합니다.`;
    }
    implications.push(
      `필요 등가 사용시간 t_eq = ${fmtVal(designRes.requiredEqUseTime, 0)}${unit} 기준 역산 결과입니다 (현재 설정 AF = ${fmtVal(af, 2)}배).`
    );
    if (invRes?.note) implications.unshift(invRes.note);
    if (invRes?.fixedContext) implications.unshift(invRes.fixedContext);
    if (invRes?.physicalWarning) {
      risks.unshift({ level: 'danger', title: '역산 시험 조건 물리 한계 주의', detail: invRes.physicalWarning });
    }
  } else {
    headline = `가속계수 ${fmtVal(af, 2)}배로 시료 ${designRes.n}개를 ${fmtVal(designRes.testTime, 0)}${unit} 동안 통과(고장 ${c}개 이하)하면 B${bx} 수명 최대 ${fmtVal(designRes.certifiedBxLife, 0)}${unit}(신뢰수준 ${C}%)까지 인정됩니다.`;
    implications.push(
      `보증 수명은 특성수명 η_use = ${fmtVal(designRes.etaUse, 0)}${unit}을 바탕으로 계산되었습니다.`
    );
  }

  const effAf = designRes.goal === 'required_af' ? (designRes.requiredAF ?? af) : af;
  if (designRes.goal !== 'required_af') {
    implications.push(`가속 시험 1${unit}은 실제 사용 환경의 약 ${fmtVal(af, 2)}${unit}에 해당합니다.`);
  }

  if (effAf > 100) {
    risks.push({
      level: 'danger',
      title: '과가속 위험 (AF > 100배)',
      detail: `가속계수(${fmtVal(effAf, 1)}배)가 지나치게 높습니다. 열폭주·상변화 등 현장에서 발생하지 않는 비정상 고장 메커니즘을 유발할 수 있으니 스트레스 수준을 낮추세요.`,
    });
  } else if (effAf < 2) {
    risks.push({
      level: 'warning',
      title: '가속 효과 미미 (AF < 2배)',
      detail: '스트레스 조건이 사용 조건과 가까워 시험 기간 단축 효과가 작습니다. 허용 한도 내에서 스트레스를 높이는 방안을 검토하세요.',
    });
  } else {
    risks.push({
      level: 'ok',
      title: '적정 가속 범위',
      detail: `가속계수 ${fmtVal(effAf, 2)}배는 일반적으로 물리적 고장 메커니즘이 유지되는지 검토 가능한 합리적 수준입니다.`,
    });
  }

  // 현장 물리 한계 경고 (v2.4)
  if (model === 'peck' && Number.isFinite(params.tStress) && params.tStress > 100) {
    risks.push({
      level: 'warning',
      title: '비등점 초과 (가압 HAST 챔버 필요)',
      detail: `시험 온도(${params.tStress}°C)가 100°C를 초과하여 대기압 항온항습조로 구현할 수 없습니다. 가압 HAST(JESD22-A110) 장비 적용이 필요합니다.`,
    });
  }
  if (model === 'peck' && Number.isFinite(params.rhStress) && params.rhStress >= 95) {
    risks.push({
      level: 'info',
      title: '결로 위험 주의 (RH ≥ 95%)',
      detail: `상대습도 ${params.rhStress}%RH 조건에서는 챔버 내부 결로(Condensation)로 인한 비정상 단락/부식 가능성을 확인하세요.`,
    });
  }
  if (['arrhenius', 'eyring', 'arrhenius_power'].includes(model) && Number.isFinite(params.tStress) && params.tStress > 150) {
    risks.push({
      level: 'warning',
      title: '고온 물리 한계 주의 (Ts > 150°C)',
      detail: `시험 온도(${params.tStress}°C)가 150°C를 초과합니다. 패키지 수지 Tg 초과, 솔더 변질 등 비현실적 고장모드 유입 위험을 점검하세요.`,
    });
  }
  if (['coffin_manson', 'norris_landzberg'].includes(model) && Number.isFinite(params.dtStress) && params.dtStress > 150) {
    risks.push({
      level: 'warning',
      title: '과도한 열충격 온도폭 (ΔTs > 150°C)',
      detail: `단일 사이클 온도폭(${params.dtStress}°C)이 150°C를 초과하면 정상 피로 대신 취성 파단·박리가 발생할 수 있습니다.`,
    });
  }

  if (refCheck?.matchedInputs) {
    risks.push({
      level: refCheck.verified ? 'ok' : 'danger',
      title: refCheck.verified ? '표준 문헌 수치 검증 일치' : '표준 문헌 수치 불일치',
      detail: `${refCheck.source} 기준값 ${refCheck.targetVal.toFixed(4)} vs 계산값 ${af.toFixed(4)} (상대오차 ${(refCheck.relError * 100).toFixed(5)}%)`,
    });
  }

  const metrics = [
    {
      label: designRes.goal === 'required_af' ? '가속 모델 / 필요 AF' : '가속 모델 / AF',
      value: `${model} / ${fmtVal(designRes.goal === 'required_af' ? (designRes.requiredAF ?? af) : af, 2)}×`,
    },
    { label: '신뢰수준 / 허용 고장', value: `${C}% / c = ${c}` },
    {
      label: designRes.goal === 'test_time'
        ? '필요 시험시간'
        : designRes.goal === 'sample_size'
        ? '필요 시료수'
        : designRes.goal === 'required_af'
        ? (invRes?.stressLabel || '필요 시험 조건')
        : '보증 가능 수명',
      value: designRes.goal === 'test_time'
        ? `${fmtVal(designRes.requiredTestTime, 1)}${unit}`
        : designRes.goal === 'sample_size'
        ? (designRes.requiredSampleSize > 0 ? `${designRes.requiredSampleSize}개` : '100,000개 초과')
        : designRes.goal === 'required_af'
        ? (invRes?.alreadyMet
          ? ((designRes.requiredAF ?? af) <= 1 ? '가속 불필요 (AF ≤ 1)' : '추가 가속 불필요 (고정 조건 충족)')
          : (invRes && Number.isFinite(invRes.requiredValue)
            ? `${fmtVal(invRes.requiredValue, 1)}${invRes.unit ? ` ${invRes.unit}` : ''}`
            : `${fmtVal(designRes.requiredAF ?? af, 2)}×`))
        : `${fmtVal(designRes.certifiedBxLife, 0)}${unit}`,
    },
  ];

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title: '가속 수명 시험 설계 요약', metrics, headline, implications, risks }),
  };
}

// ──────────────────────────────────────────────────────────────
// 3. 가속 수명 데이터 분석 (ALT MLE) 해설
// ──────────────────────────────────────────────────────────────
export function explainALT(result, unit = '시간') {
  const risks = [];
  const implications = [];
  const b10 = result.useCondition?.bxLife?.B10;
  const distLabel = result.distribution === 'weibull'
    ? 'Weibull 2P'
    : result.distribution === 'exponential'
    ? 'Exponential 1P (β=1)'
    : 'Lognormal 2P';

  const headline = b10
    ? `${distLabel} 동시 MLE 결과, 사용 조건의 B10 수명은 약 ${fmtVal(b10.estimate, 0)}${unit}(${Number((result.confidence * 100).toFixed(2))}% CI: ${fmtVal(b10.lower, 0)} ~ ${fmtVal(b10.upper, 0)}${unit})로 추정됩니다.`
    : `${distLabel} 동시 MLE 추정이 완료되었습니다. 사용 조건을 입력하면 현장 수명(B10) 예측을 확인할 수 있습니다.`;

  for (const sp of result.stressParameters) {
    if (sp.symbol === 'Ea') {
      implications.push(`추정 활성화 에너지 Ea = ${fmtVal(sp.value, 3)} eV (CI: ${fmtVal(sp.lower, 3)} ~ ${fmtVal(sp.upper, 3)} eV). 전자부품 열화에서는 보통 0.5~1.0 eV 범위가 일반적입니다.`);
      if (sp.value < 0.2 || sp.value > 1.8) {
        risks.push({
          level: 'warning',
          title: '비전형적 활성화 에너지(Ea)',
          detail: `Ea = ${fmtVal(sp.value, 3)} eV는 일반적 물리 범위(0.2~1.8 eV)를 벗어납니다. 고온에서 고장 모드가 바뀌었거나 데이터 입력 오류일 수 있습니다.`,
        });
      }
    } else if (sp.symbol === 'n') {
      implications.push(`${sp.name} 가속 지수 n = ${fmtVal(sp.value, 3)} (CI: ${fmtVal(sp.lower, 3)} ~ ${fmtVal(sp.upper, 3)}). 스트레스가 2배 커지면 수명은 약 2^n = ${fmtVal(Math.pow(2, Math.max(0, sp.value)), 1)}배 짧아집니다.`);
    } else {
      implications.push(`${sp.label} = ${fmtVal(sp.value, 4)} (CI: ${fmtVal(sp.lower, 4)} ~ ${fmtVal(sp.upper, 4)}).`);
    }
  }

  if (result.distribution === 'exponential') {
    implications.push('Exponential 1P 모델: 형상모수 β = 1 (우발고장형 · 일정 고장률)로 고정된 가정입니다. 마모/초기고장 여부는 Weibull 2P와 AICc를 비교해 확인하세요.');
  } else if (result.distribution === 'weibull' && result.beta !== null) {
    if (result.beta < 0.9) {
      implications.push(`공통 형상모수 β = ${result.beta.toFixed(2)} (< 1): 초기 결함형 고장이 지배적입니다.`);
    } else if (result.beta <= 1.1) {
      implications.push(`공통 형상모수 β = ${result.beta.toFixed(2)} (≈ 1): 우발 고장형 패턴입니다.`);
    } else {
      implications.push(`공통 형상모수 β = ${result.beta.toFixed(2)} (> 1): 뚜렷한 마모 고장형으로 정상적인 가속 열화 거동입니다.`);
    }
  }

  const maxAF = result.useCondition?.groupAFs
    ? Math.max(...result.useCondition.groupAFs.map(g => g.af))
    : 0;
  if (maxAF > 100) {
    risks.push({
      level: 'warning',
      title: '장거리 외삽 주의',
      detail: `사용 조건까지의 최대 가속계수가 ${fmtVal(maxAF, 1)}배입니다. 가속 조건 간 고장 모드가 동일한지 파손 분석(FA)으로 확인하세요.`,
    });
  }
  const effectiveFailures = (result.dataSummary.nFailures || 0) + (result.dataSummary.nInterval || 0) + (result.dataSummary.nLeft || 0);
  if (effectiveFailures < 10) {
    risks.push({
      level: 'warning',
      title: '소표본 고장 데이터',
      detail: `전체 고장(구간/좌측 중단 포함) 수가 ${effectiveFailures}건으로 적어 가속 파라미터 신뢰구간이 넓습니다.`,
    });
  }
  if (b10 && b10.lower > 0 && b10.upper !== null && b10.upper / b10.lower > 3) {
    risks.push({
      level: 'warning',
      title: '넓은 수명 예측 구간',
      detail: `B10 상한/하한 비율이 ${(b10.upper / b10.lower).toFixed(1)}배입니다. 의사결정 시 하한값(${fmtVal(b10.lower, 0)}${unit}) 기준의 보수적 판단을 권장합니다.`,
    });
  }
  const sig = result.significance;
  if (sig) {
    const nonSig = (sig.factorTests || []).filter(f => f.significant === false);
    if (nonSig.length > 0) {
      const names = nonSig.map(f => `${f.name}(${f.pValue < 0.0001 ? 'p < 0.0001' : `p = ${f.pValue.toFixed(3)}`})`).join(', ');
      risks.push({
        level: 'warning',
        title: '비유의 스트레스 인자 감지 (과적합 주의)',
        detail: `${names} 인자는 신뢰수준 ${Number(((result.confidence ?? 0.95) * 100).toFixed(2))}%에서 통계적으로 유의하지 않습니다. 해당 인자를 제거한 단순 모델과 비교하세요.`,
      });
    }
    if (sig.parallelism?.available) {
      const pExpr = sig.parallelism.pValue < 0.0001 ? 'p < 0.0001' : `p = ${sig.parallelism.pValue.toFixed(4)}`;
      if (sig.parallelism.suspectMechanismShift) {
        risks.push({
          level: 'danger',
          title: `형상모수 평행성 기각 (LRT ${pExpr})`,
          detail: `스트레스 수준별 ${result.distribution === 'weibull' ? 'β' : 'σ'}가 통계적으로 다릅니다. 과가속에 의한 고장 메커니즘 변질이 의심되므로 최고 스트레스 수준 제외 또는 파손 분석(FA)을 수행하세요.`,
        });
      } else {
        implications.push(`형상모수 평행성 검정(Common ${result.distribution === 'weibull' ? 'β' : 'σ'} vs 개별): LRT ${pExpr} (가속 메커니즘 일관성 충족).`);
        if (sig.parallelism.lowPower) {
          risks.push({
            level: 'warning',
            title: `평행성 검정력 낮음 (조건당 최소 ${sig.parallelism.minGroupFailures}건)`,
            detail: '일부 스트레스 수준의 고장 수가 3건 미만이어서 LRT 평행성 검정의 검정력이 낮습니다. p ≥ 0.05라도 과가속에 의한 기울기 변화를 완전히 배제하기 어려우므로 확률지 기울기를 함께 육안 확인하세요.',
          });
        }
      }
    }
    if (sig.lackOfFit?.available) {
      const pExpr = sig.lackOfFit.pValue < 0.0001 ? 'p < 0.0001' : `p = ${sig.lackOfFit.pValue.toFixed(4)}`;
      if (sig.lackOfFit.lackOfFitDetected) {
        risks.push({
          level: 'warning',
          title: `가속 모델 적합도 부족 (Lack-of-Fit ${pExpr})`,
          detail: '선형 가속 관계식과 스트레스 수준별 자유 추정 모형 간 유의한 차이가 있습니다. 비선형·임계 스트레스 또는 가속 모델(Arrhenius/IPL/Eyring) 재선정을 검토하세요.',
        });
      } else {
        implications.push(`가속 모델 적합도(Lack-of-Fit LRT): ${pExpr} (가속 수식 타당성 충족).`);
      }
    }
  }
  if (risks.length === 0) {
    risks.push({
      level: 'ok',
      title: '통계적 추정 안정',
      detail: '표준화 Hessian 기반 정확한 신뢰구간이 산출되었으며 외삽 위험이 크지 않습니다.',
    });
  }

  const metrics = [
    { label: '분포 / 고장 수', value: `${distLabel} / ${result.dataSummary.nFailures}F ${result.dataSummary.nCensored}C${result.dataSummary.nInterval ? ` ${result.dataSummary.nInterval}I` : ''}${result.dataSummary.nLeft ? ` ${result.dataSummary.nLeft}L` : ''}` },
    ...result.stressParameters.map(sp => ({ label: sp.label, value: `${fmtVal(sp.value, 4)} ${sp.unit}`.trim() })),
    ...(b10 ? [{ label: '사용조건 B10 (CI)', value: `${fmtVal(b10.estimate, 0)}${unit} [${fmtVal(b10.lower, 0)} ~ ${fmtVal(b10.upper, 0)}]` }] : []),
  ];

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title: 'ALT 가속 수명 데이터 분석 요약', metrics, headline, implications, risks }),
  };
}

// ──────────────────────────────────────────────────────────────
// 4. 신뢰성 수명 분석 해설
// ──────────────────────────────────────────────────────────────
const DIST_NAMES = {
  weibull: 'Weibull 2P',
  weibull3p: 'Weibull 3P (최소수명 γ)',
  lognormal: 'Lognormal 2P',
  normal: 'Normal 2P',
  exponential: 'Exponential 1P',
  weibull_mixture: 'Weibull Mixture (이중/경쟁 고장)',
  competing_system: '경쟁 위험 전체 시스템 (R_sys)',
};

export function explainLifeAnalysis(result, unit = '시간') {
  const risks = [];
  const implications = [];
  const dName = DIST_NAMES[result.distribution] || result.distribution;
  const b10 = result.bxLife?.B10;
  const C = Math.round((result.confidence ?? 0.95) * 100);
  const ciMethodLabel = result.ciMethod === 'likelihood' ? 'Profile LR' : 'Wald';
  const isOneLower = result.ciSided === 'one_lower';
  const mttfFailPct = (result.mttfF ?? 0) * 100;

  const ciPhrase = b10 && b10.lower !== null
    ? (isOneLower
      ? ` (${C}% 단측 ${ciMethodLabel} LCB ≥ ${fmtVal(b10.lower, 1)}${unit})`
      : ` (${C}% ${ciMethodLabel} CI: ${fmtVal(b10.lower, 1)} ~ ${fmtVal(b10.upper, 1)}${unit})`)
    : '';
  const headline = b10
    ? `[${dName}] 제품 100대 중 10대가 고장나는 시점(B10)은 약 ${fmtVal(b10.estimate, 1)}${unit}${ciPhrase}입니다.`
    : `[${dName}] 평균 수명(MTTF)은 약 ${fmtVal(result.mttf, 1)}${unit}입니다.`;

  implications.push(
    `평균 수명(MTTF = ${fmtVal(result.mttf, 1)}${unit}) 시점에는 이미 약 ${mttfFailPct.toFixed(1)}%가 고장난 상태입니다. 보증기간·교체 주기는 MTTF가 아닌 B10(${b10 ? fmtVal(b10.estimate, 1) : '—'}${unit}) 이하로 잡아야 안전합니다.`
  );

  if (result.distribution === 'weibull3p' && Number.isFinite(result.params?.gamma)) {
    implications.push(
      `최소 보증수명(위치모수) γ = ${fmtVal(result.params.gamma, 1)}${unit} 이전 구간에서는 고장이 발생하지 않는 이동형 Weibull 분포입니다. (모수 CI는 γ 고정 조건부)`
    );
  }
  if (result.betaInterpretation) {
    implications.push(result.betaInterpretation.message);
  } else if (result.distribution === 'weibull_mixture') {
    const p = result.params;
    implications.push(
      `서로 다른 2개의 고장 모드(초기 비중 ${(p.p * 100).toFixed(1)}%, η₁=${fmtVal(p.alpha1, 1)} / 후기 비중 ${((1 - p.p) * 100).toFixed(1)}%, η₂=${fmtVal(p.alpha2, 1)})가 섞여 있습니다. 고장품 파손 분석으로 원인을 분리해 보세요.`
    );
  }

  // 분포 우위 해석 (ΔAICc)
  const dAIC = result.deltaAICcSecond;
  if (dAIC !== null && dAIC !== undefined) {
    const second = result.comparison?.[1];
    const secondName = second ? (DIST_NAMES[second.dist] || second.dist) : '2위 분포';
    if (dAIC < 2) {
      implications.push(`1위와 2위(${secondName})의 AICc 차이가 ${dAIC.toFixed(2)}(< 2)로 통계적 우열이 미미합니다. 부품의 물리적 고장 메커니즘에 맞는 분포를 선택하세요.`);
    } else if (dAIC < 7) {
      implications.push(`1위 분포가 2위(${secondName})보다 AICc 기준 ${dAIC.toFixed(2)}점 우수합니다(보통 수준의 통계적 근거).`);
    } else {
      implications.push(`1위 분포가 2위(${secondName})보다 AICc 기준 ${dAIC.toFixed(2)}점 앞서 통계적으로 뚜렷하게 적합합니다.`);
    }
  }

  // AD 적합도 p-value (완전 데이터 한정) & 모형 선택 검정 (3P / Mixture)
  const selComp = result.comparison?.find(c => c.dist === result.distribution);
  if (selComp?.adTest && selComp.adTest.pValue !== null) {
    const adP = selComp.adTest.pValue;
    const adPTxt = adP < 0.001 ? '< 0.001' : adP.toFixed(3);
    implications.push(`Anderson-Darling 적합도 검정(완전 데이터 근사): p ≈ ${adPTxt} (${selComp.adTest.label}).`);
    if (selComp.adTest.status === 'fail') {
      risks.push({
        level: 'warning',
        title: `적합도 검정 기각 주의 (AD p ≈ ${adPTxt})`,
        detail: `${dName} 분포가 관측 데이터와 유의하게 다를 수 있습니다. AICc 상위 분포 또는 혼합분포(Mixture) 적합을 검토하세요.`,
      });
    }
  }
  const mt = result.modelTests;
  if (mt?.weibull3pVs2p) {
    const w3 = mt.weibull3pVs2p;
    const wpExpr = w3.pValue < 0.0001 ? 'p < 0.0001' : `p = ${w3.pValue.toFixed(4)}`;
    implications.push(`Weibull 3P 경계 보정 LRT (H₀: γ=0): D = ${w3.stat.toFixed(2)}, ${wpExpr} (${w3.label}).`);
  }
  if (mt?.mixtureVs2p && mt.mixtureVs2p.favorsMixture) {
    implications.push(`Weibull Mixture vs 2P: ΔBIC = ${mt.mixtureVs2p.deltaBIC.toFixed(2)} (${mt.mixtureVs2p.label} — 이중 고장모드 의심).`);
  }

  // 위험 신호등 진단
  const { nFailures, nCensored, nTotal, hasZeroVarianceFailures } = result.dataSummary;
  const censRatio = nTotal > 0 ? nCensored / nTotal : 0;

  if (hasZeroVarianceFailures) {
    risks.push({
      level: 'warning',
      title: '모든 고장 시점 동일 (분산 0)',
      detail: '모든 고장이 동일 시점에 기록되어 산포(β·σ) 추정이 불안정합니다. 정기 점검 데이터라면 "구간 관측중단" 모드를 사용하세요.',
    });
  }
  if (result.distribution === 'normal' && b10 && (b10.estimate <= 0 || (Number.isFinite(b10.lower) && b10.lower <= 0))) {
    risks.push({
      level: 'warning',
      title: '음수 수명 하한 주의 (Normal 2P)',
      detail: '정규분포는 음수 영역까지 정의되어 B10 또는 신뢰하한이 0 이하로 산출될 수 있습니다. 실제 물리 수명 분석에서는 양수 분포(Weibull 2P 또는 Lognormal 2P) 검토를 권장합니다.',
    });
  }
  if (nFailures < 5) {
    risks.push({
      level: 'warning',
      title: `소표본 고장 (${nFailures}건)`,
      detail: '고장 건수가 5건 미만이라 추정 오차가 큽니다. 고급 추론 탭의 Profile LR 신뢰구간을 함께 확인하세요.',
    });
  }
  if (censRatio >= 0.8) {
    risks.push({
      level: 'warning',
      title: `높은 중도절단 비율 (${(censRatio * 100).toFixed(1)}%)`,
      detail: '대부분의 시료가 아직 고장나지 않아 장기 수명(B50, MTTF) 외삽 불확실성이 매우 큽니다.',
    });
  }
  if (b10 && b10.lower > 0 && b10.upper !== null && b10.upper / b10.lower > 3) {
    risks.push({
      level: 'warning',
      title: '넓은 B10 신뢰구간',
      detail: `상한/하한 비율이 ${(b10.upper / b10.lower).toFixed(1)}배입니다. 보수적 보증이 필요하면 하한(${fmtVal(b10.lower, 1)}${unit}) 기준을 사용하세요.`,
    });
  }
  const invalidDropped = result.dataSummary?.invalidDroppedCount || 0;
  if (invalidDropped > 0) {
    risks.push({
      level: 'warning',
      title: `입력 오류 ${invalidDropped}행 자동 제외됨`,
      detail: '0·음수·역전 시간 또는 수량 오류 행이 분석에서 자동 제외되었습니다. 좌측 표의 빨간 표시 행을 점검하세요.',
    });
  }
  if (risks.length === 0) {
    risks.push({
      level: 'ok',
      title: '데이터 품질 양호',
      detail: `고장 ${nFailures}건 / 중단 ${nCensored}건으로 분포 적합과 신뢰구간 산출이 안정적입니다.`,
    });
  }

  const metrics = [
    { label: '선택 분포', value: dName },
    { label: 'B10 수명', value: b10 ? `${fmtVal(b10.estimate, 1)}${unit}` : '—' },
    { label: 'MTTF (고장률%)', value: `${fmtVal(result.mttf, 1)}${unit} (F=${mttfFailPct.toFixed(1)}%)` },
    { label: '데이터 구성', value: `${nFailures}F / ${nCensored}C (총 ${nTotal})` },
  ];

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title: '신뢰성 수명 분석 요약', metrics, headline, implications, risks }),
  };
}

// ──────────────────────────────────────────────────────────────
// 5. Warranty 분석 해설
// ──────────────────────────────────────────────────────────────
export function explainWarranty(preprocessed, selectedFit, forecastRes, seasonality, heatmap) {
  const risks = [];
  const implications = [];
  const s = preprocessed.summary;
  const distName = selectedFit?.displayName || selectedFit?.name || 'Weibull';

  let headline = `누적 출하 ${s.totalUnits.toLocaleString('ko-KR')}대 중 ${s.totalFailures.toLocaleString('ko-KR')}건이 반품(고장률 ${s.failureRatePct.toFixed(2)}%)되었습니다.`;
  if (forecastRes) {
    const months = forecastRes.monthly.length;
    const simLabel = forecastRes.simulationMethod === 'poisson_approx' ? 'Poisson 근사' : 'Multinomial 정밀(JMP 기본)';
    headline += ` 향후 ${months}개월 예상 보증 고장은 평균 ${fmtVal(forecastRes.totalFailures, 1)}건(비용 약 ${fmtKRW(forecastRes.totalCost)})입니다.`;
    implications.push(
      forecastRes.totalCost_CI && forecastRes.totalCost_PI
        ? `JMP 기준 구간 해석(${simLabel}, 신뢰수준 ${Math.round((forecastRes.confidence ?? 0.95) * 100)}%): 기대치 CI(${fmtKRW(forecastRes.totalCost_CI[0])} ~ ${fmtKRW(forecastRes.totalCost_CI[1])})는 모수 추정 불확실성만, Plug-in(${forecastRes.totalCost_Plugin ? fmtKRW(forecastRes.totalCost_Plugin[0]) + ' ~ ' + fmtKRW(forecastRes.totalCost_Plugin[1]) : '—'})은 고정 모수 하 우발 변동만 반영합니다. 두 불확실성을 모두 결합한 Prediction Interval(PI) 상한은 약 ${fmtKRW(forecastRes.totalCost_PI[1])}이므로 예산 상한은 PI 상한 기준을 권장합니다.`
        : `예상 비용은 약 ${fmtKRW(forecastRes.totalCost)}입니다.`
    );
    implications.push(
      `월간 고장이 가장 집중되는 시점은 향후 ${forecastRes.peakMonth}개월차(예상 ${fmtVal(forecastRes.peakFailures, 1)}건)입니다. 해당 시점에 맞춘 예비품 확보가 필요합니다.`
    );
  }

  if (selectedFit?.name === 'weibull' && selectedFit.params?.beta) {
    const b = selectedFit.params.beta;
    implications.push(
      b < 0.9
        ? `적합 형상모수 β=${b.toFixed(2)}(초기 고장형): 신규 출하 직후 AS가 몰리므로 초기 공정 품질·출하검사 강화가 가장 효과적입니다.`
        : b <= 1.1
        ? `적합 형상모수 β=${b.toFixed(2)}(우발 고장형): 사용 기간 내내 일정한 비율로 반품이 발생합니다.`
        : `적합 형상모수 β=${b.toFixed(2)}(마모 고장형): 보증 후반부에 반품이 급증하므로 보증 기간 설정 및 내구 개선이 중요합니다.`
    );
  }

  if (seasonality?.description) {
    const sChi = seasonality.chi2Test;
    const sChiTxt = sChi?.available
      ? ` (χ² = ${sChi.stat.toFixed(2)}, df = ${sChi.df}, ${sChi.pValue < 0.0001 ? 'p < 0.0001' : `p = ${sChi.pValue.toFixed(4)}`})`
      : '';
    if (seasonality.canApplySeasonality === false) {
      risks.push({ level: 'info', title: '계절성 분석 불가 (12개월 미만)', detail: seasonality.description });
    } else {
      const maxSI = Math.max(...(seasonality.seasonalIndices || [1]));
      if (maxSI > 1.2 || sChi?.significant) {
        risks.push({ level: 'warning', title: `계절성 변동 감지${sChi?.significant ? ' (χ² 유의)' : ''}`, detail: `${seasonality.description}${sChiTxt}` });
      } else {
        risks.push({ level: 'ok', title: '계절성 안정', detail: `${seasonality.description}${sChiTxt}` });
      }
    }
  }

  // 배치(출하월) 간 이질성 χ² 검정
  if (heatmap?.homogeneityTest?.available) {
    const ht = heatmap.homogeneityTest;
    const htExpr = ht.pValue < 0.0001 ? 'p < 0.0001' : `p = ${ht.pValue.toFixed(4)}`;
    implications.push(`배치(출하월) 간 이질성 검정: χ² = ${ht.stat.toFixed(2)}, df = ${ht.df}, ${htExpr} (${ht.significant ? '배치별 품질 차이 유의' : '배치 간 균일'}).`);
    if (ht.significant) {
      risks.push({
        level: 'warning',
        title: `배치 간 고장률 이질성 유의 (${htExpr})`,
        detail: '출하 월별 누적 고장률 차이가 통계적으로 유의합니다. 배치 히트맵 탭에서 이상 출하월과 부품 LOT 변경 이력을 확인하세요.',
      });
    }
  }

  // 이상 배치 탐색
  const anomalies = [];
  if (heatmap?.heatmapData) {
    for (const c of heatmap.heatmapData) {
      const bad = c.rates.filter(r => r.anomaly);
      if (bad.length > 0) {
        anomalies.push(`${c.cohortName}(${bad.map(b => b.age + '개월').join(', ')})`);
      }
    }
  }
  if (anomalies.length > 0) {
    risks.push({
      level: 'danger',
      title: `이상 출하 배치 ${anomalies.length}개 감지`,
      detail: `평균 + 3σ를 초과한 배치: ${anomalies.slice(0, 5).join(' / ')}. 해당 시점의 부품 LOT 변경이나 공정 이슈를 추적하세요.`,
    });
  }

  if (selectedFit?.leftTailDistortion) {
    risks.push({
      level: 'warning',
      title: 'Normal 2P 좌측 꼬리 왜곡 주의',
      detail: 'Normal 2P는 음수 시간 영역에 확률 질량(F(0) > 0.5%)이 발생하므로 예측 시 양수 절단 정규분포 F₊(t) = P(T ≤ t | T > 0)을 적용합니다. 다만 적합 왜곡 가능성이 있으므로 Weibull 2P 또는 Exponential 1P 선택을 권장합니다.',
    });
  }
  if (s.totalFailures < 10) {
    risks.push({
      level: 'warning',
      title: '반품 데이터 부족',
      detail: `반품 건수가 ${s.totalFailures}건으로 적어 장기 예측 변동 폭이 클 수 있습니다.`,
    });
  }

  const metrics = [
    { label: '적합 분포 / 데이터', value: `${distName} / ${s.totalUnits.toLocaleString('ko-KR')}대 (${s.totalFailures.toLocaleString('ko-KR')}F)` },
    ...(forecastRes ? [
      {
        label: `예상 총 고장 (PI ${Math.round((forecastRes.confidence ?? 0.95) * 100)}%)`,
        value: forecastRes.totalFailures_PI
          ? `${fmtVal(forecastRes.totalFailures, 1)}건 [${fmtVal(forecastRes.totalFailures_PI[0], 0)} ~ ${fmtVal(forecastRes.totalFailures_PI[1], 0)}]`
          : `${fmtVal(forecastRes.totalFailures, 1)}건`,
      },
      {
        label: '예상 총 비용 (PI 상한)',
        value: forecastRes.totalCost_PI
          ? `${fmtKRW(forecastRes.totalCost)} (상한 ${fmtKRW(forecastRes.totalCost_PI[1])})`
          : fmtKRW(forecastRes.totalCost),
      },
    ] : []),
  ];

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title: 'Warranty 분석 및 예측 요약', metrics, headline, implications, risks }),
  };
}

// ──────────────────────────────────────────────────────────────
// 6. 일반 열화 분석 해설
// ──────────────────────────────────────────────────────────────
export function explainDegradation(result, unit = '시간') {
  const risks = [];
  const implications = [];
  const s = result.summary;
  const bestG = result.globalModels?.[0];
  const ld = result.lifetimeDist;
  const bxPct = result.bxPercent ?? 10;
  const bxLabel = `B${bxPct}`;
  const bTarget = result.targetBx || (ld?.bxLife?.B10 ? { percent: 10, ...ld.bxLife.B10 } : null);

  const medStr = Number.isFinite(s.medianLifetime) ? `${fmtVal(s.medianLifetime, 1)}${unit}` : '—';
  const headline = bTarget
    ? `열화 추세 기반 추정 ${bxLabel} 수명은 약 ${fmtVal(bTarget.estimate, 1)}${unit} (중앙 수명: ${medStr})입니다.`
    : s.nLifetimesEstimated === 0
      ? `시료 ${s.nUnits}대 중 임계값(${result.threshold})에 도달하는 시료가 없어 수명을 추정할 수 없습니다.`
      : `시료 ${s.nUnits}대 중 ${s.nLifetimesEstimated}대의 임계값 도달 수명이 추정되었습니다 (중앙 수명: ${medStr}).`;

  if (bestG) {
    implications.push(`전체 데이터에 가장 잘 맞는 열화 경로는 ${bestG.label} 모델(통합 R² = ${bestG.r2.toFixed(4)})입니다.`);
  }
  if (ld?.distribution) {
    const ldName = DIST_NAMES[ld.distribution] || ld.distribution;
    implications.push(`가상 수명에 적합된 수명 분포는 ${ldName}입니다.`);
  }
  if (s.nCensoredUnits > 0) {
    implications.push(`${s.nCensoredUnits}개 시료는 현재 추세로 임계값에 도달하지 않아 우측 관측중단으로 반영했습니다.`);
  }
  if (ld?.betaInterpretation) {
    implications.push(ld.betaInterpretation.message);
  }

  if (s.nLifetimesEstimated === 0) {
    risks.push({
      level: 'warning',
      title: '임계값 도달 불가 (추정 시료 0대)',
      detail: '설정된 임계값이 열화 방향과 맞지 않거나(예: 증가/감소 반대), 포화형 모델의 점근 한계 밖에 있어 도달 시점을 산출할 수 없습니다. 임계값·열화 방향·경로 모델을 확인하세요.',
    });
  }
  const bestR2 = bestG ? (bestG.meanR2 ?? bestG.r2) : null;
  if (bestG && bestR2 < 0.85) {
    risks.push({
      level: 'warning',
      title: `낮은 열화 경로 적합도 (평균 R² = ${bestR2.toFixed(2)})`,
      detail: '측정 잡음이 크거나 모델이 맞지 않을 수 있습니다. 다른 경로 모델(Power, Lloyd-Lipow 등)과 비교하세요.',
    });
  }
  risks.push({
    level: 'info',
    title: '열화 외삽 불확실성 안내',
    detail: '가상 고장시간(Pseudo Lifetime)은 경로 회귀 추정에 기반하므로 실제 고장 시험보다 신뢰구간이 다소 좁게 보일 수 있습니다 (Meeker & Escobar, Ch. 21).',
  });

  const metrics = [
    { label: '시료 / 추정 수명 수', value: `${s.nUnits}대 / ${s.nLifetimesEstimated}대` },
    { label: '최적 경로 모델 (R²)', value: bestG ? `${bestG.label} (${bestG.r2.toFixed(4)})` : '—' },
    { label: `중앙 / ${bxLabel} 수명`, value: `${medStr} / ${bTarget ? fmtVal(bTarget.estimate, 1) + unit : '—'}` },
  ];

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title: '일반 열화 분석 요약', metrics, headline, implications, risks }),
  };
}

// ──────────────────────────────────────────────────────────────
// 7. 가속 열화 분석 (ADT) 해설
// ──────────────────────────────────────────────────────────────
export function explainADT(result, unit = '시간') {
  const risks = [];
  const implications = [];
  const bxPct = result.bxPercent ?? 10;
  const bxLabel = `B${bxPct}`;
  const bTarget = result.targetBx || (result.distributionFit?.bxLife?.B10 ? { percent: 10, ...result.distributionFit.bxLife.B10 } : null);
  const bootCI = (result.bootstrapBxCI && result.bootstrapBxCI[0] !== null && result.bootstrapBxCI[0] !== undefined)
    ? result.bootstrapBxCI
    : result.bootstrapB10CI;
  const consBx = result.conservativeBx ?? result.conservativeB10;
  const specs = result.stressSpecs || [{ name: '온도 (°C)', type: 'reciprocal_k', useVal: result.useTemp }];
  const stressParams = result.stressParams || [];
  const isMulti = specs.length >= 2;
  const useSummary = specs.map(sp => `${sp.name}=${sp.useVal}`).join(', ');
  const paramSummary = stressParams.length > 0
    ? stressParams.map(sp => `${sp.shortLabel}=${sp.value.toFixed(3)}${sp.unit ? ' ' + sp.unit : ''}`).join(', ')
    : (Number.isFinite(result.Ea) ? `Ea = ${result.Ea.toFixed(3)} eV` : '');
  const C = Number(((result.confidence ?? 0.9) * 100).toFixed(2));

  const headline = bTarget
    ? `사용 조건(${useSummary}) 외삽 결과, 추정 ${bxLabel} 수명은 약 ${fmtVal(bTarget.estimate, 0)}${unit}${paramSummary ? ` (${paramSummary})` : ''}입니다.`
    : `${paramSummary || '가속 모델 추정 완료'} — 사용 조건(${useSummary})에서의 열화 속도는 ${result.b_use.toExponential(3)}/${unit}입니다.`;

  implications.push(
    `개별 시료별 물리적 가속계수(b_i / AF_i)로 외삽하여 시료 간 품질 산포가 보존된 가상 수명 분포를 산출했습니다.`
  );
  if (result.distributionFit?.distribution) {
    implications.push(`가상 수명에 적합된 수명 분포는 ${DIST_NAMES[result.distributionFit.distribution] || result.distributionFit.distribution}입니다.`);
  }
  if (stressParams.length > 0) {
    for (const sp of stressParams) {
      if (sp.ci && sp.ci[0] !== null && sp.ci[1] !== null) {
        implications.push(`${sp.label} ${C}% 신뢰구간(Student-t): [${sp.ci[0].toFixed(3)} ~ ${sp.ci[1].toFixed(3)}${sp.unit ? ' ' + sp.unit : ''}].`);
      }
    }
  } else if (result.EaCI && result.EaCI[0] !== null) {
    implications.push(`활성화 에너지 ${C}% 신뢰구간(Student-t): [${result.EaCI[0].toFixed(3)} ~ ${result.EaCI[1].toFixed(3)} eV].`);
  }

  if (bootCI && bootCI[0] !== null) {
    implications.push(`Parametric Bootstrap(${result.bootstrapSims}회) 기준 가속 모델 오차 포함 ${bxLabel} ${C}% CI: [${fmtVal(bootCI[0], 0)} ~ ${fmtVal(bootCI[1], 0)}${unit}].`);
  } else {
    implications.push(`주의: 2단계 근사법에서는 AF를 점추정치로 고정하므로 가속 파라미터 추정 오차는 F(t) 신뢰구간에 직접 전파되지 않습니다.`);
  }
  if (consBx !== null && consBx !== undefined && result.conservativeParam) {
    const cp = result.conservativeParam;
    const uTxt = cp.unit ? ` ${cp.unit}` : '';
    const multiNote = cp.isMultiFactor ? ' (타 가속지수 점추정 고정)' : '';
    implications.push(`${cp.shortLabel} ${C}% 하한(${cp.lower.toFixed(3)}${uTxt}) 적용 시 보수적 ${bxLabel}은 약 ${fmtVal(consBx, 0)}${unit}입니다${multiNote}.`);
  } else if (consBx !== null && consBx !== undefined && Number.isFinite(result.conservativeEa)) {
    implications.push(`Ea ${C}% 하한(${result.conservativeEa.toFixed(3)} eV) 적용 시 보수적 ${bxLabel}은 약 ${fmtVal(consBx, 0)}${unit}입니다.`);
  }

  const detectADTModelLabel = () => {
    if (result.modelName) return result.modelName;
    if (specs.length === 2) {
      const hasThermal = specs.some(sp => sp.type === 'reciprocal_k');
      const logSpec = specs.find(sp => sp.type === 'log');
      if (hasThermal && logSpec) {
        return /습도|rh|humid/i.test(logSpec.name || '') ? 'Peck 다중회귀' : '복합(Arrhenius×IPL) 다중회귀';
      }
      return 'GLL 다중회귀';
    }
    if (specs.length >= 3) return 'GLL 다중회귀';
    if (specs[0]?.type === 'reciprocal_k') return 'Arrhenius';
    if (specs[0]?.type === 'log') return 'IPL';
    return '가속 회귀';
  };
  const modelLabel = detectADTModelLabel();
  if (result.altR2 < 0.85) {
    risks.push({
      level: 'warning',
      title: `${modelLabel} 적합도 낮음 (R² = ${result.altR2.toFixed(3)})`,
      detail: '스트레스별 열화 속도 산포가 크거나 비선형/복합 메커니즘 거동일 수 있습니다.',
    });
  } else {
    risks.push({
      level: 'ok',
      title: `${modelLabel} 적합 우수 (R² = ${result.altR2.toFixed(3)})`,
      detail: '스트레스 조건과 열화 속도 간 가속 관계가 안정적으로 성립합니다.',
    });
  }
  if (result.pathMismatchWarning) {
    risks.push({
      level: 'warning',
      title: '경로 모델 불일치 주의 (선형 데이터에 확산 √t 적용)',
      detail: `관측 데이터가 선형(t) 추세에 훨씬 가까워(Linear R²=${(result.meanLinearR2 ?? 0).toFixed(4)} vs Sqrt R²=${(result.meanPathR2 ?? 0).toFixed(4)}), 확산(√t, m=2) 모델 적용 시 Ea·n이 약 2배, 외삽 수명이 AF²배로 과대 추정됩니다. Linear 경로 모델로 전환하세요.`,
    });
  }
  if (Number.isFinite(result.Ea) && (result.Ea < 0.2 || result.Ea > 1.8)) {
    risks.push({
      level: 'warning',
      title: 'Ea 범위 점검 필요',
      detail: `Ea = ${result.Ea.toFixed(3)} eV는 일반적 열적 열화 범위(0.2~1.8 eV)를 벗어납니다.`,
    });
  }
  const adtNonSig = (stressParams || []).filter(sp => sp.significant === false);
  if (adtNonSig.length > 0) {
    const names = adtNonSig.map(sp => `${sp.shortLabel || sp.name}(${sp.pValue < 0.0001 ? 'p < 0.0001' : `p = ${sp.pValue.toFixed(3)}`})`).join(', ');
    risks.push({
      level: 'warning',
      title: '비유의 가속 인자 감지 (ADT)',
      detail: `${names} 인자의 회귀계수가 신뢰수준 ${C}%에서 유의하지 않습니다. 시료 수 보강 또는 해당 인자 제외를 검토하세요.`,
    });
  }
  if (result.bpTest?.available && result.bpTest.significant) {
    const bpExpr = result.bpTest.pValue < 0.0001 ? 'p < 0.0001' : `p = ${result.bpTest.pValue.toFixed(4)}`;
    risks.push({
      level: 'warning',
      title: `잔차 이분산 감지 (Breusch-Pagan ${bpExpr})`,
      detail: '스트레스 수준에 따라 ln|bᵢ| 잔차 분산이 달라질 수 있습니다. Student-t/Bootstrap 구간을 함께 참조하세요.',
    });
  }

  const metrics = [
    ...(stressParams.length > 0
      ? stressParams.map(sp => ({ label: sp.label, value: `${sp.value.toFixed(4)}${sp.unit ? ' ' + sp.unit : ''}` }))
      : (Number.isFinite(result.Ea) ? [{ label: '활성화 에너지 (Ea)', value: `${result.Ea.toFixed(4)} eV` }] : [])),
    { label: `${modelLabel} R²`, value: result.altR2.toFixed(4) },
    { label: `${bxLabel} (사용 조건)`, value: bTarget ? `${fmtVal(bTarget.estimate, 0)}${unit}` : '—' },
  ];

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title: '가속열화시험(ADT) 분석 요약', metrics, headline, implications, risks }),
  };
}

// ──────────────────────────────────────────────────────────────
// 8. 다중 그룹(A/B) 수명 비교 해설
// ──────────────────────────────────────────────────────────────
export function explainGroupComparison(compResult, unit = '시간') {
  const risks = [];
  const implications = [];
  const nGroups = compResult.groups.length;
  const pair = compResult.pairwise?.[0];
  const overall = compResult.overallLrt;
  const C = Math.round((compResult.confidence ?? 0.95) * 100);
  const dName = compResult.sameDistribution
    ? (DIST_NAMES[compResult.distribution] || compResult.distribution)
    : '개별 선택 분포';

  let headline = `${nGroups}개 그룹을 ${compResult.sameDistribution ? `동일 분포(${dName})` : '개별 분포'}로 비교했습니다.`;
  if (nGroups >= 3 && overall) {
    const pTxt = overall.pValue < 0.0001 ? '< 0.0001' : overall.pValue.toFixed(4);
    const sigCnt = compResult.significantPairCount ?? 0;
    const totPairs = compResult.pairwise?.length ?? 0;
    if (overall.significant) {
      headline = `${nGroups}개 그룹 전체 비교(Omnibus LRT) 결과 유의한 수명 차이가 있습니다 (D = ${overall.stat.toFixed(2)}, df = ${overall.df}, p = ${pTxt}, 유의 쌍 ${sigCnt}/${totPairs}).`;
      risks.push({
        level: 'ok',
        title: `전체 그룹 유의차 확인 (${sigCnt}/${totPairs}쌍 유의)`,
        detail: `신뢰수준 ${C}%에서 적어도 한 쌍 이상의 수명 분포가 다릅니다. 쌍별 Holm 보정 p-value와 B10 배수 CI를 확인하세요.`,
      });
    } else {
      headline = `${nGroups}개 그룹 전체 비교(Omnibus LRT)에서 통계적 유의차를 단정하기 어렵습니다 (D = ${overall.stat.toFixed(2)}, df = ${overall.df}, p = ${pTxt}).`;
      risks.push({
        level: 'warning',
        title: '전체 그룹 신뢰영역 중첩 / 유의차 미확정',
        detail: '시료 수가 적어 우연에 의한 차이일 수 있습니다. 추가 시험 시료를 확보하거나 설계 개선 여부를 함께 검토하세요.',
      });
    }
    implications.push(`전체 Omnibus LRT: D = ${overall.stat.toFixed(3)}, df = ${overall.df}, p = ${pTxt} (${overall.significant ? '전체 동질성 가설 기각' : '기각 불가'}).`);
  } else if (nGroups >= 3 && !compResult.sameDistribution) {
    const sigCnt = compResult.significantPairCount ?? 0;
    const totPairs = compResult.pairwise?.length ?? 0;
    headline = `${nGroups}개 그룹 개별 분포 비교 완료: B10 배수 CI 기준 유의한 쌍 ${sigCnt}/${totPairs}개입니다.`;
    risks.push({
      level: sigCnt > 0 ? 'ok' : 'info',
      title: '개별 분포 비교 (LRT/Contour 미적용)',
      detail: '그룹별 분포가 서로 달라 동일 모수 가설의 LRT와 Contour 겹침 검정은 적용되지 않으며, B10 배수 CI로 유의성을 비교했습니다.',
    });
  } else if (pair) {
    const ratioTxt = pair.b10Ratio ? `${pair.b10Ratio.toFixed(2)}배` : '—';
    const lrt = pair.lrt || compResult.lrt;
    const pTxt = lrt ? `, 우도비 검정 p = ${lrt.pValue < 0.001 ? '< 0.001' : lrt.pValue.toFixed(4)}` : '';
    const rCI = pair.b10RatioCI || compResult.b10RatioCI;
    const rCITxt = rCI ? ` (${C}% CI: ${rCI[0].toFixed(2)}~${rCI[1].toFixed(2)}배)` : '';
    const isSig = Boolean((lrt && lrt.significant) || pair.contourOverlap === false || (!lrt && pair.ratioSignificant));
    if (isSig) {
      headline = `두 그룹(${pair.groupA} vs ${pair.groupB}) 간 통계적으로 유의미한 수명 차이가 있습니다 (B10 비율: ${ratioTxt}${rCITxt}${pTxt}).`;
      risks.push({
        level: 'ok',
        title: '통계적 유의차 확인',
        detail: `${pair.groupA}의 B10(${fmtVal(pair.b10A, 1)}${unit})과 ${pair.groupB}의 B10(${fmtVal(pair.b10B, 1)}${unit}) 간 차이가 신뢰수준 ${C}%에서 유의합니다.`,
      });
    } else {
      headline = `두 그룹(${pair.groupA} vs ${pair.groupB}) 간 차이를 단정하기 어렵습니다 (B10 비율: ${ratioTxt}${rCITxt}${pTxt}).`;
      risks.push({
        level: 'warning',
        title: '신뢰영역 중첩 / 유의차 미확정',
        detail: '시료 수가 적어 우연에 의한 차이일 수 있습니다. 추가 시험 시료를 확보하거나 고장 메커니즘 개선 여부를 함께 검토하세요.',
      });
    }
    if (lrt) {
      implications.push(`우도비 검정(LRT): D = ${lrt.stat.toFixed(3)}, 자유도 ${lrt.df}, ${lrt.pValue < 0.0001 ? 'p-value < 0.0001' : `p-value = ${lrt.pValue.toFixed(4)}`} (${lrt.significant ? '동일 수명 가설 기각' : '동일 수명 가설 기각 불가'}).`);
    }
    if (pair.logRank) {
      const lrExpr = pair.logRank.pValue < 0.0001 ? 'p < 0.0001' : `p = ${pair.logRank.pValue.toFixed(4)}`;
      const wbTxt = pair.wilcoxon ? `, Wilcoxon-Breslow ${pair.wilcoxon.pValue < 0.0001 ? 'p < 0.0001' : `p = ${pair.wilcoxon.pValue.toFixed(4)}`}` : '';
      implications.push(`비모수 검정: Log-Rank ${lrExpr}${wbTxt}.`);
    }
    if (Number.isFinite(pair.probBGreaterA)) {
      implications.push(`확률적 우위: P(T_${pair.groupB} > T_${pair.groupA}) = ${(pair.probBGreaterA * 100).toFixed(1)}%.`);
    }
  }

  if (compResult.parallelismLRT?.available) {
    const pr = compResult.parallelismLRT;
    const pPrTxt = pr.pValue < 0.0001 ? 'p < 0.0001' : `p = ${pr.pValue.toFixed(4)}`;
    if (pr.parallel) {
      implications.push(`고장 메커니즘(형상모수 ${pr.shapeSymbol}) 동일 확인 (${pPrTxt}, 공통 ${pr.shapeSymbol} = ${pr.commonShape.toFixed(3)}) → 그룹 간 수명 차이(위치)를 직접 비교하기에 적합합니다.`);
    } else {
      risks.push({
        level: 'warning',
        title: `그룹 간 형상모수(${pr.shapeSymbol}) 차이 감지`,
        detail: `평행성 LRT ${pPrTxt}. 단순 수명 연장 외에 고장 메커니즘 자체가 달라졌을 가능성이 있습니다.`,
      });
    }
  }

  for (const g of compResult.groups) {
    const b10 = g.result.bxLife?.B10;
    implications.push(
      `그룹 ${g.name}: B10 = ${b10 ? fmtVal(b10.estimate, 1) + unit : '—'}, MTTF = ${fmtVal(g.result.mttf, 1)}${unit} (${g.result.dataSummary.nFailures}F / ${g.result.dataSummary.nCensored}C)`
    );
  }

  const metrics = [
    ...compResult.groups.map(g => ({
      label: `그룹 ${g.name} B10`,
      value: g.result.bxLife?.B10 ? `${fmtVal(g.result.bxLife.B10.estimate, 1)}${unit}` : '—',
    })),
    ...(pair?.lrt ? [{ label: '우도비 검정 p', value: pair.lrt.pValue < 0.0001 ? '< 0.0001' : pair.lrt.pValue.toFixed(4) }] : []),
  ];

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title: '다중 그룹(A/B) 수명 비교 요약', metrics, headline, implications, risks }),
  };
}

// ──────────────────────────────────────────────────────────────
// 9. 경쟁 위험(Competing Risks) 해설
// ──────────────────────────────────────────────────────────────
export function explainCompetingRisks(crResult, unit = '시간') {
  const risks = [];
  const implications = [];
  const sys = crResult.systemAll;
  const b10 = sys?.b10;
  const dName = DIST_NAMES[crResult.distribution] || crResult.distribution;

  const dominant = (crResult.whatIfByMode || []).find(w => w.dominant);
  const headline = dominant && dominant.ratio && dominant.b10Without !== null
    ? `[${dName} 경쟁 위험] 전체 시스템 B10은 약 ${fmtVal(b10, 1)}${unit}이며, '${dominant.mode}' 제거 시 ${fmtVal(dominant.b10Without, 1)}${unit}(${dominant.ratio.toFixed(2)}배)로 가장 크게 개선됩니다.`
    : `[${dName} 경쟁 위험] ${crResult.summary.nModes}개 고장모드를 분리 분석한 전체 시스템 B10은 약 ${fmtVal(b10, 1)}${unit}입니다.`;

  for (const m of crResult.modes) {
    if (m.estimable && m.result) {
      const mB10 = m.result.bxLife?.B10?.estimate;
      implications.push(
        `모드 '${m.mode}' (${m.nFailures}건, 비중 ${m.sharePct.toFixed(1)}%): 단독 B10 = ${mB10 ? fmtVal(mB10, 1) + unit : '—'}, MTTF = ${fmtVal(m.result.mttf, 1)}${unit}`
      );
    } else {
      implications.push(`모드 '${m.mode}' (${m.nFailures}건): ${m.reason || '분석 제외'}`);
    }
  }

  risks.push({
    level: 'info',
    title: '독립 고장모드 가정',
    detail: '시스템 신뢰도는 각 고장모드가 서로 독립이라고 가정한 R_sys(t) = ∏ R_k(t)로 산출됩니다. 물리적 종속성이 있으면 해석에 주의하세요.',
  });

  if (crResult.modes.some(m => !m.estimable)) {
    risks.push({
      level: 'warning',
      title: '일부 모드 고장 수 부족',
      detail: '고장이 2건 미만인 모드는 개별 분포 적합이 어려워 시스템 곡선에서 제외되었습니다.',
    });
  }

  const metrics = [
    { label: '전체 시스템 B10', value: b10 ? `${fmtVal(b10, 1)}${unit}` : '—' },
    { label: '고장모드 수 (적합/전체)', value: `${crResult.summary.nEstimableModes} / ${crResult.summary.nModes}` },
    ...(dominant && dominant.ratio ? [{ label: `지배 모드 (${dominant.mode})`, value: `제거 시 ${dominant.ratio.toFixed(2)}배` }] : []),
  ];

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title: '경쟁 위험(Competing Risks) 분석 요약', metrics, headline, implications, risks }),
  };
}

// ──────────────────────────────────────────────────────────────
// 10. 번인(Burn-in) 최적화 해설
// ──────────────────────────────────────────────────────────────
export function explainBurnIn(biResult, unit = '시간') {
  const risks = [];
  const implications = [];
  const dName = DIST_NAMES[biResult.distribution] || biResult.distribution;
  const W = biResult.inputs.warrantyPeriod;
  const af = biResult.inputs.afBurnIn;
  const fmtIntKR = (v) => (Number.isFinite(v) ? Math.round(v).toLocaleString('ko-KR') : '—');
  const fmtCost = (v) => (Number.isFinite(v) ? `${Math.round(v).toLocaleString('ko-KR')}원` : '—');
  const fmtPpm = (v) => (Number.isFinite(v) ? `${Math.round(v).toLocaleString('ko-KR')} ppm` : '—');

  if (!biResult.eligible) {
    const headline = `[${dName}] 현재 분포에서는 번인(Burn-in) 스크리닝이 권장되지 않습니다.`;
    implications.push(biResult.ineligibleReason || '초기 결함 감소 구간이 존재하지 않습니다.');
    implications.push(`번인 미적용(t_b = 0) 기준 보증 기간(${fmtIntKR(W)}${unit}) 불량률은 약 ${fmtPpm(biResult.baseline.fieldPpm)}이며, 시간 경과에 따라 고장률이 유지되거나 상승합니다.`);
    implications.push('초기 결함과 마모 고장이 섞여 있을 가능성이 있다면 Weibull Mixture(이중 고장 모드) 적합을 검토하세요.');
    risks.push({
      level: biResult.distribution === 'exponential' ? 'warning' : 'danger',
      title: '번인 역효과 / 무효 구간',
      detail: biResult.ineligibleReason || '번인은 β < 1 초기고장형 또는 초기 결함군이 분리된 혼합분포에서만 유효합니다.',
    });
    const metrics = [
      { label: '적합 분포', value: dName },
      { label: '판정', value: '번인 비권장' },
      { label: `기준 보증 불량률 (${fmtIntKR(W)}${unit})`, value: fmtPpm(biResult.baseline.fieldPpm) },
    ];
    return {
      headline,
      implications,
      risks,
      reportText: formatReportSummary({ title: '번인(Burn-in) 최적화 분석 요약', metrics, headline, implications, risks }),
    };
  }

  const opt = biResult.optimal;
  const base = biResult.baseline;
  const sav = biResult.savings;
  const headline = biResult.economicallyBeneficial
    ? `최적 번인 시간은 등가 ${fmtIntKR(opt.tBurnIn)}${unit}${af > 1 ? ` (챔버 ${fmtVal(opt.chamberTime, 1)}${unit}, AF=${af}×)` : ''}이며, 필드 보증 불량률을 ${sav.ppmReductionPct.toFixed(1)}% 낮추고 양품 1대당 약 ${fmtCost(sav.costPerUnit)}을 절감합니다.`
    : `비용 기준으로는 번인 미적용(t_b = 0)이 가장 유리합니다. 현재 비용 조건에서 번인·폐기 비용이 필드 보증 비용 절감액을 초과합니다.`;

  implications.push(
    `번인 미적용 대비 필드 불량률(W=${fmtIntKR(W)}${unit}): ${fmtPpm(base.fieldPpm)} → ${fmtPpm(opt.fieldPpm)} (공장 스크리닝 폐기율 ${opt.scrapPct.toFixed(2)}%, 출하 수율 ${(opt.survival * 100).toFixed(2)}%).`
  );
  if (af > 1) {
    implications.push(`가속 번인(AF = ${af}×) 적용 시 등가 사용시간 ${fmtIntKR(opt.tBurnIn)}${unit}을 실제 챔버 가동시간 약 ${fmtVal(opt.chamberTime, 1)}${unit}으로 단축할 수 있습니다. 가동 단가(c_b)는 등가 시간이 아닌 실제 챔버 가동 시간(t_eq / AF)을 기준으로 계산됩니다.`);
  }
  if (biResult.targetPpmResult) {
    const tr = biResult.targetPpmResult;
    if (tr.status === 'already_met') {
      implications.push(`목표 보증 불량률(${fmtPpm(tr.targetPpm)})은 번인 없이도 이미 충족됩니다.`);
    } else if (tr.status === 'achievable') {
      implications.push(`목표 보증 불량률(${fmtPpm(tr.targetPpm)}) 달성을 위한 최소 번인 시간은 등가 ${fmtIntKR(tr.tBurnIn)}${unit}${af > 1 ? ` (챔버 ${fmtVal(tr.chamberTime, 1)}${unit})` : ''}이며 예상 폐기율은 ${tr.point.scrapPct.toFixed(2)}%입니다.`);
    } else {
      implications.push(`탐색 구간 내 최소 도달 불량률은 ${fmtPpm(tr.minAchievablePpm)}(t_b=${fmtIntKR(tr.tAtMinPpm)}${unit})로, 목표 ${fmtPpm(tr.targetPpm)}은 번인만으로 달성하기 어렵습니다.`);
    }
  }
  if (biResult.distribution === 'weibull_mixture') {
    implications.push(`Weibull Mixture(이중 고장 모드)는 과도한 번인 시 주 모집단 마모 구간(α₂=${fmtVal(biResult.params.alpha2, 0)}${unit})에 진입하므로 상한을 엄격히 관리해야 합니다.`);
  }

  if (biResult.betaUncertain && biResult.betaCI) {
    const confPct = Math.round((biResult.confidence ?? 0.95) * 100);
    risks.push({
      level: 'warning',
      title: `초기고장형(β < 1) 통계적 불확실성 (${confPct}% CI 상한 ${biResult.betaCI[1].toFixed(2)} ≥ 1.0)`,
      detail: `점추정치(β̂ = ${biResult.params.beta.toFixed(3)})는 1 미만이지만 ${confPct}% 신뢰구간이 [${biResult.betaCI[0].toFixed(3)}, ${biResult.betaCI[1].toFixed(3)}]로 1.0을 포함합니다. 실제 우발/마모형일 가능성을 배제할 수 없으므로 추가 시료 확인 후 번인 적용을 결정하세요.`,
    });
  }
  if (!biResult.economicallyBeneficial) {
    risks.push({
      level: 'info',
      title: '비용상 번인 비경제적',
      detail: '공장 번인 단가·폐기 원가 대비 필드 보증 비용이 낮습니다. 단, 안전·브랜드 리스크가 크다면 목표 PPM 기준으로 번인 시간을 별도 검토하세요.',
    });
  } else {
    risks.push({
      level: 'ok',
      title: '번인 비용 절감 효과 확인',
      detail: `양품 1대당 총 기대비용이 ${fmtCost(base.totalCost)} → ${fmtCost(opt.totalCost)}(-${sav.costPct.toFixed(1)}%)로 개선됩니다.`,
    });
  }
  if (opt.scrapPct > 15) {
    risks.push({
      level: 'warning',
      title: `높은 공장 폐기율 (${opt.scrapPct.toFixed(1)}%)`,
      detail: '스크리닝 폐기 손실이 큽니다. 번인 시간 단축과 함께 공정 원인 제거(수율 개선)를 병행해야 합니다.',
    });
  }
  if (af > 100) {
    risks.push({
      level: 'warning',
      title: `과도한 가속계수 (AF=${af}×)`,
      detail: '100배 초과 가속 번인은 정상 품목에 손상을 주거나 현장과 다른 고장모드를 유발할 수 있습니다.',
    });
  }
  if (biResult.targetPpmResult?.status === 'unachievable') {
    risks.push({
      level: 'warning',
      title: '목표 보증 PPM 번인 단독 미달',
      detail: '탐색 범위에서 목표 불량률에 도달하지 못했습니다. 설계/소재 개선 또는 탐색 상한 확대를 검토하세요.',
    });
  }

  const metrics = [
    { label: '적합 분포', value: dName },
    { label: '최적 번인 시간 (t_b*)', value: `${fmtIntKR(opt.tBurnIn)}${unit}${af > 1 ? ` (챔버 ${fmtVal(opt.chamberTime, 1)}${unit})` : ''}` },
    { label: '필드 보증 불량률', value: `${fmtPpm(base.fieldPpm)} → ${fmtPpm(opt.fieldPpm)}` },
    { label: '양품당 기대비용', value: `${fmtCost(base.totalCost)} → ${fmtCost(opt.totalCost)}` },
  ];

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title: '번인(Burn-in) 최적화 분석 요약', metrics, headline, implications, risks }),
  };
}

// ──────────────────────────────────────────────────────────────
// 11. 파괴 열화 (Destructive Degradation) 해설
// ──────────────────────────────────────────────────────────────
export function explainDestructiveDegradation(res, unit = '시간') {
  const risks = [];
  const implications = [];
  const confPct = Math.round((res.confidence ?? 0.95) * 100);
  const b10 = res.bxLife?.B10;
  const b50 = res.bxLife?.B50;
  const isSingle = !res.stressSpecs || res.stressSpecs.length === 0;
  const isPeckDest = !isSingle
    && res.stressParams.length === 2
    && res.stressParams.some(sp => sp.type === 'reciprocal_k')
    && res.stressParams.some(sp => sp.type === 'log' && /습도|rh|humid/i.test(String(sp.name || '')));
  const modelTag = isSingle
    ? '단일 조건 파괴 열화'
    : isPeckDest
    ? 'Peck (온도+습도) 파괴 열화'
    : res.stressParams.map(sp => sp.type === 'reciprocal_k' ? 'Arrhenius' : sp.type === 'log' ? 'IPL' : sp.type).join(' × ') + ' 파괴 열화';

  const spSummary = res.stressParams
    .map(sp => `${sp.shortLabel || sp.symbol} = ${sp.value.toFixed(3)}${sp.unit ? ' ' + sp.unit : ''}`)
    .join(', ');

  const isLogN = res.responseDist === 'lognormal';
  const distTag = isLogN ? '로그정규' : '정규';
  const hasValidLife = Boolean(
    b10 && Number.isFinite(b10.estimate) && b10.estimate > 0 &&
    b50 && Number.isFinite(b50.estimate) && b50.estimate > 0
  );

  const headline = res.directionMismatch
    ? `[${modelTag}] 추정된 열화 기울기 부호가 지정 방향(${res.direction === 'decreasing' ? '감소' : '증가'})과 반대입니다. 임계값·방향·데이터를 확인하세요.`
    : !hasValidLife
    ? `[${modelTag}] 현재 시간 변환 모델에서 사용 조건 임계값 도달 수명(B10/B50)을 산출할 수 없습니다. 경로 모델·임계값을 확인하세요.`
    : `[${modelTag}] 직접 ${distTag} MLE 적합 결과, 사용 조건 B10 수명은 약 ${fmtVal(b10.estimate, 0)}${unit}${b10.lower !== null ? ` (${confPct}% CI: ${fmtVal(b10.lower, 0)} ~ ${fmtVal(b10.upper, 0)}${unit})` : ''}입니다.`;

  implications.push(
    `초기 평균 절편 β₀ = ${res.beta0.toFixed(3)}, 사용조건 열화 기울기 β₁ = ${res.beta1Use.toExponential(3)}, ${isLogN ? '로그 척도 ' : ''}잔차 표준편차 σ = ${res.sigma.toFixed(3)} (결정계수 R² = ${res.r2.toFixed(4)}, RMSE = ${res.rmse.toFixed(3)}).`
  );
  if (!isSingle && spSummary) {
    implications.push(`추정 가속 파라미터: ${spSummary}. 1단계 직접 ${distTag} MLE 방식이므로 가속 파라미터와 잔차 σ의 불확실성이 모두 z-공간 Delta Method를 통해 F(t) ${confPct}% 신뢰구간에 직접 반영됩니다.`);
  } else {
    const modelEq = isLogN ? 'ln Y(t) ~ N(μ(t), σ²)' : 'Y(t) ~ N(μ(t), σ²)';
    implications.push(`단면 파괴 측정 데이터 ${res.nObs}건에 ${modelEq}를 직접 적합하여 동일 시료 반복 측정 없이도 F(t)와 ${confPct}% 신뢰구간을 정밀 추정합니다.`);
  }
  if (b50 && Number.isFinite(b50.estimate)) {
    implications.push(`중앙 수명(B50)은 약 ${fmtVal(b50.estimate, 0)}${unit}이며, t=0 초기 시점 임계값 이탈 확률 F(0)은 ${(res.f0 * 100).toFixed(3)}%입니다.`);
  }

  if (res.directionMismatch) {
    risks.push({
      level: 'danger',
      title: '열화 방향 불일치',
      detail: '데이터 추세 기울기가 선택한 열화 방향과 반대입니다. 방향 옵션을 변경하거나 입력 데이터의 시간·측정값 열을 확인하세요.',
    });
  } else if (!hasValidLife) {
    risks.push({
      level: 'warning',
      title: '임계값 도달 불가 / 수명 미산출',
      detail: '현재 시간 변환 경로(예: ln(t+1))에서는 사용 조건 임계값 도달 시점이 수치 범위 밖이거나 이미 t=0에서 이탈했습니다. 선형(t)·확산(√t) 경로와 AICc를 비교하세요.',
    });
  }
  if (res.lofTest?.available) {
    const pLofTxt = res.lofTest.pValue < 0.0001 ? 'p < 0.0001' : `p = ${res.lofTest.pValue.toFixed(4)}`;
    if (res.lofTest.significant) {
      risks.push({
        level: 'warning',
        title: `경로 모양 부적합 의심 (순수오차 LOF ${pLofTxt})`,
        detail: '측정 산포가 큰 게 아니라 선택한 시간 곡선 모양이 실제 데이터 꺾임과 맞지 않을 수 있습니다. 경로 비교표에서 AICc 1위 모델로 바꿔 보세요.',
      });
    } else {
      implications.push(`경로 적합도(Pure Error LOF): F = ${res.lofTest.fStat.toFixed(2)}, ${pLofTxt} → 선택한 시간 곡선 모양이 반복 측정 오차 대비 타당합니다.`);
    }
  }
  if (res.r2 < 0.7) {
    risks.push({
      level: 'warning',
      title: `낮은 모델 적합도 (R² = ${res.r2.toFixed(3)})`,
      detail: '잔차 산포가 크거나 비선형 경로(√t, ln(t+1))가 더 적합할 수 있습니다. 경로 모델을 바꿔 AICc를 비교하세요.',
    });
  }
  if (res.f0 > 0.01) {
    risks.push({
      level: 'warning',
      title: `높은 초기 불량 확률 (F(0) = ${(res.f0 * 100).toFixed(2)}%)`,
      detail: 't=0에서 이미 임계값에 근접하거나 이탈할 확률이 1%를 초과합니다. 제조 초기 산포(σ) 및 임계값(D_f) 설정을 점검하세요.',
    });
  }
  if (!res.hasCov) {
    risks.push({
      level: 'warning',
      title: '공분산 행렬 추정 불가 (CI 생략)',
      detail: 'Hessian 역행렬이 불안정하여 신뢰구간이 생략되었습니다. 스트레스 수준 또는 관측 시점을 늘려 보세요.',
    });
  }
  if (res.Ea !== null && (res.Ea <= 0 || res.Ea > 2.5)) {
    risks.push({
      level: 'warning',
      title: `활성화 에너지 범위 주의 (Ea = ${res.Ea.toFixed(3)} eV)`,
      detail: '일반적 물리 범위(0.2 ~ 2.0 eV)를 벗어났습니다. 온도 단위(°C)와 측정 이상치를 확인하세요.',
    });
  }
  if (res.heteroscedasticWarning && res.responseDist === 'normal') {
    const ratioTxt = res.sdRatio ? `최대/최소 σ 비율 ${res.sdRatio.toFixed(2)}배` : `|잔차|-평균 상관계수 ${res.absCorrResidMu.toFixed(2)}`;
    const bpTxt = res.bpTest?.available ? `, Breusch-Pagan ${res.bpTest.pValue < 0.0001 ? 'p < 0.0001' : `p = ${res.bpTest.pValue.toFixed(4)}`}` : '';
    risks.push({
      level: 'warning',
      title: '시점별 잔차 이분산 감지 → Lognormal 전환 검토',
      detail: `관측 시점·조건별 산포 변동이 큽니다(${ratioTxt}${bpTxt}). 등분산 정규(Normal) 가정 대신 '응답 분포: 로그정규(Lognormal)'로 전환하여 AICc를 비교하세요.`,
    });
  }
  const destNonSig = (res.stressParams || []).filter(sp => sp.significant === false);
  if (destNonSig.length > 0) {
    const names = destNonSig.map(sp => `${sp.shortLabel || sp.name}(${sp.pValue < 0.0001 ? 'p < 0.0001' : `p = ${sp.pValue.toFixed(3)}`})`).join(', ');
    risks.push({
      level: 'warning',
      title: '비유의 가속 인자 감지 (파괴 열화)',
      detail: `${names} 인자의 가속 효과가 신뢰수준 ${confPct}%에서 유의하지 않습니다. 해당 인자 제외 또는 데이터 보강을 검토하세요.`,
    });
  }
  if (res.pathMismatchWarning && Number.isFinite(res.linearR2)) {
    risks.push({
      level: 'warning',
      title: `경로 모델 불일치 주의 (선형 R² ${res.linearR2.toFixed(4)} > √t R² ${res.r2.toFixed(4)})`,
      detail: '확산(√t) 변환보다 선형(t) 경로가 데이터를 더 잘 설명합니다. 시간 변환 φ(t) 옵션을 선형(t)으로 전환해 AICc를 확인하세요.',
    });
  }
  if (!res.directionMismatch && hasValidLife && res.r2 >= 0.85 && res.hasCov) {
    risks.push({
      level: 'ok',
      title: '파괴 열화 MLE 적합 우수',
      detail: `R² = ${res.r2.toFixed(4)} 및 공분산 행렬이 안정적으로 확보되어 사용조건 B10/F(t) 예측을 신뢰할 수 있습니다.`,
    });
  }

  const metrics = [
    { label: '모델', value: modelTag },
    { label: '사용조건 B10', value: b10 && Number.isFinite(b10.estimate) ? `${fmtVal(b10.estimate, 0)}${unit}` : '—' },
    { label: 'R² / 잔차 σ', value: `${res.r2.toFixed(4)} / ${res.sigma.toFixed(3)}` },
    ...(!isSingle && spSummary ? [{ label: '가속 파라미터', value: spSummary }] : []),
  ];

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title: '파괴 열화(Destructive Degradation) 분석 요약', metrics, headline, implications, risks }),
  };
}

// ──────────────────────────────────────────────────────────────
// 12. 시스템 RBD & 목표 수명 배분 해설
// ──────────────────────────────────────────────────────────────
export function explainSystemRBD(res, unit = '시간') {
  const risks = [];
  const implications = [];
  const fmtIntKR = (v) => (Number.isFinite(v) ? Math.round(v).toLocaleString('ko-KR') : '—');
  const bn = res.bottleneckStage;
  const cfgLabel = (s) => s.config === 'series' ? '단일 직렬' : s.config === 'parallel' ? `병렬 (1-of-${s.n})` : `${s.k}-of-${s.n} 중복`;

  const headline = res.meetsTarget
    ? `임무 시간 ${fmtIntKR(res.missionTime)}${unit}에서 시스템 신뢰도 R = ${(res.rSysMission * 100).toFixed(2)}%로 목표(${(res.targetSysR * 100).toFixed(1)}%)를 충족합니다 (시스템 B10 ≈ ${fmtIntKR(res.bxLife.B10)}${unit}).`
    : `임무 시간 ${fmtIntKR(res.missionTime)}${unit}에서 시스템 신뢰도 R = ${(res.rSysMission * 100).toFixed(2)}%로 목표(${(res.targetSysR * 100).toFixed(1)}%)에 미달합니다. 최우선 병목은 '${bn.name}'입니다.`;

  implications.push(
    `시스템 기대 수명(MTTF)은 약 ${fmtIntKR(res.mttf)}${unit}, 임무 시간 내 예상 고장률은 약 ${fmtIntKR(res.ppmMission)} ppm(B1=${fmtIntKR(res.bxLife.B1)}${unit}, B50=${fmtIntKR(res.bxLife.B50)}${unit})입니다.`
  );
  implications.push(
    `최우선 병목 스테이지 '${bn.name}'(${cfgLabel(bn)}): 스테이지 신뢰도 ${(bn.rStageMission * 100).toFixed(2)}%, Birnbaum 중요도 I_B = ${bn.birnbaumStage.toFixed(3)}, Criticality 중요도 I_CR = ${(bn.criticalityStage * 100).toFixed(1)}%.`
  );
  const weakList = res.stages.filter(s => s.needsImprovement);
  if (weakList.length > 0) {
    implications.push(
      `목표 배분 미달 블록 ${weakList.length}개: ${weakList.map(s => `'${s.name}' (현재 ${fmtIntKR(s.currentUnitB10)} → 목표 B10 ${fmtIntKR(s.targetUnitB10)}${unit})`).join(', ')}.`
    );
  } else {
    implications.push(`모든 스테이지가 배분 목표 신뢰도(${res.allocationMethod === 'arinc' ? 'ARINC 일반화 누적위험도' : res.allocationMethod === 'weighted' ? '가중치' : '균등'} 배분)를 상회합니다.`);
  }

  if (!res.meetsTarget) {
    risks.push({
      level: 'danger',
      title: `목표 시스템 신뢰도 미달 (${(res.rSysMission * 100).toFixed(2)}% < ${(res.targetSysR * 100).toFixed(1)}%)`,
      detail: `'${bn.name}' 블록의 수명을 높이거나 병렬/k-out-of-n 이중화 구조를 적용하면 가장 큰 개선 효과를 얻습니다.`,
    });
  } else {
    risks.push({
      level: 'ok',
      title: '시스템 목표 신뢰도 충족',
      detail: `목표 대비 +${((res.rSysMission - res.targetSysR) * 100).toFixed(2)}%p의 여유가 확보되었습니다.`,
    });
  }
  if (bn.criticalityStage > 0.5 && res.stages.length >= 2) {
    risks.push({
      level: 'warning',
      title: `단일 병목 고장 집중 ('${bn.name}' 비중 ${(bn.criticalityStage * 100).toFixed(0)}%)`,
      detail: '전체 시스템 고장 위험의 절반 이상이 한 블록에서 발생합니다. 설계 개선 및 부품 신뢰성 검증(Weibull Bx)을 이 블록에 집중하세요.',
    });
  }
  if (res.hasAnyCCF) {
    const ccfBlocks = res.stages.filter(s => s.ccfBeta > 0).map(s => `'${s.name}'(${(s.ccfBeta * 100).toFixed(1)}%)`).join(', ');
    risks.push({
      level: 'info',
      title: '공통원인고장(CCF β-factor) 반영됨',
      detail: `이중화 블록(${ccfBlocks})에 IEC 61508-6 β-factor 공통원인고장이 보수적으로 반영되었습니다(독립 가정 대비 병렬 신뢰도 감소).`,
    });
  } else {
    risks.push({
      level: 'info',
      title: '블록 간 통계적 독립 가정',
      detail: 'RBD 계산은 각 부품·스테이지가 서로 독립적으로 고장난다고 가정합니다. 공통원인고장(CCF: 전원·온도 동시 노출)은 병렬 블록의 CCF β(%) 옵션으로 반영할 수 있습니다.',
    });
  }

  const metrics = [
    { label: `시스템 R(${fmtIntKR(res.missionTime)}${unit})`, value: `${(res.rSysMission * 100).toFixed(2)}%` },
    { label: '목표 신뢰도', value: `${(res.targetSysR * 100).toFixed(1)}%` },
    { label: '시스템 B10', value: `${fmtIntKR(res.bxLife.B10)}${unit}` },
    { label: '최우선 병목', value: `${bn.name} (I_CR ${(bn.criticalityStage * 100).toFixed(1)}%)` },
  ];

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title: '시스템 RBD · 목표 수명 배분 요약', metrics, headline, implications, risks }),
  };
}

// ──────────────────────────────────────────────────────────────
// 13. 신뢰성 성장 분석 (Crow-AMSAA / Duane) 해설
// ──────────────────────────────────────────────────────────────
export function explainReliabilityGrowth(res, unit = '시간') {
  const risks = [];
  const implications = [];
  const confPct = Math.round((res.confidence ?? 0.90) * 100);
  const fmtIntKR = (v) => (Number.isFinite(v) ? Math.round(v).toLocaleString('ko-KR') : '—');
  const statusLabel = res.growthStatus === 'growing'
    ? '신뢰성 성장 중 (β < 1)'
    : res.growthStatus === 'deteriorating'
    ? '신뢰성 악화 중 (β > 1)'
    : '신뢰성 정체 (β ≈ 1)';

  const isGrouped = res.dataMode === 'grouped';
  const modeTag = isGrouped ? '구간 집계 Crow-AMSAA' : 'Crow-AMSAA';
  const headline = res.growthStatus === 'growing'
    ? `[${modeTag}] ${statusLabel}: 형상모수 β = ${res.betaMLE.toFixed(3)}, 현재 달성 순간 MTBF는 약 ${fmtIntKR(res.achievedMTBF)}${unit} (${confPct}% CI: ${fmtIntKR(res.achievedMTBFCI[0])} ~ ${fmtIntKR(res.achievedMTBFCI[1])})입니다.`
    : `[${modeTag}] ${statusLabel}: 형상모수 β = ${res.betaMLE.toFixed(3)}로 고장 발생률이 개선되지 않고 있습니다 (현재 순간 MTBF ≈ ${fmtIntKR(res.achievedMTBF)}${unit}).`;

  implications.push(
    isGrouped
      ? `집계 구간 K = ${res.nIntervals}개, 총 고장 N = ${res.nFailures}건 (Grouped MLE β = ${res.betaMLE.toFixed(3)}, Duane 성장률 α = ${res.growthRate.toFixed(3)}, R² = ${res.duane.r2.toFixed(4)}).`
      : `불편추정량 β̄ = ${res.betaUnbiased.toFixed(3)}, Duane 성장률 α = ${res.growthRate.toFixed(3)} (로그-로그 OLS R² = ${res.duane.r2.toFixed(4)}).`
  );
  if (isGrouped && res.gof) {
    implications.push(
      `Pearson χ² 적합도 검정: χ² = ${res.gof.stat.toFixed(3)} (df = ${res.gof.df}, ${res.gof.pValue < 0.0001 ? 'p < 0.0001' : `p = ${res.gof.pValue.toFixed(4)}`}) vs 임계값(α=5%) ${res.gof.crit05.toFixed(3)} → ${res.gof.passed ? 'NHPP 전력법칙 모형 적합 통과' : '적합 기각(구간별 모형 검토 필요)'}.`
    );
  } else {
    const alphaLap = 1 - (res.confidence ?? 0.9);
    const lapSig = Number.isFinite(res.laplace.pValue) && res.laplace.pValue < alphaLap;
    implications.push(
      `Laplace 추세 검정: U = ${res.laplace.U.toFixed(3)}, ${res.laplace.pValue < 0.0001 ? 'p < 0.0001' : `p = ${res.laplace.pValue.toFixed(4)}`} (${lapSig ? (res.laplace.U < 0 ? '통계적으로 유의한 개선 추세' : '통계적으로 유의한 악화 추세') : 'Laplace 추세 미확정'}).`
    );
    implications.push(
      `Cramér–von Mises 적합도 검정: C_M² = ${res.cvm.stat.toFixed(4)} vs 임계값(α=5%) ${res.cvm.crit05.toFixed(4)} → ${res.cvm.passed ? 'NHPP 전력법칙 모형 적합 통과' : '적합 기각(구간별 모형 검토 필요)'}.`
    );
  }
  implications.push('※ 본 분석은 시험 중 고장 발견 시 즉시 설계 개선을 반영하는 Test-Find-Test 추적 모델(IEC 61164) 전제를 따릅니다.');
  if (res.projection) {
    const pr = res.projection;
    if (pr.status === 'already_met') {
      implications.push(`목표 MTBF(${fmtIntKR(pr.targetMTBF)}${unit})는 현재 누적 시간(${fmtIntKR(res.totalTime)}${unit})에서 이미 달성했습니다.`);
    } else if (pr.status === 'projected') {
      implications.push(`목표 MTBF(${fmtIntKR(pr.targetMTBF)}${unit}) 도달 예상 누적 시간은 약 ${fmtIntKR(pr.tGoal)}${unit}(추가 +${fmtIntKR(pr.additionalTime)}${unit}, 예상 추가 고장 약 ${pr.expectedAdditionalFailures.toFixed(1)}건)입니다.`);
    } else if (pr.status === 'unrealistic') {
      implications.push(`현재 성장률(β = ${res.betaMLE.toFixed(3)})이 너무 완만하여 목표 MTBF(${fmtIntKR(pr.targetMTBF)}${unit}) 도달에 현재 누적 시간의 100만 배 이상이 필요합니다. 단순 연장 대신 설계 개선(FRACAS)이 필요합니다.`);
    } else {
      implications.push(`β ≥ 1 상태에서는 시험을 계속 연장해도 목표 MTBF(${fmtIntKR(pr.targetMTBF)}${unit})에 도달할 수 없습니다. 근본 원인 제거(설계 변경)가 선행되어야 합니다.`);
    }
  }

  if (res.growthStatus === 'deteriorating') {
    risks.push({
      level: 'danger',
      title: `신뢰성 악화 추세 (β = ${res.betaMLE.toFixed(3)} > 1)`,
      detail: '시험이 진행될수록 고장 간격이 짧아지고 있습니다. 설계 변경 부작용, 시험 과부하, 누적 마모를 점검하세요.',
    });
  } else if (res.growthStatus === 'stagnant') {
    risks.push({
      level: 'warning',
      title: `신뢰성 정체 구간 (β = ${res.betaMLE.toFixed(3)})`,
      detail: '고장률이 일정한 HPP 상태에 가깝습니다. 단순 반복 시험보다 고장 원인 개선(FRACAS) 강도를 높이세요.',
    });
  } else if (res.statisticallySignificantGrowth) {
    risks.push({
      level: 'ok',
      title: `유의한 신뢰성 성장 확인 (β 상한 ${res.betaCI[1].toFixed(3)} < 1)`,
      detail: `고장 개선 활동이 통계적으로 입증되었습니다. 목표 MTBF 도달 시점을 계획해 검증 시험(LTFR)으로 전환하세요.`,
    });
  } else {
    risks.push({
      level: 'info',
      title: '표본 부족으로 유의 성장 미확정',
      detail: `β 점추정은 1 미만이지만 ${confPct}% 상한(${res.betaCI[1].toFixed(3)})이 1을 포함합니다. 고장 이력이 더 누적되면 재평가하세요.`,
    });
  }
  if (res.projection?.status === 'unrealistic') {
    risks.push({
      level: 'warning',
      title: '목표 MTBF 현실적 도달 불가',
      detail: `성장률(α = ${res.growthRate.toFixed(3)})이 매우 낮아 목표 MTBF 도달 예상 시간이 비현실적으로 큽니다. 고장 메커니즘 근본 개선으로 β를 낮추세요.`,
    });
  }
  if (!res.cvm.passed) {
    risks.push({
      level: 'warning',
      title: isGrouped
        ? `NHPP 적합도 기각 (χ² = ${res.cvm.stat.toFixed(3)} > ${res.cvm.crit05.toFixed(3)})`
        : `NHPP 적합도 기각 (C_M² = ${res.cvm.stat.toFixed(4)} > ${res.cvm.crit05.toFixed(4)})`,
      detail: '전체 기간을 단일 성장률로 설명하기 어렵습니다. 대규모 설계 변경 시점 전후로 구간을 나눠 분석하세요.',
    });
  }
  if (isGrouped && res.gof?.lowExpectedWarning) {
    risks.push({
      level: 'info',
      title: '일부 구간 기대 고장수 < 1 (χ² 근사 주의)',
      detail: '기대 빈도가 1 미만인 구간이 있어 Pearson χ² 근사 정확도가 낮을 수 있습니다. 인접 구간 병합을 고려하세요.',
    });
  }

  const metrics = [
    { label: '형상모수 β (성장률)', value: `${res.betaMLE.toFixed(3)} (α=${res.growthRate.toFixed(3)})` },
    { label: `달성 순간 MTBF (${confPct}% CI)`, value: `${fmtIntKR(res.achievedMTBF)}${unit}` },
    { label: '누적 MTBF (T/N)', value: `${fmtIntKR(res.cumMTBF)}${unit}` },
    isGrouped
      ? { label: `Pearson χ² 적합도 (df=${res.gof.df})`, value: `${res.gof.stat.toFixed(3)} (p=${res.gof.pValue.toFixed(4)}, ${res.gof.passed ? '통과' : '기각'})` }
      : { label: 'C_M² 적합도', value: `${res.cvm.stat.toFixed(4)} (${res.cvm.passed ? '통과' : '기각'})` },
  ];

  return {
    headline,
    implications,
    risks,
    reportText: formatReportSummary({ title: '신뢰성 성장 분석 (Crow-AMSAA / Duane) 요약', metrics, headline, implications, risks }),
  };
}
