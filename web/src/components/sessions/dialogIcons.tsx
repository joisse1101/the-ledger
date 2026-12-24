// The icons of the flag and Continue dialogs' alerts and status lines.

function Icon({ path, size = 16 }: { path: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

export const TickIcon = () => <Icon size={18} path="M5 12.5l4.5 4.5L19 7.5" />;
export const WarningIcon = () => <Icon path="M12 4 2 20h20zM12 10v4M12 17h.01" />;
export const NoticeIcon = () => <Icon path="M12 8v5M12 16h.01M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z" />;
export const InfoIcon = () => <Icon path="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01" />;
export const ArrowIcon = () => <Icon path="M5 12h14M13 6l6 6-6 6" />;
