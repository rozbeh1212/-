"""
Comprehensive Unit & Zero-Look-Ahead Causality Test Suite for RegistryV10DataEngine.
"""

from __future__ import annotations

import datetime as dt
import io
import json
import math
import unittest
import zipfile
from typing import List

from registry_v10_data_engine import (
    RegistryV10DataEngine,
    iso_to_jalali,
    normalize_date_str,
    normalize_persian_text,
    parse_number,
    verify_zero_lookahead_causality,
)


def _to_persian_digits(text: str) -> str:
    return text.translate(str.maketrans("0123456789", "۰۱۲۳۴۵۶۷۸۹"))


def _build_synthetic_telegram_zip() -> bytes:
    """
    Constructs a realistic in-memory Telegram ZIP archive spanning 80 trading days
    (2024-09-20 -> 2025-01-15) across:
      - عیار (GOLD_BENCHMARK) starting on day 5 (tests strict zero-bfill!)
      - فولاد (STOCK) with pre-birth rows, Majma DPS event, unadjusted 2:1 split, locked queue, OWN flow
      - استیل (SECTOR_ETF) with Telegram-mangled filename PRICE_____.csv, comment header, NAV, pre-birth rows
      - سافرون (COMMODITY_ETF - SAFFRON) with Persian digits, harvest window (Aban/Azar), NAV
      - نقران (COMMODITY_ETF - SILVER) with pre-birth rows before 2024-11-01
      - MACRO.csv with sparse updates (tests strict as-of forward fill!)
      - quant_metadata.json + usd_metadata.txt
    """
    # Generate 90 weekday trading dates starting 2024-09-20
    dates: List[str] = []
    cur = dt.date(2024, 9, 20)
    while len(dates) < 90:
        if cur.weekday() not in (3, 4):  # Thu/Fri weekend in Iran (Sat-Wed trading)
            dates.append(cur.isoformat())
        cur += dt.timedelta(days=1)

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        # 1. quant_metadata.json & usd_metadata.txt
        zf.writestr(
            "quant_metadata.json",
            json.dumps(
                {
                    "engine": "TSETMC_TELEGRAM_EXPORTER",
                    "currency_unit": "RIAL",
                    "exported_at": dates[-1],
                },
                ensure_ascii=False,
            ),
        )
        zf.writestr("usd_metadata.txt", "usd_free=72500\nsource=telegram_bot\n")

        # 2. GOLD_BENCHMARK: عیار (intentionally starts at index 5 to test zero-bfill)
        ayar_lines = ["J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value"]
        g_price = 450_000.0  # Rials (= 45,000 Toman)
        for i in range(5, len(dates)):
            d = dates[i]
            jd = iso_to_jalali(d)
            g_price *= 1.0 + (0.004 if i % 3 != 0 else -0.002)
            vol = 20_000_000 + (i * 50_000)
            ayar_lines.append(
                f"{jd},{d},{g_price*0.995:.2f},{g_price*1.01:.2f},{g_price*0.99:.2f},"
                f"{g_price:.2f},{g_price:.2f},{g_price:.2f},{vol},{g_price*vol:.2f}"
            )
        zf.writestr("PRICE_عیار.csv", "\n".join(ayar_lines))

        # 3. STOCK: فولاد (with 2 pre-birth rows, Majma DPS at idx=30, Unadjusted 2:1 split at idx=55, Locked queue at idx=65)
        foolad_lines = ["J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value"]
        # Pre-birth rows (before 2007-03-11) — must be strictly dropped by PIT birth_date gate
        foolad_lines.append("1385-12-10,2007-03-01,1000,1050,980,1020,1020,1020,5000000,5100000000")
        foolad_lines.append("1385-12-15,2007-03-06,1020,1060,1000,1040,1040,1040,5100000,5304000000")

        own_foolad_lines = [
            "Date,retail_buy_count,inst_buy_count,retail_sell_count,inst_sell_count,"
            "retail_buy_vol,inst_buy_vol,retail_sell_vol,inst_sell_vol"
        ]

        f_raw = 5_000.0  # Rials (= 500 Toman)
        f_adj = 5_000.0
        for i, d in enumerate(dates):
            jd = iso_to_jalali(d)
            if i == 30:
                # Majma / AGM cash DPS event: Raw final drops 20% (1,000 Rials DPS), Adj Final stays continuous (+0.5%)
                f_raw = f_raw * 0.80
                f_adj = f_adj * 1.005
            elif i == 55:
                # Unadjusted 2:1 capital increase split: BOTH raw Final and Adj Final drop by 50% together!
                f_raw = f_raw * 0.50
                f_adj = f_adj * 0.50
            else:
                step = 0.006 if i % 4 != 0 else -0.004
                f_raw *= 1.0 + step
                f_adj *= 1.0 + step

            if i == 65:
                # Realistic TSE locked buy queue: all trades execute at upper limit (+3%)
                # with tiny volume, while Final moves modestly due to base-volume rule
                vol = 100_000
                limit_px = f_raw * 1.03
                op = limit_px
                hi = limit_px
                lo = limit_px
                cl = limit_px
            else:
                vol = 35_000_000 + (i % 7) * 1_500_000
                op = f_raw
                hi = f_raw * 1.02
                lo = f_raw * 0.98
                cl = f_raw * 1.002

            foolad_lines.append(
                f"{jd},{d},{op:.2f},{hi:.2f},{lo:.2f},{cl:.2f},{f_raw:.2f},{f_adj:.2f},{vol},{f_raw*vol:.2f}"
            )
            # Institutional accumulation vs retail distribution
            inst_b = vol * (0.55 if i % 2 == 0 else 0.30)
            inst_s = vol * (0.25 if i % 2 == 0 else 0.45)
            ret_b = vol - inst_b
            ret_s = vol - inst_s
            own_foolad_lines.append(
                f"{d.replace('-', '')},1200,15,1800,10,{ret_b:.0f},{inst_b:.0f},{ret_s:.0f},{inst_s:.0f}"
            )
        zf.writestr("PRICE_فولاد.csv", "\n".join(foolad_lines))
        zf.writestr("OWN_فولاد.csv", "\n".join(own_foolad_lines))

        # 4. SECTOR_ETF: استیل with Telegram-mangled filename (PRICE_____.csv) + comment header + NAV + pre-birth row
        steel_lines = [
            "# ticker: استيل",  # Arabic ي to test Persian normalization!
            "J-Date,Date,<TICKER>,Open,High,Low,Close,Final,Adj Final,Volume,Value,NAV",
            # Pre-birth row (before 2023-07-08) -> must be clipped!
            "1402-04-01,2023-06-22,استيل,10000,10200,9900,10100,10100,10100,1000000,10100000000,10050",
        ]
        s_price = 18_000.0  # Rials
        for i, d in enumerate(dates):
            jd = iso_to_jalali(d)
            s_price *= 1.0 + (0.005 if i % 3 != 1 else -0.003)
            nav = s_price * (0.98 if i != 40 else 0.65)  # Day 40 triggers NAV premium anomaly warning
            vol = 6_000_000 + i * 25_000
            steel_lines.append(
                f"{jd},{d},استيل,{s_price*0.995:.2f},{s_price*1.015:.2f},{s_price*0.985:.2f},"
                f"{s_price:.2f},{s_price:.2f},{s_price:.2f},{vol},{s_price*vol:.2f},{nav:.2f}"
            )
        zf.writestr("PRICE_____.csv", "\n".join(steel_lines))

        # 5. COMMODITY_ETF (Saffron): سافرون with Persian digits
        saff_lines = ["J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value,NAV"]
        saf_p = 320_000.0
        for i, d in enumerate(dates):
            jd = iso_to_jalali(d)
            saf_p *= 1.0 + (0.003 if i % 5 != 0 else -0.002)
            vol = 2_500_000 + i * 10_000
            row_str = (
                f"{jd},{d},{saf_p:.2f},{saf_p*1.01:.2f},{saf_p*0.99:.2f},"
                f"{saf_p:.2f},{saf_p:.2f},{saf_p:.2f},{vol},{saf_p*vol:.2f},{saf_p*0.99:.2f}"
            )
            saff_lines.append(_to_persian_digits(row_str))
        zf.writestr("PRICE_سافرون.csv", "\n".join(saff_lines))

        # 6. COMMODITY_ETF (Silver): نقران (includes pre-birth rows in Oct 2024 before 2024-11-01)
        silv_lines = ["J-Date,Date,Open,High,Low,Close,Final,Adj Final,Volume,Value,NAV"]
        sil_p = 950_000.0
        for i, d in enumerate(dates):
            jd = iso_to_jalali(d)
            sil_p *= 1.0 + (0.007 if i % 4 != 2 else -0.005)
            vol = 11_000_000 + i * 30_000
            silv_lines.append(
                f"{jd},{d},{sil_p:.2f},{sil_p*1.02:.2f},{sil_p*0.98:.2f},"
                f"{sil_p:.2f},{sil_p:.2f},{sil_p:.2f},{vol},{sil_p*vol:.2f},{sil_p*0.995:.2f}"
            )
        zf.writestr("PRICE_نقران.csv", "\n".join(silv_lines))

        # 7. Sparse MACRO.csv (starts at index 10, updates at index 45 and 75 -> tests causal as-of ffill!)
        macro_lines = [
            "Date,CPI,Akhza,FX,USD_Free,Gas,Crack",
            f"{dates[10]},310.5,31.5,51000,66000,0.13,18.4",
            f"{dates[45]},322.0,33.0,55000,70500,0.14,19.1",
            f"{dates[75]},335.0,34.5,61000,74000,0.14,20.2",
        ]
        zf.writestr("MACRO.csv", "\n".join(macro_lines))

    return buf.getvalue()


class TestRegistryV10DataEngine(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.zip_bytes = _build_synthetic_telegram_zip()
        cls.engine = RegistryV10DataEngine(strict_sanity_gate=True)
        cls.dataset = cls.engine.load_from_zip(cls.zip_bytes)

    def test_persian_and_date_utilities(self) -> None:
        self.assertEqual(normalize_persian_text("استيل\u200c"), "استیل")
        self.assertEqual(normalize_persian_text("شپديس كگل"), "شپدیس کگل")
        self.assertAlmostEqual(parse_number("۱۲٬۳۴۵.۶۷"), 12345.67, places=6)
        self.assertEqual(normalize_date_str("20241105"), "2024-11-05")
        self.assertEqual(normalize_date_str("۲۰۲۴/۱۱/۵"), "2024-11-05")
        # Known Jalali conversion: 2024-03-20 == 1403-01-01 (Nowruz 1403)
        self.assertEqual(iso_to_jalali("2024-03-20"), "1403-01-01")

    def test_telegram_zip_unpack_and_mangled_filename_resolution(self) -> None:
        ds = self.dataset
        self.assertTrue(ds.sanity_report.passed, msg=f"Errors: {ds.sanity_report.errors}")
        self.assertEqual(ds.gold_benchmark_symbol, "عیار")
        # All 5 assets unpacked including mangled PRICE_____.csv -> استیل
        for sym in ("عیار", "فولاد", "استیل", "سافرون", "نقران"):
            self.assertIn(sym, ds.per_symbol)
        self.assertEqual(ds.metadata["currency_hint"], "RIAL")
        self.assertEqual(ds.metadata["usd_metadata"].get("usd_free"), "72500")

    def test_split_and_dps_sanitizer_and_rial_to_toman(self) -> None:
        foolad = self.dataset.per_symbol["فولاد"]
        rep = self.dataset.sanity_report.symbol_reports["فولاد"]

        # Pre-birth rows before 2007-03-11 dropped
        self.assertEqual(rep.pre_birth_dropped, 2)
        self.assertEqual(len(foolad), 90)

        # Rial -> Toman conversion (5,000 Rials -> ~500 Tomans on bar 0)
        self.assertAlmostEqual(foolad[0].raw_final, 503.0, delta=5.0)

        # Majma DPS event at index 30 detected and cash DPS extracted
        majma_bar = foolad[30]
        self.assertTrue(majma_bar.is_majma_event)
        self.assertGreater(majma_bar.dps_amount, 50.0)
        self.assertAlmostEqual(majma_bar.net_return, 0.005, places=4)
        self.assertEqual(majma_bar.dps_lock_remaining_days, 120)
        self.assertEqual(foolad[31].dps_lock_remaining_days, 119)

        # Unadjusted 2:1 split at index 55 causally rescaled forward:
        # Raw board price halves, but sanitized adj_final stays smooth (0% artificial crash!)
        split_bar = foolad[55]
        prev_bar = foolad[54]
        self.assertTrue(split_bar.is_split_adjusted)
        self.assertAlmostEqual(split_bar.raw_final / prev_bar.raw_final, 0.50, places=4)
        self.assertAlmostEqual(split_bar.net_return, 0.0, places=4)
        self.assertAlmostEqual(split_bar.adj_final, prev_bar.adj_final, delta=1e-6)
        self.assertEqual(rep.split_events_sanitized, 1)
        self.assertEqual(rep.unadjusted_jumps_remaining, 0)

        # Locked buy queue detected at index 65
        self.assertTrue(foolad[65].is_locked_queue)
        self.assertTrue(foolad[65].is_locked_buy_queue)

        # OWN flow merged properly (100% coverage)
        self.assertAlmostEqual(rep.own_coverage_pct, 100.0, places=2)
        self.assertNotEqual(foolad[10].iofi, 0.0)

    def test_point_in_time_validation_for_stock_sector_etf_and_commodity_etf(self) -> None:
        reports = self.dataset.sanity_report.symbol_reports

        # 1. STOCK: statutory 0.5% sell tax & fee metadata
        foolad_bar = self.dataset.per_symbol["فولاد"][-1]
        self.assertEqual(foolad_bar.category, "STOCK")
        self.assertAlmostEqual(foolad_bar.sell_tax_rate, 0.005, places=6)
        self.assertAlmostEqual(foolad_bar.sell_fee_rate, 0.0088, places=6)

        # 2. SECTOR_ETF: pre-birth clipped, twin stock warning (کگل missing), NAV anomaly flagged, 0% sell tax
        steel_rep = reports["استیل"]
        self.assertEqual(steel_rep.category, "SECTOR_ETF")
        self.assertEqual(steel_rep.pre_birth_dropped, 1)
        self.assertEqual(steel_rep.twin_stock, "کگل")
        self.assertFalse(steel_rep.twin_stock_present)
        self.assertTrue(any(iss.code == "MISSING_TWIN_STOCK" for iss in steel_rep.issues))
        self.assertTrue(any(iss.code == "EXTREME_NAV_PREMIUM" for iss in steel_rep.issues))
        steel_bar = self.dataset.per_symbol["استیل"][-1]
        self.assertEqual(steel_bar.sell_tax_rate, 0.0)

        # 3. COMMODITY_ETF (Saffron): Persian digits parsed, harvest window flagged in Jalali months 8-9
        saff_bars = self.dataset.per_symbol["سافرون"]
        self.assertEqual(len(saff_bars), 90)
        self.assertTrue(any(b.in_saffron_harvest_window for b in saff_bars))
        self.assertTrue(any(not b.in_saffron_harvest_window for b in saff_bars))
        self.assertIsNotNone(saff_bars[-1].gold_to_commodity_ratio)

        # 4. COMMODITY_ETF (Silver): strict post-birth clipping (>= 2024-11-01)
        silver_rep = reports["نقران"]
        silver_bars = self.dataset.per_symbol["نقران"]
        self.assertEqual(silver_rep.category, "COMMODITY_ETF")
        self.assertGreater(silver_rep.pre_birth_dropped, 0)
        self.assertTrue(all(b.date >= "2024-11-01" for b in silver_bars))
        self.assertAlmostEqual(silver_bars[0].buy_fee_rate, 0.0012, places=6)

    def test_zero_bfill_for_gold_and_macro(self) -> None:
        foolad = self.dataset.per_symbol["فولاد"]
        # Gold benchmark starts at index 5 -> indices 0..4 MUST NOT have back-filled Gold prices!
        for i in range(5):
            self.assertFalse(foolad[i].gold_available)
            self.assertIsNone(foolad[i].gold_price)
            self.assertIsNone(foolad[i].gold_ratio)
            self.assertFalse(foolad[i].is_pit_tradable)
        # Index 5 onward has causal Gold benchmark
        self.assertTrue(foolad[5].gold_available)
        self.assertIsNotNone(foolad[5].gold_price)

        # Macro starts at index 10 -> indices 0..9 MUST have macro_cpi == 0.0 (NO bfill!)
        for i in range(10):
            self.assertEqual(foolad[i].macro_cpi, 0.0)
        self.assertAlmostEqual(foolad[10].macro_cpi, 310.5, places=4)
        self.assertAlmostEqual(foolad[44].macro_cpi, 310.5, places=4)
        self.assertAlmostEqual(foolad[45].macro_cpi, 322.0, places=4)

    def test_point_in_time_iterator_prevents_same_bar_lookahead(self) -> None:
        steps = list(self.dataset.iter_point_in_time())
        self.assertGreater(len(steps), 70)
        # First step has empty signal_bars (nothing known before t=0)
        self.assertEqual(len(steps[0].signal_bars), 0)
        # Every subsequent step's signal_bar date must be strictly < execution_bar date
        for step in steps[1:]:
            for sym, sig in step.signal_bars.items():
                self.assertLess(sig.date, step.date)
                if sym in step.execution_bars:
                    self.assertEqual(step.execution_bars[sym].date, step.date)

    def test_strict_zero_lookahead_prefix_truncation_invariance(self) -> None:
        """
        Proves mathematically that truncating the Telegram ZIP at multiple intermediate
        cutoffs (pre-Majma, on-Majma, pre-Split, post-Split, post-Silver-birth) produces
        BIT-FOR-BIT IDENTICAL FeatureBars across every symbol and every causal indicator
        (including Gold Ratio Z-250, Gold Value Percentile, VWMA, IOFI, Pearson, and
        window-local Spearman correlation).
        """
        cal = self.dataset.calendar
        cutoffs = [
            cal[15],  # early regime before Majma
            cal[28],  # around Majma DPS event
            cal[48],  # before unadjusted 2:1 split
            cal[60],  # after split & after Silver ETF birth date
            cal[78],  # late regime with full 60-bar Spearman/Pearson windows active
        ]
        ok, mismatches = verify_zero_lookahead_causality(self.zip_bytes, cutoffs)
        self.assertTrue(
            ok,
            msg=f"Look-ahead leak detected ({len(mismatches)} mismatches): {mismatches[:5]}",
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
