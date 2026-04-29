"use client";

interface ElevationSample {
  elevation: number; // metres
}

interface Props {
  data: ElevationSample[];
  totalGainFt: number;
  totalLossFt: number;
}

export default function ElevationChart({ data, totalGainFt, totalLossFt }: Props) {
  if (data.length < 2) return null;

  const elevFt = data.map((d) => d.elevation * 3.28084);
  const minFt = Math.min(...elevFt);
  const maxFt = Math.max(...elevFt);
  const range = maxFt - minFt || 1;

  const W = 240;
  const H = 72;
  const PAD_TOP = 6;
  const chartH = H - PAD_TOP;

  const pts = elevFt.map((e, i) => ({
    x: (i / (elevFt.length - 1)) * W,
    y: PAD_TOP + chartH - ((e - minFt) / range) * chartH,
  }));

  const lineD = pts
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
  const areaD = `${lineD} L${W},${H} L0,${H}Z`;

  return (
    <div className="px-4 py-3 border-b border-gray-200 bg-white">
      {/* Header row */}
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm font-semibold text-gray-700">Elevation</p>
        <div className="flex gap-2 text-xs font-medium">
          <span className="text-green-600">↑ {totalGainFt.toLocaleString()} ft</span>
          <span className="text-gray-300">·</span>
          <span className="text-red-400">↓ {totalLossFt.toLocaleString()} ft</span>
        </div>
      </div>

      {/* Chart */}
      <svg
        width="100%"
        viewBox={`0 0 ${W} ${H}`}
        className="block overflow-visible"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="elevGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f97316" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#f97316" stopOpacity="0.03" />
          </linearGradient>
        </defs>
        <path d={areaD} fill="url(#elevGrad)" />
        <path
          d={lineD}
          fill="none"
          stroke="#f97316"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>

      {/* Min / max labels */}
      <div className="flex justify-between text-xs text-gray-400 mt-1">
        <span>{Math.round(minFt).toLocaleString()} ft</span>
        <span>{Math.round(maxFt).toLocaleString()} ft</span>
      </div>
    </div>
  );
}
