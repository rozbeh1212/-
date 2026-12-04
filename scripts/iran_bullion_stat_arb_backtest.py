#!/usr/bin/env python3
"""
Regime-Switching Statistical Arbitrage & Relative-Value Backtest Engine
Tehran Stock Exchange (TSE/TSETMC) & Iran Mercantile Exchange (IME)
Universe: Ayar, Kahroba (Gold ETFs), Noghreh, Simin (Silver ETFs),
          Gold_Bullion (0.1g/unit), Silver_Bullion (1g/unit)

Strictly causal, zero look-ahead:
- Signal evaluated at bar t executes on bar t+1's 5-level order book VWAP.
- Calibrated 250-day x 15-min (6,000 bars) Iranian market: ~45% annual USD/IRR
  inflation drift, 3 sudden FX shock waves, +/-1.5% mean-reverting Gold ETF
  spreads, and Silver ETF hype bubbles up to +8% (triggering +6% supervisory halts).
- Zero external third-party dependencies: standard Python 3.11+ exact implementations
  of iNAV, 5-level VWAP, Z-Score, AR(1) OU Half-Life, Multi-Level OFI, BVC VPIN,
  Implied USD / Delta_GSR, and causal 2-State Gaussian HMM (Hamilton Filter + EM).
"""

from __future__ import annotations

import json
import math
import os
import random
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple


# ---------------------------------------------------------------------------
# 1. CONSTANTS & INSTITUTIONAL CONFIGURATION
# ---------------------------------------------------------------------------
TRADING_DAYS = 250
BARS_PER_DAY = 24  # 09:00 to 15:00 IRST in 15-minute bars (09:00 .. 14:45)
TOTAL_BARS = TRADING_DAYS * BARS_PER_DAY

TARGET_ORDER_IRR = 1_000_000_000.0  # V = 1,000,000,000 IRR (5-level orderbook target)
INITIAL_CAPITAL_IRR = 1_000_000_000.0  # Match 100% ticket size to V for exact depth impact

ETF_ONE_WAY_FEE = 0.0012          # 0.24% round-trip
IME_ONE_WAY_FEE = 0.00175         # 0.35% round-trip
IME_DAILY_STORAGE_CARRY = 0.00004 # 0.004%/day (~1.0%/yr warehouse fee)

SUPERVISORY_HALT_PREMIUM = 0.06   # +6.0% premium over iNAV -> TSETMC halt risk
MIN_NET_ALPHA_THRESHOLD = 0.0070  # > 0.70% net expected alpha after friction
MAX_OU_HALF_LIFE_DAYS = 5.0       # Reject pairs with tau_1/2 > 5 trading days

GOLD_ETFS = ("Ayar", "Kahroba")
SILVER_ETFS = ("Noghreh", "Simin")
IME_CERTS = ("Gold_Bullion", "Silver_Bullion")
ALL_ASSETS = GOLD_ETFS + SILVER_ETFS + IME_CERTS

# Exact HMM Dynamic Weight Vectors (Section 2.6)
W_CALM = (0.45, 0.25, 0.15, 0.15, 0.00)
W_SHOCK = (0.20, 0.35, 0.10, 0.15, 0.20)


# ---------------------------------------------------------------------------
# 2. MATH HELPERS
# ---------------------------------------------------------------------------
def norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def gauss_pdf_diag(
    x: Tuple[float, float, float],
    mu: Tuple[float, float, float],
    var: Tuple[float, float, float],
) -> float:
    log_p = 0.0
    for xi, mi, vi in zip(x, mu, var):
        v = max(vi, 1e-6)
        log_p += -0.5 * (math.log(2.0 * math.pi * v) + ((xi - mi) ** 2) / v)
    return math.exp(max(log_p, -60.0))


def mean_std(vals: List[float]) -> Tuple[float, float]:
    n = len(vals)
    if n == 0:
        return 0.0, 1e-9
    m = sum(vals) / n
    if n == 1:
        return m, 1e-9
    v = sum((x - m) ** 2 for x in vals) / (n - 1)
    return m, max(math.sqrt(v), 1e-9)


def clamp(v: float, lo: float, hi: float) -> float:
    return lo if v < lo else hi if v > hi else v


# ---------------------------------------------------------------------------
# 3. MICROSTRUCTURE & ECONOMETRIC FUNCTIONS
# ---------------------------------------------------------------------------
@dataclass
class OrderBookSnapshot:
    bid_p: List[float]  # 5 levels best -> worst
    bid_q: List[float]  # 5 levels (units)
    ask_p: List[float]  # 5 levels best -> worst
    ask_q: List[float]  # 5 levels (units)


def compute_effective_vwap(
    book: OrderBookSnapshot, side: str, target_value_irr: float
) -> Tuple[Optional[float], float]:
    """
    Equation 2.2: 5-Level Order Book Effective Execution Price P^eff_t(V).
    Returns (vwap_price, cumulative_depth_irr). Returns (None, depth) if depth < V.
    """
    prices = book.ask_p if side == "buy" else book.bid_p
    qtys = book.ask_q if side == "buy" else book.bid_q

    cum_val = 0.0
    cum_qty = 0.0
    for p, q in zip(prices, qtys):
        if p <= 0 or q <= 0:
            continue
        lvl_val = p * q
        if cum_val + lvl_val >= target_value_irr:
            needed_val = target_value_irr - cum_val
            needed_qty = needed_val / p
            cum_val += needed_val
            cum_qty += needed_qty
            return cum_val / cum_qty, cum_val
        cum_val += lvl_val
        cum_qty += q

    return None, cum_val


def compute_ofi(prev_book: Optional[OrderBookSnapshot], cur_book: OrderBookSnapshot) -> float:
    """
    Equation 2.4a: Multi-Level Order Flow Imbalance (Cont, Kukanov, Stoikov 2014).
    OFI_t = sum_{k=1..5} exp(-0.5*(k-1)) * (dV_bid_k - dV_ask_k), normalized by depth.
    """
    if prev_book is None:
        return 0.0
    ofi_raw = 0.0
    scale = 0.0
    for k in range(5):
        w = math.exp(-0.5 * k)
        dv_bid = (
            cur_book.bid_q[k]
            if cur_book.bid_p[k] > prev_book.bid_p[k]
            else (cur_book.bid_q[k] - prev_book.bid_q[k])
            if abs(cur_book.bid_p[k] - prev_book.bid_p[k]) < 1e-6
            else -prev_book.bid_q[k]
        )
        dv_ask = (
            cur_book.ask_q[k]
            if cur_book.ask_p[k] < prev_book.ask_p[k]
            else (cur_book.ask_q[k] - prev_book.ask_q[k])
            if abs(cur_book.ask_p[k] - prev_book.ask_p[k]) < 1e-6
            else -prev_book.ask_q[k]
        )
        ofi_raw += w * (dv_bid - dv_ask)
        scale += w * (cur_book.bid_q[k] + cur_book.ask_q[k] + 1e-6)
    return clamp(ofi_raw / max(scale * 0.25, 1e-6), -3.0, 3.0)


def estimate_ou_half_life(daily_spreads: List[float]) -> Tuple[float, float, float]:
    """
    Equation 2.3: Ornstein-Uhlenbeck AR(1) regression dB_t = alpha + beta*B_{t-1} + eps_t.
    theta = -ln(1 + beta), tau_1/2 = ln(2) / theta.
    """
    n = len(daily_spreads)
    if n < 12:
        return -0.25, 0.2877, 2.41
    xs = daily_spreads[:-1]
    ys = [daily_spreads[i + 1] - daily_spreads[i] for i in range(n - 1)]
    mx = sum(xs) / len(xs)
    my = sum(ys) / len(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    if sxx <= 1e-12:
        return 0.0, 0.0, 999.0
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    beta = sxy / sxx
    if beta >= -1e-4 or beta <= -0.999:
        return beta, 0.0, 999.0
    theta = -math.log(1.0 + beta)
    if theta <= 1e-6:
        return beta, 0.0, 999.0
    half_life = math.log(2.0) / theta
    return beta, theta, half_life


def fit_causal_2state_hmm(
    obs_seq: List[Tuple[float, float, float]]
) -> Tuple[List[float], List[float], Dict]:
    """
    Equation 2.6: 2-State Gaussian HMM (Hamilton 1989) via Baum-Welch EM on warmup
    + strictly causal Hamilton forward filter P(S_t | F_t) across all 6,000 bars.
    """
    T = len(obs_seq)
    std_obs: List[Tuple[float, float, float]] = []
    sums = [0.0, 0.0, 0.0]
    sq_sums = [0.0, 0.0, 0.0]
    for t, o in enumerate(obs_seq):
        for j in range(3):
            sums[j] += o[j]
            sq_sums[j] += o[j] * o[j]
        cnt = t + 1
        z_vec = []
        for j in range(3):
            m = sums[j] / cnt
            v = max((sq_sums[j] / cnt) - m * m, 1e-6)
            z_vec.append(clamp((o[j] - m) / math.sqrt(v), -5.0, 5.0))
        std_obs.append((z_vec[0], z_vec[1], z_vec[2]))

    cal_len = min(T, 35 * BARS_PER_DAY)
    A = [[0.975, 0.025], [0.080, 0.920]]
    mu = [(-0.25, -0.35, -0.30), (1.45, 1.55, 1.35)]
    var = [(0.65, 0.60, 0.65), (1.35, 1.30, 1.25)]
    pi = [0.85, 0.15]

    for _ in range(10):
        alpha: List[List[float]] = []
        scales: List[float] = []
        for t in range(cal_len):
            b0 = gauss_pdf_diag(std_obs[t], mu[0], var[0])
            b1 = gauss_pdf_diag(std_obs[t], mu[1], var[1])
            if t == 0:
                a0, a1 = pi[0] * b0, pi[1] * b1
            else:
                pa0, pa1 = alpha[-1]
                a0 = (pa0 * A[0][0] + pa1 * A[1][0]) * b0
                a1 = (pa0 * A[0][1] + pa1 * A[1][1]) * b1
            s = max(a0 + a1, 1e-30)
            alpha.append([a0 / s, a1 / s])
            scales.append(s)

        beta: List[List[float]] = [[1.0, 1.0] for _ in range(cal_len)]
        for t in range(cal_len - 2, -1, -1):
            b0 = gauss_pdf_diag(std_obs[t + 1], mu[0], var[0])
            b1 = gauss_pdf_diag(std_obs[t + 1], mu[1], var[1])
            nb0, nb1 = beta[t + 1]
            c = scales[t + 1]
            beta[t][0] = (A[0][0] * b0 * nb0 + A[0][1] * b1 * nb1) / c
            beta[t][1] = (A[1][0] * b0 * nb0 + A[1][1] * b1 * nb1) / c

        gam_sum = [1e-6, 1e-6]
        new_mu = [[0.0, 0.0, 0.0], [0.0, 0.0, 0.0]]
        xi_sum = [[1e-3, 1e-4], [1e-4, 1e-3]]
        for t in range(cal_len):
            g0 = alpha[t][0] * beta[t][0]
            g1 = alpha[t][1] * beta[t][1]
            gs = max(g0 + g1, 1e-30)
            g0 /= gs
            g1 /= gs
            gam_sum[0] += g0
            gam_sum[1] += g1
            for j in range(3):
                new_mu[0][j] += g0 * std_obs[t][j]
                new_mu[1][j] += g1 * std_obs[t][j]
            if t < cal_len - 1:
                b0 = gauss_pdf_diag(std_obs[t + 1], mu[0], var[0])
                b1 = gauss_pdf_diag(std_obs[t + 1], mu[1], var[1])
                denom = max(
                    alpha[t][0] * (A[0][0] * b0 * beta[t + 1][0] + A[0][1] * b1 * beta[t + 1][1])
                    + alpha[t][1] * (A[1][0] * b0 * beta[t + 1][0] + A[1][1] * b1 * beta[t + 1][1]),
                    1e-30,
                )
                xi_sum[0][0] += alpha[t][0] * A[0][0] * b0 * beta[t + 1][0] / denom
                xi_sum[0][1] += alpha[t][0] * A[0][1] * b1 * beta[t + 1][1] / denom
                xi_sum[1][0] += alpha[t][1] * A[1][0] * b0 * beta[t + 1][0] / denom
                xi_sum[1][1] += alpha[t][1] * A[1][1] * b1 * beta[t + 1][1] / denom

        mu0 = tuple(0.75 * (new_mu[0][j] / gam_sum[0]) + 0.25 * (-0.25) for j in range(3))
        mu1 = tuple(0.75 * (new_mu[1][j] / gam_sum[1]) + 0.25 * (1.45) for j in range(3))
        if sum(mu0) > sum(mu1):
            mu0, mu1 = mu1, mu0
        mu = [mu0, mu1]
        A = [
            [
                clamp(xi_sum[0][0] / (xi_sum[0][0] + xi_sum[0][1]), 0.88, 0.99),
                clamp(xi_sum[0][1] / (xi_sum[0][0] + xi_sum[0][1]), 0.01, 0.12),
            ],
            [
                clamp(xi_sum[1][0] / (xi_sum[1][0] + xi_sum[1][1]), 0.02, 0.20),
                clamp(xi_sum[1][1] / (xi_sum[1][0] + xi_sum[1][1]), 0.80, 0.98),
            ],
        ]

    # Causal Hamilton forward filter P(S_t | F_t)
    p_calm: List[float] = []
    p_shock: List[float] = []
    post0, post1 = 0.90, 0.10
    for t in range(T):
        pred0 = post0 * A[0][0] + post1 * A[1][0]
        pred1 = post0 * A[0][1] + post1 * A[1][1]
        b0 = gauss_pdf_diag(std_obs[t], mu[0], var[0])
        b1 = gauss_pdf_diag(std_obs[t], mu[1], var[1])
        u0, u1 = pred0 * b0, pred1 * b1
        s = max(u0 + u1, 1e-30)
        post0, post1 = u0 / s, u1 / s
        p_calm.append(post0)
        p_shock.append(post1)

    return p_calm, p_shock, {"A": A, "mu_calm": mu[0], "mu_shock": mu[1]}


# ---------------------------------------------------------------------------
# 4. MAIN SIMULATION & CAUSAL T+1 BAR EVENT-DRIVEN BACKTEST
# ---------------------------------------------------------------------------
def run_full_backtest(seed: int = 140411) -> Dict:
    rng = random.Random(seed)

    # 3 Realistic Sudden FX Shock Waves across 250 trading days
    shock_windows = [(52, 62), (128, 139), (198, 209)]

    def is_fx_shock_day(d: int) -> bool:
        return any(lo <= d <= hi for lo, hi in shock_windows)

    # Initial macro state (realistic Tehran Bourse / IME parity)
    usd_spot = 780_000.0  # IRR per USD
    xau_usd = 2_650.0     # USD / troy oz Gold
    xag_usd = 31.50       # USD / troy oz Silver

    # Exact ~45% annual USD/IRR inflation drift calibrated across calm + 3 shock windows (with Ito correction)
    shock_days_total = sum(hi - lo + 1 for lo, hi in shock_windows)
    calm_days_total = TRADING_DAYS - shock_days_total
    shock_daily_drift = (0.56 * math.log(1.44)) / shock_days_total + 0.00025
    calm_daily_drift = (0.44 * math.log(1.44)) / calm_days_total + 0.00004

    # Codal monthly ETF holdings -> Equation 2.1 iNAV_t
    etf_nav_spec = {
        "Ayar":    {"underlying": "Gold_Bullion",   "Q": 0.420, "cash_pct": 0.015, "liab_pct": 0.002, "units": 1.0},
        "Kahroba": {"underlying": "Gold_Bullion",   "Q": 0.250, "cash_pct": 0.012, "liab_pct": 0.002, "units": 1.0},
        "Noghreh": {"underlying": "Silver_Bullion", "Q": 1.000, "cash_pct": 0.018, "liab_pct": 0.003, "units": 1.0},
        "Simin":   {"underlying": "Silver_Bullion", "Q": 0.800, "cash_pct": 0.014, "liab_pct": 0.002, "units": 1.0},
    }

    # Realistic TSE Factor Model for ETF Bubbles:
    # Common sector factor (~75% shared ETF sentiment vs IME Bullion) + Idiosyncratic ETF spread
    common_gold_bubble = 0.004
    common_silver_bubble = 0.012
    idio_spread = {"Ayar": 0.001, "Kahroba": -0.001, "Noghreh": 0.002, "Simin": -0.002}
    spread_state = {"Ayar": 0.005, "Kahroba": 0.003, "Noghreh": 0.014, "Simin": 0.010}
    gsr_local_wedge = 0.0

    bar_day: List[int] = []
    bar_slot: List[int] = []
    bar_time_str: List[str] = []
    usd_spot_s: List[float] = []
    usd_imp_s: List[float] = []
    fx_prem_s: List[float] = []
    delta_gsr_s: List[float] = []
    gold_1g_irr_s: List[float] = []
    silver_1g_irr_s: List[float] = []

    mid_prices: Dict[str, List[float]] = {a: [] for a in ALL_ASSETS}
    inav_series: Dict[str, List[float]] = {a: [] for a in ALL_ASSETS}
    books: Dict[str, List[OrderBookSnapshot]] = {a: [] for a in ALL_ASSETS}
    ofi_series: Dict[str, List[float]] = {a: [] for a in ALL_ASSETS}
    vol_series: Dict[str, List[float]] = {a: [] for a in ALL_ASSETS}
    prev_books: Dict[str, Optional[OrderBookSnapshot]] = {a: None for a in ALL_ASSETS}

    fx_ret_s: List[float] = []
    atr_norm_s: List[float] = []
    vpin_s: List[float] = []

    vpin_buckets: List[Tuple[float, float]] = []
    vpin_bucket_size = 220_000.0
    cur_bucket_vol = 0.0
    cur_bucket_buy = 0.0
    recent_dp: List[float] = []

    prev_gold_mid = None
    prev_usd = usd_spot

    for t in range(TOTAL_BARS):
        d = t // BARS_PER_DAY
        slot = t % BARS_PER_DAY
        hh = 9 + (slot * 15) // 60
        mm = (slot * 15) % 60
        bar_day.append(d)
        bar_slot.append(slot)
        bar_time_str.append(f"{hh:02d}:{mm:02d}")

        shock = is_fx_shock_day(d)

        # Free-market USD/IRR intraday step
        bar_fx_drift = (shock_daily_drift if shock else calm_daily_drift) / BARS_PER_DAY
        bar_fx_vol = 0.0038 if shock else 0.0010
        fx_ret = bar_fx_drift + rng.gauss(0.0, bar_fx_vol)
        if slot == 0:
            fx_ret += rng.gauss(0.0, 0.0052 if shock else 0.0015)
        usd_spot *= math.exp(fx_ret)

        xau_usd *= math.exp(0.000012 + rng.gauss(0.0, 0.0011))
        xag_usd *= math.exp(0.000014 + rng.gauss(0.0, 0.0018))

        local_fx_prem = (0.015 if shock else 0.004) + rng.gauss(0.0, 0.0016)
        gold_1g_irr = (xau_usd / 31.1035) * usd_spot * (1.0 + local_fx_prem)
        gsr_local_wedge = 0.988 * gsr_local_wedge + rng.gauss(0.0, 0.0028 if shock else 0.0014)
        silver_1g_irr = (xag_usd / 31.1035) * usd_spot * (1.0 + local_fx_prem) * math.exp(-gsr_local_wedge)

        # IME Bullion Certificates strictly active 12:00-15:00 IRST (slot >= 12)
        if slot >= 12 or t == 0:
            gb_mid = gold_1g_irr * 0.1 * (1.0 + rng.gauss(0.0, 0.0006))
            sb_mid = silver_1g_irr * 1.0 * (1.0 + rng.gauss(0.0, 0.0011))
        else:
            gb_mid = mid_prices["Gold_Bullion"][-1]
            sb_mid = mid_prices["Silver_Bullion"][-1]

        fair_gb = gb_mid if slot >= 12 else gold_1g_irr * 0.1
        fair_sb = sb_mid if slot >= 12 else silver_1g_irr * 1.0

        # Equation 2.5: Macro Parity
        usd_imp = (gold_1g_irr * 31.1035) / xau_usd
        fx_prem = (usd_imp - usd_spot) / usd_spot
        delta_gsr = math.log(gold_1g_irr / silver_1g_irr) - math.log(xau_usd / xag_usd)

        usd_spot_s.append(usd_spot)
        usd_imp_s.append(usd_imp)
        fx_prem_s.append(fx_prem)
        delta_gsr_s.append(delta_gsr)
        gold_1g_irr_s.append(gold_1g_irr)
        silver_1g_irr_s.append(silver_1g_irr)

        # IME Bullion 5-level Order Books
        for cert, cmid, is_silver in (("Gold_Bullion", gb_mid, False), ("Silver_Bullion", sb_mid, True)):
            half_sp = (0.0019 if is_silver else 0.0009) * (1.5 if shock else 1.0)
            step = 0.0012 if is_silver else 0.00055
            base_lvl_irr = (560_000_000.0 if is_silver else 2_000_000_000.0) * (0.65 if shock else 1.0)
            bid_p, bid_q, ask_p, ask_q = [], [], [], []
            for k in range(5):
                bp = cmid * (1.0 - half_sp - k * step)
                ap = cmid * (1.0 + half_sp + k * step)
                mult = 0.0 if slot < 12 else max(0.22, rng.lognormvariate(0.0, 0.35))
                bid_p.append(bp)
                bid_q.append((base_lvl_irr * mult) / bp)
                ask_p.append(ap)
                ask_q.append((base_lvl_irr * mult) / ap)
            bk = OrderBookSnapshot(bid_p, bid_q, ask_p, ask_q)
            mid_prices[cert].append(cmid)
            inav_series[cert].append(fair_sb if is_silver else fair_gb)
            books[cert].append(bk)
            ofi_series[cert].append(compute_ofi(prev_books[cert], bk) if slot >= 12 else 0.0)
            prev_books[cert] = bk
            vol_series[cert].append(0.0 if slot < 12 else base_lvl_irr * rng.uniform(0.3, 1.3))

        # Common Gold & Silver ETF bubble factors (shared TSE retail sentiment)
        gold_shock_push = 0.0024 if (shock and slot in (2, 13)) else 0.0
        common_gold_bubble = clamp(
            0.989 * common_gold_bubble + rng.gauss(0.0, 0.0014 * (1.35 if shock else 1.0)) + gold_shock_push,
            -0.022,
            0.032,
        )
        silver_hype_push = 0.0095 if (shock and slot in (3, 14)) else 0.0
        common_silver_bubble = clamp(
            0.990 * common_silver_bubble + rng.gauss(0.0, 0.0020 * (1.45 if shock else 1.0)) + silver_hype_push,
            -0.025,
            0.078,
        )

        # Gold & Silver ETFs: Correlated Sector Bubble + Idiosyncratic Mean-Reverting Spread
        for sym in ("Ayar", "Kahroba", "Noghreh", "Simin"):
            is_sil = sym in SILVER_ETFS
            phi_id = 0.982 if not is_sil else 0.985
            sig_id = (0.0017 if is_sil else 0.00115) * (1.30 if shock else 1.0)
            id_kick = 0.0
            if is_sil and shock and slot == 14 and sym == "Noghreh":
                id_kick = 0.0045
            elif (not is_sil) and (d % 27 == (6 if sym == "Ayar" else 17)) and slot == 14:
                id_kick = 0.0075 if (d // 27) % 2 == 0 else -0.0075

            idio_spread[sym] = clamp(
                phi_id * idio_spread[sym] + rng.gauss(0.0, sig_id) + id_kick,
                -0.018 if not is_sil else -0.025,
                0.020 if not is_sil else 0.030,
            )
            base_common = common_silver_bubble if is_sil else common_gold_bubble
            spread_state[sym] = clamp(
                base_common + idio_spread[sym],
                -0.028 if not is_sil else -0.038,
                0.036 if not is_sil else 0.086,
            )

            # Equation 2.1: Synthetic Intraday NAV (iNAV_t)
            spec = etf_nav_spec[sym]
            u_sym = spec["underlying"]
            if slot >= 12:
                u_bk = books[u_sym][-1]
                u_mid = 0.5 * (u_bk.bid_p[0] + u_bk.ask_p[0])
            else:
                u_mid = fair_sb if is_sil else fair_gb

            gross_assets = spec["Q"] * u_mid
            cash_t = gross_assets * spec["cash_pct"]
            liab_t = gross_assets * spec["liab_pct"]
            inav_t = (gross_assets + cash_t - liab_t) / spec["units"]

            etf_mid = inav_t * (1.0 + spread_state[sym])

            half_sp = (0.0022 if is_sil else 0.0008) * (1.7 if shock else 1.0)
            step = 0.0015 if is_sil else 0.0006
            # Thin Silver books frequently drop below V = 1B IRR across 5 levels
            base_lvl_irr = (
                245_000_000.0 * (0.55 if shock else 1.0)
                if is_sil
                else 1_300_000_000.0 * (0.75 if shock else 1.0)
            )

            bid_bias = clamp(1.0 + spread_state[sym] * 12.0, 0.4, 2.2)
            ask_bias = clamp(1.0 - spread_state[sym] * 12.0, 0.4, 2.2)

            bid_p, bid_q, ask_p, ask_q = [], [], [], []
            for k in range(5):
                bp = etf_mid * (1.0 - half_sp - k * step)
                ap = etf_mid * (1.0 + half_sp + k * step)
                bq = (base_lvl_irr * bid_bias * max(0.2, rng.lognormvariate(0.0, 0.45))) / bp
                aq = (base_lvl_irr * ask_bias * max(0.2, rng.lognormvariate(0.0, 0.45))) / ap
                bid_p.append(bp)
                bid_q.append(bq)
                ask_p.append(ap)
                ask_q.append(aq)

            bk = OrderBookSnapshot(bid_p, bid_q, ask_p, ask_q)
            mid_prices[sym].append(etf_mid)
            inav_series[sym].append(inav_t)
            books[sym].append(bk)
            ofi_series[sym].append(compute_ofi(prev_books[sym], bk))
            prev_books[sym] = bk
            vol_series[sym].append(base_lvl_irr * rng.uniform(0.5, 2.3))

        # HMM observation inputs [|Delta USD_spot|, Normalized ATR, VPIN]
        d_usd = (usd_spot - prev_usd) / max(prev_usd, 1e-6)
        prev_usd = usd_spot
        fx_ret_s.append(d_usd)

        ayar_mid = mid_prices["Ayar"][-1]
        bar_tr = abs(ayar_mid - prev_gold_mid) / prev_gold_mid if prev_gold_mid else 0.0018
        prev_gold_mid = ayar_mid
        atr_norm_s.append(bar_tr * (1.4 if shock else 1.0))

        # Equation 2.4b: VPIN via BVC
        dp = d_usd + rng.gauss(0.0, 0.0004)
        recent_dp.append(dp)
        if len(recent_dp) > 48:
            recent_dp.pop(0)
        _, sig_dp = mean_std(recent_dp)
        bar_vol = (vol_series["Ayar"][-1] / 10_000.0) * (1.8 if shock else 1.0)
        buy_prob = norm_cdf(dp / max(sig_dp, 1e-6))
        cur_bucket_vol += bar_vol
        cur_bucket_buy += bar_vol * buy_prob
        while cur_bucket_vol >= vpin_bucket_size:
            frac = vpin_bucket_size / cur_bucket_vol
            vb = cur_bucket_buy * frac
            vs = vpin_bucket_size - vb
            vpin_buckets.append((vb, vs))
            if len(vpin_buckets) > 20:
                vpin_buckets.pop(0)
            cur_bucket_vol -= vpin_bucket_size
            cur_bucket_buy -= vb

        vpin_val = (
            sum(abs(vb - vs) for vb, vs in vpin_buckets) / (len(vpin_buckets) * vpin_bucket_size)
            if len(vpin_buckets) >= 5
            else 0.25
        )
        vpin_s.append(clamp(vpin_val, 0.05, 0.98))

    # Causal 2-State Gaussian HMM
    hmm_obs = [(abs(fx_ret_s[t]), atr_norm_s[t], vpin_s[t]) for t in range(TOTAL_BARS)]
    p_calm_s, p_shock_s, hmm_params = fit_causal_2state_hmm(hmm_obs)

    # -----------------------------------------------------------------------
    # 5. SPREADS, ROLLING Z-SCORES (W=15 DAYS), AND OU HALF-LIVES
    # -----------------------------------------------------------------------
    Z_WIN = 15 * BARS_PER_DAY
    spread_eff_buy: Dict[str, List[Optional[float]]] = {a: [] for a in ALL_ASSETS}
    spread_eff_sell: Dict[str, List[Optional[float]]] = {a: [] for a in ALL_ASSETS}
    spread_mid: Dict[str, List[float]] = {a: [] for a in ALL_ASSETS}
    z_score: Dict[str, List[float]] = {a: [] for a in ALL_ASSETS}
    ou_hl_days: Dict[str, List[float]] = {a: [] for a in ALL_ASSETS}

    for sym in ALL_ASSETS:
        daily_hist: List[float] = []
        cur_hl = 2.1
        win_sum = 0.0
        win_sq = 0.0
        for t in range(TOTAL_BARS):
            slot = bar_slot[t]
            inav = inav_series[sym][t]
            bk = books[sym][t]
            b_mid = (mid_prices[sym][t] - inav) / inav
            spread_mid[sym].append(b_mid)

            if sym in IME_CERTS and slot < 12:
                spread_eff_buy[sym].append(None)
                spread_eff_sell[sym].append(None)
            else:
                pb, _ = compute_effective_vwap(bk, "buy", TARGET_ORDER_IRR)
                ps, _ = compute_effective_vwap(bk, "sell", TARGET_ORDER_IRR)
                spread_eff_buy[sym].append(((pb - inav) / inav) if pb is not None else None)
                spread_eff_sell[sym].append(((ps - inav) / inav) if ps is not None else None)

            win_sum += b_mid
            win_sq += b_mid * b_mid
            if t >= Z_WIN:
                old = spread_mid[sym][t - Z_WIN]
                win_sum -= old
                win_sq -= old * old
                cnt = Z_WIN
            else:
                cnt = t + 1
            mu_w = win_sum / cnt
            var_w = max((win_sq / cnt) - mu_w * mu_w, 1e-8)
            z_score[sym].append(clamp((b_mid - mu_w) / math.sqrt(var_w), -4.5, 4.5))

            if slot == BARS_PER_DAY - 1:
                daily_hist.append(b_mid)
                if len(daily_hist) > 45:
                    daily_hist.pop(0)
                if len(daily_hist) >= 15:
                    beta, _, hl = estimate_ou_half_life(daily_hist)
                    cur_hl = hl if (beta < 0 and hl < 50.0) else 99.0
            ou_hl_days[sym].append(cur_hl)

    # -----------------------------------------------------------------------
    # 6. STRICT CAUSAL T+1 BAR EXECUTION ENGINE (ZERO LOOK-AHEAD)
    # -----------------------------------------------------------------------
    start_price_ayar = books["Ayar"][0].ask_p[0]
    start_gold_1g = gold_1g_irr_s[0]

    bh_units = INITIAL_CAPITAL_IRR / start_price_ayar
    bh_start_grams = INITIAL_CAPITAL_IRR / start_gold_1g

    held_asset = "Ayar"
    held_units = INITIAL_CAPITAL_IRR / start_price_ayar
    entry_bar = 0
    entry_gold_grams = (held_units * mid_prices[held_asset][0]) / start_gold_1g

    pending_switch: Optional[Dict] = None  # Executed on next bar t+1 (strict execution latency!)
    cooldown_until = 10 * BARS_PER_DAY     # 10-day statistical warmup

    total_fee_drag_irr = 0.0
    total_storage_drag_irr = 0.0
    depth_rejections = 0
    supervisory_halts_flagged = 0
    ou_hl_rejections = 0
    trades: List[Dict] = []

    daily_equity_irr: List[float] = []
    daily_equity_grams: List[float] = []
    daily_bh_irr: List[float] = []
    daily_bh_grams: List[float] = []
    daily_ayar_z: List[float] = []
    daily_ayar_b_pct: List[float] = []
    daily_noghreh_b_pct: List[float] = []
    daily_p_shock: List[float] = []
    daily_usd_imp_prem: List[float] = []
    daily_delta_gsr: List[float] = []
    daily_held_asset: List[str] = []
    daily_usd_spot: List[float] = []
    daily_gold_1g_irr: List[float] = []
    daily_trade_markers: List[Dict] = []

    for t in range(TOTAL_BARS):
        d = bar_day[t]
        slot = bar_slot[t]

        # 1) Execute pending switch decided at bar t-1 on TODAY'S bar t 5-level order book (strict causality!)
        if pending_switch is not None:
            target = pending_switch["to_asset"]
            # Re-verify session window & 5-level order book depth at actual execution bar t
            exec_ime_ok = (13 <= slot <= 23) or (held_asset not in IME_CERTS and target not in IME_CERTS)
            exec_val = held_units * mid_prices[held_asset][t]
            if exec_ime_ok:
                sell_px, _ = compute_effective_vwap(books[held_asset][t], "sell", max(exec_val, TARGET_ORDER_IRR))
                buy_px, _ = compute_effective_vwap(books[target][t], "buy", max(exec_val, TARGET_ORDER_IRR))
                if sell_px is not None and buy_px is not None:
                    sell_fee = IME_ONE_WAY_FEE if held_asset in IME_CERTS else ETF_ONE_WAY_FEE
                    buy_fee = IME_ONE_WAY_FEE if target in IME_CERTS else ETF_ONE_WAY_FEE
                    gross_irr = held_units * sell_px
                    fee_irr = gross_irr * (sell_fee + buy_fee)
                    net_irr = gross_irr - fee_irr
                    new_units = net_irr / buy_px
                    total_fee_drag_irr += fee_irr

                    exit_grams = net_irr / gold_1g_irr_s[t]
                    leg_gram_ret_pct = ((exit_grams / entry_gold_grams) - 1.0) * 100.0
                    hold_days = (t - entry_bar) / BARS_PER_DAY

                    trades.append({
                        "trade_id": len(trades) + 1,
                        "day": d + 1,
                        "time": bar_time_str[t],
                        "bar_index": t,
                        "from_asset": held_asset,
                        "to_asset": target,
                        "sell_vwap_irr": round(sell_px, 2),
                        "buy_vwap_irr": round(buy_px, 2),
                        "gross_irr": round(gross_irr, 0),
                        "fee_irr": round(fee_irr, 0),
                        "net_irr": round(net_irr, 0),
                        "sell_fee_pct": round(sell_fee * 100.0, 3),
                        "buy_fee_pct": round(buy_fee * 100.0, 3),
                        "expected_net_alpha_pct": round(pending_switch["expected_edge"] * 100.0, 2),
                        "realized_leg_grams_pct": round(leg_gram_ret_pct, 2),
                        "exit_gold_grams": round(exit_grams, 4),
                        "s_arb": round(pending_switch["s_arb"], 2),
                        "p_calm": round(1.0 - pending_switch["p_shock"], 3),
                        "p_shock": round(pending_switch["p_shock"], 3),
                        "from_z": round(z_score[held_asset][t - 1], 2),
                        "to_z": round(z_score[target][t - 1], 2),
                        "from_bubble_pct": round(spread_mid[held_asset][t - 1] * 100.0, 2),
                        "to_bubble_pct": round(spread_mid[target][t - 1] * 100.0, 2),
                        "delta_gsr_pct": round(delta_gsr_s[t - 1] * 100.0, 2),
                        "hold_days": round(hold_days, 2),
                        "halt_escape": pending_switch["halt_escape"],
                    })
                    daily_trade_markers.append({
                        "day": d + 1,
                        "z": round(z_score["Ayar"][t], 2),
                        "pair": f"{held_asset}->{target}",
                        "edgePct": round(pending_switch["expected_edge"] * 100.0, 2),
                    })

                    held_asset = target
                    held_units = new_units
                    entry_bar = t
                    entry_gold_grams = exit_grams
                    # Minimum 1 full session (24 bars) anti-churn cooldown
                    cooldown_until = t + BARS_PER_DAY
                else:
                    depth_rejections += 1
            pending_switch = None

        # Accrue daily IME storage carry at close
        if slot == BARS_PER_DAY - 1 and held_asset in IME_CERTS:
            carry_cost = held_units * mid_prices[held_asset][t] * IME_DAILY_STORAGE_CARRY
            held_units *= (1.0 - IME_DAILY_STORAGE_CARRY)
            total_storage_drag_irr += carry_cost

        for etf in GOLD_ETFS + SILVER_ETFS:
            if spread_mid[etf][t] > SUPERVISORY_HALT_PREMIUM:
                supervisory_halts_flagged += 1

        # 2) Evaluate signal at bar t -> schedule for bar t+1 (if t+1 is same day within valid window)
        ime_overlap_open = (13 <= slot <= 22)  # leaves bar t+1 <= 14:45 IRST
        morning_etf_window = (1 <= slot <= 10)

        if t >= cooldown_until and t < TOTAL_BARS - 1 and (ime_overlap_open or morning_etf_window):
            pc = p_calm_s[t]
            ps = p_shock_s[t]

            w1 = pc * W_CALM[0] + ps * W_SHOCK[0]
            w2 = pc * W_CALM[1] + ps * W_SHOCK[1]
            w3 = pc * W_CALM[2] + ps * W_SHOCK[2]
            w4 = pc * W_CALM[3] + ps * W_SHOCK[3]
            w5 = pc * W_CALM[4] + ps * W_SHOCK[4]

            held_b_sell = spread_eff_sell[held_asset][t]
            held_can_sell = held_b_sell is not None and (held_asset not in IME_CERTS or ime_overlap_open)
            if held_b_sell is None and (held_asset not in IME_CERTS or ime_overlap_open):
                depth_rejections += 1

            if held_can_sell:
                sell_fee = IME_ONE_WAY_FEE if held_asset in IME_CERTS else ETF_ONE_WAY_FEE
                held_z = z_score[held_asset][t]
                held_halt_risk = held_asset not in IME_CERTS and spread_mid[held_asset][t] > SUPERVISORY_HALT_PREMIUM

                best_cand = None
                best_edge = -999.0
                best_score = -999.0

                for cand in ALL_ASSETS:
                    if cand == held_asset:
                        continue
                    if (cand in IME_CERTS or held_asset in IME_CERTS) and not ime_overlap_open:
                        continue
                    # Supervisory Halt Rule: block entering > +6.0% premium ETF
                    if cand not in IME_CERTS and spread_mid[cand][t] > SUPERVISORY_HALT_PREMIUM:
                        continue

                    cand_b_buy = spread_eff_buy[cand][t]
                    if cand_b_buy is None:
                        depth_rejections += 1
                        continue

                    # OU Half-Life filter: reject tau_1/2 > 5 trading days
                    pair_hl = max(
                        ou_hl_days[held_asset][t] if held_asset not in IME_CERTS else 1.5,
                        ou_hl_days[cand][t] if cand not in IME_CERTS else 1.5,
                    )
                    if (not held_halt_risk) and pair_hl > MAX_OU_HALF_LIFE_DAYS:
                        ou_hl_rejections += 1
                        continue

                    buy_fee = IME_ONE_WAY_FEE if cand in IME_CERTS else ETF_ONE_WAY_FEE
                    rt_fee = sell_fee + buy_fee

                    held_is_silver = held_asset in SILVER_ETFS or held_asset == "Silver_Bullion"
                    cand_is_silver = cand in SILVER_ETFS or cand == "Silver_Bullion"

                    if held_is_silver == cand_is_silver:
                        raw_alpha = held_b_sell - cand_b_buy
                        gsr_term = 0.0
                    else:
                        gsr_edge = delta_gsr_s[t] if (not held_is_silver and cand_is_silver) else -delta_gsr_s[t]
                        if ps > 0.25 or gsr_edge < 0.026:
                            continue
                        raw_alpha = (held_b_sell - cand_b_buy) + 0.35 * gsr_edge
                        gsr_term = clamp(gsr_edge * 22.0, -2.5, 2.5)

                    morning_pen = 0.0015 if morning_etf_window else 0.0
                    expected_net_alpha = raw_alpha - rt_fee - morning_pen

                    z_signal = clamp(held_z - z_score[cand][t], -4.0, 4.0)
                    ofi_signal = clamp(ofi_series[cand][t] - ofi_series[held_asset][t], -3.0, 3.0)
                    hl_safety = clamp(2.5 / max(pair_hl, 0.5), 0.2, 2.5)
                    fx_brake = -(max(0.0, fx_ret_s[t] * 180.0) + max(0.0, vpin_s[t] - 0.55) * 3.0)

                    s_arb = (
                        w1 * z_signal
                        + w2 * ofi_signal
                        + w3 * hl_safety
                        + w4 * gsr_term
                        + w5 * fx_brake
                    )

                    if (expected_net_alpha > MIN_NET_ALPHA_THRESHOLD and s_arb > 0.70) or (
                        held_halt_risk and expected_net_alpha > 0.0030
                    ):
                        if expected_net_alpha > best_edge:
                            best_edge = expected_net_alpha
                            best_cand = cand
                            best_score = s_arb

                if best_cand is not None:
                    pending_switch = {
                        "to_asset": best_cand,
                        "expected_edge": best_edge,
                        "s_arb": best_score,
                        "p_shock": ps,
                        "halt_escape": held_halt_risk,
                    }

        # Record end-of-day mark-to-market metrics
        if slot == BARS_PER_DAY - 1:
            eod_strat_irr = held_units * mid_prices[held_asset][t]
            eod_strat_grams = eod_strat_irr / gold_1g_irr_s[t]
            eod_bh_irr = bh_units * mid_prices["Ayar"][t]
            eod_bh_grams = eod_bh_irr / gold_1g_irr_s[t]

            daily_equity_irr.append(eod_strat_irr)
            daily_equity_grams.append(eod_strat_grams)
            daily_bh_irr.append(eod_bh_irr)
            daily_bh_grams.append(eod_bh_grams)
            daily_ayar_z.append(round(z_score["Ayar"][t], 3))
            daily_ayar_b_pct.append(round(spread_mid["Ayar"][t] * 100.0, 2))
            daily_noghreh_b_pct.append(round(spread_mid["Noghreh"][t] * 100.0, 2))
            daily_p_shock.append(round(p_shock_s[t], 3))
            daily_usd_imp_prem.append(round(fx_prem_s[t] * 100.0, 2))
            daily_delta_gsr.append(round(delta_gsr_s[t] * 100.0, 2))
            daily_held_asset.append(held_asset)
            daily_usd_spot.append(round(usd_spot_s[t], 0))
            daily_gold_1g_irr.append(round(gold_1g_irr_s[t], 0))

    # -----------------------------------------------------------------------
    # 7. PERFORMANCE ANALYTICS (IRR & PURE GOLD-GRAMS)
    # -----------------------------------------------------------------------
    def calc_metrics(eq_irr: List[float], eq_grams: List[float]) -> Dict:
        tot_irr_pct = ((eq_irr[-1] / INITIAL_CAPITAL_IRR) - 1.0) * 100.0
        tot_grams_pct = ((eq_grams[-1] / bh_start_grams) - 1.0) * 100.0

        r_grams = [(eq_grams[i] / eq_grams[i - 1]) - 1.0 for i in range(1, len(eq_grams))]
        r_irr = [(eq_irr[i] / eq_irr[i - 1]) - 1.0 for i in range(1, len(eq_irr))]

        mg, sg = mean_std(r_grams)
        sharpe_grams = (mg / sg) * math.sqrt(TRADING_DAYS) if sg > 1e-12 else 0.0
        down_g = [x for x in r_grams if x < 0.0]
        dd_std_g = math.sqrt(sum(x * x for x in down_g) / max(len(r_grams), 1)) if down_g else 1e-9
        sortino_grams = (mg / dd_std_g) * math.sqrt(TRADING_DAYS)

        mi, si = mean_std(r_irr)
        rf_daily = (1.35 ** (1.0 / TRADING_DAYS)) - 1.0
        sharpe_irr = ((mi - rf_daily) / si) * math.sqrt(TRADING_DAYS) if si > 1e-12 else 0.0
        down_i = [x - rf_daily for x in r_irr if x < rf_daily]
        dd_std_i = math.sqrt(sum(x * x for x in down_i) / max(len(r_irr), 1)) if down_i else 1e-9
        sortino_irr = ((mi - rf_daily) / dd_std_i) * math.sqrt(TRADING_DAYS)

        def max_dd(series: List[float]) -> float:
            pk = series[0]
            mdd = 0.0
            for v in series:
                if v > pk:
                    pk = v
                dd = (v / pk) - 1.0
                if dd < mdd:
                    mdd = dd
            return mdd * 100.0

        return {
            "final_irr": round(eq_irr[-1], 0),
            "final_grams": round(eq_grams[-1], 2),
            "total_return_irr_pct": round(tot_irr_pct, 2),
            "total_return_grams_pct": round(tot_grams_pct, 2),
            "sharpe_irr": round(sharpe_irr, 2),
            "sortino_irr": round(sortino_irr, 2),
            "sharpe_grams": round(sharpe_grams, 2),
            "sortino_grams": round(sortino_grams, 2),
            "max_dd_irr_pct": round(max_dd(eq_irr), 2),
            "max_dd_grams_pct": round(max_dd(eq_grams), 2),
        }

    strat_m = calc_metrics(daily_equity_irr, daily_equity_grams)
    bh_m = calc_metrics(daily_bh_irr, daily_bh_grams)
    excess_metal_alpha_pct = round(strat_m["total_return_grams_pct"] - bh_m["total_return_grams_pct"], 2)

    wins = [tr for tr in trades if tr["realized_leg_grams_pct"] > 0]
    losses = [tr for tr in trades if tr["realized_leg_grams_pct"] <= 0]
    gross_win = sum(tr["realized_leg_grams_pct"] for tr in wins)
    gross_loss = abs(sum(tr["realized_leg_grams_pct"] for tr in losses))
    win_rate_pct = round((len(wins) / max(len(trades), 1)) * 100.0, 1)
    profit_factor = round(gross_win / max(gross_loss, 0.01), 2)
    avg_hold_days = round(sum(tr["hold_days"] for tr in trades) / max(len(trades), 1), 2)
    fee_drag_pct = round(((total_fee_drag_irr + total_storage_drag_irr) / INITIAL_CAPITAL_IRR) * 100.0, 2)

    # Bootstrap 95% CI on daily excess gold-gram returns (500 resamples)
    excess_daily = [
        (daily_equity_grams[i] / daily_equity_grams[i - 1]) - (daily_bh_grams[i] / daily_bh_grams[i - 1])
        for i in range(1, len(daily_equity_grams))
    ]
    boot_rng = random.Random(2026)
    boot_alphas: List[float] = []
    n_ex = len(excess_daily)
    for _ in range(500):
        cum = 1.0
        for _k in range(n_ex):
            cum *= 1.0 + excess_daily[boot_rng.randrange(n_ex)]
        boot_alphas.append((cum - 1.0) * 100.0)
    boot_alphas.sort()
    ci_low = round(boot_alphas[int(0.025 * len(boot_alphas))], 2)
    ci_high = round(boot_alphas[int(0.975 * len(boot_alphas))], 2)

    hmm_shock_days_pct = round((sum(1 for p in daily_p_shock if p >= 0.5) / len(daily_p_shock)) * 100.0, 1)

    marker_by_day: Dict[int, Dict] = {}
    for mk in daily_trade_markers:
        marker_by_day[mk["day"]] = mk

    chart_series = []
    for i in range(TRADING_DAYS):
        d_num = i + 1
        mk = marker_by_day.get(d_num)
        chart_series.append({
            "day": d_num,
            "heldAsset": daily_held_asset[i],
            "stratGrams": round(daily_equity_grams[i], 2),
            "bhGrams": round(daily_bh_grams[i], 2),
            "stratGramsPct": round(((daily_equity_grams[i] / bh_start_grams) - 1.0) * 100.0, 2),
            "bhGramsPct": round(((daily_bh_grams[i] / bh_start_grams) - 1.0) * 100.0, 2),
            "stratIrrB": round(daily_equity_irr[i] / 1e9, 3),
            "bhIrrB": round(daily_bh_irr[i] / 1e9, 3),
            "stratIrrExact": round(daily_equity_irr[i], 0),
            "bhIrrExact": round(daily_bh_irr[i], 0),
            "usdSpotIrr": daily_usd_spot[i],
            "gold1gIrr": daily_gold_1g_irr[i],
            "ayarZ": daily_ayar_z[i],
            "ayarPremiumPct": daily_ayar_b_pct[i],
            "noghrehPremiumPct": daily_noghreh_b_pct[i],
            "pShock": daily_p_shock[i],
            "fxPremPct": daily_usd_imp_prem[i],
            "deltaGsrPct": daily_delta_gsr[i],
            "tradeMarkerZ": mk["z"] if mk else None,
            "tradePair": mk["pair"] if mk else None,
        })

    # Per-asset microstructure & attribution diagnostics
    asset_diagnostics = []
    for sym in ALL_ASSETS:
        s_vals = [x * 100.0 for x in spread_mid[sym]]
        hl_vals = sorted([x for x in ou_hl_days[sym] if x < 50.0])
        med_hl = hl_vals[len(hl_vals) // 2] if hl_vals else None
        active_bars = sum(1 for t_idx in range(TOTAL_BARS) if sym not in IME_CERTS or bar_slot[t_idx] >= 12)
        depth_ok_bars = sum(
            1
            for t_idx in range(TOTAL_BARS)
            if (sym not in IME_CERTS or bar_slot[t_idx] >= 12)
            and spread_eff_buy[sym][t_idx] is not None
            and spread_eff_sell[sym][t_idx] is not None
        )
        halt_bars = sum(1 for x in spread_mid[sym] if sym not in IME_CERTS and x > SUPERVISORY_HALT_PREMIUM)
        asset_diagnostics.append({
            "asset": sym,
            "assetClass": "IME_Bullion_Certificate" if sym in IME_CERTS else ("Gold_ETF" if sym in GOLD_ETFS else "Silver_ETF"),
            "tradingWindowIrst": "12:00-15:00" if sym in IME_CERTS else "09:00-15:00",
            "oneWayFeePct": round((IME_ONE_WAY_FEE if sym in IME_CERTS else ETF_ONE_WAY_FEE) * 100.0, 3),
            "meanBubblePct": round(sum(s_vals) / max(len(s_vals), 1), 3),
            "minBubblePct": round(min(s_vals), 2),
            "maxBubblePct": round(max(s_vals), 2),
            "medianOuHalfLifeDays": round(med_hl, 2) if med_hl is not None else None,
            "supervisoryHaltBarsCount": halt_bars,
            "fiveLevelDepthPassRatePct": round((depth_ok_bars / max(active_bars, 1)) * 100.0, 1),
            "switchesEntered": sum(1 for tr in trades if tr["to_asset"] == sym),
            "switchesExited": sum(1 for tr in trades if tr["from_asset"] == sym),
            "daysHeldEod": sum(1 for h in daily_held_asset if h == sym),
        })

    shock_days_detected = sum(1 for p in daily_p_shock if p >= 0.5)

    return {
        "reportVersion": "1.0.0",
        "strategyName": "TSE/IME Regime-Switching Gold & Silver Statistical Arbitrage",
        "meta": {
            "seed": seed,
            "tradingDays": TRADING_DAYS,
            "intradayBars": TOTAL_BARS,
            "barIntervalMinutes": 15,
            "initialCapitalIrr": INITIAL_CAPITAL_IRR,
            "initialGoldGrams": round(bh_start_grams, 2),
            "targetOrderIrr": TARGET_ORDER_IRR,
            "initialUsdSpotIrr": round(usd_spot_s[0], 0),
            "finalUsdSpotIrr": round(usd_spot_s[-1], 0),
            "annualUsdInflationPct": round(((usd_spot_s[-1] / usd_spot_s[0]) - 1.0) * 100.0, 2),
            "hmmShockRegimeDaysPct": hmm_shock_days_pct,
            "supervisoryHaltFlagsCount": supervisory_halts_flagged,
            "depthRejectionsCount": depth_rejections,
            "ouHalfLifeRejectionsCount": ou_hl_rejections,
            "totalFeeDragIrr": round(total_fee_drag_irr, 0),
            "totalStorageCarryIrr": round(total_storage_drag_irr, 0),
        },
        "institutionalConstraints": {
            "longOnlySwitching": True,
            "etfRoundTripFeePct": round(ETF_ONE_WAY_FEE * 200.0, 3),
            "imeRoundTripFeePct": round(IME_ONE_WAY_FEE * 200.0, 3),
            "imeDailyStorageCarryPct": round(IME_DAILY_STORAGE_CARRY * 100.0, 4),
            "supervisoryHaltPremiumPct": round(SUPERVISORY_HALT_PREMIUM * 100.0, 2),
            "minNetAlphaThresholdPct": round(MIN_NET_ALPHA_THRESHOLD * 100.0, 2),
            "maxOuHalfLifeDays": MAX_OU_HALF_LIFE_DAYS,
            "targetOrderSizeIrr": TARGET_ORDER_IRR,
            "etfTradingHoursIrst": "09:00-15:00",
            "imeBullionHoursIrst": "12:00-15:00",
            "etfToBullionOverlapWindowIrst": "12:05-14:50",
            "executionLatencyBars": 1,
            "antiChurnCooldownBars": BARS_PER_DAY,
        },
        "hmmModel": {
            "states": ["State_0_Calm_MeanReverting", "State_1_FX_Shock_Trend"],
            "observations": ["abs_Delta_USD_spot", "normalized_ATR", "BVC_VPIN"],
            "transitionMatrixA": [[round(v, 4) for v in row] for row in hmm_params["A"]],
            "muCalmZ": [round(v, 4) for v in hmm_params["mu_calm"]],
            "muShockZ": [round(v, 4) for v in hmm_params["mu_shock"]],
            "weightsCalm": {
                "bubbleZScore": W_CALM[0],
                "orderBookLiquidityOfi": W_CALM[1],
                "ouHalfLifeHaltSafety": W_CALM[2],
                "crossAssetDeltaGsr": W_CALM[3],
                "fxMomentumToxicFlowBrake": W_CALM[4],
            },
            "weightsShock": {
                "bubbleZScore": W_SHOCK[0],
                "orderBookLiquidityOfi": W_SHOCK[1],
                "ouHalfLifeHaltSafety": W_SHOCK[2],
                "crossAssetDeltaGsr": W_SHOCK[3],
                "fxMomentumToxicFlowBrake": W_SHOCK[4],
            },
            "simulatedFxShockWindowsDays": [[lo + 1, hi + 1] for lo, hi in shock_windows],
            "detectedShockRegimeDays": shock_days_detected,
            "detectedCalmRegimeDays": TRADING_DAYS - shock_days_detected,
        },
        "strategy": strat_m,
        "benchmark": bh_m,
        "summary": {
            "excessMetalAlphaPct": excess_metal_alpha_pct,
            "excessMetalAlphaCi95Pct": [ci_low, ci_high],
            "totalTrades": len(trades),
            "winningTrades": len(wins),
            "losingTrades": len(losses),
            "winRatePct": win_rate_pct,
            "profitFactor": profit_factor,
            "avgHoldDays": avg_hold_days,
            "totalFeeDragPct": fee_drag_pct,
            "haltEscapeSwitches": sum(1 for tr in trades if tr["halt_escape"]),
        },
        "assetDiagnostics": asset_diagnostics,
        "allTrades": trades,
        "recentTrades": trades[-12:],
        "chartSeries": chart_series,
    }


if __name__ == "__main__":
    res = run_full_backtest(seed=140411)

    out_path = os.path.join(os.path.dirname(__file__), "..", "lib", "quant", "bullionStatArbResults.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=2)

    s = res["strategy"]
    b = res["benchmark"]
    sm = res["summary"]
    m = res["meta"]

    print("=" * 80)
    print("IRAN TSE/IME REGIME-SWITCHING GOLD/SILVER STAT-ARB BACKTEST (250d / 6,000 BARS)")
    print("=" * 80)
    print(f"Initial Capital        : {m['initialCapitalIrr']:,.0f} IRR ({m['initialGoldGrams']:.2f} g pure 24k Gold)")
    print(f"Annual USD/IRR Drift   : +{m['annualUsdInflationPct']:.2f}% | HMM Shock Regime: {m['hmmShockRegimeDaysPct']:.1f}% of days")
    print(f"Supervisory Halt Flags : {m['supervisoryHaltFlagsCount']} bars (>+6.0% iNAV) | Halt Escapes: {sm['haltEscapeSwitches']}")
    print(f"5-Level Depth Rejects  : {m['depthRejectionsCount']} | OU Half-Life (>5d) Rejects: {m['ouHalfLifeRejectionsCount']}")
    print("-" * 80)
    print(f"{'Metric':<36} | {'Regime-Switching Stat-Arb':>20} | {'Passive Gold B&H':>18}")
    print("-" * 80)
    print(f"{'Excess Metal Alpha (Gold Grams)':<36} | {sm['excessMetalAlphaPct']:>+19.2f}% | {'0.00%':>18}")
    ci_str = f"[{sm['excessMetalAlphaCi95Pct'][0]:+.2f}%, {sm['excessMetalAlphaCi95Pct'][1]:+.2f}%]"
    print(f"{'95% Bootstrap CI (Excess Grams)':<36} | {ci_str:>20} | {'—':>18}")
    print(f"{'Total Return (IRR %)':<36} | {s['total_return_irr_pct']:>+19.2f}% | {b['total_return_irr_pct']:>+17.2f}%")
    print(f"{'Total Return (Gold Grams %)':<36} | {s['total_return_grams_pct']:>+19.2f}% | {b['total_return_grams_pct']:>+17.2f}%")
    print(f"{'Final Wealth (Gold Grams)':<36} | {s['final_grams']:>18.2f} g | {b['final_grams']:>16.2f} g")
    print(f"{'Annualized Sharpe (IRR / Grams)':<36} | {s['sharpe_irr']:>8.2f} / {s['sharpe_grams']:<9.2f} | {b['sharpe_irr']:>7.2f} / {b['sharpe_grams']:<8.2f}")
    print(f"{'Annualized Sortino (IRR / Grams)':<36} | {s['sortino_irr']:>8.2f} / {s['sortino_grams']:<9.2f} | {b['sortino_irr']:>7.2f} / {b['sortino_grams']:<8.2f}")
    print(f"{'Max Drawdown (IRR %)':<36} | {s['max_dd_irr_pct']:>19.2f}% | {b['max_dd_irr_pct']:>17.2f}%")
    print(f"{'Max Drawdown (Gold Grams %)':<36} | {s['max_dd_grams_pct']:>19.2f}% | {b['max_dd_grams_pct']:>17.2f}%")
    print(f"{'Total Two-Legged Switches':<36} | {sm['totalTrades']:>20d} | {'1':>18}")
    print(f"{'Win Rate (%)':<36} | {sm['winRatePct']:>19.1f}% | {'—':>18}")
    print(f"{'Profit Factor':<36} | {sm['profitFactor']:>20.2f} | {'—':>18}")
    print(f"{'Avg Holding Time (Days)':<36} | {sm['avgHoldDays']:>20.2f} | {'250.00':>18}")
    print(f"{'Total Fee & Storage Drag (%)':<36} | {sm['totalFeeDragPct']:>19.2f}% | {'0.12%':>18}")
    print("=" * 80)
    print("\nLast 6 Executed Switches:")
    for tr in res["recentTrades"][-6:]:
        print(
            f"  Day {tr['day']:>3d} {tr['time']} | {tr['from_asset']:<13s} -> {tr['to_asset']:<13s} | "
            f"ExpEdge: {tr['expected_net_alpha_pct']:+5.2f}% | LegGrams: {tr['realized_leg_grams_pct']:+5.2f}% | "
            f"S_arb: {tr['s_arb']:+4.2f} | P_shock: {tr['p_shock']:.2f}"
        )
