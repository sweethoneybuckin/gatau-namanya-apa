import React from 'react';
import { useApp } from '../../../context/AppContext';

interface SparklineCardProps {
  id: string;
  title: string;
  valueLabel: string;
  detailLabel?: string;
  values: number[];
  maxVal?: number;
  strokeColor: string;
  isLiquid: boolean;
}

const SparklineCard: React.FC<SparklineCardProps> = ({
  id,
  title,
  valueLabel,
  detailLabel,
  values,
  maxVal = 100,
  strokeColor,
  isLiquid,
}) => {
  const width = 200;
  const height = 100;
  const hasData = values.length > 0;
  const safeValues =
    values.length > 1 ? values : values.length === 1 ? [values[0], values[0]] : [0, 0];
  const gradId = `mw-sys-grad-${id}`;

  // True 0% -> bottom edge (y = 100), 100% -> top edge (y = 0) across the full container height
  const points = safeValues.map((v, idx) => {
    const x = (idx / (safeValues.length - 1)) * width;
    const clamped = Math.max(0, Math.min(maxVal, v));
    const ratio = clamped / maxVal;
    const y = Math.max(2, Math.min(height - 1, height - ratio * (height - 4) - 2));
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const polylinePoints = points.join(' ');
  const areaPoints = `0,${height} ${polylinePoints} ${width},${height}`;

  return (
    <div
      className={`relative flex flex-col justify-between rounded-[16px] overflow-hidden ${
        isLiquid ? 'liquid-frosted-surface' : 'bg-[#141418]'
      }`}
    >
      {/* Full-height background sparkline accurately scaled 0-100% of container height */}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 w-full h-full"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.34" />
            <stop offset="72%" stopColor={strokeColor} stopOpacity="0.1" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Subtle 50% midpoint guide so high/low usage is immediately readable */}
        <line
          x1="0"
          y1={height / 2}
          x2={width}
          y2={height / 2}
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="1"
          strokeDasharray="3 4"
          vectorEffect="non-scaling-stroke"
        />

        {hasData && (
          <>
            <polygon points={areaPoints} fill={`url(#${gradId})`} />
            <polyline
              points={polylinePoints}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2.2"
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}
      </svg>

      {/* Top metric readout */}
      <div className="relative z-10 px-3 pt-2.5">
        <p className="text-[11px] font-medium text-white/90 truncate">{title}</p>
        <p className="text-[19px] font-semibold tabular-nums text-white leading-tight mt-0.5">
          {valueLabel}
        </p>
      </div>

      {/* Bottom detail label */}
      <div className="relative z-10 px-3 pb-2">
        {detailLabel && (
          <p className="text-[10px] font-medium text-white/85 truncate">{detailLabel}</p>
        )}
      </div>
    </div>
  );
};

export const SystemPanel: React.FC = () => {
  const { settings, metrics, metricsHistory } = useApp();
  const isLiquid = settings.islandTheme === 'liquid';

  return (
    <div className="h-full grid grid-cols-4 gap-2.5">
      <SparklineCard
        id="cpu"
        title="CPU"
        valueLabel={`${metrics.cpuPercent}%`}
        detailLabel={`${metrics.cpuThreads} threads`}
        values={metricsHistory.cpu}
        strokeColor="#5AC8FA"
        isLiquid={isLiquid}
      />

      <SparklineCard
        id="memory"
        title="Memory"
        valueLabel={`${metrics.memoryPercent}%`}
        detailLabel={`${metrics.memoryUsedGb}/${metrics.memoryTotalGb} GB`}
        values={metricsHistory.memory}
        strokeColor="#30D158"
        isLiquid={isLiquid}
      />

      <SparklineCard
        id="disk"
        title="Disk"
        valueLabel={`${metrics.diskPercent}%`}
        detailLabel={`${metrics.diskFreeGb} GB Free`}
        values={metricsHistory.disk}
        strokeColor="#FF9F0A"
        isLiquid={isLiquid}
      />

      <SparklineCard
        id="temperature"
        title="Temperature"
        valueLabel={metrics.temperatureC !== null ? `${metrics.temperatureC}°C` : 'N/A'}
        detailLabel={
          metrics.temperatureC !== null
            ? (metrics.temperatureNote ?? 'System Thermal')
            : 'No thermal sensor'
        }
        values={metricsHistory.temperature}
        maxVal={100}
        strokeColor="#FF6961"
        isLiquid={isLiquid}
      />
    </div>
  );
};
