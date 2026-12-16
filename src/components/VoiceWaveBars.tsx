import React from 'react';

interface VoiceWaveBarsProps {
  level: number; // 0..1
  speaking: boolean;
  light?: boolean;
}

const BAR_WEIGHTS = [0.52, 0.9, 1.0, 0.82, 0.48];

export const VoiceWaveBars: React.FC<VoiceWaveBarsProps> = ({
  level,
  speaking,
  light = false,
}) => {
  const clamped = Math.max(0, Math.min(1, level));

  return (
    <span
      className="inline-flex items-center gap-[2.5px] h-3.5"
      aria-hidden="true"
    >
      {BAR_WEIGHTS.map((weight, idx) => {
        const activeBoost = speaking ? Math.max(0.28, clamped) : Math.max(0.14, clamped * 0.65);
        const pct = Math.min(100, Math.max(22, Math.round(activeBoost * weight * 100)));
        return (
          <span
            key={idx}
            className={`w-[2.5px] rounded-full transition-[height,background-color] duration-100 ${
              light
                ? speaking
                  ? 'bg-[#fffdf9]'
                  : 'bg-[#fffdf9]/70'
                : speaking
                ? 'bg-[#2e7d5b]'
                : 'bg-[#8a7868]/65'
            }`}
            style={{ height: `${pct}%` }}
          />
        );
      })}
    </span>
  );
};
