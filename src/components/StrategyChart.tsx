"use client";

import React from "react";

export interface StrategySeries {
  id: string;
  values: number[]; // cumulative SOL withdrawn, index = day (0..days)
}

interface StrategyChartProps {
  series: StrategySeries[];
  selectedId: string;
  days: number;
}

const W = 520;
const H = 208;
const PAD = { top: 12, right: 12, bottom: 28, left: 44 };

const NEUTRALS = ["#6b6b72", "#46464c"];

function niceStep(raw: number) {
  if (raw <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}

/** Step chart of SOL withdrawn over time, one line per strategy. */
export function StrategyChart({ series, selectedId, days }: StrategyChartProps) {
  const maxVal = Math.max(0.01, ...series.flatMap((s) => s.values));
  const step = niceStep(maxVal / 4);
  const yMax = Math.ceil(maxVal / step) * step;
  const ticks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step);

  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const x = (d: number) => PAD.left + (d / days) * innerW;
  const y = (v: number) => PAD.top + innerH - (v / yMax) * innerH;

  const pathFor = (values: number[]) => {
    let d = `M ${x(0)} ${y(values[0])}`;
    for (let i = 1; i < values.length; i++) {
      d += ` H ${x(i)} V ${y(values[i])}`;
    }
    return d;
  };

  const dayLabels = [0, 7, 14, 21, 28].filter((d) => d <= days);
  if (!dayLabels.includes(days)) dayLabels.push(days);

  const ordered = [
    ...series.filter((s) => s.id !== selectedId),
    ...series.filter((s) => s.id === selectedId),
  ];
  const selected = series.find((s) => s.id === selectedId);
  const decimals = yMax < 1 ? 2 : yMax < 10 ? 1 : 0;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full"
      role="img"
      aria-label="SOL withdrawn over time for each strategy"
    >
      {ticks.map((t) => (
        <g key={t}>
          <line
            x1={PAD.left}
            x2={W - PAD.right}
            y1={y(t)}
            y2={y(t)}
            stroke="rgba(237,237,237,0.06)"
          />
          <text
            x={PAD.left - 8}
            y={y(t) + 4}
            textAnchor="end"
            className="fill-fg-3 font-mono"
            fontSize={11}
          >
            {t.toFixed(decimals)}
          </text>
        </g>
      ))}

      {dayLabels.map((d) => (
        <text
          key={d}
          x={x(d)}
          y={H - 8}
          textAnchor={d === 0 ? "start" : d === days ? "end" : "middle"}
          className="fill-fg-3 font-mono"
          fontSize={11}
        >
          {d === 0 ? "Day 0" : `${d}`}
        </text>
      ))}

      {ordered.map((s) => {
        const isSel = s.id === selectedId;
        const neutralIdx = series.filter((o) => o.id !== selectedId).indexOf(s);
        return (
          <path
            key={s.id}
            d={pathFor(s.values)}
            fill="none"
            stroke={isSel ? "#5aa7ff" : NEUTRALS[neutralIdx] ?? NEUTRALS[1]}
            strokeWidth={isSel ? 2 : 1.5}
            strokeLinejoin="round"
          />
        );
      })}

      {selected && (
        <circle
          cx={x(days)}
          cy={y(selected.values[selected.values.length - 1])}
          r={3.5}
          fill="#5aa7ff"
          stroke="#19191b"
          strokeWidth={2}
        />
      )}
    </svg>
  );
}

export const STRATEGY_SWATCH = { selected: "#5aa7ff", neutrals: NEUTRALS };
