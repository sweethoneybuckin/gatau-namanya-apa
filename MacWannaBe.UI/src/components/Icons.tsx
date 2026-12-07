import React, { useId } from 'react';

interface IconProps {
  className?: string;
  size?: number;
}

interface VolumeIconProps extends IconProps {
  level?: number; // 0..100
}

const baseProps = (size = 18, className?: string) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  'aria-hidden': true as const,
  className,
});

export const HomeIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M10.7 3.6a2 2 0 0 1 2.6 0l6.6 5.6a2 2 0 0 1 .7 1.52V18.5A2.5 2.5 0 0 1 18.1 21H5.9a2.5 2.5 0 0 1-2.5-2.5v-7.78a2 2 0 0 1 .7-1.52l6.6-5.6Zm-.2 10.4a1.5 1.5 0 0 0-1.5 1.5V19h6v-3.5a1.5 1.5 0 0 0-1.5-1.5h-3Z"
      fill="currentColor"
    />
  </svg>
);

export const ControlIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M6.5 4h11a3.5 3.5 0 1 1 0 7h-11a3.5 3.5 0 1 1 0-7Zm1 1.75a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5ZM6.5 13h11a3.5 3.5 0 1 1 0 7h-11a3.5 3.5 0 1 1 0-7Zm10 1.75a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5Z"
      fill="currentColor"
    />
  </svg>
);

export const ShelfIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M6.5 4A3.5 3.5 0 0 0 3 7.5v9A3.5 3.5 0 0 0 6.5 20h11a3.5 3.5 0 0 0 3.5-3.5v-9A3.5 3.5 0 0 0 17.5 4h-11ZM5.2 7.5c0-.72.58-1.3 1.3-1.3h11c.72 0 1.3.58 1.3 1.3v4.8h-3.15a1.3 1.3 0 0 0-1.16.72l-.55 1.1a.6.6 0 0 1-.54.33h-2.8a.6.6 0 0 1-.54-.33l-.55-1.1a1.3 1.3 0 0 0-1.16-.72H5.2V7.5Z"
      fill="currentColor"
    />
  </svg>
);

export const TodoIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M7 3.5A3.5 3.5 0 0 0 3.5 7v10A3.5 3.5 0 0 0 7 20.5h10a3.5 3.5 0 0 0 3.5-3.5V7A3.5 3.5 0 0 0 17 3.5H7Zm9.53 6.28a1.1 1.1 0 0 0-1.56-1.56l-4.12 4.12-1.82-1.82a1.1 1.1 0 0 0-1.56 1.56l2.6 2.6a1.1 1.1 0 0 0 1.56 0l4.9-4.9Z"
      fill="currentColor"
    />
  </svg>
);

export const NotesIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M7 3A3.5 3.5 0 0 0 3.5 6.5v11A3.5 3.5 0 0 0 7 21h10a3.5 3.5 0 0 0 3.5-3.5v-11A3.5 3.5 0 0 0 17 3H7Zm1.25 4.8a1 1 0 0 0 0 2h7.5a1 1 0 1 0 0-2h-7.5Zm0 3.8a1 1 0 0 0 0 2h7.5a1 1 0 1 0 0-2h-7.5Zm0 3.8a1 1 0 0 0 0 2h4.6a1 1 0 1 0 0-2h-4.6Z"
      fill="currentColor"
    />
  </svg>
);

export const TimeIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 2.8a9.2 9.2 0 1 0 0 18.4 9.2 9.2 0 0 0 0-18.4Zm1.1 4.4a1.1 1.1 0 1 0-2.2 0v4.8c0 .38.19.73.5.93l3.1 2a1.1 1.1 0 1 0 1.2-1.84l-2.6-1.68V7.2Z"
      fill="currentColor"
    />
  </svg>
);

export const AlarmClockIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      d="M4.2 6.8a3.2 3.2 0 0 1 4.4-3.7l-4.2 4.2a3.2 3.2 0 0 1-.2-.5ZM19.8 6.8a3.2 3.2 0 0 0-4.4-3.7l4.2 4.2c.08-.16.15-.33.2-.5Z"
      fill="currentColor"
    />
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M12 4.6a8.2 8.2 0 1 0 0 16.4 8.2 8.2 0 0 0 0-16.4Zm1.05 3.9a1.05 1.05 0 1 0-2.1 0v4.35c0 .35.18.68.47.88l2.65 1.75a1.05 1.05 0 1 0 1.16-1.75l-2.18-1.44V8.5Z"
      fill="currentColor"
    />
    <path
      d="M6.6 19.2l-1.3 1.5M17.4 19.2l1.3 1.5"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
    />
  </svg>
);

export const SystemIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M6.2 4A3.2 3.2 0 0 0 3 7.2v9.6A3.2 3.2 0 0 0 6.2 20h11.6a3.2 3.2 0 0 0 3.2-3.2V7.2A3.2 3.2 0 0 0 17.8 4H6.2Zm9.32 4.35a1.1 1.1 0 0 1 .18 1.54l-2.85 3.7a1.1 1.1 0 0 1-1.56.18l-1.95-1.58-2.06 2.48a1.1 1.1 0 1 1-1.7-1.4l2.75-3.3a1.1 1.1 0 0 1 1.54-.15l1.94 1.57 2.17-2.82a1.1 1.1 0 0 1 1.54-.22Z"
      fill="currentColor"
    />
  </svg>
);

export const SettingsGearIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M10.45 2.75a1.5 1.5 0 0 1 1.48-1.25h.14a1.5 1.5 0 0 1 1.48 1.25l.3 1.7a7.8 7.8 0 0 1 1.72.72l1.46-.97a1.5 1.5 0 0 1 1.9.19l.1.1a1.5 1.5 0 0 1 .19 1.9l-.97 1.46c.3.55.55 1.12.72 1.72l1.7.3a1.5 1.5 0 0 1 1.25 1.48v.14a1.5 1.5 0 0 1-1.25 1.48l-1.7.3a7.8 7.8 0 0 1-.72 1.72l.97 1.46a1.5 1.5 0 0 1-.19 1.9l-.1.1a1.5 1.5 0 0 1-1.9.19l-1.46-.97a7.8 7.8 0 0 1-1.72.72l-.3 1.7a1.5 1.5 0 0 1-1.48 1.25h-.14a1.5 1.5 0 0 1-1.48-1.25l-.3-1.7a7.8 7.8 0 0 1-1.72-.72l-1.46.97a1.5 1.5 0 0 1-1.9-.19l-.1-.1a1.5 1.5 0 0 1-.19-1.9l.97-1.46a7.8 7.8 0 0 1-.72-1.72l-1.7-.3a1.5 1.5 0 0 1-1.25-1.48v-.14a1.5 1.5 0 0 1 1.25-1.48l1.7-.3c.17-.6.42-1.17.72-1.72l-.97-1.46a1.5 1.5 0 0 1 .19-1.9l.1-.1a1.5 1.5 0 0 1 1.9-.19l1.46.97c.55-.3 1.12-.55 1.72-.72l.3-1.7ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"
      fill="currentColor"
    />
  </svg>
);

export const WifiIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="17.1" r="1.9" fill="currentColor" />
    <path d="M 7.93 13.03 A 5.75 5.75 0 0 1 16.07 13.03" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    <path d="M 4.33 9.43 A 10.85 10.85 0 0 1 19.67 9.43" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
  </svg>
);

export const BluetoothIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      d="M 11.6 3.8 L 11.6 20.2 L 17.2 15.6 L 7.2 8.2 M 7.2 15.8 L 17.2 8.4 L 11.6 3.8"
      fill="currentColor"
      fillOpacity="0.28"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const AirplaneIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      d="M12 3a1.65 1.65 0 0 1 1.65 1.65v4.1l6.65 3.9a1.4 1.4 0 0 1 .7 1.21v.72a1 1 0 0 1-1.28.96L13.65 13.8v4.1l2 1.45a1 1 0 0 1 .42.81v.65a.75.75 0 0 1-.96.72L12 20.6l-3.11.93a.75.75 0 0 1-.96-.72v-.65a1 1 0 0 1 .42-.81l2-1.45v-4.1l-6.07 1.74a1 1 0 0 1-1.28-.96v-.72c0-.5.27-.96.7-1.21l6.65-3.9v-4.1A1.65 1.65 0 0 1 12 3Z"
      fill="currentColor"
    />
  </svg>
);

export const MoonIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      d="M19.8 14.55a.85.85 0 0 1 .72 1.19A8.7 8.7 0 1 1 9.26 3.48a.85.85 0 0 1 1.19.72 7.1 7.1 0 0 0 9.35 10.35Z"
      fill="currentColor"
    />
  </svg>
);

export const MicIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="8.6" y="3" width="6.8" height="11" rx="3.4" fill="currentColor" />
    <path d="M6.2 11.4a5.8 5.8 0 0 0 11.6 0" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    <path d="M12 17.4v3.1M8.8 20.6h6.4" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

export const MicOffIcon: React.FC<IconProps> = ({ size = 18, className }) => {
  const maskId = `mw-mic-off-${useId().replace(/:/g, '')}`;
  return (
    <svg {...baseProps(size, className)}>
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <path d="M 4.2 4.2 L 19.8 19.8" stroke="black" strokeWidth="4.6" strokeLinecap="round" />
        </mask>
      </defs>
      <g mask={`url(#${maskId})`}>
        <rect x="8.6" y="3" width="6.8" height="11" rx="3.4" fill="currentColor" />
        <path d="M6.2 11.4a5.8 5.8 0 0 0 11.6 0" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M12 17.4v3.1M8.8 20.6h6.4" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </g>
      <path d="M 4.2 4.2 L 19.8 19.8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
};

export const EyedropperIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      d="M15.4 3.9a3 3 0 0 1 4.24 4.24l-2.3 2.3.86.86a1.1 1.1 0 0 1 0 1.56l-.65.65a1.1 1.1 0 0 1-1.56 0l-.55-.55-5.75 5.75a3 3 0 0 1-1.65.84l-3.14.48a.95.95 0 0 1-1.08-1.08l.48-3.14a3 3 0 0 1 .84-1.65l5.75-5.75-.55-.55a1.1 1.1 0 0 1 0-1.56l.65-.65a1.1 1.1 0 0 1 1.56 0l.86.86 2.3-2.3Z"
      fill="currentColor"
    />
  </svg>
);

export const LockIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M7.5 10V7.8a4.5 4.5 0 1 1 9 0V10h.3A2.7 2.7 0 0 1 19.5 12.7v5.8a2.7 2.7 0 0 1-2.7 2.7H7.2a2.7 2.7 0 0 1-2.7-2.7v-5.8A2.7 2.7 0 0 1 7.2 10h.3Zm2.2 0h4.6V7.8a2.3 2.3 0 1 0-4.6 0V10Zm2.3 3.7a1.35 1.35 0 0 0-.75 2.47v1.18a.75.75 0 0 0 1.5 0v-1.18A1.35 1.35 0 0 0 12 13.7Z"
      fill="currentColor"
    />
  </svg>
);

export const ScreenRecordIcon: React.FC<IconProps> = ({ size = 20, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="8.8" stroke="currentColor" strokeWidth="2.3" />
    <circle cx="12" cy="12" r="4.6" fill="currentColor" />
  </svg>
);

export const TextScanIcon: React.FC<IconProps> = ({ size = 20, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      d="M4.5 8.5V6.8A2.3 2.3 0 0 1 6.8 4.5h1.7M15.5 4.5h1.7a2.3 2.3 0 0 1 2.3 2.3v1.7M19.5 15.5v1.7a2.3 2.3 0 0 1-2.3 2.3h-1.7M8.5 19.5H6.8a2.3 2.3 0 0 1-2.3-2.3v-1.7"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="round"
    />
    <rect x="7.8" y="8.2" width="8.4" height="2" rx="1" fill="currentColor" />
    <rect x="7.8" y="11.2" width="8.4" height="2" rx="1" fill="currentColor" />
    <rect x="7.8" y="14.2" width="5.6" height="2" rx="1" fill="currentColor" />
  </svg>
);

export const SunIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="4.6" fill="currentColor" />
    <path
      d="M12 2.8v2.1M12 19.1v2.1M2.8 12h2.1M19.1 12h2.1M5.5 5.5l1.5 1.5M17 17l1.5 1.5M18.5 5.5 17 7M7 17l-1.5 1.5"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinecap="round"
    />
  </svg>
);

export const VolumeOffIcon: React.FC<IconProps> = ({ size = 18, className }) => {
  const maskId = `mw-vol-off-${useId().replace(/:/g, '')}`;
  return (
    <svg {...baseProps(size, className)}>
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <path d="M 4.2 4.2 L 19.8 19.8" stroke="black" strokeWidth="4.6" strokeLinecap="round" />
        </mask>
      </defs>
      <path
        mask={`url(#${maskId})`}
        d="M4.6 9.3h3.2l4.5-3.8a1.1 1.1 0 0 1 1.8.85v11.3a1.1 1.1 0 0 1-1.8.85l-4.5-3.8H4.6A1.6 1.6 0 0 1 3 13.1v-2.2a1.6 1.6 0 0 1 1.6-1.6Z"
        fill="currentColor"
      />
      <path d="M 4.2 4.2 L 19.8 19.8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
};

export const VolumeIcon: React.FC<VolumeIconProps> = ({ size = 18, className, level = 100 }) => {
  const clamped = Math.max(0, Math.min(100, level));
  if (clamped <= 0) {
    return <VolumeOffIcon size={size} className={className} />;
  }
  const waveCount = clamped <= 33 ? 1 : clamped <= 66 ? 2 : 3;
  return (
    <svg {...baseProps(size, className)}>
      <path
        d="M4.1 9.3h2.9l4.2-3.6a1.05 1.05 0 0 1 1.75.82v11.0a1.05 1.05 0 0 1-1.75.82L7 14.7H4.1A1.6 1.6 0 0 1 2.5 13.1v-2.2a1.6 1.6 0 0 1 1.6-1.6Z"
        fill="currentColor"
      />
      {waveCount >= 1 && (
        <path d="M15.4 9.5a4.1 4.1 0 0 1 0 5" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
      )}
      {waveCount >= 2 && (
        <path d="M17.9 7.3a7.1 7.1 0 0 1 0 9.4" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
      )}
      {waveCount >= 3 && (
        <path d="M20.4 5.1a10.2 10.2 0 0 1 0 13.8" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
      )}
    </svg>
  );
};

export const PlayIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      d="M7.2 5.25a1.5 1.5 0 0 1 2.28-1.28l9.8 6.25a1.5 1.5 0 0 1 0 2.56l-9.8 6.25a1.5 1.5 0 0 1-2.28-1.28V5.25Z"
      fill="currentColor"
    />
  </svg>
);

export const PauseIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="5.8" y="4.5" width="4.8" height="15" rx="2" fill="currentColor" />
    <rect x="13.4" y="4.5" width="4.8" height="15" rx="2" fill="currentColor" />
  </svg>
);

export const PrevIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="4.5" y="5.5" width="3" height="13" rx="1.5" fill="currentColor" />
    <path
      d="M18.8 6.35a1.3 1.3 0 0 0-2-.09L9.4 11.05a1.15 1.15 0 0 0 0 1.9l7.4 4.79a1.3 1.3 0 0 0 2-1.09V6.35Z"
      fill="currentColor"
    />
  </svg>
);

export const NextIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="16.5" y="5.5" width="3" height="13" rx="1.5" fill="currentColor" />
    <path
      d="M5.2 6.35a1.3 1.3 0 0 1 2-.09l7.4 4.79a1.15 1.15 0 0 1 0 1.9l-7.4 4.79a1.3 1.3 0 0 1-2-1.09V6.35Z"
      fill="currentColor"
    />
  </svg>
);

export const RefreshIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M19.4 12a7.4 7.4 0 1 1-2.17-5.23" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M19.8 4.4v4.3h-4.3" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const FlagIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      d="M5.8 3.6a1.15 1.15 0 0 1 1.15 1.15V5h9.3a1.65 1.65 0 0 1 1.38 2.55L16.03 10l1.6 2.45a1.65 1.65 0 0 1-1.38 2.55h-9.3v4.25a1.15 1.15 0 1 1-2.3 0V4.75A1.15 1.15 0 0 1 5.8 3.6Z"
      fill="currentColor"
    />
  </svg>
);

export const TrashIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M9.6 3.2A1.8 1.8 0 0 0 7.8 5H5.2a1.1 1.1 0 1 0 0 2.2h13.6a1.1 1.1 0 1 0 0-2.2h-2.6a1.8 1.8 0 0 0-1.8-1.8H9.6ZM6.3 8.8l.78 10.1a2.4 2.4 0 0 0 2.4 2.2h5.04a2.4 2.4 0 0 0 2.4-2.2l.78-10.1H6.3Zm4.1 3a1 1 0 0 1 1 1v4.4a1 1 0 1 1-2 0v-4.4a1 1 0 0 1 1-1Zm3.2 0a1 1 0 0 1 1 1v4.4a1 1 0 1 1-2 0v-4.4a1 1 0 0 1 1-1Z"
      fill="currentColor"
    />
  </svg>
);

export const PlusIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
  </svg>
);

export const CheckIcon: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M5.5 12.6l4.1 4.2 8.9-9.4" stroke="currentColor" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const CloseIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
  </svg>
);

export const ChevronLeftIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M15 6l-6 6 6 6" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const ChevronRightIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const ChevronUpIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M6 15l6-6 6 6" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const SearchIcon: React.FC<IconProps> = ({ size = 20, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="10.8" cy="10.8" r="6.3" stroke="currentColor" strokeWidth="2.1" />
    <path d="M15.6 15.6L20 20" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

export const TaskViewIcon: React.FC<IconProps> = ({ size = 20, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3.2" y="5.2" width="11.6" height="9.2" rx="1.8" stroke="currentColor" strokeWidth="1.9" />
    <rect
      x="9.2"
      y="9.6"
      width="11.6"
      height="9.2"
      rx="1.8"
      fill="currentColor"
      fillOpacity="0.22"
      stroke="currentColor"
      strokeWidth="1.9"
    />
  </svg>
);

export const BatteryIcon: React.FC<IconProps> = ({ size = 18, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="2.5" y="7" width="16.5" height="10" rx="2.2" stroke="currentColor" strokeWidth="1.8" />
    <rect x="5" y="9.4" width="10" height="5.2" rx="1" fill="currentColor" />
    <path d="M21 10.2v3.6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

export const WindowsStartIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3" y="3" width="8.2" height="8.2" rx="1.2" fill="currentColor" />
    <rect x="12.8" y="3" width="8.2" height="8.2" rx="1.2" fill="currentColor" />
    <rect x="3" y="12.8" width="8.2" height="8.2" rx="1.2" fill="currentColor" />
    <rect x="12.8" y="12.8" width="8.2" height="8.2" rx="1.2" fill="currentColor" />
  </svg>
);

export const DesktopIcon: React.FC<IconProps> = ({ size = 22, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="3.5" y="4.5" width="17" height="11.5" rx="2" stroke="currentColor" strokeWidth="1.9" />
    <path d="M9 19.5h6M12 16v3.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
  </svg>
);

export const RecycleBinIcon: React.FC<IconProps> = ({ size = 26, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M5.5 7.5h13l-1.1 12.2a2 2 0 0 1-2 1.8H8.6a2 2 0 0 1-2-1.8L5.5 7.5Z" fill="#E9EEF4" stroke="#9AA7B8" strokeWidth="1.4" />
    <path d="M4.2 6.5h15.6" stroke="#C7D2E0" strokeWidth="2" strokeLinecap="round" />
    <path d="M10.2 12l1.8-2.6 1.8 2.6M14.3 15.8h-4.6M9.5 14.3l.6 1.5M14.5 14.3l-.6 1.5" stroke="#0A84FF" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const FileDocIcon: React.FC<IconProps> = ({ size = 20, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M7.2 3A2.7 2.7 0 0 0 4.5 5.7v12.6A2.7 2.7 0 0 0 7.2 21h9.6a2.7 2.7 0 0 0 2.7-2.7V9.1a2.7 2.7 0 0 0-.79-1.91l-3.4-3.4A2.7 2.7 0 0 0 13.4 3H7.2Zm6.3 2.1v3.4a1 1 0 0 0 1 1h3.4l-4.4-4.4Z"
      fill="currentColor"
    />
  </svg>
);

export const QuoteIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      d="M4.5 7.5A2.8 2.8 0 0 1 7.3 4.7h1.4a1.8 1.8 0 0 1 1.8 1.8v4.3c0 3.4-1.75 5.9-4.7 7.1a1.1 1.1 0 0 1-1.44-.6l-.4-1a1.05 1.05 0 0 1 .56-1.38c1.58-.7 2.4-1.8 2.55-3.32H6.5a2 2 0 0 1-2-2V7.5Zm9 0a2.8 2.8 0 0 1 2.8-2.8h1.4a1.8 1.8 0 0 1 1.8 1.8v4.3c0 3.4-1.75 5.9-4.7 7.1a1.1 1.1 0 0 1-1.44-.6l-.4-1a1.05 1.05 0 0 1 .56-1.38c1.58-.7 2.4-1.8 2.55-3.32h-.57a2 2 0 0 1-2-2V7.5Z"
      fill="currentColor"
    />
  </svg>
);

export const BellIcon: React.FC<IconProps> = ({ size = 16, className }) => (
  <svg {...baseProps(size, className)}>
    <path
      d="M12 2.8a1.4 1.4 0 0 1 1.4 1.4v.35a5.5 5.5 0 0 1 4.1 5.33c0 3.85 1.45 5.08 1.9 5.72a1 1 0 0 1-.82 1.58H5.42a1 1 0 0 1-.82-1.58c.45-.64 1.9-1.87 1.9-5.72a5.5 5.5 0 0 1 4.1-5.33V4.2A1.4 1.4 0 0 1 12 2.8Zm-2.5 16a2.6 2.6 0 0 0 5 0h-5Z"
      fill="currentColor"
    />
  </svg>
);

export const BellOffIcon: React.FC<IconProps> = ({ size = 16, className }) => {
  const maskId = `mw-bell-off-${useId().replace(/:/g, '')}`;
  return (
    <svg {...baseProps(size, className)}>
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <path d="M 4.2 4.2 L 19.8 19.8" stroke="black" strokeWidth="4.6" strokeLinecap="round" />
        </mask>
      </defs>
      <path
        mask={`url(#${maskId})`}
        d="M12 2.8a1.4 1.4 0 0 1 1.4 1.4v.35a5.5 5.5 0 0 1 4.1 5.33c0 3.85 1.45 5.08 1.9 5.72a1 1 0 0 1-.82 1.58H5.42a1 1 0 0 1-.82-1.58c.45-.64 1.9-1.87 1.9-5.72a5.5 5.5 0 0 1 4.1-5.33V4.2A1.4 1.4 0 0 1 12 2.8Zm-2.5 16a2.6 2.6 0 0 0 5 0h-5Z"
        fill="currentColor"
      />
      <path d="M 4.2 4.2 L 19.8 19.8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
};

export const AppleCursorIcon: React.FC<IconProps> = ({ size = 32, className }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" className={className}>
    <path
      d="M7 4L24.5 18.2L16.8 19.1L20.3 26.8L16.7 28.4L13.1 20.6L7.5 25.4L7 4Z"
      fill="#0A0A0C"
      stroke="#FFFFFF"
      strokeWidth="2.1"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * Clean vector placeholder tiles for Dock preview apps before native Windows icon extraction connects.
 */
export const DockAppGlyph: React.FC<{ iconKey: string; size?: number }> = ({
  iconKey,
  size = 38,
}) => {
  switch (iconKey) {
    case 'edge':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <defs>
            <linearGradient id="mwEdgeGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#35C1F1" />
              <stop offset="100%" stopColor="#0D63C9" />
            </linearGradient>
          </defs>
          <circle cx="24" cy="24" r="21" fill="url(#mwEdgeGrad)" />
          <path d="M14 27c1-8 9-13 17-10 5 2 8 6 7 11-5-1-10-1-14 2-3 2-3 6 0 8-7 0-11-5-10-11Z" fill="#7CE4A3" fillOpacity="0.92" />
        </svg>
      );
    case 'explorer':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <rect x="4" y="10" width="40" height="30" rx="6" fill="#F2B830" />
          <path d="M4 16a6 6 0 0 1 6-6h10l4 5h14a6 6 0 0 1 6 6v13a6 6 0 0 1-6 6H10a6 6 0 0 1-6-6V16Z" fill="#FFD45A" />
          <rect x="16" y="31" width="16" height="9" rx="2" fill="#1877D2" />
        </svg>
      );
    case 'whatsapp':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <rect x="4" y="4" width="40" height="40" rx="11" fill="#25D366" />
          <path
            d="M24 12a11.5 11.5 0 0 0-9.9 17.3L12.5 36l6.9-1.8A11.5 11.5 0 1 0 24 12Z"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="2.8"
            strokeLinejoin="round"
          />
          <path d="M19.8 19.6c.4-.9.9-.9 1.4-.9l.9.1c.3.1.6.7.8 1.3.2.5.1.9-.2 1.2l-.6.7c.7 1.4 1.9 2.5 3.3 3.2l.7-.6c.3-.3.7-.4 1.2-.2.6.2 1.2.5 1.3.8l.1.9c0 .5 0 1-.9 1.4-.9.4-2.5.3-4.6-.8-2.1-1.1-3.8-2.8-4.8-4.9-1.1-2-1.2-3.6-.8-4.5Z" fill="#FFFFFF" />
        </svg>
      );
    case 'discord':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <rect x="4" y="4" width="40" height="40" rx="11" fill="#5865F2" />
          <path d="M16 17c2.5-1.2 5.2-1.6 8-1.6s5.5.4 8 1.6c2.2 3.4 3.2 7.5 3 12-2.2 1.7-4.8 2.8-7.5 3.3l-1.4-2.2c-1.4.3-2.8.3-4.2 0l-1.4 2.2c-2.7-.5-5.3-1.6-7.5-3.3-.2-4.5.8-8.6 3-12Z" fill="#FFFFFF" />
          <circle cx="19.5" cy="24.5" r="2.2" fill="#5865F2" />
          <circle cx="28.5" cy="24.5" r="2.2" fill="#5865F2" />
        </svg>
      );
    case 'vscode':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <rect x="4" y="4" width="40" height="40" rx="11" fill="#182232" />
          <path d="M33 10l6 3v22l-6 3-17-14 17-14Z" fill="#22A6F2" />
          <path d="M11 17l4-2 18 17-6 3L11 17Z" fill="#007ACC" />
          <path d="M11 31l4 2 18-17-6-3-16 18Z" fill="#4FC1FF" />
        </svg>
      );
    case 'word':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <rect x="12" y="6" width="30" height="36" rx="5" fill="#2B7CD3" />
          <rect x="12" y="15" width="30" height="9" fill="#1A5FB4" />
          <rect x="12" y="24" width="30" height="9" fill="#14488E" />
          <rect x="5" y="14" width="20" height="20" rx="4" fill="#103E7E" />
          <text x="15" y="29" textAnchor="middle" fill="#FFFFFF" fontWeight="700" fontSize="13">
            W
          </text>
        </svg>
      );
    case 'photos':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <rect x="5" y="7" width="38" height="34" rx="8" fill="#1C3F7A" />
          <circle cx="32" cy="17" r="4" fill="#FFD166" />
          <path d="M8 35l10-12 8 9 5-6 9 9v2a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4v-2Z" fill="#4CC9F0" />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
          <rect x="5" y="5" width="38" height="38" rx="10" fill="#2E323D" />
          <circle cx="24" cy="24" r="8" fill="#A8A8B3" />
        </svg>
      );
  }
};
