"""
verify_all.py — Gold-Standard Automated Verification Suite for REA v2.0 ES Modules
Compares js/core/* and js/engines/* (via Node.js) against scipy 1.16.3, reliability 0.9.0,
and published standards (JEDEC, IPC-9701A, ISO 2859-1).

Run: py tests/verify_all.py
"""

import json
import math
import subprocess
import sys
import numpy as np
from scipy import stats
from scipy.optimize import minimize, minimize_scalar
from scipy.integrate import quad
from scipy.special import gamma as sp_gamma
import reliability.Fitters as RF
import reliability.ALT_fitters as RAF

K_B = 8.617333262145e-5
PASS_COUNT = 0
FAIL_COUNT = 0


def check(name, cond, detail=""):
    global PASS_COUNT, FAIL_COUNT
    if cond:
        PASS_COUNT += 1
        print(f"  [PASS] {name}")
    else:
        FAIL_COUNT += 1
        print(f"  [FAIL] {name} -- {detail}")


def rel_err(a, b):
    return abs(a - b) / max(abs(b), 1e-12)


def build_inputs():
    rng = np.random.default_rng(2026)

    # Uncensored & Right-censored Weibull datasets
    uncens_f = [120, 185, 240, 310, 385, 460, 540, 650, 790, 950, 1180, 1450]
    cens_f = [100, 150, 220, 310, 400, 520, 680, 850]
    cens_c = [900, 900, 900, 900]

    # Interval-censored dataset
    interval_rows = [
        {"type": "left", "start": 0, "end": 100, "count": 3},
        {"type": "interval", "start": 100, "end": 200, "count": 7},
        {"type": "interval", "start": 200, "end": 400, "count": 12},
        {"type": "interval", "start": 400, "end": 700, "count": 9},
        {"type": "right", "start": 700, "end": None, "count": 19},
    ]

    # Mixture dataset (40% early beta=0.8 eta=80 + 60% wearout beta=4.0 eta=800)
    n1, n2 = 80, 120
    m1 = 80 * rng.weibull(0.8, n1)
    m2 = 800 * rng.weibull(4.0, n2)
    mixture_rows = [{"time": float(t), "event": "F"} for t in np.concatenate([m1, m2])]

    # ALT Arrhenius synthetic dataset (beta=2.0, Ea=0.7 eV, a0=-14)
    alt_temps = [85, 105, 125]
    alt_groups = []
    for tc in alt_temps:
        tk = tc + 273.15
        eta = math.exp(-14.0 + (0.7 / K_B) / tk)
        ts = eta * rng.weibull(2.0, 15)
        alt_groups.append({"stressValues": [tc], "failures": [float(t) for t in ts], "censored": []})

    # ALT IPL Voltage-only synthetic dataset (beta=2.2, n=4.0, ln(eta)=12 - 4*ln(V))
    alt_ipl = []
    for v in [10, 15, 22]:
        eta = math.exp(12.0 - 4.0 * math.log(v))
        ts = eta * rng.weibull(2.2, 15)
        alt_ipl.append({"stressValues": [v], "failures": [float(t) for t in ts], "censored": []})

    # ALT GLL Temp+Voltage synthetic dataset (beta=2.0, Ea=0.65, n=2.5)
    alt_gll = []
    gll_conds = [(85, 10), (85, 15), (105, 10), (125, 10), (125, 15)]
    for tc, v in gll_conds:
        tk = tc + 273.15
        eta = math.exp(-8.0 + (0.65 / K_B) / tk - 2.5 * math.log(v))
        ts = eta * rng.weibull(2.0, 12)
        alt_gll.append({"stressValues": [tc, v], "failures": [float(t) for t in ts], "censored": []})

    # Big 100,000-unit Nevada dataset (0.2% failure rate -> catches 83x downsampling bug!)
    sales_big = [20000, 20000, 20000, 20000, 20000]
    eta_true, beta_true = 450.0, 1.4
    def w_cdf(t):
        return 0.0 if t <= 0 else 1.0 - math.exp(-(t / eta_true) ** beta_true)
    matrix_big = []
    for i, s in enumerate(sales_big):
        row = [s] + [0] * 6
        for j in range(i + 1, 7):
            age = j - i
            p_int = w_cdf(age) - w_cdf(age - 1)
            row[j] = int(round(s * p_int))
        matrix_big.append(row)

    # Pure wear-out Nevada dataset (beta=2.5, NO calendar seasonality)
    eta_w, beta_w = 22.0, 2.5
    sales_w = [10000] * 12
    matrix_w = []
    for i, s in enumerate(sales_w):
        row = [s] + [0] * 12
        for j in range(i + 1, 13):
            age = j - i
            p_int = (1 - math.exp(-(age / eta_w) ** beta_w)) - (1 - math.exp(-((age - 1) / eta_w) ** beta_w))
            row[j] = int(round(s * p_int))
        matrix_w.append(row)

    # General degradation: Lloyd-Lipow increasing path D(t) = 120 - 500/t (b = -500 < 0, increasing!)
    deg_lloyd = []
    for uid, b_val in [("U1", -480), ("U2", -520), ("U3", -560), ("U4", -440)]:
        for t in [10, 20, 40, 80, 120]:
            deg_lloyd.append({"id": uid, "time": t, "value": 120.0 + b_val / t})

    # ADT Linear synthetic dataset (Ea = 0.6 eV, A = 5e5)
    adt_lin = []
    for uid, temp, mult in [
        ("L1", 85, 0.90), ("L2", 85, 1.00), ("L3", 85, 1.12),
        ("L4", 105, 0.92), ("L5", 105, 1.05), ("L6", 105, 1.08),
        ("L7", 125, 0.95), ("L8", 125, 1.00), ("L9", 125, 1.10),
    ]:
        b = 5e5 * math.exp(-0.6 / (K_B * (temp + 273.15))) * mult
        for t in [0, 100, 200, 300, 400]:
            adt_lin.append({"id": uid, "stress": temp, "time": t, "value": 10.0 + b * t})

    # ADT Exponential synthetic dataset (Ea = 0.6 eV, identical initial value a=1.0, different unit slopes!)
    adt_exp = []
    for uid, temp, mult in [
        ("E1", 85, 0.80), ("E2", 85, 1.00), ("E3", 85, 1.25),
        ("E4", 105, 0.85), ("E5", 105, 1.05), ("E6", 105, 1.20),
        ("E7", 125, 0.82), ("E8", 125, 1.00), ("E9", 125, 1.22),
    ]:
        b = 5e5 * math.exp(-0.6 / (K_B * (temp + 273.15))) * mult
        for t in [0, 50, 100, 150, 200]:
            adt_exp.append({"id": uid, "stress": temp, "time": t, "value": 1.0 * math.exp(b * t)})

    # ADT Sqrt true diffusion model (Ea = 0.60 eV, D = 10 + sqrt(k(T)*t))
    adt_sqrt = []
    for uid, temp, mult in [
        ("S1", 85, 0.90), ("S2", 85, 1.00), ("S3", 85, 1.10),
        ("S4", 105, 0.92), ("S5", 105, 1.00), ("S6", 105, 1.08),
        ("S7", 125, 0.95), ("S8", 125, 1.00), ("S9", 125, 1.05),
    ]:
        k_t = 1e7 * math.exp(-0.6 / (K_B * (temp + 273.15))) * mult
        for t in [0, 100, 200, 300, 400]:
            adt_sqrt.append({"id": uid, "stress": temp, "time": t, "value": 10.0 + math.sqrt(k_t * t)})

    # General degradation with t=0, 4 valid units (even median test) + 1 already-failed unit
    deg_zero_time = [
        {"id": "U1", "time": 0, "value": 10}, {"id": "U1", "time": 200, "value": 26}, {"id": "U1", "time": 400, "value": 43}, {"id": "U1", "time": 600, "value": 59}, {"id": "U1", "time": 800, "value": 76},
        {"id": "U2", "time": 0, "value": 11}, {"id": "U2", "time": 200, "value": 24}, {"id": "U2", "time": 400, "value": 38}, {"id": "U2", "time": 600, "value": 51}, {"id": "U2", "time": 800, "value": 65},
        {"id": "U3", "time": 0, "value": 9},  {"id": "U3", "time": 200, "value": 28}, {"id": "U3", "time": 400, "value": 48}, {"id": "U3", "time": 600, "value": 68}, {"id": "U3", "time": 800, "value": 86},
        {"id": "U4", "time": 0, "value": 10}, {"id": "U4", "time": 200, "value": 22}, {"id": "U4", "time": 400, "value": 35}, {"id": "U4", "time": 600, "value": 49}, {"id": "U4", "time": 800, "value": 61},
        {"id": "U_FAIL", "time": 0, "value": 105}, {"id": "U_FAIL", "time": 200, "value": 115},
    ]

    # Large time-scale Gompertz curve (t = 0..800): D(t) = exp(5.0 - 2.0 * exp(-3.0 * t / 800))
    deg_gompertz = []
    for t in [0, 100, 200, 300, 400, 500, 600, 700, 800]:
        deg_gompertz.append({"id": "G1", "time": t, "value": math.exp(5.0 - 2.0 * math.exp(-3.0 * t / 800.0))})

    return {
        "normalX": [-7.0, -3.5, -1.96, 0.0, 1.64485, 3.5, 7.0],
        "normalSFX": [-5.0, 0.0, 1.96, 5.0, 7.0],
        "normalP": [1e-6, 0.001, 0.05, 0.5, 0.9, 0.95, 0.975, 0.999, 1 - 1e-6],
        "chi2Cases": [[0.5, 1], [3.841459, 1], [4.60517, 2], [11.0705, 5], [30.0, 20]],
        "chi2PPFCases": [[0.9, 1], [0.95, 1], [0.9, 2], [0.95, 2], [0.9, 6], [0.99, 10], [0.5, 5]],
        "binomCases": [[0, 22, 0.1], [1, 38, 0.1], [2, 100, 0.05], [5, 5000, 0.002], [10, 50000, 0.0003]],
        "poisCases": [[0, 2.3], [3, 4.5], [10, 8.0], [50, 45.0]],
        "gammaX": [0.5, 1.0, 1.5, 2.5, 5.0, 10.0],
        "tCases": [[0.95, 5], [0.975, 10], [0.99, 20], [0.05, 7]],

        "srCases": [[0.9, 0.9], [0.95, 0.9], [0.9, 0.99]],
        "binPlanCases": [[0.9, 0.9, 0], [0.9, 0.9, 1], [0.9, 0.9, 2], [0.95, 0.95, 5]],
        "ltpdCases": [[2, 5, 0], [5, 10, 1], [1, 10, 2]],
        "findLTPDCases": [[22, 0, 0.10], [38, 1, 0.10], [125, 3, 0.10]],
        "wbxCases": [
            {"beta": 2.0, "targetBxLife": 20000, "bxPercent": 10, "testTime": 10000, "confidence": 0.9, "allowedFailures": 0, "testType": "type1_binomial"},
            {"beta": 2.0, "targetBxLife": 20000, "bxPercent": 10, "testTime": 10000, "confidence": 0.9, "allowedFailures": 1, "testType": "type1_binomial"},
            {"beta": 2.0, "targetBxLife": 20000, "bxPercent": 10, "testTime": 10000, "confidence": 0.9, "allowedFailures": 1, "testType": "type2_chi2"},
            {"beta": 2.0, "targetBxLife": 20000, "bxPercent": 10, "testTime": 20000, "confidence": 0.9, "allowedFailures": 2, "testType": "type1_binomial"},
        ],
        "ltfrCases": [
            {"targetFR": 1.0, "testTime": 1000, "confidence": 0.9, "allowedFailures": 0, "frUnit": "pct1kh"},
            {"targetFR": 0.001, "testTime": 1000, "confidence": 0.9, "allowedFailures": 1, "frUnit": "pct1h"},
            {"targetFR": 1000, "testTime": 1000, "confidence": 0.9, "allowedFailures": 0, "frUnit": "FIT"},
            {"targetFR": 1e-5, "testTime": 1000, "confidence": 0.9, "allowedFailures": 2, "frUnit": "perHour"},
        ],

        "uncensRows": [{"time": t, "event": "F"} for t in uncens_f],
        "censRows": [{"time": t, "event": "F"} for t in cens_f] + [{"time": t, "event": "C"} for t in cens_c],
        "intervalRows": interval_rows,
        "kmTieRows": [
            {"time": 10, "event": "F", "count": 2},
            {"time": 10, "event": "C", "count": 1},
            {"time": 20, "event": "F", "count": 1},
            {"time": 30, "event": "C", "count": 2},
            {"time": 40, "event": "F", "count": 3},
            {"time": 50, "event": "C", "count": 1},
        ],
        "mixtureRows": mixture_rows,
        "altArrheniusGroups": alt_groups,
        "altIPLGroups": alt_ipl,
        "altGLLGroups": alt_gll,
        "warrantyBig": {"sales": sales_big, "matrix": matrix_big},
        "warrantyWearout": {"sales": sales_w, "matrix": matrix_w},
        "degLloydData": deg_lloyd,
        "adtLinearData": adt_lin,
        "adtExpData": adt_exp,
        "adtSqrtData": adt_sqrt,
        "degZeroTimeData": deg_zero_time,
        "degGompertzData": deg_gompertz,
        "abGroupA": [{"time": t, "event": "F"} for t in [110, 160, 210, 260, 310, 360, 420]] + [{"time": 480, "event": "C"} for _ in range(2)],
        "abGroupB": [{"time": t, "event": "F"} for t in [1200, 1350, 1500, 1650, 1800, 1950, 2100]] + [{"time": 2300, "event": "C"} for _ in range(2)],
        "abGroupA2": [{"time": t, "event": "F"} for t in [120, 155, 225, 250, 320, 355, 410]] + [{"time": 480, "event": "C"} for _ in range(2)],
        "jmpNevada": {
            "sales": [10000, 10000, 10000, 10000, 10000],
            "matrix": [
                [10000, 0, 5, 10, 16, 22, 29],
                [10000, None, 0, 6, 11, 17, 23],
                [10000, None, None, 0, 5, 12, 18],
                [10000, None, None, None, 0, 6, 13],
                [10000, None, None, None, None, 0, 5],
            ],
        },
    }


def main():
    inp = build_inputs()
    proc = subprocess.run(
        ["node", "tests/run_js_engines.mjs"],
        input=json.dumps(inp),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    js = json.loads(proc.stdout)

    # ── Group 1: Special Math ──
    print("\n[1] Special Math vs scipy.stats (< 1e-8)")
    sm = js["specialMath"]
    for x, v in zip(inp["normalX"], sm["normalCDF"]):
        ref = float(stats.norm.cdf(x))
        check(f"normalCDF({x})", abs(v - ref) < 1e-10, f"js={v}, py={ref}")
    for x, v in zip(inp["normalSFX"], sm["normalSF"]):
        ref = float(stats.norm.sf(x))
        check(f"normalSF({x})", rel_err(v, ref) < 1e-8, f"js={v}, py={ref}")
    for p, v in zip(inp["normalP"], sm["normalPPF"]):
        ref = float(stats.norm.ppf(p))
        check(f"normalPPF({p})", rel_err(v, ref) < 1e-10, f"js={v}, py={ref}")
    for (x, df), v in zip(inp["chi2Cases"], sm["chi2CDF"]):
        ref = float(stats.chi2.cdf(x, df))
        check(f"chi2CDF({x}, df={df})", abs(v - ref) < 1e-10, f"js={v}, py={ref}")
    for (p, df), v in zip(inp["chi2PPFCases"], sm["chi2PPF"]):
        ref = float(stats.chi2.ppf(p, df))
        check(f"chi2PPF({p}, df={df})", rel_err(v, ref) < 1e-10, f"js={v}, py={ref}")
    for (k, n, p), v in zip(inp["binomCases"], sm["binomialCDF"]):
        ref = float(stats.binom.cdf(k, n, p))
        check(f"binomialCDF({k}, {n}, {p})", abs(v - ref) < 1e-10, f"js={v}, py={ref}")
    for (k, lam), v in zip(inp["poisCases"], sm["poissonCDF"]):
        ref = float(stats.poisson.cdf(k, lam))
        check(f"poissonCDF({k}, {lam})", abs(v - ref) < 1e-10, f"js={v}, py={ref}")
    for z, v in zip(inp["gammaX"], sm["gamma"]):
        ref = float(sp_gamma(z))
        check(f"gamma({z})", rel_err(v, ref) < 1e-10, f"js={v}, py={ref}")
    for (p, df), v in zip(inp["tCases"], sm["tPPF"]):
        ref = float(stats.t.ppf(p, df))
        check(f"tPPF({p}, df={df})", rel_err(v, ref) < 1e-8, f"js={v}, py={ref}")

    # ── Group 2: Sample Planning & ISO 2859-1 ──
    print("\n[2] Sample Planning & ISO 2859-1 AQL")
    sp = js["samplePlanning"]
    for (c, r), n_js in zip(inp["srCases"], sp["successRun"]):
        n_py = math.ceil(math.log(1 - c) / math.log(r))
        check(f"SuccessRun(C={c}, R={r})", n_js == n_py, f"js={n_js}, py={n_py}")
    for (c, r, k), n_js in zip(inp["binPlanCases"], sp["binomial"]):
        n_py = k + 1
        while stats.binom.cdf(k, n_py, 1 - r) > 1 - c:
            n_py += 1
        check(f"Binomial(C={c}, R={r}, c={k})", n_js == n_py, f"js={n_js}, py={n_py}")
    for (p, b, k), res in zip(inp["ltpdCases"], sp["ltpd"]):
        n_py = k + 1
        while stats.binom.cdf(k, n_py, p / 100) > b / 100:
            n_py += 1
        check(f"LTPD(p={p}%, b={b}%, c={k})", res["n"] == n_py, f"js={res['n']}, py={n_py}")
    for (n, k, b), p_js in zip(inp["findLTPDCases"], sp["findLTPD"]):
        prob_at = float(stats.binom.cdf(k, n, p_js / 100))
        check(f"findLTPDForNC({n}, {k}, {b})", abs(prob_at - b) < 1e-8, f"cdf={prob_at}")
    for case, res in zip(inp["wbxCases"], sp["weibullBx"]):
        eta = case["targetBxLife"] / (-math.log(1 - case["bxPercent"] / 100)) ** (1 / case["beta"])
        p_t = 1 - math.exp(-(case["testTime"] / eta) ** case["beta"])
        if case["testType"] == "type2_chi2":
            expected = math.ceil(stats.chi2.ppf(case["confidence"], 2 * (case["allowedFailures"] + 1)) / (2 * (case["testTime"] / eta) ** case["beta"]))
        else:
            expected = case["allowedFailures"] + 1
            while stats.binom.cdf(case["allowedFailures"], expected, p_t) > 1 - case["confidence"]:
                expected += 1
        check(f"WeibullBx({case['testType']}, c={case['allowedFailures']})", res["n"] == expected, f"js={res['n']}, py={expected}")
    unit_scale = {"pct1kh": 1e-5, "pct1h": 1e-2, "FIT": 1e-9, "perHour": 1.0}
    for case, res in zip(inp["ltfrCases"], sp["ltfr"]):
        lam = case["targetFR"] * unit_scale[case["frUnit"]]
        expected = math.ceil(stats.chi2.ppf(case["confidence"], 2 * (case["allowedFailures"] + 1)) / (2 * lam) / case["testTime"])
        check(f"LTFR({case['frUnit']}, c={case['allowedFailures']})", res["n"] == expected, f"js={res['n']}, py={expected}")

    # AQL Code Letter K Normal verification
    k_expected = {
        0.1: (125, 0, 1), 0.15: (80, 0, 1), 0.25: (200, 1, 2), 0.4: (125, 1, 2),
        0.65: (125, 2, 3), 1.0: (125, 3, 4), 1.5: (125, 5, 6), 2.5: (125, 7, 8),
        4.0: (125, 10, 11), 6.5: (125, 14, 15), 10: (125, 21, 22), 15: (80, 21, 22),
    }
    k_map = {r["aql"]: (r["n"], r["ac"], r["re"]) for r in sp["aqlKNormal"]}
    for aql, exp in k_expected.items():
        check(f"ISO 2859-1 Normal K AQL={aql}", k_map[aql] == exp, f"js={k_map[aql]}, exp={exp}")
    kt_expected = {
        0.15: (125, 0, 1), 0.25: (315, 1, 2), 0.4: (200, 1, 2),
        0.65: (125, 1, 2), 2.5: (125, 5, 6), 10: (125, 18, 19), 15: (80, 18, 19),
    }
    kt_map = {r["aql"]: (r["n"], r["ac"], r["re"]) for r in sp["aqlKTight"]}
    for aql, exp in kt_expected.items():
        check(f"ISO 2859-1 Tightened K AQL={aql}", kt_map[aql] == exp, f"js={kt_map[aql]}, exp={exp}")
    st = sp["aqlSTight"]
    check("ISO 2859-1 Tightened S AQL=0.025 (n=3150, Ac=1, Re=2)", (st["n"], st["ac"], st["re"]) == (3150, 1, 2), f"js={st}")
    kr_iso_expected = {
        0.1: (50, 0, 1), 0.15: (32, 0, 1), 0.25: (125, 1, 2), 0.4: (80, 1, 2),
        0.65: (50, 1, 2), 1.0: (50, 2, 3), 1.5: (50, 3, 4), 2.5: (50, 4, 5),
        4.0: (50, 6, 7), 6.5: (50, 8, 9), 10: (50, 10, 11), 15: (32, 10, 11),
    }
    kr_iso_map = {r["aql"]: (r["n"], r["ac"], r["re"]) for r in sp["aqlKReducedISO"]}
    for aql, exp in kr_iso_expected.items():
        check(f"ISO 2859-1:1999 Reduced K AQL={aql}", kr_iso_map[aql] == exp, f"js={kr_iso_map[aql]}, exp={exp}")
    q_red = sp["aqlQReducedISO"]
    r_red = sp["aqlRReducedISO"]
    check("ISO 2859-1:1999 Reduced Q AQL=0.025 -> (200,0,1)", (q_red["n"], q_red["ac"], q_red["re"]) == (200, 0, 1), f"js={q_red}")
    check("ISO 2859-1:1999 Reduced R AQL=0.025 -> (200,0,1)", (r_red["n"], r_red["ac"], r_red["re"]) == (200, 0, 1), f"js={r_red}")
    kr = sp["aqlKReduced"]
    check("ISO 2859-1:1999 Reduced K AQL=2.5 (no gap, 4/5)", kr["n"] == 50 and kr["ac"] == 4 and kr["re"] == 5 and not kr["hasGap"], f"js={kr}")
    kr_z14 = sp["aqlKReducedZ14"]
    check("ANSI/ASQ Z1.4 Reduced K AQL=2.5 (gap rule, 3/6)", kr_z14["n"] == 50 and kr_z14["ac"] == 3 and kr_z14["re"] == 6 and kr_z14["hasGap"], f"js={kr_z14}")
    check(f"AQL exhaustive lookup ({sp['aqlTotal']} cells, 0 errors)", sp["aqlTotal"] == 1105 and len(sp["aqlErrors"]) == 0, f"total={sp['aqlTotal']}, errors={sp['aqlErrors'][:5]}")

    # ── Group 3: Acceleration ──
    print("\n[3] Acceleration Models & Reference Benchmarks")
    ac = js["acceleration"]
    py_arr = math.exp((0.7 / K_B) * (1 / (55 + 273.15) - 1 / (125 + 273.15)))
    py_peck = (85 / 60) ** 3.0 * math.exp((0.9 / K_B) * (1 / (30 + 273.15) - 1 / (85 + 273.15)))
    py_cm = (100 / 20) ** 1.9
    py_ipl = (5.0 / 3.3) ** 7.0
    py_eyr = ((125 + 273.15) / (55 + 273.15)) * math.exp((0.7 / K_B) * (1 / (55 + 273.15) - 1 / (125 + 273.15))) * math.exp(1.2 * (1.5 - 1.0))
    py_eyr0 = ((125 + 273.15) / (55 + 273.15)) * math.exp((0.7 / K_B) * (1 / (55 + 273.15) - 1 / (125 + 273.15))) * math.exp(1.2 * (1.5 - 0.0))
    py_nl = (1 / 24) ** 0.33 * (100 / 20) ** 1.9 * math.exp((0.123 / K_B) * (1 / (50 + 273.15) - 1 / (125 + 273.15)))
    py_ap = math.exp((0.7 / K_B) * (1 / (40 + 273.15) - 1 / (100 + 273.15))) * (10 / 5) ** 2.5

    check("calcArrhenius", rel_err(ac["arrhenius"], py_arr) < 1e-10, f"js={ac['arrhenius']}, py={py_arr}")
    check("calcPeck", rel_err(ac["peck"], py_peck) < 1e-10, f"js={ac['peck']}, py={py_peck}")
    check("calcCoffinManson", rel_err(ac["coffinManson"], py_cm) < 1e-10, f"js={ac['coffinManson']}, py={py_cm}")
    check("calcInversePower", rel_err(ac["inversePower"], py_ipl) < 1e-10, f"js={ac['inversePower']}, py={py_ipl}")
    check("calcEyring", rel_err(ac["eyring"], py_eyr) < 1e-10, f"js={ac['eyring']}, py={py_eyr}")
    check("calcEyring (sUse=0 bug fixed)", rel_err(ac["eyringZeroUse"], py_eyr0) < 1e-10, f"js={ac['eyringZeroUse']}, py={py_eyr0}")
    check("calcNorrisLandzberg", rel_err(ac["norrisLandzberg"], py_nl) < 1e-10, f"js={ac['norrisLandzberg']}, py={py_nl}")
    check("calcArrheniusPower", rel_err(ac["arrheniusPower"], py_ap) < 1e-10, f"js={ac['arrheniusPower']}, py={py_ap}")
    for m, rc in ac["refChecks"].items():
        check(f"verifyReference({m})", rc["verified"] is True, f"rc={rc}")
    check("Validation catches Ts<=Tu, V=0, RH>100, reversed CM/IPL/Eyring", all(ac["invalidCaught"].values()), f"{ac['invalidCaught']}")
    check("designTest(c=0 vs c=1 consistency)", ac["designTimeC1"]["requiredTestTime"] > 0 and ac["designSampleC1"]["requiredSampleSize"] >= 2)
    check("designTest(life roundtrip)", ac["designLifeC0"]["certifiedBxLife"] > 0)
    peck_curve = ac["peckSameTempCurve"]
    check("generateAFvsStress(peck same temperature anchor af=1.0)",
          len(peck_curve) > 0 and peck_curve[0]["stress"] == 60 and peck_curve[0]["af"] == 1.0 and
          all(math.isfinite(p["af"]) and p["af"] >= 1.0 for p in peck_curve),
          f"first={peck_curve[0] if peck_curve else None}, len={len(peck_curve)}")
    bom = ac["bomParse"]
    check("parseTabularText strips leading UTF-8 BOM on headerless CSV",
          bom["headers"] is None and len(bom["rows"]) == 2 and bom["rows"][0][0] == 100 and bom["rows"][1][0] == 200,
          f"bom={bom}")
    evn = ac["eventNormCheck"]
    check("parseTabularText & normalizeEventCode handle Failure and numeric 0/1",
          evn["failure"] == "F" and evn["zeroNum"] == "C" and evn["zeroStr"] == "C" and
          evn["oneNum"] == "F" and evn["oneStr"] == "F" and evn["censored"] == "C",
          f"evn={evn}")
    cpc = ac["commaParseCheck"]
    check("parseTabularText handles thousands commas and quoted CSV values",
          len(cpc["tsv"]["rows"]) == 2 and cpc["tsv"]["rows"][0][0] == 10000 and cpc["tsv"]["rows"][1][0] == 12000 and
          len(cpc["quotedCsv"]["rows"]) == 2 and cpc["quotedCsv"]["rows"][0][0] == 1000 and cpc["quotedCsv"]["rows"][1][0] == 2500,
          f"cpc={cpc}")

    # ── Group 4: Life Analysis vs reliability 0.9.0 ──
    print("\n[4] Life Analysis & Inference vs reliability 0.9.0")
    la = js["lifeAnalysis"]
    cens_f = [r["time"] for r in inp["censRows"] if r["event"] == "F"]
    cens_c = [r["time"] for r in inp["censRows"] if r["event"] == "C"]
    uncens_f = [r["time"] for r in inp["uncensRows"]]

    rw_u = RF.Fit_Weibull_2P(failures=uncens_f, show_probability_plot=False, print_results=False)
    check("Uncensored Weibull MLE vs reliability",
          rel_err(la["uncens"]["weibull"]["params"]["alpha"], rw_u.alpha) < 1e-4 and
          rel_err(la["uncens"]["weibull"]["params"]["beta"], rw_u.beta) < 1e-4,
          f"js={la['uncens']['weibull']['params']}, py=({rw_u.alpha}, {rw_u.beta})")

    rln_u = RF.Fit_Lognormal_2P(failures=uncens_f, show_probability_plot=False, print_results=False)
    check("Uncensored Lognormal MLE vs reliability",
          rel_err(la["uncens"]["lognormal"]["params"]["mu"], rln_u.mu) < 1e-4 and
          rel_err(la["uncens"]["lognormal"]["params"]["sigma"], rln_u.sigma) < 1e-4,
          f"js={la['uncens']['lognormal']['params']}, py=({rln_u.mu}, {rln_u.sigma})")

    rn_u = RF.Fit_Normal_2P(failures=uncens_f, show_probability_plot=False, print_results=False)
    check("Uncensored Normal MLE vs reliability",
          rel_err(la["uncens"]["normal"]["params"]["mu"], rn_u.mu) < 1e-4 and
          rel_err(la["uncens"]["normal"]["params"]["sigma"], rn_u.sigma) < 1e-4,
          f"js={la['uncens']['normal']['params']}, py=({rn_u.mu}, {rn_u.sigma})")

    re_u = RF.Fit_Exponential_1P(failures=uncens_f, show_probability_plot=False, print_results=False)
    check("Uncensored Exponential MLE vs reliability",
          rel_err(la["uncens"]["exponential"]["params"]["lambda"], re_u.Lambda) < 1e-4,
          f"js={la['uncens']['exponential']['params']}, py={re_u.Lambda}")

    rw_c = RF.Fit_Weibull_2P(failures=cens_f, right_censored=cens_c, show_probability_plot=False, print_results=False, CI=0.9)
    check("Right-censored Weibull MLE vs reliability",
          rel_err(la["cens"]["weibull"]["params"]["alpha"], rw_c.alpha) < 1e-4 and
          rel_err(la["cens"]["weibull"]["params"]["beta"], rw_c.beta) < 1e-4,
          f"js={la['cens']['weibull']['params']}, py=({rw_c.alpha}, {rw_c.beta})")

    rln_c = RF.Fit_Lognormal_2P(failures=cens_f, right_censored=cens_c, show_probability_plot=False, print_results=False)
    check("Right-censored Lognormal MLE vs reliability",
          rel_err(la["cens"]["lognormal"]["params"]["mu"], rln_c.mu) < 1e-4 and
          rel_err(la["cens"]["lognormal"]["params"]["sigma"], rln_c.sigma) < 1e-4,
          f"js={la['cens']['lognormal']['params']}, py=({rln_c.mu}, {rln_c.sigma})")

    rn_c = RF.Fit_Normal_2P(failures=cens_f, right_censored=cens_c, show_probability_plot=False, print_results=False)
    check("Right-censored Normal MLE vs reliability",
          rel_err(la["cens"]["normal"]["params"]["mu"], rn_c.mu) < 1e-4 and
          rel_err(la["cens"]["normal"]["params"]["sigma"], rn_c.sigma) < 1e-4,
          f"js={la['cens']['normal']['params']}, py=({rn_c.mu}, {rn_c.sigma})")

    re_c = RF.Fit_Exponential_1P(failures=cens_f, right_censored=cens_c, show_probability_plot=False, print_results=False)
    check("Right-censored Exponential MLE vs reliability",
          rel_err(la["cens"]["exponential"]["params"]["lambda"], re_c.Lambda) < 1e-4,
          f"js={la['cens']['exponential']['params']}, py={re_c.Lambda}")

    # Fisher CI exact analytic check for right-censored Weibull
    a_h, b_h = rw_c.alpha, rw_c.beta
    all_t = np.array(cens_f + cens_c, dtype=float)
    z_a = all_t / a_h
    zb = z_a ** b_h
    lnz = np.log(z_a)
    H_exact = np.array([
        [b_h ** 2 * np.sum(zb), -b_h * np.sum(zb * (1 + b_h * lnz)) + b_h * len(cens_f)],
        [-b_h * np.sum(zb * (1 + b_h * lnz)) + b_h * len(cens_f), b_h * np.sum(zb * lnz * (1 + b_h * lnz)) - b_h * np.sum(np.log(np.array(cens_f) / a_h))],
    ])
    cov_exact = np.linalg.inv(H_exact)
    z90 = stats.norm.ppf(0.95)
    exp_a_lo = a_h * math.exp(-z90 * math.sqrt(cov_exact[0, 0]))
    exp_b_hi = b_h * math.exp(z90 * math.sqrt(cov_exact[1, 1]))
    fci = la["cens"]["weibull"]["fisherCI"]
    check("Fisher CI (Weibull censored) vs exact analytic Hessian",
          rel_err(fci["alphaLower"], exp_a_lo) < 1e-3 and rel_err(fci["betaUpper"], exp_b_hi) < 1e-3,
          f"js=({fci['alphaLower']:.3f}, {fci['betaUpper']:.3f}), py=({exp_a_lo:.3f}, {exp_b_hi:.3f})")

    # Profile LR CI sanity & bracket check (weibull censored)
    plr = la["cens"]["weibull"]["profileLRCI"]
    check("Profile LR CI (Weibull censored) valid & brackets MLE",
          plr["alphaLower"] < a_h < plr["alphaUpper"] and plr["betaLower"] < b_h < plr["betaUpper"],
          f"plr={plr}")
    # Verify exact -2*(profLL(betaUpper) - llMax) == chi2(0.9, 1)
    def prof_ll_beta(beta_val):
        def nll_a(u):
            a = math.exp(u[0])
            ll = sum(math.log(beta_val) - u[0] + (beta_val - 1) * math.log(t / a) - (t / a) ** beta_val for t in cens_f)
            ll -= sum((t / a) ** beta_val for t in cens_c)
            return -ll
        return -minimize(nll_a, [math.log(a_h)], method="Nelder-Mead", options={"xatol": 1e-10, "fatol": 1e-10}).fun
    lrt_val = -2 * (prof_ll_beta(plr["betaUpper"]) - la["cens"]["weibull"]["ll"])
    chi2_1_90 = float(stats.chi2.ppf(0.9, 1))
    check("Profile LR CI satisfies exact LRT = χ²(1, 0.90)",
          abs(lrt_val - chi2_1_90) < 1e-3, f"LRT={lrt_val:.6f}, chi2={chi2_1_90:.6f}")

    # Contour plot for Weibull, Lognormal, AND Normal
    check("Contour Plot supported for Weibull, Lognormal, Normal",
          la["cens"]["weibull"]["hasContour"] and la["cens"]["lognormal"]["hasContour"] and la["cens"]["normal"]["hasContour"],
          f"W={la['cens']['weibull']['nContourPts']}, LN={la['cens']['lognormal']['nContourPts']}, N={la['cens']['normal']['nContourPts']}")

    # Interval-censored Weibull MLE vs scipy
    def nll_int(p):
        a, b = math.exp(p[0]), math.exp(p[1])
        ll = 0.0
        for row in inp["intervalRows"]:
            c = row["count"]
            if row["type"] == "left":
                ll += c * math.log(1 - math.exp(-(row["end"] / a) ** b))
            elif row["type"] == "interval":
                f1 = 1 - math.exp(-(row["start"] / a) ** b)
                f2 = 1 - math.exp(-(row["end"] / a) ** b)
                ll += c * math.log(f2 - f1)
            else:
                ll -= c * (row["start"] / a) ** b
        return -ll
    ri = minimize(nll_int, [math.log(600), math.log(1.5)], method="BFGS")
    check("Interval-censored Weibull MLE vs scipy",
          rel_err(la["interval"]["params"]["alpha"], math.exp(ri.x[0])) < 1e-4 and
          rel_err(la["interval"]["params"]["beta"], math.exp(ri.x[1])) < 1e-4,
          f"js={la['interval']['params']}, py=({math.exp(ri.x[0])}, {math.exp(ri.x[1])})")
    check("Interval customCalculate B10 CI matches analyze() identically",
          rel_err(la["interval"]["customB10"]["lower"], la["interval"]["b10"]["lower"]) < 1e-8 and
          rel_err(la["interval"]["customB10"]["upper"], la["interval"]["b10"]["upper"]) < 1e-8,
          f"custom={la['interval']['customB10']}, base={la['interval']['b10']}")

    # Kaplan-Meier tie handling check
    # At t=10: n=10, d=2, c=1 -> S=8/10=0.8; next n=7
    # At t=20: n=7, d=1 -> S=0.8*6/7=0.6857142857; next n=6
    # At t=30: c=2 -> next n=4
    # At t=40: n=4, d=3 -> S=0.6857142857*1/4=0.1714285714
    km_s = la["kmTie"]["survival"]
    km_exp = [0.8, 0.8 * 6 / 7, 0.8 * (6 / 7) * (1 / 4)]
    check("Kaplan-Meier exact tie handling",
          all(abs(a - b) < 1e-10 for a, b in zip(km_s, km_exp)), f"js={km_s}, py={km_exp}")

    # Median Ranks keeps ALL 12 points (never drops last failure!)
    check("Median Ranks keeps all 12 uncensored failures (no F=1 drop)",
          len(la["mrUncens"]["times"]) == 12 and la["mrUncens"]["fValues"][-1] < 1.0,
          f"len={len(la['mrUncens']['times'])}, lastF={la['mrUncens']['fValues'][-1]}")

    # Classical AD identity check on uncensored data
    u_sorted = sorted(uncens_f)
    n_u = len(u_sorted)
    a_u, b_u = la["uncens"]["weibull"]["params"]["alpha"], la["uncens"]["weibull"]["params"]["beta"]
    zs = [1 - math.exp(-(t / a_u) ** b_u) for t in u_sorted]
    ad_classic = -n_u - sum((2 * (i + 1) - 1) * (math.log(zs[i]) + math.log(1 - zs[n_u - 1 - i])) for i in range(n_u)) / n_u
    check("Modified AD equals classical AD on uncensored data",
          abs(la["adUncens"] - ad_classic) < 1e-6, f"js={la['adUncens']:.6f}, classic={ad_classic:.6f}")
    check("computeAICc returns Infinity when n <= k + 1 (no tiny-sample reversal)",
          la["aiccTinyIsInf"] and la["aiccValidCompare"])

    # Mixture recovery
    mp = la["mixture"]["params"]
    check("Weibull Mixture recovers bimodal components",
          0.2 < mp["p"] < 0.6 and mp["alpha1"] < 200 and mp["alpha2"] > 500,
          f"params={mp}")

    # ── Group 5: ALT Analysis vs reliability 0.9.0 ──
    print("\n[5] ALT Analysis (Standardized Hessian + Weibull/Lognormal/IPL/GLL)")
    alt = js["alt"]
    f_alt, s_alt = [], []
    for g in inp["altArrheniusGroups"]:
        tk = g["stressValues"][0] + 273.15
        for t in g["failures"]:
            f_alt.append(t)
            s_alt.append(tk)
    r_alt_w = RAF.Fit_Weibull_Exponential(failures=f_alt, failure_stress=s_alt, show_probability_plot=False, print_results=False)
    # Exact centered scipy MLE (note: reliability 0.9.0's uncentered ALT fitter achieves slightly lower LL; we assert JS matches exact global MLE AND beats/matches reliability's LL!)
    inv_t = np.array([1000.0 / tk for tk in s_alt])
    x_mean = float(np.mean(inv_t))
    x_std = float(np.std(inv_t))
    z_alt = (inv_t - x_mean) / x_std
    t_arr = np.array(f_alt)
    def nll_alt_c(q):
        b = math.exp(q[0])
        le = q[1] + q[2] * z_alt
        return -float(np.sum(q[0] - le + (b - 1) * (np.log(t_arr) - le) - (t_arr / np.exp(le)) ** b))
    rc = minimize(nll_alt_c, [math.log(2.0), float(np.mean(np.log(t_arr))), 0.0], method="BFGS", options={"gtol": 1e-10})
    beta_py = math.exp(rc.x[0])
    ea_py = rc.x[2] / x_std * 1000 * K_B
    ll_py = -float(rc.fun)
    check("ALT Arrhenius-Weibull vs exact scipy centered MLE (beta, Ea, LL)",
          rel_err(alt["arrheniusWeibull"]["beta"], beta_py) < 1e-4 and
          rel_err(alt["arrheniusWeibull"]["Ea"], ea_py) < 1e-4 and
          alt["arrheniusWeibull"]["ll"] >= r_alt_w.loglik - 1e-6,
          f"js=({alt['arrheniusWeibull']['beta']:.4f}, {alt['arrheniusWeibull']['Ea']:.4f}, ll={alt['arrheniusWeibull']['ll']:.4f}), py=({beta_py:.4f}, {ea_py:.4f}, ll={ll_py:.4f}), rel_ll={r_alt_w.loglik:.4f}")

    # Verify SE(Ea) matches Python centered Hessian within 1e-3
    eps = 1e-5
    Hc = np.zeros((3, 3))
    for i in range(3):
        for j in range(3):
            if i == j:
                xp = rc.x.copy(); xp[i] += eps; xm = rc.x.copy(); xm[i] -= eps
                Hc[i, i] = (nll_alt_c(xp) - 2 * nll_alt_c(rc.x) + nll_alt_c(xm)) / eps ** 2
            else:
                xpp = rc.x.copy(); xpp[i] += eps; xpp[j] += eps
                xpm = rc.x.copy(); xpm[i] += eps; xpm[j] -= eps
                xmp = rc.x.copy(); xmp[i] -= eps; xmp[j] += eps
                xmm = rc.x.copy(); xmm[i] -= eps; xmm[j] -= eps
                Hc[i, j] = (nll_alt_c(xpp) - nll_alt_c(xpm) - nll_alt_c(xmp) + nll_alt_c(xmm)) / (4 * eps ** 2)
    se_ea_py = math.sqrt(np.linalg.inv(Hc)[2, 2]) / x_std * 1000 * K_B
    check("ALT SE(Ea) matches centered Hessian (71% error bug eliminated!)",
          rel_err(alt["arrheniusWeibull"]["EaSE"], se_ea_py) < 1e-3,
          f"js={alt['arrheniusWeibull']['EaSE']:.6f}, py={se_ea_py:.6f}")

    r_alt_ln = RAF.Fit_Lognormal_Exponential(failures=f_alt, failure_stress=s_alt, show_probability_plot=False, print_results=False)
    def nll_alt_ln(q):
        s = math.exp(q[0])
        mu = q[1] + q[2] * z_alt
        zz = (np.log(t_arr) - mu) / s
        return -float(np.sum(-np.log(t_arr) - q[0] - 0.5 * (math.log(2 * math.pi) + zz ** 2)))
    rcln = minimize(nll_alt_ln, [math.log(0.6), float(np.mean(np.log(t_arr))), 0.0], method="BFGS", options={"gtol": 1e-10})
    sig_py = math.exp(rcln.x[0])
    ea_ln_py = rcln.x[2] / x_std * 1000 * K_B
    check("ALT Arrhenius-Lognormal vs exact scipy centered MLE (sigma, Ea, LL)",
          rel_err(alt["arrheniusLognormal"]["sigma"], sig_py) < 1e-4 and
          rel_err(alt["arrheniusLognormal"]["Ea"], ea_ln_py) < 1e-4 and
          alt["arrheniusLognormal"]["ll"] >= r_alt_ln.loglik - 1e-6,
          f"js=({alt['arrheniusLognormal']['sigma']:.4f}, {alt['arrheniusLognormal']['Ea']:.4f}), py=({sig_py:.4f}, {ea_ln_py:.4f}), rel=({r_alt_ln.sigma:.4f}, {r_alt_ln.a * K_B:.4f})")

    check("ALT IPL Voltage-only recovers exponent n ≈ 4.0",
          abs(alt["iplVoltageOnly"]["n"] - 4.0) < 0.8,
          f"n={alt['iplVoltageOnly']['n']:.4f}, CI={alt['iplVoltageOnly']['nCI']}")
    check("ALT GLL Temp+Voltage recovers Ea ≈ 0.65 & n ≈ 2.5",
          abs(alt["gllTempVolt"]["Ea"] - 0.65) < 0.15 and abs(alt["gllTempVolt"]["n"] - 2.5) < 0.8,
          f"Ea={alt['gllTempVolt']['Ea']:.4f}, n={alt['gllTempVolt']['n']:.4f}")
    check("ALT rejects zero-variance (single-level) stress factor", alt["altConstantCaught"] is True)

    # ── Group 6: Warranty (100,000-unit lossless interval MLE) ──
    print("\n[6] Warranty Analysis (100k Lossless Interval MLE, PI vs CI, Age-Adjusted Seasonality)")
    wr = js["warranty"]
    def nll_nevada(p):
        eta, beta = math.exp(p[0]), math.exp(p[1])
        ll = 0.0
        for i, s in enumerate(inp["warrantyBig"]["sales"]):
            row = inp["warrantyBig"]["matrix"][i]
            max_obs = 6 - i
            cf = 0
            for j in range(i + 1, 7):
                cnt = row[j]
                if cnt <= 0:
                    continue
                age = j - i
                f1 = 0.0 if age == 1 else (1 - math.exp(-((age - 1) / eta) ** beta))
                f2 = 1 - math.exp(-(age / eta) ** beta)
                ll += cnt * math.log(max(f2 - f1, 1e-300))
                cf += cnt
            surv = s - cf
            if max_obs > 0 and surv > 0:
                ll -= surv * (max_obs / eta) ** beta
        return -ll
    rw_big = minimize(nll_nevada, [math.log(400), math.log(1.4)], method="BFGS")
    eta_py, beta_py = math.exp(rw_big.x[0]), math.exp(rw_big.x[1])
    check("100k-unit Nevada Weibull MLE (no 83x downsampling distortion!)",
          rel_err(wr["bigWeibull"]["params"]["eta"], eta_py) < 1e-3 and
          rel_err(wr["bigWeibull"]["params"]["beta"], beta_py) < 1e-3,
          f"js={wr['bigWeibull']['params']}, py=({eta_py:.2f}, {beta_py:.4f})")
    check("Warranty forecast PI wider than CI & uses Fisher Cov",
          wr["bigForecast"]["usedFisherCov"] and
          (wr["bigForecast"]["pi"][1] - wr["bigForecast"]["pi"][0]) >= (wr["bigForecast"]["ci"][1] - wr["bigForecast"]["ci"][0]),
          f"CI={wr['bigForecast']['ci']}, PI={wr['bigForecast']['pi']}")
    check("Warranty Exponential forecast uses real Fisher Cov (no fake ±5%)",
          wr["bigExp"]["usedFisherCov"] and wr["bigExp"]["ci"][1] > wr["bigExp"]["ci"][0],
          f"used={wr['bigExp']['usedFisherCov']}, CI={wr['bigExp']['ci']}")

    si_adj = wr["seasonalityAdjusted"]["seasonalIndices"]
    si_raw = wr["seasonalityUnadjusted"]["seasonalIndices"]
    check("Age-adjusted seasonality stays ~1.0 on pure wear-out (β=2.5)",
          all(0.85 <= v <= 1.15 for v in si_adj),
          f"adjusted={si_adj}, unadjusted={si_raw}")

    # ── Group 7: Degradation & ADT ──
    print("\n[7] Degradation & ADT Analysis")
    dg = js["degradation"]
    # Lloyd-Lipow D(t) = 120 + b/t = 100 -> t = b / (-20) (all positive finite!)
    expected_lloyd = {"U1": 24.0, "U2": 26.0, "U3": 28.0, "U4": 22.0}
    for u in dg["lloydLifetimes"]:
        exp_t = expected_lloyd[u["id"]]
        check(f"Lloyd-Lipow increasing path {u['id']} lifetime (direction fix)",
              u["lifetime"] is not None and rel_err(u["lifetime"], exp_t) < 1e-4,
              f"js={u}")
    check("ADT Linear recovers Ea ≈ 0.60 eV & valid CI",
          rel_err(dg["adtLinear"]["Ea"], 0.6) < 1e-2 and dg["adtLinear"]["EaCI"][0] < 0.6 < dg["adtLinear"]["EaCI"][1],
          f"js={dg['adtLinear']}")
    check("ADT Exponential recovers Ea ≈ 0.60 eV & finite β (no variance collapse!)",
          rel_err(dg["adtExp"]["Ea"], 0.6) < 1e-2 and
          dg["adtExp"]["beta"] is not None and 1.0 < dg["adtExp"]["beta"] < 30.0,
          f"js={dg['adtExp']}")
    check("ADT Sqrt diffusion recovers Ea ≈ 0.60 eV & time AF matches tPseudo/tStress",
          rel_err(dg["adtSqrt"]["Ea"], 0.6) < 1e-2 and
          rel_err(dg["adtSqrt"]["sampleAF"], dg["adtSqrt"]["sampleRatio"]) < 1e-4,
          f"js={dg['adtSqrt']}")
    check("General degradation excludes log model when t=0 exists",
          dg["degZeroHasLog"] is False)
    zl = dg["degZeroLifetimes"]
    check("General degradation computes exact even median",
          abs(dg["degZeroMedian"] - 0.5 * (zl[1] + zl[2])) < 1e-6,
          f"median={dg['degZeroMedian']}, lifetimes={zl}")
    check("General degradation marks already-failed initial unit cleanly",
          dg["degZeroAlreadyFailedStatus"] == "already_failed",
          f"status={dg['degZeroAlreadyFailedStatus']}")
    check("Gompertz scale-invariant fit recovers R² > 0.99 on t=0..800",
          dg["degGompertzR2"] is not None and dg["degGompertzR2"] > 0.99,
          f"r2={dg['degGompertzR2']}")
    dal = dg["degAutoLinear"]
    check("General degradation auto uses single common linear model (no U4 Gompertz misclass)",
          dal["commonModel"] == "linear" and all(m == "linear" for m in dal["models"]) and dal["nLifetimes"] == 4,
          f"dal={dal}")
    acc_chk = dg["adtConfCheck"]
    check("ADT confidence level widens EaCI and conservativeB10 < B10",
          acc_chk["eaWidth99"] > acc_chk["eaWidth90"] and
          acc_chk["conservativeB10"] is not None and acc_chk["b10"] is not None and
          acc_chk["conservativeB10"] < acc_chk["b10"],
          f"acc_chk={acc_chk}")

    # ── Group 8: JMP Parity Suite ──
    print("\n[8] JMP Parity Suite (Dual Weibull, Profile LR B10/CDF, A/B Contours, JMP Nevada, Multinomial)")
    jp = js["jmpParity"]
    chi2_1_95 = float(stats.chi2.ppf(0.95, 1))

    # 8.1 Weibull Dual Location-Scale Parameterization check
    fci_j = jp["weibull"]["fisherCI"]
    check("JMP Weibull Extreme Value Location/Scale matches α, β exactly",
          abs(fci_j["evLocation"] - math.log(jp["weibull"]["params"]["alpha"])) < 1e-10 and
          abs(fci_j["evScale"] - 1.0 / jp["weibull"]["params"]["beta"]) < 1e-10 and
          abs(fci_j["evLocationLower"] - math.log(fci_j["alphaLower"])) < 1e-10 and
          abs(fci_j["evScaleUpper"] - 1.0 / fci_j["betaLower"]) < 1e-10)
    cw = jp["ciWidthCheck"]
    check("Life Analysis CI widths strictly increase with confidence (90% < 95% < 99%)",
          cw["w90"] < cw["w95"] < cw["w99"] and cw["lr90"] < cw["lr95"] < cw["lr99"],
          f"cw={cw}")
    check("Warranty preprocessNevada exposes empiricalCDF points",
          jp["jmp8EmpiricalLen"] >= 6,
          f"len={jp['jmp8EmpiricalLen']}")

    # 8.2 Exact Profile LR LRT check for Weibull B10 (95%)
    def prof_ll_w_b10(t10):
        logq = math.log(-math.log(0.9))
        u = math.log(t10)
        def nll_b(v):
            b = math.exp(v[0])
            la = u - logq / b
            a = math.exp(la)
            ll = sum(v[0] - la + (b - 1) * (math.log(t) - la) - (t / a) ** b for t in cens_f)
            ll -= sum((t / a) ** b for t in cens_c)
            return -ll
        return -minimize(nll_b, [math.log(jp["weibull"]["params"]["beta"])], method="Nelder-Mead", options={"xatol": 1e-10, "fatol": 1e-10}).fun

    lrt_w_lo = -2 * (prof_ll_w_b10(jp["weibull"]["b10"]["lower"]) - jp["weibull"]["ll"])
    lrt_w_hi = -2 * (prof_ll_w_b10(jp["weibull"]["b10"]["upper"]) - jp["weibull"]["ll"])
    check("JMP Profile LR Weibull B10 bounds satisfy exact LRT = χ²(1, 0.95)",
          abs(lrt_w_lo - chi2_1_95) < 2e-3 and abs(lrt_w_hi - chi2_1_95) < 2e-3,
          f"lrt_lo={lrt_w_lo:.5f}, lrt_hi={lrt_w_hi:.5f}, chi2={chi2_1_95:.5f}")

    # 8.3 Exact Profile LR LRT check for Weibull CDF F(400) (95%)
    def prof_ll_w_cdf(p_val, t0=400.0):
        w = math.log(-math.log(1 - p_val))
        lt0 = math.log(t0)
        def nll_b(v):
            b = math.exp(v[0])
            la = lt0 - w / b
            a = math.exp(la)
            ll = sum(v[0] - la + (b - 1) * (math.log(t) - la) - (t / a) ** b for t in cens_f)
            ll -= sum((t / a) ** b for t in cens_c)
            return -ll
        return -minimize(nll_b, [math.log(jp["weibull"]["params"]["beta"])], method="Nelder-Mead", options={"xatol": 1e-10, "fatol": 1e-10}).fun

    c_f400 = jp["weibull"]["custom"][1]
    lrt_f_lo = -2 * (prof_ll_w_cdf(c_f400["lower"]) - jp["weibull"]["ll"])
    lrt_f_hi = -2 * (prof_ll_w_cdf(c_f400["upper"]) - jp["weibull"]["ll"])
    check("JMP Profile LR Weibull F(400) bounds satisfy exact LRT = χ²(1, 0.95)",
          abs(lrt_f_lo - chi2_1_95) < 2e-3 and abs(lrt_f_hi - chi2_1_95) < 2e-3,
          f"lrt_lo={lrt_f_lo:.5f}, lrt_hi={lrt_f_hi:.5f}, chi2={chi2_1_95:.5f}")

    # 8.4 Exact Profile LR LRT check for Lognormal B10 (95%)
    def prof_ll_ln_b10(t10):
        zp = float(stats.norm.ppf(0.1))
        u = math.log(t10)
        def nll_s(v):
            s = math.exp(v[0])
            mu = u - s * zp
            ll = sum(-math.log(t) - v[0] - 0.5 * (math.log(2 * math.pi) + ((math.log(t) - mu) / s) ** 2) for t in cens_f)
            ll += sum(math.log(max(float(stats.norm.sf((math.log(t) - mu) / s)), 1e-300)) for t in cens_c)
            return -ll
        return -minimize(nll_s, [math.log(jp["lognormal"]["params"]["sigma"])], method="Nelder-Mead", options={"xatol": 1e-10, "fatol": 1e-10}).fun

    lrt_ln_lo = -2 * (prof_ll_ln_b10(jp["lognormal"]["b10"]["lower"]) - jp["lognormal"]["ll"])
    lrt_ln_hi = -2 * (prof_ll_ln_b10(jp["lognormal"]["b10"]["upper"]) - jp["lognormal"]["ll"])
    check("JMP Profile LR Lognormal B10 bounds satisfy exact LRT = χ²(1, 0.95)",
          abs(lrt_ln_lo - chi2_1_95) < 2e-3 and abs(lrt_ln_hi - chi2_1_95) < 2e-3,
          f"lrt_lo={lrt_ln_lo:.5f}, lrt_hi={lrt_ln_hi:.5f}, chi2={chi2_1_95:.5f}")

    # 8.5 customCalculate LR B10 == analyze() LR B10 & R(400) = 1 - F(400)
    check("customCalculate (likelihood) matches analyze() B10 & R=1-F",
          rel_err(jp["weibull"]["custom"][0]["lower"], jp["weibull"]["b10"]["lower"]) < 1e-8 and
          abs(jp["weibull"]["custom"][2]["lower"] - (1 - c_f400["upper"])) < 1e-8)

    # 8.6 A/B Contour Overlap test
    check("A/B Contour overlap distinguishes different vs similar designs",
          jp["abDiffOverlap"] is False and jp["abSameOverlap"] is True,
          f"diffOverlap={jp['abDiffOverlap']}, sameOverlap={jp['abSameOverlap']}")

    # 8.7 JMP Standard Nevada (ageMode='jmp_next_month') exact MLE vs scipy
    def nll_jmp_nev(p):
        eta, beta = math.exp(p[0]), math.exp(p[1])
        sales = inp["jmpNevada"]["sales"]
        mat = inp["jmpNevada"]["matrix"]
        ll = 0.0
        for i, s in enumerate(sales):
            max_obs = 6 - 1 - i
            cf = 0
            for j in range(i + 2, 7):
                cnt = mat[i][j] or 0
                if cnt <= 0:
                    continue
                age = j - (i + 1)
                f1 = 0.0 if age == 1 else (1 - math.exp(-((age - 1) / eta) ** beta))
                f2 = 1 - math.exp(-(age / eta) ** beta)
                ll += cnt * math.log(max(f2 - f1, 1e-300))
                cf += cnt
            surv = s - cf
            if max_obs > 0 and surv > 0:
                ll -= surv * (max_obs / eta) ** beta
        return -ll
    rj = minimize(nll_jmp_nev, [math.log(200), math.log(1.5)], method="BFGS")
    check("JMP Standard Nevada (next-month age=1) MLE vs scipy",
          rel_err(jp["jmpNevWeibull"]["params"]["eta"], math.exp(rj.x[0])) < 1e-3 and
          rel_err(jp["jmpNevWeibull"]["params"]["beta"], math.exp(rj.x[1])) < 1e-3,
          f"js={jp['jmpNevWeibull']['params']}, py=({math.exp(rj.x[0]):.2f}, {math.exp(rj.x[1]):.4f})")

    # 8.8 Deterministic Seed + PI >= Plug-in + Multinomial <= Poisson width at high p
    w_mult = jp["fcSeed1"]["plugin"][1] - jp["fcSeed1"]["plugin"][0]
    w_pois = jp["fcPois"]["plugin"][1] - jp["fcPois"]["plugin"][0]
    w_pi = jp["fcSeed1"]["pi"][1] - jp["fcSeed1"]["pi"][0]
    check("JMP Forecast Random Seed reproducibility",
          jp["fcSeed1"]["pi"] == jp["fcSeed2"]["pi"] and jp["fcSeed1"]["plugin"] == jp["fcSeed2"]["plugin"])
    check("JMP Prediction Interval >= Plug-in Interval",
          w_pi >= w_mult - 1, f"PI_width={w_pi:.1f}, Plugin_width={w_mult:.1f}")
    check("JMP Multinomial variance <= Poisson approx at high failure prob",
          w_mult < w_pois, f"Multinomial_width={w_mult:.1f}, Poisson_width={w_pois:.1f}")

    # 8.9 8-month JMP seasonality guard, sensitivity parity, integer Multinomial w/ seasonality & lastCalendarCol
    check("Warranty 8M JMP sample disables seasonality & stays 1.0",
          jp["jmp8Season"]["canApplySeasonality"] is False and all(v == 1.0 for v in jp["jmp8Season"]["seasonalIndices"]),
          f"season={jp['jmp8Season']}")
    check("Warranty sensitivity 24M matches main forecast (seasonality OFF)",
          abs(jp["jmp8FcOffTotal"] - jp["jmp8SensOff24"]) < 1e-6,
          f"fc={jp['jmp8FcOffTotal']}, sens={jp['jmp8SensOff24']}")
    check("Warranty sensitivity 24M matches main forecast (seasonality ON)",
          abs(jp["jmp8FcOnTotal"] - jp["jmp8SensOn24"]) < 1e-6,
          f"fc={jp['jmp8FcOnTotal']}, sens={jp['jmp8SensOn24']}")
    check("Warranty Multinomial PI/Plug-in bounds stay integer under seasonality",
          all(abs(v - round(v)) < 1e-9 for v in jp["jmp8FcOnPI"] + jp["jmp8FcOnPlugin"]),
          f"PI={jp['jmp8FcOnPI']}, Plugin={jp['jmp8FcOnPlugin']}")
    check("Warranty lastCalendarCol properly shifts calendar seasonality index",
          abs(jp["jmp8FcOnTotal"] - jp["jmp8FcOnWrongBaseTotal"]) > 1.0,
          f"col8={jp['jmp8FcOnTotal']}, col7={jp['jmp8FcOnWrongBaseTotal']}")
    check("Warranty strict next-month future production matches JMP (7068.8) & sensitivity 24M",
          abs(jp["jmp8FcStrictNextTotal"] - 7068.8) < 1.0 and
          abs(jp["jmp8FcStrictNextTotal"] - jp["jmp8SensStrictNext24"]) < 1e-6,
          f"strict={jp['jmp8FcStrictNextTotal']}, sens24={jp['jmp8SensStrictNext24']}")

    # ── Group 9: Phase 1 (v2.2) & Phase 2 (v2.3 + GLL 전면 통합) ──
    print("\n[9] Phase 1 (v2.2) & Phase 2 (v2.3 GLL ALT/ADT) Cross-Verification")
    p12 = js["phase12"]

    # 9.1 Competing Risks
    cr = p12["competingRisks"]
    check("Competing Risks per-mode Weibull MLE matches manual right-censored fit",
          rel_err(cr["solderAlpha"], cr["manualAlpha"]) < 1e-6 and rel_err(cr["solderBeta"], cr["manualBeta"]) < 1e-6,
          f"cr={cr}")
    check("Competing Risks satisfies R_sys(t) = ∏ R_k(t) identity",
          abs(cr["rSysMid"] - cr["prodRMid"]) < 1e-10,
          f"rSys={cr['rSysMid']}, prodR={cr['prodRMid']}")
    check("Competing Risks What-if mode removal strictly increases system B10",
          cr["b10MinusSolder"] > cr["b10All"],
          f"all={cr['b10All']:.2f}, minus={cr['b10MinusSolder']:.2f}")

    # 9.2 A/B LRT & B10 Ratio CI
    lrt = p12["abLrt"]
    exp_p_diff = float(stats.chi2.sf(lrt["manualDiffStat"], 2))
    check("A/B Comparison LRT stat & p-value match scipy.stats.chi2.sf exactly",
          lrt["diffLrt"] is not None and
          abs(lrt["diffLrt"]["stat"] - lrt["manualDiffStat"]) < 1e-6 and
          abs(lrt["diffLrt"]["pValue"] - exp_p_diff) < 1e-6 and
          lrt["diffLrt"]["significant"] is True and
          lrt["sameLrt"]["significant"] is False,
          f"lrt={lrt}, exp_p={exp_p_diff:.6g}")
    check("A/B Comparison B10 ratio CI brackets ratio & excludes 1 for different designs",
          lrt["diffRatioCI"] is not None and 1.0 < lrt["diffRatioCI"][0] < lrt["diffRatioCI"][1],
          f"ratioCI={lrt['diffRatioCI']}")

    # 9.3 Multi-Defect AQL
    ma = p12["multiAql"]
    check("Multi-defect AQL computes max(n) across Critical/Major/Minor",
          ma["code"] == "J" and ma["maxSampleSize"] == max(x["n"] for x in ma["plans"]) and len(ma["plans"]) == 3,
          f"multiAql={ma}")

    # 9.4 Accelerated FIT/PPM & Mission Profile AF
    fc_j = p12["fitCheck"]
    eq_h = 45 * 1000 * 77.6454
    exp_lam = float(stats.chi2.ppf(0.9, 2)) / (2.0 * eq_h)
    exp_fit = exp_lam * 1e9
    check("calcAcceleratedFIT matches JEDEC JESD85 scipy chi2 upper bound (< 1e-9)",
          rel_err(fc_j["fitUpper"], exp_fit) < 1e-9 and
          rel_err(fc_j["mtbfLower"], 1.0 / exp_lam) < 1e-9,
          f"js={fc_j['fitUpper']:.6f}, py={exp_fit:.6f}")
    mps = p12["mpSingle"]
    check("Mission Profile single temperature equals calcArrhenius exactly",
          rel_err(mps["af"], mps["expected"]) < 1e-9 and abs(mps["equivTemp"] - 55.0) < 1e-6,
          f"mpSingle={mps}")
    mp3 = p12["mp3"]
    kb_ev = 8.617333262145e-5
    def _arr(tu, ts=125.0, ea=0.7):
        return math.exp((ea / kb_ev) * (1.0 / (tu + 273.15) - 1.0 / (ts + 273.15)))
    exp_mp3 = 1.0 / (0.5 / _arr(25.0) + 0.3 / _arr(55.0) + 0.2 / _arr(75.0))
    check("Mission Profile 3-temp harmonic weighted AF matches analytic formula (< 1e-9)",
          rel_err(mp3["af"], exp_mp3) < 1e-9,
          f"js={mp3['af']:.6f}, py={exp_mp3:.6f}")

    # 9.5 Date parsing & Nevada builder + calendar shift
    dl = p12["dateLife"]
    nd = p12["nevDate"]
    check("convertDateRowsToLife computes exact elapsed calendar days",
          len(dl["rows"]) == 2 and dl["rows"][0]["time"] == 100 and dl["rows"][1]["time"] == 90 and dl["rows"][1]["event"] == "C",
          f"dateLife={dl}")
    check("buildNevadaFromDates aggregates shipments/returns & startYearMonth accurately",
          nd["startYearMonth"] == "2024-06" and nd["summary"]["totalSales"] == 4500 and nd["summary"]["totalReturns"] == 12,
          f"nevDate={nd['summary']}")
    ss = p12["seasonShift"]
    check("Warranty startYearMonth shifts peak seasonality calendar month correctly",
          ss["janMaxIdx"] == 11 and ss["junMaxIdx"] == 4,
          f"seasonShift={ss}")

    # 9.6 Interval-Censored GLL ALT vs SciPy MLE
    # (a) Arrhenius Weibull Interval
    def nll_iv_arr_w(theta):
        beta = math.exp(theta[0])
        a0, a1 = theta[1], theta[2]
        nll = 0.0
        specs_d = [
            (85.0, [(0, 1000, 1), (1000, 1500, 2), (1500, 2200, 2)], [2200, 2200]),
            (105.0, [(0, 300, 1), (300, 500, 3), (500, 700, 2)], [700]),
            (125.0, [(0, 120, 2), (120, 200, 3), (200, 300, 2)], []),
        ]
        for temp, ivs, cens in specs_d:
            ln_eta = a0 + a1 * (1000.0 / (temp + 273.15))
            eta = math.exp(ln_eta)
            for s, e, cnt in ivs:
                s1 = 1.0 if s == 0 else math.exp(-((s / eta) ** beta))
                s2 = math.exp(-((e / eta) ** beta))
                nll -= cnt * math.log(max(s1 - s2, 1e-300))
            for tc in cens:
                nll += (tc / eta) ** beta
        return nll

    r_arr = minimize(nll_iv_arr_w, [math.log(2.0), -15.0, 8.0], method="Nelder-Mead", options={"maxiter": 20000, "xatol": 1e-10, "fatol": 1e-10})
    py_arr_beta = math.exp(r_arr.x[0])
    py_arr_ea = r_arr.x[2] * 1000.0 * kb_ev
    py_arr_eta_use = math.exp(r_arr.x[1] + r_arr.x[2] * (1000.0 / (55.0 + 273.15)))
    py_arr_b10 = py_arr_eta_use * ((-math.log(0.9)) ** (1.0 / py_arr_beta))
    iv_aw = p12["ivAltArrW"]
    check("Interval-Censored GLL ALT (Arrhenius Weibull) matches SciPy (< 0.5%)",
          rel_err(iv_aw["beta"], py_arr_beta) < 5e-3 and
          rel_err(iv_aw["ea"], py_arr_ea) < 5e-3 and
          rel_err(iv_aw["b10"], py_arr_b10) < 5e-3,
          f"js={iv_aw}, py=(beta={py_arr_beta:.4f}, ea={py_arr_ea:.4f}, b10={py_arr_b10:.1f})")

    # (b) 2-stress GLL (Temp + Volt) Weibull Interval
    gll_data = [
        (85.0, 10.0, [(1000, 2000, 2), (2000, 3500, 2)], [3500]),
        (85.0, 15.0, [(400, 900, 2), (900, 1500, 2)], [1500]),
        (125.0, 10.0, [(150, 320, 3), (320, 500, 2)], []),
        (125.0, 15.0, [(0, 120, 2), (120, 220, 3)], []),
    ]
    def nll_iv_gll_w(theta):
        beta = math.exp(theta[0])
        a0, a1, a2 = theta[1], theta[2], theta[3]
        nll = 0.0
        for temp, volt, ivs, cens in gll_data:
            eta = math.exp(a0 + a1 * (1000.0 / (temp + 273.15)) + a2 * math.log(volt))
            for s, e, cnt in ivs:
                s1 = 1.0 if s == 0 else math.exp(-((s / eta) ** beta))
                s2 = math.exp(-((e / eta) ** beta))
                nll -= cnt * math.log(max(s1 - s2, 1e-300))
            for tc in cens:
                nll += (tc / eta) ** beta
        return nll

    r_gw = minimize(nll_iv_gll_w, [math.log(2.5), -8.0, 7.0, -2.0], method="Nelder-Mead", options={"maxiter": 30000, "xatol": 1e-10, "fatol": 1e-10})
    py_gw_beta = math.exp(r_gw.x[0])
    py_gw_ea = r_gw.x[2] * 1000.0 * kb_ev
    py_gw_n = -r_gw.x[3]
    iv_gw = p12["ivAltGllW"]
    check("Interval-Censored 2-Stress GLL ALT (Temp+Volt Weibull) matches SciPy (< 1%)",
          rel_err(iv_gw["beta"], py_gw_beta) < 1e-2 and
          rel_err(iv_gw["ea"], py_gw_ea) < 1e-2 and
          rel_err(iv_gw["n"], py_gw_n) < 1e-2,
          f"js={iv_gw}, py=(beta={py_gw_beta:.4f}, ea={py_gw_ea:.4f}, n={py_gw_n:.4f})")

    # (c) 2-stress GLL (Temp + Volt) Lognormal Interval
    def nll_iv_gll_ln(theta):
        sigma = math.exp(theta[0])
        a0, a1, a2 = theta[1], theta[2], theta[3]
        nll = 0.0
        for temp, volt, ivs, cens in gll_data:
            mu = a0 + a1 * (1000.0 / (temp + 273.15)) + a2 * math.log(volt)
            for s, e, cnt in ivs:
                f1 = 0.0 if s == 0 else float(stats.norm.cdf((math.log(s) - mu) / sigma))
                f2 = float(stats.norm.cdf((math.log(e) - mu) / sigma))
                nll -= cnt * math.log(max(f2 - f1, 1e-300))
            for tc in cens:
                nll -= math.log(max(float(stats.norm.sf((math.log(tc) - mu) / sigma)), 1e-300))
        return nll

    r_gl = minimize(nll_iv_gll_ln, [math.log(0.4), -8.0, 7.0, -2.0], method="Nelder-Mead", options={"maxiter": 30000, "xatol": 1e-10, "fatol": 1e-10})
    py_gl_sigma = math.exp(r_gl.x[0])
    py_gl_ea = r_gl.x[2] * 1000.0 * kb_ev
    py_gl_n = -r_gl.x[3]
    iv_gl = p12["ivAltGllLN"]
    check("Interval-Censored 2-Stress GLL ALT (Temp+Volt Lognormal) matches SciPy (< 1%)",
          rel_err(iv_gl["sigma"], py_gl_sigma) < 1e-2 and
          rel_err(iv_gl["ea"], py_gl_ea) < 1e-2 and
          rel_err(iv_gl["n"], py_gl_n) < 1e-2,
          f"js={iv_gl}, py=(sigma={py_gl_sigma:.4f}, ea={py_gl_ea:.4f}, n={py_gl_n:.4f})")

    # 9.7 Multi-Stress GLL ADT
    check("GLL ADT IPL recovers voltage exponent n ≈ 2.20",
          abs(p12["adtIplN"] - 2.2) < 0.05,
          f"est_n={p12['adtIplN']}")
    pk = p12["adtPeck"]
    check("GLL ADT Peck recovers Ea ≈ 0.70 & n ≈ 2.50 with reproducible Bootstrap CI",
          abs(pk["ea"] - 0.70) < 0.05 and abs(pk["n"] - 2.50) < 0.05 and
          pk["boot1"] == pk["boot2"] and
          pk["boot1"][0] is not None and 0 < pk["boot1"][0] < pk["boot1"][1],
          f"peck={pk}")
    ap = p12["adtArrPow"]
    check("GLL ADT Arrhenius×IPL recovers Ea ≈ 0.65 & n ≈ 2.00",
          abs(ap["ea"] - 0.65) < 0.05 and abs(ap["n"] - 2.00) < 0.05,
          f"arrPow={ap}")
    check("GLL ADT reciprocal (1/S) matches ALT positive sign convention (C ≈ 30.0)",
          abs(p12["adtRecipC"] - 30.0) < 0.5,
          f"est_C={p12['adtRecipC']}")
    check("GLL ADT rejects collinear stress design matrix",
          p12["adtCollinearRejected"] is True)

    # 9.8 Cross-industry real-world edge scenarios
    isc = p12["industryScenarios"]
    check("parseNumericCell parses comma-formatted numbers accurately",
          abs(isc["commaCell"] - 12345.5) < 1e-9)
    check("buildNevadaFromDates preserves YYYY.MM (2024.02/2024.10) & quoted commas without drop",
          isc["dotNevSales"] == 53000 and isc["dotNevReturns"] == 25 and isc["dotNevSkipped"] == 1,
          f"dotNev={isc}")
    check("normalizeNevadaPasteRows strips date label column & detects startYearMonth",
          isc["nevLabelNorm"]["strippedLabelCol"] is True and
          isc["nevLabelNorm"]["detectedStartYearMonth"] == "2024-01" and
          isc["nevLabelNorm"]["rows"][0][0] == 10000 and isc["nevLabelNorm"]["rows"][1][0] == 12000,
          f"norm={isc['nevLabelNorm']}")
    check("Small-sample 1F+20C Exp & 2F+50C Weibull produce valid Fisher/LR CI & A/B ratio CI",
          isc["exp1FCiValid"] is True and isc["weib2FCiValid"] is True and
          isc["abExpRatioCI"] is not None and 0 < isc["abExpRatioCI"][0] < isc["abExpRatioCI"][1],
          f"smallCI={isc}")
    check("100% tied failures ([100, F, 10]) avoids Normal spike & sets hasZeroVarianceFailures",
          isc["tieAutoDist"] == "exponential" and isc["tieAutoFlag"] is True,
          f"tie={isc['tieAutoDist']}/{isc['tieAutoFlag']}")
    check("3-factor GLL ALT (Temp+RH+Volt) recovers Ea ≈ 0.60, nRH ≈ 2.0, nV ≈ 1.5",
          abs(isc["gll3"]["ea"] - 0.60) < 0.02 and
          abs(isc["gll3"]["nRH"] - 2.0) < 0.05 and
          abs(isc["gll3"]["nV"] - 1.5) < 0.05,
          f"gll3={isc['gll3']}")
    check("Automotive Mission Profile (-40°C..105°C -> 125°C) returns finite valid AF & Teq",
          isc["autoMP"]["af"] > 10.0 and 25.0 < isc["autoMP"]["equivC"] < 105.0,
          f"autoMP={isc['autoMP']}")

    # ── Group 10: Phase 1 (v3.0) Burn-in Optimization vs SciPy ──
    print("\n[10] Phase 1 (v3.0) Burn-in Optimization Cross-Verification")
    bi = js["burnIn"]
    bi_inf = bi["infant"]
    alpha_i, beta_i = bi_inf["params"]["alpha"], bi_inf["params"]["beta"]
    def py_bi_cost_weib(tb):
        r0 = math.exp(-((tb / alpha_i) ** beta_i))
        r1 = math.exp(-(((tb + 2000.0) / alpha_i) ** beta_i))
        fw = 1.0 - r1 / r0
        ch = tb / 10.0
        return (50.0 * ch + 50000.0 * (1.0 - r0)) / r0 + 500000.0 * fw
    opt_i = minimize_scalar(py_bi_cost_weib, bounds=(1.0, bi_inf["tMax"]), method="bounded")
    check("Burn-in Weibull (beta<1, AF=10) matches scipy optimal t_b* & cost",
          bi_inf["eligible"] is True and bi_inf["economicallyBeneficial"] is True and
          rel_err(bi_inf["optimalT"], opt_i.x) < 1e-2 and
          rel_err(bi_inf["optimalCost"], opt_i.fun) < 1e-3 and
          rel_err(bi_inf["chamberT"], bi_inf["optimalT"] / 10.0) < 1e-9,
          f"js_t={bi_inf['optimalT']:.2f}, py_t={opt_i.x:.2f}, js_c={bi_inf['optimalCost']:.2f}, py_c={opt_i.fun:.2f}")
    check("Burn-in target PPM (200,000 ppm) matches conditional survival inverse",
          bi_inf["targetPpmStatus"] == "achievable" and bi_inf["targetPpmT"] is not None and
          abs((1.0 - math.exp(-(((bi_inf["targetPpmT"] + 2000.0) / alpha_i) ** beta_i)) /
               math.exp(-((bi_inf["targetPpmT"] / alpha_i) ** beta_i))) * 1e6 - 200000.0) < 10.0,
          f"target={bi_inf['targetPpmStatus']}, t={bi_inf['targetPpmT']}")

    bi_mix = bi["mixture"]
    mp = bi_mix["params"]
    def py_mix_sf(t):
        return mp["p"] * math.exp(-((t / mp["alpha1"]) ** mp["beta1"])) + (1 - mp["p"]) * math.exp(-((t / mp["alpha2"]) ** mp["beta2"]))
    def py_bi_cost_mix(tb):
        r0 = py_mix_sf(tb)
        r1 = py_mix_sf(tb + 300.0)
        fw = 1.0 - r1 / r0
        return (100.0 * tb + 50000.0 * (1.0 - r0)) / r0 + 500000.0 * fw
    opt_m = minimize_scalar(py_bi_cost_mix, bounds=(1.0, bi_mix["tMax"]), method="bounded")
    check("Burn-in Weibull Mixture matches scipy optimal t_b* & cuts PPM sharply",
          bi_mix["eligible"] is True and bi_mix["economicallyBeneficial"] is True and
          rel_err(bi_mix["optimalT"], opt_m.x) < 1e-2 and
          rel_err(bi_mix["optimalCost"], opt_m.fun) < 1e-3 and
          bi_mix["optimalPpm"] < bi_mix["baselinePpm"] * 0.3,
          f"js_t={bi_mix['optimalT']:.2f}, py_t={opt_m.x:.2f}, ppm={bi_mix['baselinePpm']:.0f}->{bi_mix['optimalPpm']:.0f}")

    check("Burn-in guardrail blocks Weibull wearout (beta>=1) and Exponential",
          bi["wearout"]["eligible"] is False and bi["exponential"]["eligible"] is False)

    # ── Group 11: Phase 2 (v3.0) Destructive Degradation vs SciPy ──
    print("\n[11] Phase 2 (v3.0) Destructive Degradation Cross-Verification")
    dd = js["destructive"]

    # 11.1 Single condition linear MLE vs OLS/MLE
    ds = dd["single"]
    ts = np.array([d["time"] for d in ds["data"]], dtype=float)
    ys = np.array([d["value"] for d in ds["data"]], dtype=float)
    slope_py, intercept_py = np.polyfit(ts, ys, 1)
    sig_py = float(np.sqrt(np.mean((ys - (intercept_py + slope_py * ts)) ** 2)))
    ll_py = float(np.sum(stats.norm.logpdf(ys, loc=intercept_py + slope_py * ts, scale=sig_py)))
    b10_py = (60.0 - intercept_py - stats.norm.ppf(0.10) * sig_py) / slope_py
    f1000_py = float(stats.norm.cdf((60.0 - (intercept_py + slope_py * 1000.0)) / sig_py))
    check("Destructive single-condition MLE matches numpy/scipy OLS+MLE",
          rel_err(ds["beta0"], intercept_py) < 1e-4 and
          rel_err(ds["beta1"], slope_py) < 1e-4 and
          rel_err(ds["sigma"], sig_py) < 1e-3 and
          rel_err(ds["ll"], ll_py) < 1e-4 and
          rel_err(ds["b10"]["estimate"], b10_py) < 1e-3 and
          abs(ds["cdf1000"] - f1000_py) < 1e-4,
          f"js=({ds['beta0']:.3f},{ds['beta1']:.5f},{ds['sigma']:.3f},{ds['b10']['estimate']:.1f}), py=({intercept_py:.3f},{slope_py:.5f},{sig_py:.3f},{b10_py:.1f})")

    # 11.2 Arrhenius destructive MLE vs scipy.optimize.minimize
    da = dd["arrhenius"]
    t_a = np.array([d["time"] for d in da["data"]], dtype=float)
    y_a = np.array([d["value"] for d in da["data"]], dtype=float)
    x_a = np.array([1000.0 / (d["stresses"][0] + 273.15) for d in da["data"]], dtype=float)
    xm_a = float(np.mean(x_a))
    def nll_dd_arr(p):
        b0, b1, lnsig, gam = p
        mu = b0 - math.exp(b1) * t_a * np.exp(gam * (x_a - xm_a))
        sig = math.exp(lnsig)
        return -float(np.sum(stats.norm.logpdf(y_a, loc=mu, scale=sig)))
    res_da = minimize(nll_dd_arr, [120.0, math.log(0.03), math.log(1.5), -6.9], method="BFGS")
    py_ea = -res_da.x[3] * 1000.0 * K_B
    py_sig = math.exp(res_da.x[2])
    py_ll = -res_da.fun
    check("Destructive Arrhenius MLE matches scipy (Ea ≈ 0.60, σ, LL)",
          rel_err(da["ea"], py_ea) < 1e-2 and
          rel_err(da["sigma"], py_sig) < 1e-2 and
          rel_err(da["ll"], py_ll) < 1e-3 and
          da["eaCI"][0] is not None and da["eaCI"][0] < da["ea"] < da["eaCI"][1],
          f"js=(Ea={da['ea']:.4f}, sig={da['sigma']:.3f}, ll={da['ll']:.2f}), py=(Ea={py_ea:.4f}, sig={py_sig:.3f}, ll={py_ll:.2f})")

    # 11.3 Peck destructive MLE (2-factor) vs scipy
    dp = dd["peck"]
    t_p = np.array([d["time"] for d in dp["data"]], dtype=float)
    y_p = np.array([d["value"] for d in dp["data"]], dtype=float)
    x1_p = np.array([1000.0 / (d["stresses"][0] + 273.15) for d in dp["data"]], dtype=float)
    x2_p = np.array([math.log(d["stresses"][1]) for d in dp["data"]], dtype=float)
    xm1_p, xm2_p = float(np.mean(x1_p)), float(np.mean(x2_p))
    def nll_dd_peck(p):
        b0, b1, lnsig, g1, g2 = p
        mu = b0 - math.exp(b1) * t_p * np.exp(g1 * (x1_p - xm1_p) + g2 * (x2_p - xm2_p))
        sig = math.exp(lnsig)
        return -float(np.sum(stats.norm.logpdf(y_p, loc=mu, scale=sig)))
    res_dp = minimize(nll_dd_peck, [100.0, math.log(0.03), math.log(1.0), -8.0, 2.5], method="BFGS")
    py_pk_ea = -res_dp.x[3] * 1000.0 * K_B
    py_pk_n = res_dp.x[4]
    check("Destructive Peck 2-factor MLE matches scipy (Ea ≈ 0.70, n ≈ 2.50)",
          rel_err(dp["ea"], py_pk_ea) < 1e-2 and
          rel_err(dp["n"], py_pk_n) < 1e-2 and
          rel_err(dp["ll"], -res_dp.fun) < 1e-3,
          f"js=(Ea={dp['ea']:.4f}, n={dp['n']:.4f}), py=(Ea={py_pk_ea:.4f}, n={py_pk_n:.4f})")

    # 11.4 Arrhenius sqrt (Fick) time-equivalent Ea recovery
    dq = dd["arrSqrt"]
    check("Destructive Arrhenius sqrt recovers time-equivalent Ea ≈ 0.60 (2× factor)",
          abs(dq["ea"] - 0.60) < 0.03 and dq["r2"] > 0.98 and dq["b10"]["estimate"] > 0,
          f"arrSqrt={dq}")

    # ── Group 12: Phase 3 (v3.0) System RBD & Allocation vs SciPy ──
    print("\n[12] Phase 3 (v3.0) System RBD & Goal Allocation Cross-Verification")
    rb = js["systemRbd"]
    tM = rb["missionTime"]
    def py_rbd_r(t):
        if t <= 0:
            return 1.0
        r_mcu = math.exp(-((t / 90000.0) ** 1.8))
        r_cap_u = math.exp(-((t / 42000.0) ** 2.2))
        r_cap = 1.0 - (1.0 - r_cap_u) ** 2
        r_fan_u = math.exp(-((t / 36000.0) ** 2.5))
        r_fan = 3.0 * (r_fan_u ** 2) * (1.0 - r_fan_u) + (r_fan_u ** 3)
        r_psu_u = math.exp(-t / 50000.0)
        r_psu = 1.0 - (1.0 - r_psu_u) ** 2
        r_seal = float(stats.norm.sf((math.log(t) - 10.8) / 0.5))
        return r_mcu * r_cap * r_fan * r_psu * r_seal

    py_rsys = py_rbd_r(tM)
    py_mttf, _ = quad(py_rbd_r, 0.0, 1e7, limit=200)
    r_at_b10 = py_rbd_r(rb["b10"])
    check("System RBD R_sys(t_M), B10, and MTTF match scipy.integrate.quad",
          abs(rb["rSysMission"] - py_rsys) < 1e-10 and
          abs(r_at_b10 - 0.90) < 1e-6 and
          rel_err(rb["mttf"], py_mttf) < 1e-3,
          f"rSys=({rb['rSysMission']:.6f},{py_rsys:.6f}), r@B10={r_at_b10:.6f}, mttf=({rb['mttf']:.1f},{py_mttf:.1f})")

    # Check 2-of-3 Fan Birnbaum unit derivative = 6 * r * (1 - r)
    fan_s = next(s for s in rb["arincStages"] if s["name"] == "Fan")
    py_fan_deriv = 6.0 * fan_s["rUnit"] * (1.0 - fan_s["rUnit"])
    py_fan_ib_unit = fan_s["ibStage"] * py_fan_deriv
    target_prod = 1.0
    for s in rb["arincStages"]:
        target_prod *= s["targetStageR"]
    check("System RBD Birnbaum 2-of-3 derivative & allocation product identity",
          abs(fan_s["ibUnit"] - py_fan_ib_unit) < 1e-9 and
          abs(target_prod - rb["targetSysR"]) < 1e-9 and
          abs(rb["weightedTargetProd"] - rb["targetSysR"]) < 1e-9,
          f"fanIb=({fan_s['ibUnit']:.6f},{py_fan_ib_unit:.6f}), prod={target_prod:.9f}")

    # Check target unit B10 back-check for MCU (Weibull)
    mcu_s = next(s for s in rb["arincStages"] if s["name"] == "MCU")
    py_mcu_eta = tM / ((-math.log(mcu_s["targetUnitR"])) ** (1.0 / 1.8))
    py_mcu_b10 = py_mcu_eta * ((-math.log(0.9)) ** (1.0 / 1.8))
    check("System RBD ARINC target unit B10 back-solves exactly for Weibull",
          rel_err(mcu_s["targetUnitB10"], py_mcu_b10) < 1e-6,
          f"js={mcu_s['targetUnitB10']:.2f}, py={py_mcu_b10:.2f}")

    # Check RBD equivalent FIT and AFR
    py_hz = -math.log(rb["rSysMission"]) / tM
    py_fit = py_hz * 1e9
    py_afr = (1.0 - math.exp(-py_hz * 8760.0)) * 100.0
    check("System RBD equivalent FIT and AFR match analytical definition",
          rel_err(rb["equivFitMission"], py_fit) < 1e-8 and rel_err(rb["afrMission"], py_afr) < 1e-8,
          f"fit=({rb['equivFitMission']:.3f},{py_fit:.3f}), afr=({rb['afrMission']:.5f},{py_afr:.5f})")

    # 12b. Destructive Degradation Lognormal MLE (with exact Jacobian) vs SciPy
    dl = js["destructiveLognormal"]
    KB = 8.617333262145e-5
    ln_y = np.array([math.log(d["value"]) for d in dl["data"]], dtype=float)
    t_arr = np.array([d["time"] for d in dl["data"]], dtype=float)
    x_arr = np.array([1000.0 / (d["stresses"][0] + 273.15) for d in dl["data"]], dtype=float)
    x_use = 1000.0 / (dl["useTemp"] + 273.15)
    xm, xs = x_arr.mean(), x_arr.std()
    zm = (x_arr - xm) / xs
    sum_ln_y = float(np.sum(ln_y))
    n_dl = len(ln_y)
    def nll_dd_ln(th):
        b0, b1, ls, c1 = th
        s = math.exp(ls)
        mu = b0 + b1 * t_arr * np.exp(c1 * zm)
        return 0.5 * n_dl * math.log(2 * math.pi) + n_dl * ls + np.sum((ln_y - mu) ** 2) / (2 * s * s)
    res_dl = minimize(nll_dd_ln, [4.8, -5e-4, math.log(0.03), -6.0 * xs], method="BFGS")
    b0_py, b1_py, ls_py, c1_py = res_dl.x
    sig_py = math.exp(ls_py)
    gamma_py = c1_py / xs
    ea_py = -1000.0 * KB * gamma_py
    b1u_py = b1_py * math.exp(c1_py * ((x_use - xm) / xs))
    ll_py = -float(res_dl.fun) - sum_ln_y
    b10_py = (math.log(dl["threshold"]) - b0_py - stats.norm.ppf(0.1) * sig_py) / b1u_py
    b50_py = (math.log(dl["threshold"]) - b0_py) / b1u_py
    check("Destructive Degradation Lognormal MLE (β0, β1, σ, Ea, ll Jacobian, B10, B50) vs SciPy",
          rel_err(dl["beta0"], b0_py) < 1e-4 and
          rel_err(dl["beta1Use"], b1u_py) < 5e-3 and
          rel_err(dl["sigma"], sig_py) < 5e-3 and
          rel_err(dl["Ea"], ea_py) < 5e-3 and
          abs(dl["ll"] - ll_py) < 1e-2 and
          rel_err(dl["b10"], b10_py) < 5e-3 and
          rel_err(dl["b50"], b50_py) < 5e-3 and
          abs(dl["fAtB10"] - 0.10) < 1e-4,
          f"Ea=({dl['Ea']:.5f},{ea_py:.5f}), ll=({dl['ll']:.3f},{ll_py:.3f}), B10=({dl['b10']:.1f},{b10_py:.1f}), sig=({dl['sigma']:.5f},{sig_py:.5f})")

    # ── Group 13: Phase 4 (v3.0) Crow-AMSAA / Duane Reliability Growth vs SciPy ──
    print("\n[13] Phase 4 (v3.0) Reliability Growth (Crow-AMSAA) Cross-Verification")
    rg = js["growth"]

    # 13.1 Time-terminated MLE, unbiased beta, chi2 CI, Laplace, CvM, T_goal
    rt = rg["time"]
    N_t, T_t = len(rt["times"]), rt["totalTime"]
    b_t = N_t / sum(math.log(T_t / x) for x in rt["times"])
    bu_t = ((N_t - 1) / N_t) * b_t
    lam_t = N_t / (T_t ** b_t)
    mtbf_t = T_t / (N_t * b_t)
    ci_lo_t = (stats.chi2.ppf(0.05, 2 * N_t) / (2 * N_t)) * b_t
    ci_hi_t = (stats.chi2.ppf(0.95, 2 * N_t) / (2 * N_t)) * b_t
    lap_t = (sum(rt["times"]) / N_t - T_t / 2.0) / (T_t * math.sqrt(1.0 / (12.0 * N_t)))
    cvm_t = 1.0 / (12.0 * N_t) + sum(((x / T_t) ** bu_t - (2 * (i + 1) - 1) / (2.0 * N_t)) ** 2 for i, x in enumerate(rt["times"]))
    tgoal_t = T_t * ((2000.0 / mtbf_t) ** (1.0 / (1.0 - b_t)))
    check("Crow-AMSAA time-terminated matches IEC 61164 / SciPy exactly",
          rel_err(rt["betaMLE"], b_t) < 1e-8 and
          rel_err(rt["betaUnbiased"], bu_t) < 1e-8 and
          rel_err(rt["lambdaMLE"], lam_t) < 1e-8 and
          rel_err(rt["achievedMTBF"], mtbf_t) < 1e-8 and
          rel_err(rt["betaCI"][0], ci_lo_t) < 1e-6 and
          rel_err(rt["betaCI"][1], ci_hi_t) < 1e-6 and
          abs(rt["laplaceU"] - lap_t) < 1e-8 and
          abs(rt["cvmStat"] - cvm_t) < 1e-8 and
          rel_err(rt["projection"]["tGoal"], tgoal_t) < 1e-6,
          f"js_b={rt['betaMLE']:.5f}, py_b={b_t:.5f}, cvm=({rt['cvmStat']:.5f},{cvm_t:.5f})")

    # 13.2 Failure-terminated MLE, unbiased beta (N-2)/N, chi2 df=2(N-1)
    rf = rg["fail"]
    N_f, T_f = len(rf["times"]), rf["times"][-1]
    M_f = N_f - 1
    b_f = N_f / sum(math.log(T_f / x) for x in rf["times"][:-1])
    bu_f = ((N_f - 2) / N_f) * b_f
    ci_lo_f = (stats.chi2.ppf(0.05, 2 * M_f) / (2 * N_f)) * b_f
    ci_hi_f = (stats.chi2.ppf(0.95, 2 * M_f) / (2 * N_f)) * b_f
    cvm_f = 1.0 / (12.0 * M_f) + sum(((x / T_f) ** bu_f - (2 * (i + 1) - 1) / (2.0 * M_f)) ** 2 for i, x in enumerate(rf["times"][:-1]))
    check("Crow-AMSAA failure-terminated matches MIL-HDBK-189C / SciPy exactly",
          rel_err(rf["betaMLE"], b_f) < 1e-8 and
          rel_err(rf["betaUnbiased"], bu_f) < 1e-8 and
          rel_err(rf["betaCI"][0], ci_lo_f) < 1e-6 and
          rel_err(rf["betaCI"][1], ci_hi_f) < 1e-6 and
          abs(rf["cvmStat"] - cvm_f) < 1e-8,
          f"js_b={rf['betaMLE']:.5f}, py_b={b_f:.5f}, cvm=({rf['cvmStat']:.5f},{cvm_f:.5f})")

    # 13.3 Stagnant HPP blocks T_goal projection
    check("Crow-AMSAA stagnant (β≈1) sets no_growth guardrail",
          rg["stagnant"]["projStatus"] == "no_growth" and rg["stagnant"]["growthStatus"] != "growing")

    # 13.4 RBD CCF β-factor analytical & numerical derivative check
    cc = js["rbdCCF"]
    def py_ccf_stage(cfg, r, n, k, b):
        ri = r ** (1.0 - b)
        rc = r ** b
        if cfg == "parallel":
            return rc * (1.0 - (1.0 - ri) ** n)
        return rc * sum(math.comb(n, j) * (ri ** j) * ((1.0 - ri) ** (n - j)) for j in range(k, n + 1))
    eps = 1e-6
    py_p_r = py_ccf_stage("parallel", 0.90, 2, 1, 0.10)
    py_p_d = (py_ccf_stage("parallel", 0.90 + eps, 2, 1, 0.10) - py_ccf_stage("parallel", 0.90 - eps, 2, 1, 0.10)) / (2 * eps)
    py_k_r = py_ccf_stage("k_of_n", 0.85, 3, 2, 0.15)
    py_k_d = (py_ccf_stage("k_of_n", 0.85 + eps, 3, 2, 0.15) - py_ccf_stage("k_of_n", 0.85 - eps, 3, 2, 0.15)) / (2 * eps)
    check("System RBD CCF β-factor reliability, derivative & inverse match IEC 61508-6",
          abs(cc["ccfR"] - py_p_r) < 1e-10 and
          abs(cc["ccfDeriv"] - py_p_d) < 1e-6 and
          abs(cc["ccfInv"] - 0.90) < 1e-8 and
          abs(cc["ccfKofN"] - py_k_r) < 1e-10 and
          abs(cc["ccfKofNDeriv"] - py_k_d) < 1e-6,
          f"pR=({cc['ccfR']:.6f},{py_p_r:.6f}), pD=({cc['ccfDeriv']:.6f},{py_p_d:.6f}), kD=({cc['ccfKofNDeriv']:.6f},{py_k_d:.6f})")

    # 13.5 Grouped Crow-AMSAA MLE & Pearson χ² vs SciPy direct optimization
    gg = js["growthGrouped"]
    ivs = gg["intervals"]
    T_g = ivs[-1]["end"]
    N_g = sum(x["failures"] for x in ivs)
    def nll_grouped(log_b):
        b = math.exp(log_b[0])
        lam = N_g / (T_g ** b)
        ll = 0.0
        for x in ivs:
            en = lam * (x["end"] ** b - (0.0 if x["start"] <= 0 else x["start"] ** b))
            if x["failures"] > 0:
                ll += x["failures"] * math.log(max(en, 1e-300))
            ll -= en
        return -ll
    res_g = minimize(nll_grouped, [math.log(0.7)], method="Nelder-Mead", options={"xatol": 1e-11, "fatol": 1e-11})
    b_g = math.exp(res_g.x[0])
    lam_g = N_g / (T_g ** b_g)
    mtbf_g = T_g / (N_g * b_g)
    chi2_g = sum(((x["failures"] - lam_g * (x["end"] ** b_g - (0.0 if x["start"] <= 0 else x["start"] ** b_g))) ** 2) /
                 (lam_g * (x["end"] ** b_g - (0.0 if x["start"] <= 0 else x["start"] ** b_g))) for x in ivs)
    df_g = len(ivs) - 2
    p_g = 1.0 - float(stats.chi2.cdf(chi2_g, df_g))
    check("Grouped Crow-AMSAA MLE & Pearson χ² match IEC 61164 §6.3 / SciPy",
          rel_err(gg["betaMLE"], b_g) < 1e-6 and
          rel_err(gg["lambdaMLE"], lam_g) < 1e-5 and
          rel_err(gg["achievedMTBF"], mtbf_g) < 1e-6 and
          abs(gg["chi2Stat"] - chi2_g) < 1e-5 and
          gg["chi2Df"] == df_g and
          abs(gg["chi2PVal"] - p_g) < 1e-5,
          f"beta=({gg['betaMLE']:.6f},{b_g:.6f}), chi2=({gg['chi2Stat']:.4f},{chi2_g:.4f})")

    # ── Group 14: Phase 2 (v3.1.0) Statistical Significance Cross-Verification ──
    print("\n[14] Phase 2 (v3.1.0) Statistical Significance Cross-Verification")
    p2 = js["phase2Sig"]
    _, py_fish_small = stats.fisher_exact([[6, 24], [1, 29]], alternative="two-sided")
    ps = p2["propSmall"]
    check("Fisher's Exact (small sample 6/30 vs 1/30) matches SciPy (< 1e-8) & selects fisher_exact",
          abs(ps["pFisher"] - py_fish_small) < 1e-8 and ps["methodUsed"] == "fisher_exact",
          f"js={ps['pFisher']:.10f}, py={py_fish_small:.10f}, method={ps['methodUsed']}")

    _, py_fish_large = stats.fisher_exact([[45, 455], [20, 480]], alternative="two-sided")
    pl = p2["propLarge"]
    check("Fisher's Exact (large sample 45/500 vs 20/500) matches SciPy (< 1e-8) & selects fisher_exact",
          abs(pl["pFisher"] - py_fish_large) < 1e-8 and pl["methodUsed"] == "fisher_exact",
          f"js={pl['pFisher']:.10f}, py={py_fish_large:.10f}, method={pl['methodUsed']}")

    pr = p2["pois"]
    pi0 = 60000.0 / 110000.0
    p_lo = float(stats.binom.cdf(6, 20, pi0))
    p_hi = float(stats.binom.sf(5, 20, pi0))
    py_pois_exact = min(1.0, 2.0 * min(p_lo, p_hi))
    py_pi_lo = float(stats.beta.ppf(0.025, 6, 15))
    py_pi_hi = float(stats.beta.ppf(0.975, 7, 14))
    py_rr_lo = (50000.0 / 60000.0) * (py_pi_lo / (1.0 - py_pi_lo))
    py_rr_hi = (50000.0 / 60000.0) * (py_pi_hi / (1.0 - py_pi_hi))
    check("Poisson Rate exact conditional test & Clopper-Pearson CI (14/50k vs 6/60k) match SciPy (< 1e-6)",
          abs(pr["pExact"] - py_pois_exact) < 1e-6 and
          abs(pr["rateRatioCI"][0] - py_rr_lo) < 1e-6 and
          abs(pr["rateRatioCI"][1] - py_rr_hi) < 1e-6 and
          pr["rateRatioCI"][0] < pr["rateRatio"] < pr["rateRatioCI"][1],
          f"js={pr['pExact']:.8f}, py={py_pois_exact:.8f}, jsCI={pr['rateRatioCI']}, pyCI=[{py_rr_lo:.6f}, {py_rr_hi:.6f}]")

    adc = p2["adComplete"]
    ads = p2["adCensored"]
    check("AD p-value valid for complete data and strictly suppressed for censored data",
          adc is not None and adc["pValue"] is not None and 0.0 < adc["pValue"] <= 1.0 and
          ads is not None and ads["pValue"] is None and ads["status"] == "censored",
          f"complete={adc}, censored={ads}")

    alts = p2["altSig"]
    check("ALT 3-test suite produces significant factor, parallelism, and lack-of-fit results",
          len(alts["factorTests"]) >= 1 and alts["factorTests"][0]["pValue"] < 0.05 and
          alts["parallelism"]["available"] is True and
          alts["lackOfFit"]["available"] is True,
          f"altSig={alts}")

    # ── Group 17: Sprint C (v3.7.0) fCDF/fSF, Newcombe-Wilson CI, Destructive Pure Error LOF ──
    sc = js["sprintC"]
    for fc in sc["fCases"]:
        py_fcdf = float(stats.f.cdf(fc["x"], fc["d1"], fc["d2"]))
        py_fsf = float(stats.f.sf(fc["x"], fc["d1"], fc["d2"]))
        check(f"fCDF/fSF({fc['x']}, {fc['d1']}, {fc['d2']}) vs scipy.stats.f",
              abs(fc["cdf"] - py_fcdf) < 1e-8 and abs(fc["sf"] - py_fsf) < 1e-8,
              f"js=({fc['cdf']}, {fc['sf']}), py=({py_fcdf}, {py_fsf})")

    pz = sc["propZero"]
    z95 = float(stats.norm.ppf(0.975))
    u_zero = (z95 * z95) / (30.0 + z95 * z95)
    check("Newcombe-Wilson Score CI on 0/30 vs 0/30 avoids [0,0] collapse",
          abs(pz["diffCI"][0] + u_zero) < 1e-8 and abs(pz["diffCI"][1] - u_zero) < 1e-8,
          f"js={pz['diffCI']}, py=[{-u_zero}, {u_zero}]")

    ts = np.array([r["time"] for r in sc["ddLofRows"]], dtype=float)
    ys = np.array([r["value"] for r in sc["ddLofRows"]], dtype=float)
    slope, intercept = np.polyfit(ts, ys, 1)
    ss_res = float(np.sum((ys - (intercept + slope * ts)) ** 2))
    groups_y = {}
    for r in sc["ddLofRows"]:
        groups_y.setdefault(r["time"], []).append(r["value"])
    ss_pe = float(sum(np.sum((np.array(arr) - np.mean(arr)) ** 2) for arr in groups_y.values()))
    df_pe = len(ys) - len(groups_y)
    df_lof = len(groups_y) - 2
    f_py = ((ss_res - ss_pe) / df_lof) / (ss_pe / df_pe)
    p_py = float(stats.f.sf(f_py, df_lof, df_pe))
    ddl = sc["ddLof"]
    check("Destructive Pure Error LOF F-test matches scipy.stats.f.sf",
          ddl["available"] is True and abs(ddl["fStat"] - f_py) < 1e-4 and abs(ddl["pValue"] - p_py) < 1e-4 and ddl["significant"] is True,
          f"js={ddl}, py=(F={f_py}, p={p_py})")

    # ── Group 18: v3.7.1 AQL AOQ / AOQL cross-verification ──
    v371 = js["v371"]
    res_aoq = minimize_scalar(
        lambda p: -(float(stats.binom.cdf(2, 50, p)) * p * ((1500.0 - 50.0) / 1500.0)),
        bounds=(0.0, 0.3), method="bounded", options={"xatol": 1e-9},
    )
    py_p_aoql = float(res_aoq.x)
    py_aoql = float(-res_aoq.fun)
    aoq_std = v371["aoqStd"]
    aoq_full = v371["aoqFull"]
    check("AOQ/AOQL(n=50, c=2, N=1500) matches SciPy (< 1e-6)",
          abs(aoq_std["aoql"] - py_aoql) < 1e-6 and abs(aoq_std["pAtAoql"] - py_p_aoql) < 1e-5,
          f"js=({aoq_std['aoql']}, {aoq_std['pAtAoql']}), py=({py_aoql}, {py_p_aoql})")
    check("AOQ/AOQL full inspection (n=10, c=0, N=10) equals 0",
          aoq_full["aoql"] == 0.0 and aoq_full["finiteFactor"] == 0.0,
          f"aoqFull={aoq_full}")

    print(f"\n==========================================")
    print(f"TOTAL: {PASS_COUNT} PASSED, {FAIL_COUNT} FAILED")
    print(f"==========================================")
    sys.exit(0 if FAIL_COUNT == 0 else 1)


if __name__ == "__main__":
    main()
