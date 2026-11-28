'use client';

import React, { useMemo, useState } from 'react';
import { EquityPoint } from '@/lib/quant/types';

interface EquityChartProps {
  curve: EquityPoint[];
  applesToApplesGold: boolean;
  strategyLabel?: string;
}

function formatBillions(v: number): string {
  return (v / 1_000_000_000).toFixed(1);
}

export default function EquityChart({
  curve,
  applesToApplesGold,
  strategyLabel = 'سبد بنکدار V27',
}: EquityChartProps) {
  const [mode, setMode] = useState<'nominal' | 'real'>('nominal');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  // Downsample smoothly to <= 160 points for crisp SVG rendering while preserving endpoints
  const sampled = useMemo(() => {
    if (curve.length <= 160) return curve;
    const step = Math.ceil(curve.length / 160);
    const out: EquityPoint[] = [];
    for (let i = 0; i < curve.length; i += step) {
      out.push(curve[i]);
    }
    if (out[out.length - 1] !== curve[curve.length - 1]) {
      out.push(curve[curve.length - 1]);
    }
    return out;
  }, [curve]);

  const width = 920;
  const height = 310;
  const padL = 62;
  const padR = 20;
  const padT = 20;
  const padB = 34;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const { stratVals, goldVals, minVal, maxVal, stratPath, goldPath, ddAreaPath, yTicks } =
    useMemo(() => {
      if (sampled.length === 0) {
        return {
          stratVals: [],
          goldVals: [],
          minVal: 0,
          maxVal: 1,
          stratPath: '',
          goldPath: '',
          ddAreaPath: '',
          yTicks: [],
        };
      }
      const sVals = sampled.map((p) =>
        mode === 'nominal' ? p.totalEquity : p.realEquity
      );
      const gVals = sampled.map((p) =>
        mode === 'nominal' ? p.goldBenchmark : p.realGoldBenchmark
      );

      const all = [...sVals, ...gVals];
      const rawMin = Math.min(...all);
      const rawMax = Math.max(...all);
      const span = Math.max(1e9, rawMax - rawMin);
      const lo = Math.max(0, rawMin - span * 0.08);
      const hi = rawMax + span * 0.08;

      const xAt = (idx: number) =>
        padL + (idx / Math.max(1, sampled.length - 1)) * innerW;
      const yAt = (val: number) =>
        padT + innerH - ((val - lo) / (hi - lo)) * innerH;

      const sPath = sVals
        .map((v, idx) => `${idx === 0 ? 'M' : 'L'} ${xAt(idx).toFixed(1)} ${yAt(v).toFixed(1)}`)
        .join(' ');
      const gPath = gVals
        .map((v, idx) => `${idx === 0 ? 'M' : 'L'} ${xAt(idx).toFixed(1)} ${yAt(v).toFixed(1)}`)
        .join(' ');

      // Drawdown ribbon scaled along bottom 25% of chart
      const ddMax = 35;
      const ddPts = sampled
        .map((p, idx) => {
          const ddY =
            padT + innerH - (Math.min(ddMax, p.drawdownPct) / ddMax) * (innerH * 0.25);
          return `${idx === 0 ? 'M' : 'L'} ${xAt(idx).toFixed(1)} ${ddY.toFixed(1)}`;
        })
        .join(' ');
      const ddArea = `${ddPts} L ${xAt(sampled.length - 1).toFixed(1)} ${(
        padT + innerH
      ).toFixed(1)} L ${padL} ${(padT + innerH).toFixed(1)} Z`;

      const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
        val: lo + (hi - lo) * t,
        y: yAt(lo + (hi - lo) * t),
      }));

      return {
        stratVals: sVals,
        goldVals: gVals,
        minVal: lo,
        maxVal: hi,
        stratPath: sPath,
        goldPath: gPath,
        ddAreaPath: ddArea,
        yTicks: ticks,
      };
    }, [sampled, mode, innerW, innerH]);

  const activePoint =
    hoverIdx !== null && sampled[hoverIdx]
      ? sampled[hoverIdx]
      : sampled[sampled.length - 1];
  const activeStrat =
    hoverIdx !== null && stratVals[hoverIdx] !== undefined
      ? stratVals[hoverIdx]
      : stratVals[stratVals.length - 1] ?? 0;
  const activeGold =
    hoverIdx !== null && goldVals[hoverIdx] !== undefined
      ? goldVals[hoverIdx]
      : goldVals[goldVals.length - 1] ?? 0;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            منحنی رشد سرمایه در برابر بنچمارک طلا و تورم (CPI)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {applesToApplesGold
              ? 'مقایسه هم‌تراز (Apples-to-Apples): کسر مستمری ماهانه تعدیل‌شده از هر دو مسیر'
              : 'مقایسه اسمی با بنچمارک ۶۶B طلا'}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setMode('nominal')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'nominal'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            ارزش اسمی (میلیارد تومان)
          </button>
          <button
            type="button"
            onClick={() => setMode('real')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'real'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            قدرت خرید واقعی (Nominal / CPI)
          </button>
        </div>
      </div>

      {/* Live readout bar */}
      {activePoint && (
        <div className="flex flex-wrap items-center gap-6 py-3 text-xs text-slate-600 border-b border-slate-100">
          <div>
            <span className="text-slate-400">تاریخ شمسی: </span>
            <span dir="ltr" className="inline-block font-mono tabular-nums font-medium text-slate-900">
              {activePoint.jDate}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-teal-700 inline-block" />
            <span>{strategyLabel}: </span>
            <span dir="ltr" className="inline-block font-mono tabular-nums font-semibold text-teal-800">
              {formatBillions(activeStrat)} B
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-amber-600 inline-block" />
            <span>بنچمارک طلا: </span>
            <span dir="ltr" className="inline-block font-mono tabular-nums font-semibold text-amber-800">
              {formatBillions(activeGold)} B
            </span>
          </div>
          <div>
            <span className="text-slate-400">افت از قله: </span>
            <span dir="ltr" className="inline-block font-mono tabular-nums font-medium text-rose-700">
              -{activePoint.drawdownPct.toFixed(2)}%
            </span>
          </div>
        </div>
      )}

      <div className="mt-3 w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto min-w-[600px]"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            if (sampled.length === 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * width;
            const ratio = Math.max(0, Math.min(1, (relX - padL) / innerW));
            setHoverIdx(Math.round(ratio * (sampled.length - 1)));
          }}
        >
          {/* Horizontal grid lines */}
          {yTicks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={padL}
                x2={width - padR}
                y1={tick.y}
                y2={tick.y}
                stroke="#e2e8f0"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 8}
                y={tick.y + 4}
                textAnchor="end"
                className="fill-slate-400 text-[10px] font-mono tabular-nums"
              >
                {formatBillions(tick.val)}B
              </text>
            </g>
          ))}

          {/* Drawdown subtle shadow */}
          {ddAreaPath && <path d={ddAreaPath} fill="#e11d48" fillOpacity={0.09} />}

          {/* Gold Benchmark Line */}
          {goldPath && (
            <path
              d={goldPath}
              fill="none"
              stroke="#d97706"
              strokeWidth={1.8}
              strokeDasharray="5 3"
            />
          )}

          {/* Strategy Line */}
          {stratPath && (
            <path
              d={stratPath}
              fill="none"
              stroke="#0f766e"
              strokeWidth={2.4}
            />
          )}

          {/* Hover vertical guide */}
          {hoverIdx !== null && sampled[hoverIdx] && (
            <line
              x1={padL + (hoverIdx / Math.max(1, sampled.length - 1)) * innerW}
              x2={padL + (hoverIdx / Math.max(1, sampled.length - 1)) * innerW}
              y1={padT}
              y2={padT + innerH}
              stroke="#64748b"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
          )}

          {/* X-axis Jalali date labels */}
          {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
            const pIdx = Math.min(
              sampled.length - 1,
              Math.floor(t * (sampled.length - 1))
            );
            const pt = sampled[pIdx];
            if (!pt) return null;
            const x = padL + t * innerW;
            return (
              <text
                key={idx}
                x={x}
                y={height - 10}
                textAnchor="middle"
                className="fill-slate-500 text-[10px] font-mono tabular-nums"
              >
                {pt.jDate.slice(0, 7)}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
