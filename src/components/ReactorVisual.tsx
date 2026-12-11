"use client";

import React, { useMemo } from "react";

interface ReactorVisualProps {
  tier: number;
  cores: bigint;
  streak: number;
  fillRatio: number;
}

const C = 140; // centre of the 280×280 dial
const STREAK_SEGMENTS = 10;

// Round so server and client render identical attribute strings (avoids hydration mismatch)
const r2 = (n: number) => Math.round(n * 100) / 100;

function polar(r: number, deg: number) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: r2(C + r * Math.cos(rad)), y: r2(C + r * Math.sin(rad)) };
}

function arcPath(r: number, startDeg: number, endDeg: number) {
  const a = polar(r, startDeg);
  const b = polar(r, endDeg);
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${a.x} ${a.y} A ${r} ${r} 0 ${large} 1 ${b.x} ${b.y}`;
}

/** Hexagonal fuel-rod layout; each reactor level adds one ring of rods. */
function fuelRods(rings: number) {
  const spacing = Math.min(20, 52 / rings);
  const rods: { x: number; y: number; r: number }[] = [];
  for (let q = -rings; q <= rings; q++) {
    for (let r = -rings; r <= rings; r++) {
      if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) > rings) continue;
      rods.push({
        x: r2(C + spacing * (q + r / 2)),
        y: r2(C + spacing * ((r * Math.sqrt(3)) / 2)),
        r: r2(spacing * 0.36),
      });
    }
  }
  return rods;
}

/**
 * Top-down view of a pool-type reactor: fuel rods sitting in Cherenkov glow.
 * Outer arc = storage fill, ten segments = reinvest streak, rods = reactor level.
 */
export function ReactorVisual({ tier, cores, streak, fillRatio }: ReactorVisualProps) {
  const safeTier = Math.min(Math.max(tier, 0), 3);
  const active = cores > 0n;
  const full = fillRatio >= 0.95;
  const rods = useMemo(() => fuelRods(safeTier + 1), [safeTier]);

  const storageR = 112;
  const storageLen = 2 * Math.PI * storageR;
  const storageFill = active ? Math.max(0, Math.min(1, fillRatio)) * storageLen : 0;

  return (
    <svg
      viewBox="0 0 280 280"
      className="h-auto w-full max-w-[280px]"
      role="img"
      aria-label={`Reactor level ${safeTier + 1}, streak ${streak} of 10, storage ${Math.round(
        fillRatio * 100
      )}% full`}
    >
      <defs>
        <radialGradient id="cherenkov" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#cfe6ff" stopOpacity={active ? 1 : 0.12} />
          <stop offset="35%" stopColor="#6db3ff" stopOpacity={active ? 0.95 : 0.1} />
          <stop offset="75%" stopColor="#1f5fb8" stopOpacity={active ? 0.7 : 0.08} />
          <stop offset="100%" stopColor="#0c1a30" stopOpacity={active ? 0.9 : 0.4} />
        </radialGradient>
        <radialGradient id="rodShade" cx="35%" cy="30%" r="80%">
          <stop offset="0%" stopColor="#2a3546" />
          <stop offset="100%" stopColor="#0b111b" />
        </radialGradient>
      </defs>

      {/* Bezel and tick scale */}
      <circle cx={C} cy={C} r={134} fill="#19191b" stroke="rgba(237,237,237,0.08)" />
      {Array.from({ length: 60 }).map((_, i) => {
        const major = i % 5 === 0;
        const a = polar(major ? 121 : 124, i * 6);
        const b = polar(128, i * 6);
        return (
          <line
            key={i}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={major ? "#5b5b61" : "#38383c"}
            strokeWidth={major ? 1.5 : 1}
          />
        );
      })}

      {/* Storage arc */}
      <circle cx={C} cy={C} r={storageR} fill="none" stroke="#232325" strokeWidth={4} />
      <circle
        cx={C}
        cy={C}
        r={storageR}
        fill="none"
        stroke={full ? "#e0a849" : "#a1a1a6"}
        strokeWidth={4}
        strokeLinecap="round"
        strokeDasharray={`${storageFill} ${storageLen}`}
        transform={`rotate(-90 ${C} ${C})`}
        style={{ transition: "stroke-dasharray 300ms cubic-bezier(0.22, 1, 0.36, 1)" }}
      />

      {/* Ten streak segments */}
      {Array.from({ length: STREAK_SEGMENTS }).map((_, i) => {
        const start = i * 36 + 2.5;
        const end = (i + 1) * 36 - 2.5;
        return (
          <path
            key={i}
            d={arcPath(98, start, end)}
            fill="none"
            stroke={i < streak ? "#5aa7ff" : "#2c2c2f"}
            strokeWidth={6}
          />
        );
      })}

      {/* Core housing and pool */}
      <circle cx={C} cy={C} r={80} fill="#0f0f10" stroke="rgba(237,237,237,0.08)" />
      <circle cx={C} cy={C} r={72} fill="url(#cherenkov)" />

      {/* Fuel rods */}
      {rods.map((rod, i) => (
        <circle
          key={i}
          cx={rod.x}
          cy={rod.y}
          r={rod.r}
          fill="url(#rodShade)"
          stroke={active ? "rgba(207,230,255,0.35)" : "rgba(237,237,237,0.06)"}
          strokeWidth={0.75}
        />
      ))}
    </svg>
  );
}
