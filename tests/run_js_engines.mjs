/**
 * run_js_engines.mjs — Node.js headless runner for REA v2.0 ES modules
 * Outputs JSON test results to stdout for verification by tests/verify_all.py
 */

import * as SM from '../js/core/special-math.js';
import * as SP from '../js/engines/sample-planning.js';
import * as ACC from '../js/engines/acceleration.js';
import * as LA from '../js/engines/life-analysis.js';
import * as ALT from '../js/engines/alt-analysis.js';
import * as W from '../js/engines/warranty.js';
import * as DEG from '../js/engines/degradation.js';
import * as RBD from '../js/engines/system-rbd.js';
import * as RG from '../js/engines/reliability-growth.js';
import { computeModifiedAD, computeKaplanMeier, computeMedianRanks } from '../js/core/inference.js';
import { normalizeObservations, Weibull, computeAICc } from '../js/core/distributions.js';
import { parseTabularText, parseNumericCell, normalizeEventCode, convertDateRowsToLife, buildNevadaFromDates, normalizeNevadaPasteRows } from '../js/core/parser.js';

// Read JSON input payload from stdin
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));

const out = {};

// 1. Special Math
out.specialMath = {
  normalCDF: input.normalX.map(x => SM.normalCDF(x)),
  normalSF: input.normalSFX.map(x => SM.normalSF(x)),
  normalPPF: input.normalP.map(p => SM.normalPPF(p)),
  chi2CDF: input.chi2Cases.map(([x, df]) => SM.chi2CDF(x, df)),
  chi2PPF: input.chi2PPFCases.map(([p, df]) => SM.chi2PPF(p, df)),
  binomialCDF: input.binomCases.map(([k, n, p]) => SM.binomialCDF(k, n, p)),
  poissonCDF: input.poisCases.map(([k, lam]) => SM.poissonCDF(k, lam)),
  gamma: input.gammaX.map(z => SM.gamma(z)),
  tPPF: input.tCases.map(([p, df]) => SM.tPPF(p, df)),
};

// 2. Sample Planning & AQL
const aqlErrors = [];
let aqlTotal = 0;
for (const [type, std] of [
  ['Normal', 'iso1999'],
  ['Tightened', 'iso1999'],
  ['Reduced', 'iso1999'],
  ['Reduced', 'z14'],
]) {
  const letters = SP.AQLStandards.getLettersForType(type);
  for (const ltr of letters) {
    for (const aql of SP.AQLStandards.AQL_VALUES) {
      aqlTotal++;
      try {
        const plan = SP.AQLStandards.getSamplingPlan(ltr, aql, type, null, std);
        if (!plan || plan.n <= 0 || plan.ac < 0 || plan.re <= plan.ac) {
          aqlErrors.push({ type, std, ltr, aql, err: 'invalid plan' });
        } else if (type === 'Reduced' && std === 'iso1999' && (plan.re !== plan.ac + 1 || plan.hasGap)) {
          aqlErrors.push({ type, std, ltr, aql, err: `unexpected gap ac=${plan.ac} re=${plan.re}` });
        }
      } catch (e) {
        aqlErrors.push({ type, std, ltr, aql, err: e.message });
      }
    }
  }
}

out.samplePlanning = {
  successRun: input.srCases.map(([c, r]) => SP.calculateSuccessRun(c, r)),
  binomial: input.binPlanCases.map(([c, r, k]) => SP.calculateBinomialSampleSize(c, r, k)),
  ltpd: input.ltpdCases.map(([p, b, k]) => SP.calculateLTPD(p, b, k)),
  findLTPD: input.findLTPDCases.map(([n, k, b]) => SP.findLTPDForNC(n, k, b)),
  weibullBx: input.wbxCases.map(c => SP.calculateWeibullBxSampleSize(c)),
  ltfr: input.ltfrCases.map(c => SP.calculateLTFR(c)),
  aqlKNormal: SP.AQLStandards.AQL_VALUES.map(aql => {
    const p = SP.AQLStandards.getSamplingPlan('K', aql, 'Normal');
    return { aql, n: p.n, usedCode: p.usedCode, ac: p.ac, re: p.re };
  }),
  aqlKTight: SP.AQLStandards.AQL_VALUES.map(aql => {
    const p = SP.AQLStandards.getSamplingPlan('K', aql, 'Tightened');
    return { aql, n: p.n, usedCode: p.usedCode, ac: p.ac, re: p.re };
  }),
  aqlSTight: SP.AQLStandards.getSamplingPlan('S', 0.025, 'Tightened'),
  aqlKReducedISO: SP.AQLStandards.AQL_VALUES.map(aql => {
    const p = SP.AQLStandards.getSamplingPlan('K', aql, 'Reduced', null, 'iso1999');
    return { aql, n: p.n, usedCode: p.usedCode, ac: p.ac, re: p.re, hasGap: p.hasGap };
  }),
  aqlQReducedISO: SP.AQLStandards.getSamplingPlan('Q', 0.025, 'Reduced', null, 'iso1999'),
  aqlRReducedISO: SP.AQLStandards.getSamplingPlan('R', 0.025, 'Reduced', null, 'iso1999'),
  aqlKReduced: SP.AQLStandards.getSamplingPlan('K', 2.5, 'Reduced', null, 'iso1999'),
  aqlKReducedZ14: SP.AQLStandards.getSamplingPlan('K', 2.5, 'Reduced', null, 'z14'),
  aqlTotal,
  aqlErrors,
};

// 3. Acceleration
const refChecks = {};
for (const [model, ref] of Object.entries(ACC.REFERENCE_DATA)) {
  const af = ACC.computeAF(model, ref.inputs);
  refChecks[model] = ACC.verifyReference(model, ref.inputs, af);
}

const invalidCaught = {};
try { ACC.calcArrhenius(0.7, 85, 55); invalidCaught.tempOrder = false; } catch { invalidCaught.tempOrder = true; }
try { ACC.calcInversePower(2, 0, 5); invalidCaught.zeroVolt = false; } catch { invalidCaught.zeroVolt = true; }
try { ACC.calcPeck(0.9, 3, 30, 60, 85, 110); invalidCaught.rhOver100 = false; } catch { invalidCaught.rhOver100 = true; }
try { ACC.calcCoffinManson(1.9, 100, 50); invalidCaught.cmOrder = false; } catch { invalidCaught.cmOrder = true; }
try { ACC.calcInversePower(5, 10, 5); invalidCaught.iplOrder = false; } catch { invalidCaught.iplOrder = true; }
try { ACC.calcEyring(0.7, 85, 55, 1.2, 1.0, 1.5); invalidCaught.eyringOrder = false; } catch { invalidCaught.eyringOrder = true; }

out.acceleration = {
  arrhenius: ACC.calcArrhenius(0.7, 55, 125),
  peck: ACC.calcPeck(0.9, 3.0, 30, 60, 85, 85),
  coffinManson: ACC.calcCoffinManson(1.9, 20, 100),
  inversePower: ACC.calcInversePower(7.0, 3.3, 5.0),
  eyring: ACC.calcEyring(0.7, 55, 125, 1.2, 1.0, 1.5),
  eyringZeroUse: ACC.calcEyring(0.7, 55, 125, 1.2, 0.0, 1.5),
  norrisLandzberg: ACC.calcNorrisLandzberg(1.9, 1.0, 24.0, 20, 100, 50, 125, 0.123, 0.33),
  arrheniusPower: ACC.calcArrheniusPower(0.7, 2.5, 40, 100, 5, 10),
  designTimeC0: ACC.designTest({ af: 10, beta: 2, targetLife: 20000, bxPercent: 10, confidence: 0.9, n: 10, allowedFailures: 0, goal: 'test_time' }),
  designTimeC1: ACC.designTest({ af: 10, beta: 2, targetLife: 20000, bxPercent: 10, confidence: 0.9, n: 20, allowedFailures: 1, goal: 'test_time' }),
  designSampleC1: ACC.designTest({ af: 10, beta: 2, targetLife: 20000, bxPercent: 10, confidence: 0.9, testTime: 1000, allowedFailures: 1, goal: 'sample_size' }),
  designLifeC0: ACC.designTest({ af: 10, beta: 2, targetLife: 20000, bxPercent: 10, confidence: 0.9, n: 10, testTime: 1000, allowedFailures: 0, goal: 'life' }),
  peckSameTempCurve: ACC.generateAFvsStress('peck', { tUse: 85, tStress: 85, rhUse: 60, rhStress: 85, ea: 0.9, nPeck: 3 }),
  bomParse: parseTabularText('\uFEFF100,F,1\n200,C,2'),
  eventNormCheck: {
    failure: parseTabularText('100,Failure,1').rows[0][1],
    zeroNum: normalizeEventCode(0),
    zeroStr: normalizeEventCode('0'),
    oneNum: normalizeEventCode(1),
    oneStr: normalizeEventCode('1'),
    censored: normalizeEventCode('Censored'),
  },
  commaParseCheck: {
    tsv: parseTabularText('10,000\t\t8\t12\n12,000\t\t\t10'),
    quotedCsv: parseTabularText('time,event,qty\n"1,000",F,1\n"2,500",0,2'),
  },
  refChecks,
  invalidCaught,
};

// 4. Life Analysis & Inference
const fitSummary = (rows, dist, conf = 0.9) => {
  const r = LA.analyze(rows, { distribution: dist, confidence: conf, includeMixture: false, computeProfileLR: true, generatePlots: true });
  return {
    dist: r.distribution,
    params: r.params,
    ll: r.ll,
    mttf: r.mttf,
    b10: r.bxLife.B10,
    fisherCI: r.fisherCI,
    profileLRCI: r.profileLRCI,
    hasContour: Boolean(r.contourData && r.contourData.contourPoints.length > 20),
    nContourPts: r.contourData?.contourPoints.length ?? 0,
    probPlotLen: r.probPlot?.xPts.length ?? 0,
    ad: r.comparison.find(c => c.dist === r.distribution)?.ad ?? null,
  };
};

const normTie = normalizeObservations(input.kmTieRows);
const normUncens = normalizeObservations(input.uncensRows);
const wUncens = LA.analyze(input.uncensRows, { distribution: 'weibull', confidence: 0.9, includeMixture: false, computeProfileLR: false, generatePlots: false });
const wCens = LA.analyze(input.censRows, { distribution: 'weibull', confidence: 0.9, includeMixture: false, computeProfileLR: false, generatePlots: false });
const intervalRes = LA.analyze(input.intervalRows, { distribution: 'weibull', confidence: 0.9, includeMixture: false, computeProfileLR: false, generatePlots: false });
const customInt = LA.customCalculate(intervalRes, [{ type: 'B-life', value: 10 }, { type: 'Probability', value: 200 }, { type: 'Reliability', value: 200 }]);
const mixRes = LA.analyze(input.mixtureRows, { distribution: 'weibull_mixture', confidence: 0.9, includeMixture: true, computeProfileLR: false, generatePlots: false });

out.lifeAnalysis = {
  uncens: {
    weibull: fitSummary(input.uncensRows, 'weibull'),
    lognormal: fitSummary(input.uncensRows, 'lognormal'),
    normal: fitSummary(input.uncensRows, 'normal'),
    exponential: fitSummary(input.uncensRows, 'exponential'),
  },
  cens: {
    weibull: fitSummary(input.censRows, 'weibull'),
    lognormal: fitSummary(input.censRows, 'lognormal'),
    normal: fitSummary(input.censRows, 'normal'),
    exponential: fitSummary(input.censRows, 'exponential'),
  },
  interval: {
    params: intervalRes.params,
    ll: intervalRes.ll,
    b10: intervalRes.bxLife.B10,
    customB10: customInt[0],
  },
  kmTie: computeKaplanMeier(normTie.obs),
  mrUncens: computeMedianRanks(normUncens.obs),
  adUncens: computeModifiedAD(normUncens.obs, t => Weibull.cdf(t, wUncens.params.alpha, wUncens.params.beta)),
  adCens: computeModifiedAD(normalizeObservations(input.censRows).obs, t => Weibull.cdf(t, wCens.params.alpha, wCens.params.beta)),
  mixture: { params: mixRes.params, ll: mixRes.ll },
  aiccTinyIsInf: !Number.isFinite(computeAICc(-10, 2, 3)) && computeAICc(-10, 2, 3) > 0,
  aiccValidCompare: computeAICc(-10, 1, 3) < computeAICc(-10, 2, 3),
};

// 5. ALT Analysis
const altW = ALT.fitALT(
  input.altArrheniusGroups,
  [{ name: '온도', type: 'reciprocal_k', useVal: 55 }],
  { distribution: 'weibull', confidence: 0.95 }
);
const altLN = ALT.fitALT(
  input.altArrheniusGroups,
  [{ name: '온도', type: 'reciprocal_k', useVal: 55 }],
  { distribution: 'lognormal', confidence: 0.95 }
);
const altIPL = ALT.fitALT(
  input.altIPLGroups,
  [{ name: '전압', type: 'log', useVal: 5 }],
  { distribution: 'weibull', confidence: 0.95 }
);
const altGLL = ALT.fitALT(
  input.altGLLGroups,
  [
    { name: '온도', type: 'reciprocal_k', useVal: 40 },
    { name: '전압', type: 'log', useVal: 5 },
  ],
  { distribution: 'weibull', confidence: 0.95 }
);

let altConstantCaught = false;
try {
  ALT.fitALT(
    [
      { stressValues: [85, 10], failures: [100, 120, 140] },
      { stressValues: [105, 10], failures: [40, 50, 60] },
    ],
    [{ name: '온도', type: 'reciprocal_k', useVal: 55 }, { name: '전압', type: 'log', useVal: 5 }],
    { distribution: 'weibull' }
  );
} catch {
  altConstantCaught = true;
}

out.alt = {
  altConstantCaught,
  arrheniusWeibull: {
    beta: altW.beta,
    a0: altW.a0,
    a1: altW.aCoefs[0],
    Ea: altW.Ea,
    EaSE: altW.EaSE,
    EaCI: altW.EaCI,
    ll: altW.ll,
    b10Use: altW.useCondition?.bxLife?.B10,
  },
  arrheniusLognormal: {
    sigma: altLN.sigma,
    a0: altLN.a0,
    a1: altLN.aCoefs[0],
    Ea: altLN.Ea,
    EaSE: altLN.EaSE,
    ll: altLN.ll,
  },
  iplVoltageOnly: {
    beta: altIPL.beta,
    n: altIPL.stressParameters[0].value,
    nCI: [altIPL.stressParameters[0].lower, altIPL.stressParameters[0].upper],
    ll: altIPL.ll,
  },
  gllTempVolt: {
    beta: altGLL.beta,
    Ea: altGLL.stressParameters[0].value,
    n: altGLL.stressParameters[1].value,
    ll: altGLL.ll,
    b10Use: altGLL.useCondition?.bxLife?.B10,
  },
};

// 6. Warranty
const wPrep = W.preprocessNevada(input.warrantyBig.sales, input.warrantyBig.matrix);
const wFits = W.fitDistributions(wPrep, 0.9);
const wWeibull = wFits.find(f => f.name === 'weibull');
const wExp = wFits.find(f => f.name === 'exponential');
const wFcWeibull = W.forecastWithCI(wWeibull, wPrep.summary.totalCensored, [10000, 10000, 10000], 6, 50000, {
  confidence: 0.9, cohortsData: wPrep.cohorts, nSims: 500, seed: 42,
});
const wFcExp = W.forecastWithCI(wExp, wPrep.summary.totalCensored, [10000, 10000, 10000], 6, 50000, {
  confidence: 0.9, cohortsData: wPrep.cohorts, nSims: 500, seed: 42,
});

const wSeasonPrep = W.preprocessNevada(input.warrantyWearout.sales, input.warrantyWearout.matrix);
const wSeasonFits = W.fitDistributions(wSeasonPrep, 0.9);
const wSeasonBest = wSeasonFits.find(f => f.name === 'weibull');
const wSeasonAdj = W.analyzeSeasonality(input.warrantyWearout.sales, input.warrantyWearout.matrix, wSeasonBest);
const wSeasonRaw = W.analyzeSeasonality(input.warrantyWearout.sales, input.warrantyWearout.matrix, null);

out.warranty = {
  bigSummary: wPrep.summary,
  bigWeibull: { params: wWeibull.params, ll: wWeibull.ll },
  bigExp: { params: wExp.params, usedFisherCov: wFcExp.usedFisherCov, ci: wFcExp.totalFailures_CI, pi: wFcExp.totalFailures_PI },
  bigForecast: {
    totalFailures: wFcWeibull.totalFailures,
    ci: wFcWeibull.totalFailures_CI,
    pi: wFcWeibull.totalFailures_PI,
    usedFisherCov: wFcWeibull.usedFisherCov,
  },
  seasonalityAdjusted: wSeasonAdj,
  seasonalityUnadjusted: wSeasonRaw,
};

// 7. Degradation & ADT
const degLloyd = DEG.analyzeGeneral(input.degLloydData, {
  threshold: 100, direction: 'increasing', selectedModel: 'lloyd', lifetimeDistModel: 'weibull', confidence: 0.9,
});
const adtLin = DEG.analyzeADT(input.adtLinearData, {
  threshold: 50, direction: 'increasing', useTemp: 25, pathModel: 'linear', lifetimeDist: 'weibull', confidence: 0.9,
});
const adtExp = DEG.analyzeADT(input.adtExpData, {
  threshold: 2.0, direction: 'increasing', useTemp: 25, pathModel: 'exponential', lifetimeDist: 'weibull', confidence: 0.9,
});
const adtSqrt = DEG.analyzeADT(input.adtSqrtData, {
  threshold: 50, direction: 'increasing', useTemp: 25, pathModel: 'sqrt', lifetimeDist: 'weibull', confidence: 0.9,
});
const degZeroTime = DEG.analyzeGeneral(input.degZeroTimeData, {
  threshold: 100, direction: 'increasing', selectedModel: 'linear', lifetimeDistModel: 'weibull', confidence: 0.9,
});
const degGompertz = DEG.analyzeGeneral(input.degGompertzData, {
  threshold: 100, direction: 'increasing', selectedModel: 'gompertz', lifetimeDistModel: 'weibull', confidence: 0.9,
});
const degAutoLinear = DEG.analyzeGeneral([
  { id: 'U1', time: 0, value: 10 }, { id: 'U1', time: 200, value: 26 }, { id: 'U1', time: 400, value: 43 }, { id: 'U1', time: 600, value: 59 }, { id: 'U1', time: 800, value: 76 },
  { id: 'U2', time: 0, value: 11 }, { id: 'U2', time: 200, value: 24 }, { id: 'U2', time: 400, value: 38 }, { id: 'U2', time: 600, value: 51 }, { id: 'U2', time: 800, value: 65 },
  { id: 'U3', time: 0, value: 9 }, { id: 'U3', time: 200, value: 28 }, { id: 'U3', time: 400, value: 48 }, { id: 'U3', time: 600, value: 68 }, { id: 'U3', time: 800, value: 86 },
  { id: 'U4', time: 0, value: 10 }, { id: 'U4', time: 200, value: 22 }, { id: 'U4', time: 400, value: 35 }, { id: 'U4', time: 600, value: 49 }, { id: 'U4', time: 800, value: 61 },
], { threshold: 100, direction: 'increasing', selectedModel: 'auto', lifetimeDistModel: 'weibull', confidence: 0.95 });
const adtLin99 = DEG.analyzeADT(input.adtLinearData, {
  threshold: 50, direction: 'increasing', useTemp: 25, pathModel: 'linear', lifetimeDist: 'weibull', confidence: 0.99,
});

out.degradation = {
  lloydLifetimes: degLloyd.units.map(u => ({ id: u.id, lifetime: u.lifetime, status: u.status, b: u.bestModel?.b })),
  adtLinear: {
    Ea: adtLin.Ea,
    EaCI: adtLin.EaCI,
    altR2: adtLin.altR2,
    nUnits: adtLin.unitsWithLifetimes.length,
    beta: adtLin.distributionFit?.params?.beta ?? null,
    b10: adtLin.distributionFit?.bxLife?.B10 ?? null,
  },
  adtExp: {
    Ea: adtExp.Ea,
    EaCI: adtExp.EaCI,
    altR2: adtExp.altR2,
    nUnits: adtExp.unitsWithLifetimes.length,
    pseudoLifetimes: adtExp.pseudoLifetimes,
    beta: adtExp.distributionFit?.params?.beta ?? null,
    b10: adtExp.distributionFit?.bxLife?.B10 ?? null,
  },
  adtSqrt: {
    Ea: adtSqrt.Ea,
    EaCI: adtSqrt.EaCI,
    altR2: adtSqrt.altR2,
    sampleAF: adtSqrt.unitsWithLifetimes[1]?.af ?? null,
    sampleRatio: adtSqrt.unitsWithLifetimes[1]
      ? adtSqrt.unitsWithLifetimes[1].tPseudo / (((50 - adtSqrt.pathResults[1].a) / adtSqrt.pathResults[1].b) ** 2)
      : null,
  },
  degZeroHasLog: degZeroTime.globalModels.some(m => m.model === 'log'),
  degZeroLifetimes: degZeroTime.lifetimes.slice().sort((a, b) => a - b),
  degZeroMedian: degZeroTime.summary.medianLifetime,
  degZeroAlreadyFailedStatus: degZeroTime.units.find(u => u.id === 'U_FAIL')?.status ?? null,
  degGompertzR2: degGompertz.globalModels.find(m => m.model === 'gompertz')?.r2 ?? null,
  degAutoLinear: {
    commonModel: degAutoLinear.selectedCommonModel,
    models: degAutoLinear.units.map(u => u.bestModel?.model),
    statuses: degAutoLinear.units.map(u => u.status),
    nLifetimes: degAutoLinear.lifetimes.length,
  },
  adtConfCheck: {
    eaWidth90: adtLin.EaCI[1] - adtLin.EaCI[0],
    eaWidth99: adtLin99.EaCI[1] - adtLin99.EaCI[0],
    b10: adtLin.distributionFit?.bxLife?.B10?.estimate ?? null,
    conservativeB10: adtLin.conservativeB10,
  },
};

// 8. JMP Parity Suite (Life Distribution LR CI + Dual Weibull + A/B Contours + JMP Nevada + Multinomial)
const jmpW90 = LA.analyze(input.censRows, { distribution: 'weibull', confidence: 0.90, ciMethod: 'wald', includeMixture: false, computeProfileLR: true, generatePlots: false });
const jmpW = LA.analyze(input.censRows, { distribution: 'weibull', confidence: 0.95, ciMethod: 'likelihood', includeMixture: false, computeProfileLR: true, generatePlots: false });
const jmpW99 = LA.analyze(input.censRows, { distribution: 'weibull', confidence: 0.99, ciMethod: 'wald', includeMixture: false, computeProfileLR: true, generatePlots: false });
const jmpLN = LA.analyze(input.censRows, { distribution: 'lognormal', confidence: 0.95, ciMethod: 'likelihood', includeMixture: false, computeProfileLR: true, generatePlots: false });
const jmpN = LA.analyze(input.censRows, { distribution: 'normal', confidence: 0.95, ciMethod: 'likelihood', includeMixture: false, computeProfileLR: true, generatePlots: false });
const jmpCustomB10 = LA.customCalculate(jmpW, [{ type: 'B-life', value: 10 }, { type: 'Probability', value: 400 }, { type: 'Reliability', value: 400 }], { ciMethod: 'likelihood' });

const abDiff = LA.compareGroups({ A: input.abGroupA, B: input.abGroupB }, { distribution: 'weibull', confidence: 0.95 });
const abSame = LA.compareGroups({ A: input.abGroupA, B: input.abGroupA2 }, { distribution: 'weibull', confidence: 0.95 });

const jmpNevPrep = W.preprocessNevada(input.jmpNevada.sales, input.jmpNevada.matrix, null, { ageMode: 'jmp_next_month' });
const jmpNevFits = W.fitDistributions(jmpNevPrep, 0.95);
const jmpNevW = jmpNevFits.find(f => f.name === 'weibull');

// 8-month JMP sample seasonality guard check
const jmp8Sales = [10000, 12000, 11000, 13000, 15000, 14000, 16000];
const jmp8Mat = [
  [10000, null, 8, 12, 18, 25, 31, 38, 44],
  [12000, null, null, 10, 15, 21, 29, 36, 45],
  [11000, null, null, null, 9, 14, 20, 28, 35],
  [13000, null, null, null, null, 11, 17, 25, 33],
  [15000, null, null, null, null, null, 14, 22, 31],
  [14000, null, null, null, null, null, null, 12, 19],
  [16000, null, null, null, null, null, null, null, 15],
];
const jmp8Prep = W.preprocessNevada(jmp8Sales, jmp8Mat, 24, { ageMode: 'jmp_next_month' });
const jmp8Fits = W.fitDistributions(jmp8Prep, 0.95);
const jmp8Best = jmp8Fits[0];
const jmp8Season = W.analyzeSeasonality(jmp8Sales, jmp8Mat, jmp8Best, { ageMode: 'jmp_next_month' });
const jmp8Future = Array(12).fill(12000);
const jmp8FcOff = W.forecastWithCI(jmp8Best, jmp8Prep.summary.totalCensored, jmp8Future, 12, 50000, {
  confidence: 0.95, warrantyMonths: 24, cohortsData: jmp8Prep.cohorts, seasonalIndices: null, lastCalendarCol: jmp8Prep.maxJ, nSims: 200, seed: 77,
});
const jmp8SensOff = W.analyzeWarrantySensitivity(
  jmp8Best.name, jmp8Best.params, jmp8Prep.summary.totalCensored, jmp8Future, 12, 50000,
  null, jmp8Prep.cohorts, [6, 12, 18, 24, 36, 48], null, jmp8Prep.maxJ
);
const customSI = [1.2, 1.0, 0.9, 0.8, 1.0, 1.1, 1.3, 1.0, 0.9, 0.8, 1.0, 1.0];
const jmp8FcOn = W.forecastWithCI(jmp8Best, jmp8Prep.summary.totalCensored, jmp8Future, 12, 50000, {
  confidence: 0.95, warrantyMonths: 24, cohortsData: jmp8Prep.cohorts, seasonalIndices: customSI, lastCalendarCol: 8, nSims: 401, seed: 77,
});
const jmp8SensOn = W.analyzeWarrantySensitivity(
  jmp8Best.name, jmp8Best.params, jmp8Prep.summary.totalCensored, jmp8Future, 12, 50000,
  null, jmp8Prep.cohorts, [6, 12, 18, 24, 36, 48], customSI, 8
);
const jmp8FcOnDefaultBase = W.forecast(
  jmp8Best.name, jmp8Best.params, jmp8Prep.summary.totalCensored, jmp8Future, 12, 50000,
  24, null, jmp8Prep.cohorts, customSI, 7
);
const jmp8FcStrictNext = W.forecastWithCI(jmp8Best, jmp8Prep.summary.totalCensored, jmp8Future, 12, 50000, {
  confidence: 0.95, warrantyMonths: 24, cohortsData: jmp8Prep.cohorts, seasonalIndices: null,
  lastCalendarCol: jmp8Prep.maxJ, futureStartNextMonth: true, nSims: 300, seed: 77,
});
const jmp8SensStrictNext = W.analyzeWarrantySensitivity(
  jmp8Best.name, jmp8Best.params, jmp8Prep.summary.totalCensored, jmp8Future, 12, 50000,
  null, jmp8Prep.cohorts, [6, 12, 18, 24, 36, 48], null, jmp8Prep.maxJ, true
);

// High-failure-probability Multinomial vs Poisson variance test
const hiFit = {
  name: 'weibull',
  params: { eta: 6.0, alpha: 6.0, beta: 1.5 },
  analysisResult: { fisherCI: { covMatrix: [[0.002, 0], [0, 0.002]] } },
};
const fcSeed1 = W.forecastWithCI(hiFit, 1000, [], 6, 100, {
  confidence: 0.95, intervalType: 'prediction', usePoissonApprox: false, averageAge: 0.5, nSims: 600, seed: 12345,
});
const fcSeed2 = W.forecastWithCI(hiFit, 1000, [], 6, 100, {
  confidence: 0.95, intervalType: 'prediction', usePoissonApprox: false, averageAge: 0.5, nSims: 600, seed: 12345,
});
const fcPois = W.forecastWithCI(hiFit, 1000, [], 6, 100, {
  confidence: 0.95, intervalType: 'prediction', usePoissonApprox: true, averageAge: 0.5, nSims: 600, seed: 12345,
});

out.jmpParity = {
  weibull: { params: jmpW.params, ll: jmpW.ll, fisherCI: jmpW.fisherCI, profileLRCI: jmpW.profileLRCI, b10: jmpW.bxLife.B10, custom: jmpCustomB10 },
  ciWidthCheck: {
    w90: jmpW90.fisherCI.alphaUpper - jmpW90.fisherCI.alphaLower,
    w95: jmpW.fisherCI.alphaUpper - jmpW.fisherCI.alphaLower,
    w99: jmpW99.fisherCI.alphaUpper - jmpW99.fisherCI.alphaLower,
    lr90: jmpW90.profileLRCI.alphaUpper - jmpW90.profileLRCI.alphaLower,
    lr95: jmpW.profileLRCI.alphaUpper - jmpW.profileLRCI.alphaLower,
    lr99: jmpW99.profileLRCI.alphaUpper - jmpW99.profileLRCI.alphaLower,
  },
  jmp8EmpiricalLen: jmp8Prep.empiricalCDF.length,
  lognormal: { params: jmpLN.params, ll: jmpLN.ll, b10: jmpLN.bxLife.B10 },
  normal: { params: jmpN.params, ll: jmpN.ll, b10: jmpN.bxLife.B10 },
  abDiffOverlap: abDiff.contourOverlap,
  abSameOverlap: abSame.contourOverlap,
  jmpNevSummary: jmpNevPrep.summary,
  jmpNevWeibull: { params: jmpNevW.params, ll: jmpNevW.ll },
  fcSeed1: { pi: fcSeed1.totalFailures_PI, plugin: fcSeed1.totalFailures_Plugin, ci: fcSeed1.totalFailures_CI, total: fcSeed1.totalFailures },
  fcSeed2: { pi: fcSeed2.totalFailures_PI, plugin: fcSeed2.totalFailures_Plugin },
  fcPois: { pi: fcPois.totalFailures_PI, plugin: fcPois.totalFailures_Plugin },
  jmp8Season,
  jmp8FcOffTotal: jmp8FcOff.totalFailures,
  jmp8SensOff24: jmp8SensOff.find(x => x.period === 24)?.totalFailures ?? null,
  jmp8FcOnTotal: jmp8FcOn.totalFailures,
  jmp8SensOn24: jmp8SensOn.find(x => x.period === 24)?.totalFailures ?? null,
  jmp8FcOnPI: jmp8FcOn.totalFailures_PI,
  jmp8FcOnPlugin: jmp8FcOn.totalFailures_Plugin,
  jmp8FcOnWrongBaseTotal: jmp8FcOnDefaultBase.totalFailures,
  jmp8FcStrictNextTotal: jmp8FcStrictNext.totalFailures,
  jmp8SensStrictNext24: jmp8SensStrictNext.find(x => x.period === 24)?.totalFailures ?? null,
};

// 9. Phase 1 (v2.2) & Phase 2 (v2.3 + GLL 전면 통합) 검증
// 9.1 Competing Risks
const crRows = [
  { time: 180, event: 'F', count: 1, mode: '솔더크랙' },
  { time: 240, event: 'F', count: 1, mode: '솔더크랙' },
  { time: 310, event: 'F', count: 1, mode: '솔더크랙' },
  { time: 390, event: 'F', count: 1, mode: '솔더크랙' },
  { time: 470, event: 'F', count: 1, mode: '솔더크랙' },
  { time: 560, event: 'F', count: 1, mode: '솔더크랙' },
  { time: 320, event: 'F', count: 1, mode: 'MLCC크랙' },
  { time: 480, event: 'F', count: 1, mode: 'MLCC크랙' },
  { time: 640, event: 'F', count: 1, mode: 'MLCC크랙' },
  { time: 790, event: 'F', count: 1, mode: 'MLCC크랙' },
  { time: 510, event: 'F', count: 1, mode: 'IC소손' },
  { time: 710, event: 'F', count: 1, mode: 'IC소손' },
  { time: 880, event: 'F', count: 1, mode: 'IC소손' },
  { time: 950, event: 'C', count: 5 },
];
const crRes = LA.analyzeCompetingRisks(crRows, { distribution: 'weibull', confidence: 0.9 });
const crSolderMode = crRes.modes.find(m => m.mode === '솔더크랙');
const crSolderManualRows = crRows.map(r => (r.event === 'F' && r.mode === '솔더크랙') ? { time: r.time, event: 'F', count: r.count } : { time: r.time, event: 'C', count: r.count });
const crSolderManual = LA.analyze(crSolderManualRows, { distribution: 'weibull', confidence: 0.9, includeMixture: false, computeProfileLR: false, generatePlots: false });
const crMinusSolder = LA.evaluateCompetingSystem(crRes.modes, ['MLCC크랙', 'IC소손']);

// R_sys(t) == prod R_k(t) check at midpoint
const midIdx = Math.floor(crRes.systemAll.curve.t.length / 2);
const rSysMid = crRes.systemAll.curve.rSys[midIdx];
const prodRMid = crRes.activeDefault.reduce((acc, mName) => acc * (1 - crRes.systemAll.curve.modes[mName][midIdx]), 1);

// 9.2 A/B LRT + B10 Ratio CI
const abPooled = LA.analyze([...input.abGroupA, ...input.abGroupB], { distribution: 'weibull', confidence: 0.95, includeMixture: false, computeProfileLR: false, generatePlots: false });

// 9.3 Multi-Defect AQL
const multiAql = SP.AQLStandards.getMultiDefectPlan(1000, 'II', [
  { name: '치명 (Critical)', aql: 0.1 },
  { name: '중결점 (Major)', aql: 0.65 },
  { name: '경결점 (Minor)', aql: 2.5 },
], 'Normal');

// 9.4 Accelerated Test -> FIT/PPM & Mission Profile AF
const fitCheck = ACC.calcAcceleratedFIT({ af: 77.6454, n: 45, testTime: 1000, failures: 0, confidence: 0.9, missionHours: 1000 });
const mpSingle = ACC.calcMissionProfileAF(0.7, [{ label: '상온', tempC: 55, sharePct: 100 }], 125);
const mp3 = ACC.calcMissionProfileAF(0.7, [
  { label: '저온', tempC: 25, sharePct: 50 },
  { label: '상온', tempC: 55, sharePct: 30 },
  { label: '고온', tempC: 75, sharePct: 20 },
], 125);

// 9.5 Date conversion & Nevada builder + startYearMonth offset
const dateLife = convertDateRowsToLife('2024-01-01\t2024-04-10\tF\t1\n2024-02-01\t2024-05-01\tC\t2', '일');
const nevDate = buildNevadaFromDates(
  '2024-06\t1000\n2024-07\t2000\n2024-08\t1500',
  '2024-06-10\t2024-07-15\t3\n2024-06-20\t2024-08-05\t5\n2024-07-02\t2024-08-18\t4',
  'jmp_next_month'
);
const s12Sales = Array(12).fill(1000);
const s12Mat = Array.from({ length: 12 }, (_, i) => {
  const row = new Array(13).fill(null);
  row[0] = 1000;
  for (let j = i + 1; j <= 12; j++) row[j] = (j === 12) ? 20 : 2;
  return row;
});
const seasJan = W.analyzeSeasonality(s12Sales, s12Mat, null, { startYearMonth: '2024-01' });
const seasJun = W.analyzeSeasonality(s12Sales, s12Mat, null, { startYearMonth: '2024-06' });

// 9.6 Interval-Censored GLL ALT (Arrhenius Weibull + 2-stress GLL Temp+Volt Weibull & Lognormal)
const ivAltArrSpecs = [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }];
const ivAltArrGroups = [
  { stressValues: [85], intervals: [{ start: 0, end: 1000, count: 1 }, { start: 1000, end: 1500, count: 2 }, { start: 1500, end: 2200, count: 2 }], censored: [2200, 2200] },
  { stressValues: [105], intervals: [{ start: 0, end: 300, count: 1 }, { start: 300, end: 500, count: 3 }, { start: 500, end: 700, count: 2 }], censored: [700] },
  { stressValues: [125], intervals: [{ start: 0, end: 120, count: 2 }, { start: 120, end: 200, count: 3 }, { start: 200, end: 300, count: 2 }], censored: [] },
];
const ivAltArrW = ALT.fitALT(ivAltArrGroups, ivAltArrSpecs, { distribution: 'weibull', confidence: 0.95 });

const ivAltGllSpecs = [
  { name: '온도(°C)', type: 'reciprocal_k', useVal: 40 },
  { name: '전압(V)', type: 'log', useVal: 5 },
];
const ivAltGllGroups = [
  { stressValues: [85, 10], intervals: [{ start: 1000, end: 2000, count: 2 }, { start: 2000, end: 3500, count: 2 }], censored: [3500] },
  { stressValues: [85, 15], intervals: [{ start: 400, end: 900, count: 2 }, { start: 900, end: 1500, count: 2 }], censored: [1500] },
  { stressValues: [125, 10], intervals: [{ start: 150, end: 320, count: 3 }, { start: 320, end: 500, count: 2 }], censored: [] },
  { stressValues: [125, 15], intervals: [{ start: 0, end: 120, count: 2 }, { start: 120, end: 220, count: 3 }], censored: [] },
];
const ivAltGllW = ALT.fitALT(ivAltGllGroups, ivAltGllSpecs, { distribution: 'weibull', confidence: 0.95 });
const ivAltGllLN = ALT.fitALT(ivAltGllGroups, ivAltGllSpecs, { distribution: 'lognormal', confidence: 0.95 });

// 9.7 Multi-Stress GLL ADT (IPL, Peck, Arrhenius×IPL, Collinearity rejection, Bootstrap reproducibility)
const KB_T = 8.617333262145e-5;
const adtIplData = [];
for (const [id, v, mult] of [['V1', 10, 0.99], ['V2', 10, 1.01], ['V3', 15, 0.99], ['V4', 15, 1.01], ['V5', 20, 0.99], ['V6', 20, 1.01]]) {
  const b = 1e-4 * Math.pow(v, 2.2) * mult;
  for (const t of [0, 100, 200, 300]) adtIplData.push({ id, stresses: [v], time: t, value: 10 + b * t });
}
const adtIplRes = DEG.analyzeADT(adtIplData, {
  threshold: 50, direction: 'increasing', stressSpecs: [{ name: '전압(V)', type: 'log', useVal: 5 }], pathModel: 'linear', confidence: 0.95,
});

const adtPeckData = [];
for (const [id, tC, rh, mult] of [
  ['P1', 65, 70, 0.99], ['P2', 65, 70, 1.01],
  ['P3', 65, 85, 0.99], ['P4', 65, 85, 1.01],
  ['P5', 85, 70, 0.99], ['P6', 85, 70, 1.01],
  ['P7', 85, 85, 0.99], ['P8', 85, 85, 1.01],
]) {
  const b = 1.5e2 * Math.exp(-0.7 / (KB_T * (tC + 273.15))) * Math.pow(rh, 2.5) * mult;
  for (const t of [0, 100, 200, 300]) adtPeckData.push({ id, stresses: [tC, rh], time: t, value: 10 + b * t });
}
const adtPeckRes = DEG.analyzeADT(adtPeckData, {
  threshold: 50, direction: 'increasing',
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 30 }, { name: '습도(%RH)', type: 'log', useVal: 60 }],
  pathModel: 'linear', confidence: 0.95, bootstrapSims: 200, bootstrapSeed: 777,
});
const adtPeckRes2 = DEG.analyzeADT(adtPeckData, {
  threshold: 50, direction: 'increasing',
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 30 }, { name: '습도(%RH)', type: 'log', useVal: 60 }],
  pathModel: 'linear', confidence: 0.95, bootstrapSims: 200, bootstrapSeed: 777,
});

const adtArrPowData = [];
for (const [id, tC, v, mult] of [
  ['G1', 85, 10, 0.99], ['G2', 85, 10, 1.01],
  ['G3', 85, 15, 0.99], ['G4', 85, 15, 1.01],
  ['G5', 125, 10, 0.99], ['G6', 125, 10, 1.01],
  ['G7', 125, 15, 0.99], ['G8', 125, 15, 1.01],
]) {
  const b = 8e4 * Math.exp(-0.65 / (KB_T * (tC + 273.15))) * Math.pow(v, 2.0) * mult;
  for (const t of [0, 100, 200, 300]) adtArrPowData.push({ id, stresses: [tC, v], time: t, value: 10 + b * t });
}
const adtArrPowRes = DEG.analyzeADT(adtArrPowData, {
  threshold: 50, direction: 'increasing',
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 40 }, { name: '전압(V)', type: 'log', useVal: 5 }],
  pathModel: 'linear', confidence: 0.95,
});

// Collinear stress matrix rejection check (exact 2-point design for 2 factors -> rank deficient)
let adtCollinearRejected = false;
try {
  const bad = [];
  for (const [id, tC, v] of [['C1', 85, 10], ['C2', 85, 10], ['C3', 85, 10], ['C4', 125, 15], ['C5', 125, 15], ['C6', 125, 15]]) {
    for (const t of [0, 100, 200]) bad.push({ id, stresses: [tC, v], time: t, value: 10 + 0.1 * t });
  }
  DEG.analyzeADT(bad, {
    threshold: 50,
    stressSpecs: [{ name: '온도', type: 'reciprocal_k', useVal: 40 }, { name: '전압', type: 'log', useVal: 5 }],
  });
} catch {
  adtCollinearRejected = true;
}

// ADT reciprocal (1/S) sign parity with ALT (C > 0 when higher stress accelerates degradation)
const adtRecipData = [];
for (const [id, s, mult] of [['R1', 10, 0.99], ['R2', 10, 1.01], ['R3', 20, 0.99], ['R4', 20, 1.01], ['R5', 40, 0.99], ['R6', 40, 1.01]]) {
  const b = 10.0 * Math.exp(-30.0 / s) * mult;
  for (const t of [0, 10, 20, 30]) adtRecipData.push({ id, stresses: [s], time: t, value: 10 + b * t });
}
const adtRecipRes = DEG.analyzeADT(adtRecipData, {
  threshold: 50, direction: 'increasing',
  stressSpecs: [{ name: '하중', type: 'reciprocal', useVal: 5 }],
  pathModel: 'linear', confidence: 0.95,
});

// 9.8 Cross-industry real-world edge scenarios (Korean dot dates, Nevada labels, commas, 1F/2F CI, 100% ties, 3-factor GLL, -40C mission profile)
const dotNev = buildNevadaFromDates(
  '출하월,출하량\n2024/1,"15,000"\n2024.02,"18,000"\n2024.10,"20,000"',
  '출하일\t반품일\t수량\n2024/1/5\t2024/2/10\t12\n45323\t45385\t8\n2024.10\t2024.11\t5\n2024-03-10\t2024-02-01\t5',
  'jmp_next_month'
);
const nevLabelNorm = normalizeNevadaPasteRows([
  ['2024-01', '10,000', '', 8, 12],
  ['2024-02', '12,000', '', '', 10],
]);
const exp1F = LA.analyze([{ time: 150, event: 'F', count: 1 }, { time: 1000, event: 'C', count: 20 }], { distribution: 'exponential', confidence: 0.95 });
const weib2F = LA.analyze([{ time: 200, event: 'F', count: 1 }, { time: 450, event: 'F', count: 1 }, { time: 1000, event: 'C', count: 50 }], { distribution: 'weibull', confidence: 0.95, ciMethod: 'likelihood' });
const abExpSmall = LA.compareGroups({
  A: [{ time: 100, event: 'F' }, { time: 200, event: 'F' }, { time: 300, event: 'F' }, { time: 400, event: 'C', count: 2 }],
  B: [{ time: 500, event: 'F' }, { time: 800, event: 'F' }, { time: 900, event: 'C', count: 3 }],
}, { distribution: 'exponential', confidence: 0.95 });
const tieAuto = LA.analyze([{ time: 100, event: 'F', count: 10 }], { distribution: 'auto', confidence: 0.95 });
const gll3Specs = [
  { name: '온도', type: 'reciprocal_k', useVal: 30 },
  { name: '습도', type: 'log', useVal: 50 },
  { name: '전압', type: 'log', useVal: 5 },
];
const gll3Grps = [[65, 70, 10], [65, 85, 10], [85, 70, 10], [85, 85, 10], [65, 70, 15], [65, 85, 15], [85, 70, 15], [85, 85, 15]].map(([T, RH, V]) => {
  const eta = 1e-3 * Math.exp(0.6 / (KB_T * (T + 273.15))) * Math.pow(RH, -2.0) * Math.pow(V, -1.5);
  return { stressValues: [T, RH, V], failures: [0.55 * eta, 0.85 * eta, 1.05 * eta, 1.35 * eta], censored: [] };
});
const gll3Alt = ALT.fitALT(gll3Grps, gll3Specs, { distribution: 'weibull', confidence: 0.9 });
const autoMP = ACC.calcMissionProfileAF(0.7, [
  { label: '극저온', tempC: -40, sharePct: 5 },
  { label: '상온', tempC: 25, sharePct: 45 },
  { label: '주행', tempC: 65, sharePct: 30 },
  { label: '엔진룸', tempC: 85, sharePct: 15 },
  { label: '피크', tempC: 105, sharePct: 5 },
], 125);

out.phase12 = {
  competingRisks: {
    solderAlpha: crSolderMode.result.params.alpha,
    solderBeta: crSolderMode.result.params.beta,
    manualAlpha: crSolderManual.params.alpha,
    manualBeta: crSolderManual.params.beta,
    rSysMid,
    prodRMid,
    b10All: crRes.systemAll.b10,
    b10MinusSolder: crMinusSolder.b10,
  },
  abLrt: {
    diffLrt: abDiff.lrt,
    sameLrt: abSame.lrt,
    diffRatioCI: abDiff.b10RatioCI,
    manualDiffStat: Math.max(0, 2 * (abDiff.groups[0].result.ll + abDiff.groups[1].result.ll - abPooled.ll)),
  },
  multiAql: {
    code: multiAql.code,
    maxSampleSize: multiAql.maxSampleSize,
    plans: multiAql.plans.map(p => ({ name: p.name, aql: p.aql, n: p.effectiveN, ac: p.ac, re: p.re })),
  },
  fitCheck,
  mpSingle: { af: mpSingle.afEffective, expected: ACC.calcArrhenius(0.7, 55, 125), equivTemp: mpSingle.equivUseTempC },
  mp3: { af: mp3.afEffective, equivTemp: mp3.equivUseTempC, sumPct: mp3.sumPct },
  dateLife,
  nevDate,
  seasonShift: { janMaxIdx: seasJan.seasonalIndices.indexOf(Math.max(...seasJan.seasonalIndices)), junMaxIdx: seasJun.seasonalIndices.indexOf(Math.max(...seasJun.seasonalIndices)) },
  ivAltArrW: { beta: ivAltArrW.beta, ea: ivAltArrW.Ea, b10: ivAltArrW.useCondition.bxLife.B10.estimate, ll: ivAltArrW.ll, summary: ivAltArrW.dataSummary },
  ivAltGllW: { beta: ivAltGllW.beta, ea: ivAltGllW.Ea, n: ivAltGllW.stressParameters[1].value, b10: ivAltGllW.useCondition.bxLife.B10.estimate, ll: ivAltGllW.ll, summary: ivAltGllW.dataSummary },
  ivAltGllLN: { sigma: ivAltGllLN.sigma, ea: ivAltGllLN.Ea, n: ivAltGllLN.stressParameters[1].value, b10: ivAltGllLN.useCondition.bxLife.B10.estimate, ll: ivAltGllLN.ll, summary: ivAltGllLN.dataSummary },
  adtIplN: adtIplRes.stressParams[0].value,
  adtPeck: { ea: adtPeckRes.Ea, n: adtPeckRes.stressParams[1].value, boot1: adtPeckRes.bootstrapB10CI, boot2: adtPeckRes2.bootstrapB10CI, b10: adtPeckRes.distributionFit?.bxLife?.B10?.estimate ?? null },
  adtArrPow: { ea: adtArrPowRes.Ea, n: adtArrPowRes.stressParams[1].value },
  adtRecipC: adtRecipRes.stressParams[0].value,
  adtCollinearRejected,
  industryScenarios: {
    commaCell: parseNumericCell('12,345.5'),
    dotNevSales: dotNev.summary.totalSales,
    dotNevReturns: dotNev.summary.totalReturns,
    dotNevSkipped: dotNev.summary.skippedReturns,
    nevLabelNorm,
    exp1FCiValid: exp1F.fisherCI !== null && exp1F.bxLife?.B10?.lower > 0 && exp1F.bxLife?.B10?.upper > exp1F.bxLife?.B10?.estimate,
    weib2FCiValid: weib2F.fisherCI !== null && weib2F.bxLife?.B10?.lower > 0,
    abExpRatioCI: abExpSmall.b10RatioCI,
    tieAutoDist: tieAuto.distribution,
    tieAutoFlag: tieAuto.dataSummary.hasZeroVarianceFailures,
    gll3: { ea: gll3Alt.Ea, nRH: gll3Alt.stressParameters[1].value, nV: gll3Alt.stressParameters[2].value },
    autoMP: { af: autoMP.afEffective, equivC: autoMP.equivUseTempC },
  },
};

// 10. Phase 1 (v3.0) Burn-in Optimization cross-verification cases
const biInfantObs = [
  { time: 5, event: 'F', count: 1 }, { time: 15, event: 'F', count: 1 }, { time: 35, event: 'F', count: 1 },
  { time: 70, event: 'F', count: 1 }, { time: 130, event: 'F', count: 1 }, { time: 220, event: 'F', count: 1 },
  { time: 360, event: 'F', count: 1 }, { time: 580, event: 'F', count: 1 }, { time: 900, event: 'F', count: 1 },
  { time: 1350, event: 'F', count: 1 }, { time: 2000, event: 'C', count: 20 },
];
const biInfantFit = LA.analyze(biInfantObs, { distribution: 'weibull', computeProfileLR: false, generatePlots: false });
const biInfantRes = LA.optimizeBurnIn(biInfantFit, {
  warrantyPeriod: 2000, afBurnIn: 10, fixedCost: 0,
  burnInCostPerUnitTime: 50, scrapCost: 50000, warrantyCost: 500000, targetFieldPpm: 200000,
});
const biMixObs = [
  { time: 12, event: 'F', count: 2 }, { time: 28, event: 'F', count: 3 }, { time: 45, event: 'F', count: 4 },
  { time: 75, event: 'F', count: 3 }, { time: 110, event: 'F', count: 2 },
  { time: 480, event: 'F', count: 2 }, { time: 560, event: 'F', count: 4 }, { time: 640, event: 'F', count: 6 },
  { time: 710, event: 'F', count: 5 }, { time: 780, event: 'F', count: 4 }, { time: 850, event: 'F', count: 3 }, { time: 940, event: 'F', count: 2 },
];
const biMixFit = LA.analyze(biMixObs, { distribution: 'weibull_mixture', computeProfileLR: false, generatePlots: false });
const biMixRes = LA.optimizeBurnIn(biMixFit, {
  warrantyPeriod: 300, afBurnIn: 1, fixedCost: 0,
  burnInCostPerUnitTime: 100, scrapCost: 50000, warrantyCost: 500000,
});
const biWearRes = LA.optimizeBurnIn(
  { distribution: 'weibull', params: { alpha: 1000, beta: 2.5 }, mttf: 887, ll: 0 },
  { warrantyPeriod: 300, burnInCostPerUnitTime: 50, scrapCost: 50000, warrantyCost: 500000 }
);
const biExpRes = LA.optimizeBurnIn(
  { distribution: 'exponential', params: { lambda: 0.001 }, mttf: 1000, ll: 0 },
  { warrantyPeriod: 300, burnInCostPerUnitTime: 50, scrapCost: 50000, warrantyCost: 500000 }
);
out.burnIn = {
  infant: {
    params: biInfantFit.params,
    eligible: biInfantRes.eligible,
    economicallyBeneficial: biInfantRes.economicallyBeneficial,
    optimalT: biInfantRes.optimal.tBurnIn,
    chamberT: biInfantRes.optimal.chamberTime,
    optimalCost: biInfantRes.optimal.totalCost,
    optimalPpm: biInfantRes.optimal.fieldPpm,
    optimalScrap: biInfantRes.optimal.scrapRate,
    baselineCost: biInfantRes.baseline.totalCost,
    baselinePpm: biInfantRes.baseline.fieldPpm,
    targetPpmStatus: biInfantRes.targetPpmResult?.status ?? null,
    targetPpmT: biInfantRes.targetPpmResult?.tBurnIn ?? null,
    tMax: biInfantRes.tMax,
  },
  mixture: {
    params: biMixFit.params,
    eligible: biMixRes.eligible,
    economicallyBeneficial: biMixRes.economicallyBeneficial,
    optimalT: biMixRes.optimal.tBurnIn,
    optimalCost: biMixRes.optimal.totalCost,
    optimalPpm: biMixRes.optimal.fieldPpm,
    baselinePpm: biMixRes.baseline.fieldPpm,
    tMax: biMixRes.tMax,
  },
  wearout: { eligible: biWearRes.eligible, reason: biWearRes.ineligibleReason },
  exponential: { eligible: biExpRes.eligible, reason: biExpRes.ineligibleReason },
};

// 11. Phase 2 (v3.0) Destructive Degradation cross-verification cases
const ddNoise = [0.4, -0.3, 0.2, -0.5, 0.1, -0.2, 0.3, -0.1, 0.5, -0.4, 0.0, 0.25];
const ddSingle = [];
let ddIdx = 0;
for (const t of [0, 250, 500, 750, 1000]) {
  for (let r = 0; r < 4; r++) {
    ddSingle.push({ time: t, value: parseFloat((100 - 0.035 * t + ddNoise[ddIdx++ % ddNoise.length] * 3).toFixed(2)) });
  }
}
const ddSingleRes = DEG.analyzeDestructiveDegradation(ddSingle, {
  threshold: 60, direction: 'decreasing', stressSpecs: [], pathModel: 'linear', confidence: 0.95,
});

const ddArr = [];
ddIdx = 0;
for (const temp of [85, 105, 125]) {
  const rate = 3.147e6 * Math.exp(-0.60 / (8.617333262145e-5 * (temp + 273.15)));
  for (const t of [0, 200, 400, 600]) {
    for (let r = 0; r < 3; r++) {
      ddArr.push({ stresses: [temp], time: t, value: parseFloat((120 - rate * t + ddNoise[ddIdx++ % ddNoise.length] * 4).toFixed(2)) });
    }
  }
}
const ddArrRes = DEG.analyzeDestructiveDegradation(ddArr, {
  threshold: 70, direction: 'decreasing',
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }],
  pathModel: 'linear', confidence: 0.95,
});

const ddPeck = [];
ddIdx = 0;
for (const temp of [65, 85]) {
  for (const rh of [70, 85]) {
    const rate = 7.443e3 * Math.exp(-0.70 / (8.617333262145e-5 * (temp + 273.15))) * Math.pow(rh, 2.5);
    for (const t of [0, 250, 500]) {
      for (let r = 0; r < 4; r++) {
        ddPeck.push({ stresses: [temp, rh], time: t, value: parseFloat((100 - rate * t + ddNoise[ddIdx++ % ddNoise.length] * 3).toFixed(2)) });
      }
    }
  }
}
const ddPeckRes = DEG.analyzeDestructiveDegradation(ddPeck, {
  threshold: 60, direction: 'decreasing',
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 30 }, { name: '습도(%RH)', type: 'log', useVal: 50 }],
  pathModel: 'linear', confidence: 0.95,
});

const ddSqrt = [];
ddIdx = 0;
for (const temp of [85, 105, 125]) {
  const rate = 8.962e3 * Math.sqrt(Math.exp(-0.60 / (8.617333262145e-5 * (temp + 273.15))));
  for (const t of [0, 100, 300, 600]) {
    for (let r = 0; r < 3; r++) {
      ddSqrt.push({ stresses: [temp], time: t, value: parseFloat((100 - rate * Math.sqrt(t) + ddNoise[ddIdx++ % ddNoise.length] * 3).toFixed(2)) });
    }
  }
}
const ddSqrtRes = DEG.analyzeDestructiveDegradation(ddSqrt, {
  threshold: 60, direction: 'decreasing',
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }],
  pathModel: 'sqrt', confidence: 0.95,
});

out.destructive = {
  single: {
    data: ddSingle,
    beta0: ddSingleRes.beta0, beta1: ddSingleRes.beta1Use, sigma: ddSingleRes.sigma,
    r2: ddSingleRes.r2, b10: ddSingleRes.bxLife.B10, b50: ddSingleRes.bxLife.B50,
    cdf1000: ddSingleRes.cdf(1000),
    ll: ddSingleRes.ll,
  },
  arrhenius: {
    data: ddArr,
    beta0: ddArrRes.beta0, beta1Use: ddArrRes.beta1Use, sigma: ddArrRes.sigma,
    ea: ddArrRes.Ea, eaCI: ddArrRes.EaCI, r2: ddArrRes.r2, b10: ddArrRes.bxLife.B10, ll: ddArrRes.ll,
  },
  peck: {
    data: ddPeck,
    ea: ddPeckRes.stressParams[0].value, n: ddPeckRes.stressParams[1].value,
    sigma: ddPeckRes.sigma, r2: ddPeckRes.r2, b10: ddPeckRes.bxLife.B10, ll: ddPeckRes.ll,
  },
  arrSqrt: {
    data: ddSqrt,
    ea: ddSqrtRes.Ea, sigma: ddSqrtRes.sigma, r2: ddSqrtRes.r2, b10: ddSqrtRes.bxLife.B10,
  },
};

// 12. Phase 3 (v3.0) System RBD & Allocation cross-verification cases
const rbdStages = [
  { name: 'MCU', distribution: 'weibull', config: 'series', n: 1, k: 1, eta: 90000, beta: 1.8, weight: 1 },
  { name: 'Cap', distribution: 'weibull', config: 'parallel', n: 2, k: 1, eta: 42000, beta: 2.2, weight: 1 },
  { name: 'Fan', distribution: 'weibull', config: 'k_of_n', n: 3, k: 2, eta: 36000, beta: 2.5, weight: 1 },
  { name: 'PSU', distribution: 'exponential', config: 'parallel', n: 2, k: 1, mttf: 50000, weight: 2 },
  { name: 'Seal', distribution: 'lognormal', config: 'series', n: 1, k: 1, mu: 10.8, sigma: 0.5, weight: 1 },
];
const rbdArinc = RBD.analyzeSystemRBD(rbdStages, { missionTime: 10000, targetSysR: 0.90, allocationMethod: 'arinc' });
const rbdWeighted = RBD.analyzeSystemRBD(rbdStages, { missionTime: 10000, targetSysR: 0.90, allocationMethod: 'weighted' });
out.systemRbd = {
  missionTime: 10000,
  targetSysR: 0.90,
  rSysMission: rbdArinc.rSysMission,
  equivFitMission: rbdArinc.equivFitMission,
  afrMission: rbdArinc.afrMission,
  b10: rbdArinc.bxLife.B10,
  mttf: rbdArinc.mttf,
  bottleneckName: rbdArinc.bottleneckStage.name,
  arincStages: rbdArinc.stages.map(s => ({
    name: s.name,
    rUnit: s.rUnitMission,
    rStage: s.rStageMission,
    ibStage: s.birnbaumStage,
    ibUnit: s.birnbaumUnit,
    icrStage: s.criticalityStage,
    targetStageR: s.targetStageR,
    targetUnitR: s.targetUnitR,
    targetUnitB10: s.targetUnitB10,
  })),
  weightedTargetProd: rbdWeighted.stages.reduce((p, s) => p * s.targetStageR, 1),
};

// 12b. Destructive Degradation Lognormal cross-verification case
const ddLogNNoise = [0.03, -0.02, 0.01, -0.04, 0.02, -0.01];
const ddLogNData = [];
{
  const K_B = 8.617333262145e-5;
  let idx = 0;
  for (const temp of [85, 105, 125]) {
    const rate = 2.0e4 * Math.exp(-0.55 / (K_B * (temp + 273.15)));
    for (const t of [0, 200, 400, 600]) {
      for (let r = 0; r < 2; r++) {
        ddLogNData.push({
          stresses: [temp],
          time: t,
          value: Math.exp(4.8 - rate * t + ddLogNNoise[idx++ % ddLogNNoise.length]),
        });
      }
    }
  }
}
const ddLogNRes = DEG.analyzeDestructiveDegradation(ddLogNData, {
  threshold: 60,
  direction: 'decreasing',
  stressSpecs: [{ name: '온도(°C)', type: 'reciprocal_k', useVal: 55 }],
  pathModel: 'linear',
  responseDist: 'lognormal',
  confidence: 0.95,
});
out.destructiveLognormal = {
  data: ddLogNData,
  threshold: 60,
  useTemp: 55,
  beta0: ddLogNRes.beta0,
  beta1Use: ddLogNRes.beta1Use,
  sigma: ddLogNRes.sigma,
  Ea: ddLogNRes.Ea,
  ll: ddLogNRes.ll,
  jacobianTerm: ddLogNRes.jacobianTerm,
  b10: ddLogNRes.bxLife.B10?.estimate,
  b50: ddLogNRes.bxLife.B50?.estimate,
  fAtB10: ddLogNRes.cdf(ddLogNRes.bxLife.B10?.estimate),
};

// 13. Phase 4 (v3.0) Reliability Growth (Crow-AMSAA / Duane) cross-verification cases
const rgTimeTimes = [120, 290, 510, 820, 1250, 1800, 2480, 3260, 4190];
const rgTime = RG.analyzeReliabilityGrowth(rgTimeTimes, {
  terminationType: 'time_terminated', totalTime: 5000, targetMTBF: 2000, confidence: 0.90,
});
const rgFailTimes = [75, 190, 340, 580, 890, 1280, 1760, 2340, 3020, 3780, 4600];
const rgFail = RG.analyzeReliabilityGrowth(rgFailTimes, {
  terminationType: 'failure_terminated', targetMTBF: 2500, confidence: 0.90,
});
const rgStagTimes = [480, 990, 1480, 2020, 2510, 3010, 3520, 4010, 4490];
const rgStag = RG.analyzeReliabilityGrowth(rgStagTimes, {
  terminationType: 'time_terminated', totalTime: 5000, targetMTBF: 2000, confidence: 0.90,
});
out.growth = {
  time: {
    times: rgTimeTimes, totalTime: 5000,
    betaMLE: rgTime.betaMLE, betaUnbiased: rgTime.betaUnbiased, betaCI: rgTime.betaCI,
    lambdaMLE: rgTime.lambdaMLE, achievedMTBF: rgTime.achievedMTBF, achievedMTBFCI: rgTime.achievedMTBFCI,
    laplaceU: rgTime.laplace.U, cvmStat: rgTime.cvm.stat, cvmPassed: rgTime.cvm.passed,
    projection: rgTime.projection,
  },
  fail: {
    times: rgFailTimes,
    betaMLE: rgFail.betaMLE, betaUnbiased: rgFail.betaUnbiased, betaCI: rgFail.betaCI,
    lambdaMLE: rgFail.lambdaMLE, achievedMTBF: rgFail.achievedMTBF, cvmStat: rgFail.cvm.stat,
    projection: rgFail.projection,
  },
  stagnant: {
    betaMLE: rgStag.betaMLE, growthStatus: rgStag.growthStatus, projStatus: rgStag.projection.status,
  },
};

// 14. RBD CCF β-factor cross-verification
const ccfR = RBD.evalStageReliability('parallel', 0.90, 2, 1, 0.10);
const ccfDeriv = RBD.evalStageDerivative('parallel', 0.90, 2, 1, 0.10);
const ccfInv = RBD.invertStageReliability('parallel', ccfR, 2, 1, 0.10);
const ccfKofN = RBD.evalStageReliability('k_of_n', 0.85, 3, 2, 0.15);
const ccfKofNDeriv = RBD.evalStageDerivative('k_of_n', 0.85, 3, 2, 0.15);
out.rbdCCF = { ccfR, ccfDeriv, ccfInv, ccfKofN, ccfKofNDeriv };

// 15. Grouped Crow-AMSAA cross-verification
const grpIntervals = [
  { start: 0, end: 500, failures: 4 },
  { start: 500, end: 1000, failures: 3 },
  { start: 1000, end: 1500, failures: 2 },
  { start: 1500, end: 2000, failures: 2 },
  { start: 2000, end: 2500, failures: 1 },
  { start: 2500, end: 3000, failures: 1 },
  { start: 3000, end: 3500, failures: 2 },
  { start: 3500, end: 4000, failures: 1 },
  { start: 4000, end: 4500, failures: 1 },
  { start: 4500, end: 5000, failures: 1 },
];
const rgGrp = RG.analyzeGroupedReliabilityGrowth(grpIntervals, { targetMTBF: 2000, confidence: 0.90 });
out.growthGrouped = {
  intervals: grpIntervals,
  betaMLE: rgGrp.betaMLE,
  lambdaMLE: rgGrp.lambdaMLE,
  achievedMTBF: rgGrp.achievedMTBF,
  chi2Stat: rgGrp.gof.stat,
  chi2Df: rgGrp.gof.df,
  chi2PVal: rgGrp.gof.pValue,
};

// 16. Phase 2 (v3.1.0) Statistical Significance Cross-Verification
const adCompFit = LA.analyze(input.uncensRows, { distribution: 'weibull', confidence: 0.95, includeMixture: false, computeProfileLR: false, generatePlots: false });
const adCensFit = LA.analyze(input.censRows, { distribution: 'weibull', confidence: 0.95, includeMixture: false, computeProfileLR: false, generatePlots: false });
out.phase2Sig = {
  propSmall: SP.compareTwoProportions({ x1: 6, n1: 30, x2: 1, n2: 30, confidence: 0.95 }),
  propLarge: SP.compareTwoProportions({ x1: 45, n1: 500, x2: 20, n2: 500, confidence: 0.95 }),
  pois: SP.compareTwoPoissonRates({ k1: 14, T1: 50000, k2: 6, T2: 60000, confidence: 0.95 }),
  adComplete: adCompFit.comparison.find(c => c.dist === 'weibull')?.adTest ?? null,
  adCensored: adCensFit.comparison.find(c => c.dist === 'weibull')?.adTest ?? null,
  altSig: altW.significance,
};

// 17. Sprint C (v3.7.0): fCDF/fSF & Newcombe-Wilson zero-defect CI & Destructive LOF
const ddLofRows = [
  { stresses: [], time: 0, value: 99 }, { stresses: [], time: 0, value: 101 },
  { stresses: [], time: 100, value: 89 }, { stresses: [], time: 100, value: 91 },
  { stresses: [], time: 200, value: 79 }, { stresses: [], time: 200, value: 81 },
  { stresses: [], time: 300, value: 49 }, { stresses: [], time: 300, value: 51 },
];
const ddLofRes = DEG.analyzeDestructiveDegradation(ddLofRows, {
  threshold: 40, direction: 'decreasing', stressSpecs: [], pathModel: 'linear', responseDist: 'normal', confidence: 0.95,
});
out.sprintC = {
  fCases: [
    [1.0, 2, 10],
    [3.5, 4, 20],
    [6.2, 1, 5],
    [0.4, 8, 12],
  ].map(([x, d1, d2]) => ({ x, d1, d2, cdf: SM.fCDF(x, d1, d2), sf: SM.fSF(x, d1, d2) })),
  propZero: SP.compareTwoProportions({ x1: 0, n1: 30, x2: 0, n2: 30, confidence: 0.95 }),
  ddLof: ddLofRes.lofTest,
  ddLofRows,
};

// 18. v3.7.1: AOQ / AOQL curve cross-verification
out.v371 = {
  aoqStd: SP.calculateAOQCurve(50, 2, 1500),
  aoqFull: SP.calculateAOQCurve(10, 0, 10),
};

console.log(JSON.stringify(out));
