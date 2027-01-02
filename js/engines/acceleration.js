/**
 * acceleration.js — 가속 수명 시험(ALT) 가속계수 및 시험 설계 엔진
 * REA v2.0 (Pure ES Module, Zero DOM/CDN dependency)
 *
 * Ref: JEDEC JESD91A (Method for Developing Acceleration Models)
 * Ref: JEDEC JEP122G (Failure Mechanisms and Models for Semiconductor Devices)
 * Ref: IPC-9701A (Thermal Cycling Solder Attachment)
 * Ref: Peck (1986), IEEE IRPS; Norris & Landzberg (1969), IBM J. Res. Dev.
 * Ref: Meeker & Escobar (1998), Ch. 16 & Ch. 19
 */

import { CONSTANTS } from '../core/constants.js';
import { binomialCDF, chi2PPF } from '../core/special-math.js';
import { brentq } from '../core/optimizer.js';
import { calculateBinomialSampleSize } from './sample-planning.js?v=402';

const K_B = CONSTANTS.BOLTZMANN_EV;
const K_OFF = CONSTANTS.KELVIN_OFFSET;

function toKelvin(celsius, label) {
  if (!Number.isFinite(celsius)) throw new Error(`${label} 값이 유효한 숫자가 아닙니다.`);
  const k = celsius + K_OFF;
  if (k <= 0) throw new Error(`${label} 값은 절대영도(-273.15°C)보다 높아야 합니다.`);
  return k;
}

function assertPositive(v, label) {
  if (!Number.isFinite(v) || v <= 0) {
    throw new Error(`${label} 값은 0보다 커야 합니다 (입력값: ${v}).`);
  }
}

/**
 * 1. Arrhenius (온도)
 * AF = exp[ (Ea / k) * (1/T_use - 1/T_stress) ]
 */
export function calcArrhenius(ea, tUse, tStress) {
  assertPositive(ea, '활성화 에너지(Ea)');
  const tuK = toKelvin(tUse, '사용 온도');
  const tsK = toKelvin(tStress, '스트레스 온도');
  if (tsK <= tuK) throw new Error('가속 시험에서 시험 온도는 사용 온도보다 커야 합니다 (시험 > 사용).');
  return Math.exp((ea / K_B) * (1 / tuK - 1 / tsK));
}

/**
 * 2. Peck (온도 + 습도)
 * AF = (RH_stress / RH_use)^n * exp[ (Ea / k) * (1/T_use - 1/T_stress) ]
 */
export function calcPeck(ea, n, tUse, rhUse, tStress, rhStress) {
  assertPositive(ea, '활성화 에너지(Ea)');
  assertPositive(n, '습도 가속지수(n)');
  assertPositive(rhUse, '사용 습도(RH_use)');
  assertPositive(rhStress, '스트레스 습도(RH_stress)');
  if (rhUse > 100 || rhStress > 100) throw new Error('상대습도(RH)는 100% 이하이어야 합니다.');
  const tuK = toKelvin(tUse, '사용 온도');
  const tsK = toKelvin(tStress, '스트레스 온도');
  if (tsK < tuK) throw new Error('Peck 가속 시험에서 시험 온도는 사용 온도 이상이어야 합니다 (시험 ≥ 사용, 최소 1개 요인은 초과).');
  if (rhStress < rhUse) throw new Error('Peck 가속 시험에서 시험 습도는 사용 습도 이상이어야 합니다 (시험 ≥ 사용, 최소 1개 요인은 초과).');
  if (tsK === tuK && rhStress === rhUse) {
    throw new Error('온도 또는 습도 중 최소 한 가지는 사용 조건보다 커야 합니다 (시험 > 사용).');
  }
  const afT = Math.exp((ea / K_B) * (1 / tuK - 1 / tsK));
  const afRH = Math.pow(rhStress / rhUse, n);
  return afT * afRH;
}

/**
 * 3. Coffin-Manson (열 사이클)
 * AF_cycles = (ΔT_stress / ΔT_use)^m
 */
export function calcCoffinManson(m, dtUse, dtStress) {
  assertPositive(m, '피로 지수(m)');
  assertPositive(dtUse, '사용 온도폭(ΔTu)');
  assertPositive(dtStress, '스트레스 온도폭(ΔTs)');
  if (dtStress <= dtUse) throw new Error('시험 온도폭(ΔTs)은 사용 온도폭(ΔTu)보다 커야 합니다 (시험 > 사용).');
  return Math.pow(dtStress / dtUse, m);
}

/**
 * 4. Inverse Power Law (전압 / 전류 / 하중)
 * AF = (V_stress / V_use)^n
 */
export function calcInversePower(n, vUse, vStress) {
  assertPositive(n, '가속 지수(n)');
  assertPositive(vUse, '사용 스트레스(Vu)');
  assertPositive(vStress, '시험 스트레스(Vs)');
  if (vStress <= vUse) throw new Error('시험 스트레스(Vs)는 사용 스트레스(Vu)보다 커야 합니다 (시험 > 사용).');
  return Math.pow(vStress / vUse, n);
}

/**
 * 5. Eyring (온도 + 비열 스트레스)
 * L(T, S) = (A / T) * exp[Ea / (k*T)] * exp[-B*S]
 * AF = (T_stress / T_use) * exp[ (Ea/k) * (1/T_use - 1/T_stress) ] * exp[ B * (S_stress - S_use) ]
 * (S_use === 0 기준이어도 비열 항이 정상 반영됨)
 */
export function calcEyring(ea, tUse, tStress, b = 0, sUse = 0, sStress = 0) {
  assertPositive(ea, '활성화 에너지(Ea)');
  const tuK = toKelvin(tUse, '사용 온도');
  const tsK = toKelvin(tStress, '스트레스 온도');
  if (!Number.isFinite(b) || !Number.isFinite(sUse) || !Number.isFinite(sStress)) {
    throw new Error('Eyring 비열 스트레스 파라미터가 유효하지 않습니다.');
  }
  if (tsK < tuK) throw new Error('Eyring 가속 시험에서 시험 온도는 사용 온도 이상이어야 합니다 (시험 ≥ 사용, 최소 1개 요인은 초과).');
  if (tsK === tuK && (b === 0 || sStress === sUse)) {
    throw new Error('온도 또는 비열 스트레스 중 최소 한 가지는 사용 조건보다 커야 합니다 (시험 > 사용).');
  }
  let af = (tsK / tuK) * Math.exp((ea / K_B) * (1 / tuK - 1 / tsK));
  if (b !== 0 && sStress !== sUse) {
    af *= Math.exp(b * (sStress - sUse));
  }
  if (!Number.isFinite(af) || af <= 1) {
    throw new Error(`Eyring 가속계수(AF = ${Number.isFinite(af) ? af.toFixed(3) : '—'})가 1 이하(감속)입니다. 시험 온도 또는 비열 스트레스를 높이세요.`);
  }
  return af;
}

/**
 * 6. Norris-Landzberg (열 사이클 + 주파수 + 최고온도)
 * AF_cycles = (f_use / f_stress)^n_freq * (ΔT_stress / ΔT_use)^m * exp[ (Ea/k) * (1/Tmax_use - 1/Tmax_stress) ]
 */
export function calcNorrisLandzberg(
  m, fUse, fStress, dtUse, dtStress, tMaxUse, tMaxStress, ea = 0.123, nFreq = 0.33
) {
  assertPositive(m, '피로 지수(m)');
  assertPositive(fUse, '사용 주파수(fu)');
  assertPositive(fStress, '스트레스 주파수(fs)');
  assertPositive(dtUse, '사용 온도폭(ΔTu)');
  assertPositive(dtStress, '스트레스 온도폭(ΔTs)');
  assertPositive(ea, '활성화 에너지(Ea)');
  const tuMaxK = toKelvin(tMaxUse, '사용 최고 온도');
  const tsMaxK = toKelvin(tMaxStress, '스트레스 최고 온도');
  if (dtStress < dtUse) throw new Error('Norris-Landzberg에서 시험 온도폭(ΔTs)은 사용 온도폭(ΔTu) 이상이어야 합니다 (시험 ≥ 사용).');
  if (tsMaxK < tuMaxK) throw new Error('Norris-Landzberg에서 시험 최고온도(Tmax,s)는 사용 최고온도(Tmax,u) 이상이어야 합니다 (시험 ≥ 사용).');

  const afFreq = Math.pow(fUse / fStress, nFreq);
  const afDt = Math.pow(dtStress / dtUse, m);
  const afT = Math.exp((ea / K_B) * (1 / tuMaxK - 1 / tsMaxK));
  const af = afFreq * afDt * afT;
  if (!Number.isFinite(af) || af <= 1) {
    throw new Error(`Norris-Landzberg 가속계수(AF = ${Number.isFinite(af) ? af.toFixed(3) : '—'})가 1 이하(감속)입니다. 주파수 대비 시험 ΔT 또는 Tmax를 높이세요.`);
  }
  return af;
}

/**
 * 7. 복합 모델 (Arrhenius × Inverse Power Law)
 */
export function calcArrheniusPower(ea, n, tUse, tStress, vUse, vStress) {
  assertPositive(ea, '활성화 에너지(Ea)');
  assertPositive(n, '가속 지수(n)');
  assertPositive(vUse, '사용 스트레스(Vu)');
  assertPositive(vStress, '시험 스트레스(Vs)');
  const tuK = toKelvin(tUse, '사용 온도');
  const tsK = toKelvin(tStress, '스트레스 온도');
  if (tsK < tuK) throw new Error('복합 가속 시험에서 시험 온도는 사용 온도 이상이어야 합니다 (시험 ≥ 사용, 최소 1개 요인은 초과).');
  if (vStress < vUse) throw new Error('복합 가속 시험에서 시험 스트레스는 사용 스트레스 이상이어야 합니다 (시험 ≥ 사용, 최소 1개 요인은 초과).');
  if (tsK === tuK && vStress === vUse) {
    throw new Error('온도 또는 전압/하중 중 최소 한 가지는 사용 조건보다 커야 합니다 (시험 > 사용).');
  }
  const afT = Math.exp((ea / K_B) * (1 / tuK - 1 / tsK));
  const afV = Math.pow(vStress / vUse, n);
  return afT * afV;
}

/**
 * 통합 가속계수 라우터
 */
export function computeAF(model, params) {
  switch (model) {
    case 'arrhenius':
      return calcArrhenius(params.ea, params.tUse, params.tStress);
    case 'peck':
      return calcPeck(params.ea, params.nPeck ?? params.n, params.tUse, params.rhUse, params.tStress, params.rhStress);
    case 'coffin_manson':
      return calcCoffinManson(params.m, params.dtUse, params.dtStress);
    case 'inverse_power':
      return calcInversePower(params.n, params.vUse, params.vStress);
    case 'eyring':
      return calcEyring(params.ea, params.tUse, params.tStress, params.b ?? 0, params.sUse ?? 0, params.sStress ?? 0);
    case 'norris_landzberg':
      return calcNorrisLandzberg(
        params.m, params.fUse, params.fStress, params.dtUse, params.dtStress,
        params.tMaxUse, params.tMaxStress, params.ea ?? 0.123, params.nFreq ?? 0.33
      );
    case 'arrhenius_power':
      return calcArrheniusPower(params.ea, params.n, params.tUse, params.tStress, params.vUse, params.vStress);
    default:
      throw new Error(`알 수 없는 가속 모델: ${model}`);
  }
}

/**
 * Weibull 기반 가속 수명 입증 시험 설계 (Exact Binomial for c >= 0)
 * goal: 'test_time' | 'sample_size' | 'life'
 */
export function designTest({
  af,
  beta,
  targetLife,
  bxPercent = 10,
  confidence = 0.9,
  n = 10,
  testTime = 1000,
  allowedFailures = 0,
  goal = 'test_time',
}) {
  assertPositive(af, '가속 계수(AF)');
  assertPositive(beta, '형상모수(β)');
  if (goal !== 'life') assertPositive(targetLife, '목표 수명');
  const bxFrac = bxPercent / 100;
  if (bxFrac <= 0 || bxFrac >= 1) throw new Error('Bx(%)는 0과 100 사이여야 합니다.');
  if (confidence <= 0 || confidence >= 1) throw new Error('신뢰수준(C) 값은 0% 초과 100% 미만이어야 합니다.');
  if (!Number.isInteger(allowedFailures) || allowedFailures < 0) {
    throw new Error('허용 고장수(c)는 0 이상의 정수여야 합니다.');
  }

  const etaFactor = Math.pow(-Math.log1p(-bxFrac), 1 / beta);
  const etaUseReq = targetLife / etaFactor;

  if (goal === 'test_time') {
    if (!Number.isInteger(n) || n <= allowedFailures) {
      throw new Error(`시료수(n)는 허용 고장수(c=${allowedFailures})보다 커야 합니다.`);
    }
    let pMax;
    if (allowedFailures === 0) {
      pMax = -Math.expm1(Math.log1p(-confidence) / n);
    } else {
      pMax = brentq(
        p => binomialCDF(allowedFailures, n, p) - (1 - confidence),
        1e-15,
        1 - 1e-15,
        1e-12,
        200
      );
    }
    const reqTestTime = (etaUseReq / af) * Math.pow(-Math.log1p(-pMax), 1 / beta);
    const chi2Val = chi2PPF(confidence, 2 * (allowedFailures + 1));
    return {
      goal,
      af,
      requiredTestTime: reqTestTime,
      etaUse: etaUseReq,
      certifiedBxLife: targetLife,
      n,
      allowedFailures,
      maxAllowedFailProbAtTest: pMax,
      chi2Val,
    };
  }

  if (goal === 'sample_size') {
    assertPositive(testTime, '시험 시간');
    const eqUseTime = testTime * af;
    const cumHaz = Math.pow(eqUseTime / etaUseReq, beta);
    const relAtTest = Math.exp(-cumHaz);
    let nReq;
    if (relAtTest <= Number.EPSILON) {
      nReq = allowedFailures + 1;
    } else if (relAtTest >= 1 - 1e-15) {
      nReq = -1;
    } else {
      nReq = calculateBinomialSampleSize(confidence, relAtTest, allowedFailures);
    }
    return {
      goal,
      af,
      requiredSampleSize: nReq,
      etaUse: etaUseReq,
      certifiedBxLife: targetLife,
      testTime,
      allowedFailures,
      reliabilityAtTest: relAtTest,
    };
  }

  if (goal === 'life') {
    assertPositive(testTime, '시험 시간');
    if (!Number.isInteger(n) || n <= allowedFailures) {
      throw new Error(`시료수(n)는 허용 고장수(c=${allowedFailures})보다 커야 합니다.`);
    }
    const pMax = allowedFailures === 0
      ? -Math.expm1(Math.log1p(-confidence) / n)
      : brentq(p => binomialCDF(allowedFailures, n, p) - (1 - confidence), 1e-15, 1 - 1e-15, 1e-12, 200);
    const etaCertified = (testTime * af) / Math.pow(-Math.log1p(-pMax), 1 / beta);
    const certifiedBxLife = etaCertified * etaFactor;
    return {
      goal,
      af,
      certifiedBxLife,
      etaUse: etaCertified,
      n,
      testTime,
      allowedFailures,
    };
  }

  if (goal === 'required_af') {
    assertPositive(testTime, '시험 시간');
    if (!Number.isInteger(n) || n <= allowedFailures) {
      throw new Error(`시료수(n)는 허용 고장수(c=${allowedFailures})보다 커야 합니다.`);
    }
    const eqReq = designTest({ af: 1, beta, targetLife, bxPercent, confidence, n, allowedFailures, goal: 'test_time' });
    const requiredAF = eqReq.requiredTestTime / testTime;
    return {
      goal,
      af: requiredAF,
      requiredAF,
      requiredEqUseTime: eqReq.requiredTestTime,
      testTime,
      etaUse: eqReq.etaUse,
      certifiedBxLife: targetLife,
      n,
      allowedFailures,
      confidence,
      bxPercent,
    };
  }

  throw new Error(`알 수 없는 설계 목표: ${goal}`);
}

/**
 * 필요 가속계수(AF_req) 달성을 위한 시험 스트레스(온도/전압/ΔT) 역산
 */
export function invertRequiredStress(model, params, requiredAF) {
  assertPositive(requiredAF, '필요 가속계수(AF)');
  if (requiredAF <= 1.0) {
    return {
      alreadyMet: true,
      requiredAF,
      stressLabel: '가속 불필요',
      requiredValue: null,
      unit: '',
      physicalWarning: null,
      note: 'AF ≤ 1 조건이므로 가속 없이도 사용 조건 시험시간만으로 목표 보증이 가능합니다.',
    };
  }

  const checkTempWarning = (tC, mName) => {
    if (mName === 'peck' && tC > 100) return `역산 온도(${tC.toFixed(1)}°C)가 100°C를 초과합니다. THB 대신 HAST 챔버가 필요하거나 시료수/시험시간 증가가 권장됩니다.`;
    if (tC > 150) return `역산 온도(${tC.toFixed(1)}°C)가 150°C를 초과합니다. 수지 Tg 초과·납땜 용융 등 고장 메커니즘 변질 위험이 높습니다.`;
    return null;
  };

  if (model === 'arrhenius') {
    assertPositive(params.ea, '활성화 에너지(Ea)');
    const tuK = toKelvin(params.tUse, '사용 온도');
    const invTsK = 1 / tuK - (K_B / params.ea) * Math.log(requiredAF);
    if (!Number.isFinite(invTsK) || invTsK <= 0) {
      throw new Error(`필요 AF(${requiredAF.toFixed(1)}×)는 Arrhenius 모델로 도달 가능한 온도 범위를 초과합니다. 시료수(n) 또는 시험시간을 늘려 주세요.`);
    }
    const tTest = 1 / invTsK - K_OFF;
    return {
      alreadyMet: false,
      requiredAF,
      stressName: 'tStress',
      stressLabel: '필요 시험 온도 (T_test)',
      requiredValue: tTest,
      unit: '°C',
      physicalWarning: checkTempWarning(tTest, model),
    };
  }

  if (model === 'peck') {
    assertPositive(params.ea, '활성화 에너지(Ea)');
    assertPositive(params.nPeck, '습도 지수(n)');
    assertPositive(params.rhUse, '사용 습도');
    assertPositive(params.rhStress, '시험 습도');
    const afRH = Math.pow(params.rhStress / params.rhUse, params.nPeck);
    const afThermal = requiredAF / afRH;
    if (afThermal <= 1.0) {
      return {
        alreadyMet: true,
        requiredAF,
        stressName: 'tStress',
        stressLabel: '필요 시험 온도 (T_test)',
        requiredValue: params.tUse,
        unit: '°C',
        physicalWarning: null,
        note: `현재 습도 가속(${afRH.toFixed(2)}×)만으로 필요 AF(${requiredAF.toFixed(2)}×)를 충족합니다.`,
      };
    }
    const tuK = toKelvin(params.tUse, '사용 온도');
    const invTsK = 1 / tuK - (K_B / params.ea) * Math.log(afThermal);
    if (!Number.isFinite(invTsK) || invTsK <= 0) {
      throw new Error(`현재 습도 조건(${params.rhStress}%RH)에서 필요 AF(${requiredAF.toFixed(1)}×) 도달이 물리적으로 불가능합니다.`);
    }
    const tTest = 1 / invTsK - K_OFF;
    return {
      alreadyMet: false,
      requiredAF,
      stressName: 'tStress',
      stressLabel: '필요 시험 온도 (T_test)',
      requiredValue: tTest,
      unit: '°C',
      fixedContext: `습도 ${params.rhStress}%RH 고정 (습도 AF ${afRH.toFixed(2)}×)`,
      physicalWarning: checkTempWarning(tTest, model),
    };
  }

  if (model === 'arrhenius_power') {
    assertPositive(params.ea, '활성화 에너지(Ea)');
    assertPositive(params.n, '전압 지수(n)');
    assertPositive(params.vUse, '사용 전압');
    assertPositive(params.vStress, '시험 전압');
    const afVolt = Math.pow(params.vStress / params.vUse, params.n);
    const afThermal = requiredAF / afVolt;
    if (afThermal <= 1.0) {
      return {
        alreadyMet: true,
        requiredAF,
        stressName: 'tStress',
        stressLabel: '필요 시험 온도 (T_test)',
        requiredValue: params.tUse,
        unit: '°C',
        physicalWarning: null,
        note: `현재 전압 가속(${afVolt.toFixed(2)}×)만으로 필요 AF(${requiredAF.toFixed(2)}×)를 충족합니다.`,
      };
    }
    const tuK = toKelvin(params.tUse, '사용 온도');
    const invTsK = 1 / tuK - (K_B / params.ea) * Math.log(afThermal);
    if (!Number.isFinite(invTsK) || invTsK <= 0) {
      throw new Error(`현재 전압 조건(${params.vStress})에서 필요 AF(${requiredAF.toFixed(1)}×) 도달이 물리적으로 불가능합니다.`);
    }
    const tTest = 1 / invTsK - K_OFF;
    return {
      alreadyMet: false,
      requiredAF,
      stressName: 'tStress',
      stressLabel: '필요 시험 온도 (T_test)',
      requiredValue: tTest,
      unit: '°C',
      fixedContext: `전압/하중 ${params.vStress} 고정 (IPL AF ${afVolt.toFixed(2)}×)`,
      physicalWarning: checkTempWarning(tTest, model),
    };
  }

  if (model === 'eyring') {
    assertPositive(params.ea, '활성화 에너지(Ea)');
    const b = params.b ?? 0;
    const sUse = params.sUse ?? 0;
    const sStress = params.sStress ?? 0;
    const tuK = toKelvin(params.tUse, '사용 온도');
    const rawEyring = (t) => {
      const tk = toKelvin(t, '시험 온도');
      return (tk / tuK) * Math.exp((params.ea / K_B) * (1 / tuK - 1 / tk) + b * (sStress - sUse));
    };
    const fn = (t) => rawEyring(t) - requiredAF;
    if (fn(params.tUse) >= 0) {
      return {
        alreadyMet: true,
        requiredAF,
        stressName: 'tStress',
        stressLabel: '필요 시험 온도 (T_test)',
        requiredValue: params.tUse,
        unit: '°C',
        physicalWarning: null,
        note: '현재 비열 스트레스 조건만으로 필요 AF를 충족합니다.',
      };
    }
    const tLow = params.tUse + 1e-4;
    let tHigh = Math.max(params.tUse + 20, params.tStress || params.tUse + 50);
    while (fn(tHigh) < 0 && tHigh < 1000) tHigh += 50;
    if (fn(tHigh) < 0) {
      throw new Error(`필요 AF(${requiredAF.toFixed(1)}×)는 Eyring 모델로 도달 가능한 온도 범위를 초과합니다.`);
    }
    const tTest = brentq(fn, tLow, tHigh, 1e-6, 120);
    if (!Number.isFinite(tTest)) {
      throw new Error('Eyring 시험 온도 역산에 실패했습니다.');
    }
    return {
      alreadyMet: false,
      requiredAF,
      stressName: 'tStress',
      stressLabel: '필요 시험 온도 (T_test)',
      requiredValue: tTest,
      unit: '°C',
      physicalWarning: checkTempWarning(tTest, model),
    };
  }

  if (model === 'inverse_power') {
    assertPositive(params.n, '가속 지수(n)');
    assertPositive(params.vUse, '사용 전압/하중');
    const vTest = params.vUse * Math.pow(requiredAF, 1 / params.n);
    return {
      alreadyMet: false,
      requiredAF,
      stressName: 'vStress',
      stressLabel: '필요 시험 전압/하중 (S_test)',
      requiredValue: vTest,
      unit: '',
      physicalWarning: vTest > params.vUse * 3 ? `역산 스트레스(${vTest.toFixed(2)})가 사용 조건의 3배를 초과합니다. 절연 파괴/과부하 여부를 확인하세요.` : null,
    };
  }

  if (model === 'coffin_manson') {
    assertPositive(params.m, '피로 지수(m)');
    assertPositive(params.dtUse, '사용 온도폭(ΔTu)');
    const dtTest = params.dtUse * Math.pow(requiredAF, 1 / params.m);
    return {
      alreadyMet: false,
      requiredAF,
      stressName: 'dtStress',
      stressLabel: '필요 시험 온도폭 (ΔT_test)',
      requiredValue: dtTest,
      unit: '°C',
      physicalWarning: dtTest > 200 ? `역산 온도폭(${dtTest.toFixed(1)}°C)이 200°C를 초과합니다. 현실적인 열사이클 챔버 범위를 벗어날 수 있습니다.` : null,
    };
  }

  if (model === 'norris_landzberg') {
    assertPositive(params.m, '피로 지수(m)');
    assertPositive(params.fUse, '사용 주파수');
    assertPositive(params.fStress, '시험 주파수');
    assertPositive(params.dtUse, '사용 온도폭');
    const nFreq = params.nFreq ?? 0.33;
    const ea = params.ea ?? 0.123;
    const other = Math.pow(params.fUse / params.fStress, nFreq)
      * Math.exp((ea / K_B) * (1 / toKelvin(params.tMaxUse, '사용 최고온도') - 1 / toKelvin(params.tMaxStress, '시험 최고온도')));
    const afDt = requiredAF / other;
    if (afDt <= 1.0) {
      return {
        alreadyMet: true,
        requiredAF,
        stressName: 'dtStress',
        stressLabel: '필요 시험 온도폭 (ΔT_test)',
        requiredValue: params.dtUse,
        unit: '°C',
        fixedContext: `주파수 ${params.fStress}/일 · 최고온도 ${params.tMaxStress}°C 고정`,
        physicalWarning: null,
        note: `현재 주파수·최고온도 가속(${other.toFixed(2)}×)만으로 필요 AF(${requiredAF.toFixed(2)}×)를 충족합니다.`,
      };
    }
    const dtTest = params.dtUse * Math.pow(afDt, 1 / params.m);
    return {
      alreadyMet: false,
      requiredAF,
      stressName: 'dtStress',
      stressLabel: '필요 시험 온도폭 (ΔT_test)',
      requiredValue: dtTest,
      unit: '°C',
      fixedContext: `주파수 ${params.fStress}/일 · 최고온도 ${params.tMaxStress}°C 고정`,
      physicalWarning: dtTest > 200 ? `역산 온도폭(${dtTest.toFixed(1)}°C)이 200°C를 초과합니다.` : null,
    };
  }

  throw new Error(`알 수 없는 가속 모델: ${model}`);
}

/**
 * 시료수(n) vs 필요 시험시간 트레이드오프 곡선
 */
export function generateTradeoff({ af, beta, targetLife, bxPercent = 10, confidence = 0.9, allowedFailures = 0, maxN = 50 }) {
  const data = [];
  const startN = allowedFailures + 1;
  for (let n = startN; n <= Math.max(maxN, startN + 10); n++) {
    const res = designTest({ af, beta, targetLife, bxPercent, confidence, n, allowedFailures, goal: 'test_time' });
    data.push({ n, time: res.requiredTestTime });
  }
  return data;
}

/**
 * 스트레스 범위별 AF 변화 곡선
 */
export function generateAFvsStress(model, params, steps = 25) {
  const data = [];
  if (model === 'arrhenius' || model === 'eyring' || model === 'arrhenius_power') {
    const tMin = model === 'arrhenius'
      ? Math.min(params.tUse + 5, 0.5 * (params.tUse + params.tStress))
      : params.tUse;
    const tMax = params.tStress + Math.max(15, 0.15 * Math.max(10, params.tStress - params.tUse));
    for (let i = 0; i <= steps; i++) {
      const t = tMin + ((tMax - tMin) * i) / steps;
      try {
        const af = computeAF(model, { ...params, tStress: t });
        data.push({ stress: t, af, label: `${t.toFixed(0)}°C` });
      } catch {
        // 감속(AF ≤ 1) 구간 스킵
      }
    }
  } else if (model === 'peck') {
    const rhMin = Math.max(10, params.rhUse);
    const rhMax = Math.min(100, Math.max(params.rhStress + 5, rhMin + 10));
    for (let i = 0; i <= steps; i++) {
      const rh = rhMin + ((rhMax - rhMin) * i) / steps;
      const af = (rh === params.rhUse && params.tStress === params.tUse)
        ? 1.0
        : computeAF(model, { ...params, rhStress: rh });
      data.push({ stress: rh, af, label: `${rh.toFixed(0)}%RH` });
    }
  } else if (model === 'coffin_manson' || model === 'norris_landzberg') {
    let dtMin = params.dtUse;
    if (model === 'norris_landzberg') {
      const tuMaxK = params.tMaxUse + K_OFF;
      const tsMaxK = params.tMaxStress + K_OFF;
      const nFreq = params.nFreq ?? 0.33;
      const nonDtFactor = Math.pow(params.fUse / params.fStress, nFreq)
        * Math.exp((params.ea / K_B) * (1 / tuMaxK - 1 / tsMaxK));
      if (Number.isFinite(nonDtFactor) && nonDtFactor > 0 && params.m > 0) {
        dtMin = Math.max(params.dtUse, params.dtUse * Math.pow(1 / nonDtFactor, 1 / params.m) * 1.02);
      }
    }
    const dtMax = Math.max(params.dtStress * 1.2, dtMin + 10);
    for (let i = 0; i <= steps; i++) {
      const dt = dtMin + ((dtMax - dtMin) * i) / steps;
      try {
        const af = (model === 'coffin_manson' && dt === params.dtUse)
          ? 1.0
          : computeAF(model, { ...params, dtStress: dt });
        data.push({ stress: dt, af, label: `ΔT=${dt.toFixed(0)}°C` });
      } catch {
        // 감속(AF ≤ 1) 구간 스킵
      }
    }
  } else if (model === 'inverse_power') {
    const vMin = params.vUse;
    const vMax = Math.max(params.vStress * 1.2, vMin * 1.5);
    for (let i = 0; i <= steps; i++) {
      const v = vMin + ((vMax - vMin) * i) / steps;
      const af = v === params.vUse ? 1.0 : computeAF(model, { ...params, vStress: v });
      data.push({ stress: v, af, label: `${v.toFixed(2)}` });
    }
  }
  return data;
}

/**
 * 표준 문헌 공식 검산 기준 데이터 (실제 수치 기반 정확한 기준값)
 * Ref: CODATA 2018 k_B = 8.617333262145e-5 eV/K
 */
export const REFERENCE_DATA = {
  arrhenius: {
    source: 'JEDEC JESD22-A108D (HTOL)',
    scenario: 'Tu = 55°C, Ts = 125°C, Ea = 0.7 eV',
    inputs: { ea: 0.7, tUse: 55, tStress: 125 },
    targetVal: 77.6454,
  },
  peck: {
    source: 'Peck (1986) IEEE IRPS / JESD22-A110',
    scenario: 'Tu = 30°C / 60%RH, Ts = 85°C / 85%RH, Ea = 0.9 eV, n = 3.0',
    inputs: { ea: 0.9, nPeck: 3.0, tUse: 30, rhUse: 60, tStress: 85, rhStress: 85 },
    targetVal: 564.2962,
  },
  coffin_manson: {
    source: 'IPC-9701A (SnPb Solder Thermal Cycling)',
    scenario: 'ΔTu = 20°C, ΔTs = 100°C, m = 1.9',
    inputs: { m: 1.9, dtUse: 20, dtStress: 100 },
    targetVal: 21.2835,
  },
  inverse_power: {
    source: 'JEDEC JESD92 (TDDB Voltage Acceleration)',
    scenario: 'Vu = 3.3 V, Vs = 5.0 V, n = 7.0',
    inputs: { n: 7.0, vUse: 3.3, vStress: 5.0 },
    targetVal: 18.3313,
  },
  eyring: {
    source: 'JEDEC JEP122G (Eyring Thermal + Non-Thermal)',
    scenario: 'Tu = 55°C / 1.0, Ts = 125°C / 1.5, Ea = 0.7 eV, B = 1.2',
    inputs: { ea: 0.7, tUse: 55, tStress: 125, b: 1.2, sUse: 1.0, sStress: 1.5 },
    targetVal: 171.6590,
  },
  norris_landzberg: {
    source: 'IPC-9701A / Norris-Landzberg (1969)',
    scenario: 'ΔTu=20°C, fu=1, Tmax,u=50°C; ΔTs=100°C, fs=24, Tmax,s=125°C; m=1.9, Ea=0.123, nFreq=0.33',
    inputs: { m: 1.9, fUse: 1.0, fStress: 24.0, dtUse: 20, dtStress: 100, tMaxUse: 50, tMaxStress: 125, ea: 0.123, nFreq: 0.33 },
    targetVal: 17.1365,
  },
  arrhenius_power: {
    source: 'JEDEC JEP122G (복합 열·전압 가속 기준 예시)',
    scenario: 'Tu = 40°C / 5V, Ts = 100°C / 10V, Ea = 0.7 eV, n = 2.5',
    inputs: { ea: 0.7, n: 2.5, tUse: 40, tStress: 100, vUse: 5, vStress: 10 },
    targetVal: 366.4534,
  },
};

/**
 * 실제 계산값과 기준 문헌값의 수치 오차를 엄격하게 검증
 */
export function verifyReference(model, params, computedAF, relTol = 1e-4) {
  const ref = REFERENCE_DATA[model];
  if (!ref) return { available: false, matchedInputs: false, verified: false, relError: null };

  const inputsMatch = Object.entries(ref.inputs).every(([k, expected]) => {
    const actual = params[k];
    return typeof actual === 'number' && Math.abs(actual - expected) <= 1e-9;
  });
  if (!inputsMatch) {
    return { available: true, source: ref.source, targetVal: ref.targetVal, matchedInputs: false, verified: false, relError: null };
  }

  const relError = Math.abs(computedAF - ref.targetVal) / Math.max(Math.abs(ref.targetVal), 1e-12);
  return {
    available: true,
    source: ref.source,
    scenario: ref.scenario,
    targetVal: ref.targetVal,
    computedAF,
    matchedInputs: true,
    relError,
    verified: relError < relTol,
  };
}

/**
 * 가속 시험 결과 → 현장 고장률(FIT / PPM / 하한 MTBF) 환산 (단측 Chi-Square 상한)
 * Ref: JEDEC JESD85 (Methods for Calculating Failure Rates in Units of FITs)
 */
export function calcAcceleratedFIT({
  af,
  n,
  testTime,
  failures = 0,
  confidence = 0.9,
  missionHours = 1000,
}) {
  assertPositive(af, '가속 계수(AF)');
  if (!Number.isFinite(n) || n < 1) throw new Error('시료수(n)는 1 이상이어야 합니다.');
  assertPositive(testTime, '시험 시간');
  if (!Number.isInteger(failures) || failures < 0) {
    throw new Error('발생 고장수(c)는 0 이상의 정수여야 합니다.');
  }
  if (!Number.isFinite(confidence) || confidence <= 0 || confidence >= 1) {
    throw new Error('신뢰수준(C)은 0과 1 사이여야 합니다.');
  }
  if (!Number.isFinite(missionHours) || missionHours <= 0) {
    throw new Error('목표 가동시간은 0보다 커야 합니다.');
  }

  const equivDeviceHours = n * testTime * af;
  const df = 2 * (failures + 1);
  const chi2Val = chi2PPF(confidence, df);
  const lambdaUpper = chi2Val / (2 * equivDeviceHours); // 1 / h
  const fitUpper = lambdaUpper * 1e9;
  const ppmAtMission = (1 - Math.exp(-lambdaUpper * missionHours)) * 1e6;
  const annualFailPct = (1 - Math.exp(-lambdaUpper * 8760)) * 100;
  const mtbfLower = 1 / lambdaUpper;

  return {
    af,
    n,
    testTime,
    failures,
    confidence,
    missionHours,
    equivDeviceHours,
    chi2Val,
    df,
    lambdaUpper,
    fitUpper,
    ppmAtMission,
    annualFailPct,
    mtbfLower,
  };
}

/**
 * Arrhenius 미션 프로파일(복합 사용 온도) 가중 등가 가속계수
 * Ref: Miner 누적 손상 법칙 / JEDEC JESD91A
 * AF_eff = ( Σ w_i / AF(T_i → T_s) )^(-1)
 */
export function calcMissionProfileAF(ea, profileRows, tStress, dutyCyclePct = 100) {
  assertPositive(ea, '활성화 에너지(Ea)');
  const tsK = toKelvin(tStress, '스트레스 온도');
  const duty = Number(dutyCyclePct);
  if (!Number.isFinite(duty) || duty <= 0 || duty > 100) {
    throw new Error('가동률(Duty Cycle)은 0% 초과 100% 이하이어야 합니다.');
  }
  if (!Array.isArray(profileRows) || profileRows.length === 0) {
    throw new Error('최소 1개 이상의 사용 온도 프로파일 조건이 필요합니다.');
  }

  const parsed = profileRows
    .map((r, idx) => ({
      label: String(r.label || `조건 ${idx + 1}`).trim(),
      tempC: Number(r.tempC),
      sharePct: Number(r.sharePct),
    }))
    .filter(r => Number.isFinite(r.tempC) && Number.isFinite(r.sharePct) && r.sharePct > 0);

  if (parsed.length === 0) {
    throw new Error('유효한 사용 온도 및 비중(%) 조건을 입력하세요.');
  }

  const sumPct = parsed.reduce((s, r) => s + r.sharePct, 0);
  if (sumPct <= 0) throw new Error('비중 합계는 0보다 커야 합니다.');

  let sumInvAF = 0;
  const items = parsed.map(r => {
    const tuK = toKelvin(r.tempC, `사용 온도(${r.label})`);
    if (tsK <= tuK) {
      throw new Error(`스트레스 온도(${tStress}°C)는 모든 사용 온도(${r.tempC}°C)보다 높아야 합니다.`);
    }
    const weight = r.sharePct / sumPct;
    const individualAF = calcArrhenius(ea, r.tempC, tStress);
    const contrib = weight / individualAF;
    sumInvAF += contrib;
    return {
      label: r.label,
      tempC: r.tempC,
      sharePct: r.sharePct,
      weight,
      individualAF,
      _contrib: contrib,
    };
  });

  const afThermal = 1 / sumInvAF;
  const invTeqK = 1 / tsK + (K_B / ea) * Math.log(afThermal);
  const equivUseTempC = 1 / invTeqK - K_OFF;
  const afEffective = afThermal / (duty / 100);

  const finalized = items.map(it => ({
    label: it.label,
    tempC: it.tempC,
    sharePct: it.sharePct,
    weight: it.weight,
    individualAF: it.individualAF,
    damageShare: (it._contrib / sumInvAF) * 100,
  }));

  return {
    afThermal,
    afEffective,
    dutyCyclePct: duty,
    equivUseTempC,
    tStress,
    ea,
    sumPct,
    items: finalized,
  };
}
