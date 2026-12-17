// Small inline icons: no icon font or extra request. They inherit the text color.

const common = {
  width: 22,
  height: 22,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  focusable: false,
};

export function LiveIcon() {
  return (
    <svg {...common}>
      {/* Central Ring/Dot */} <circle cx="12" cy="12" r="2" /> {/* Inner Left Arc */} <path
        d="M 8.5 8 A 5 5 0 0 0 8.5 16" /> {/* Inner Right Arc */} <path d="M 15.5 8 A 5 5 0 0 1 15.5 16" />
      {/* Outer Left Arc */} <path d="M 6 5.5 A 8.5 8.5 0 0 0 6 18.5" /> {/* Outer Right Arc */} <path
        d="M 18 5.5 A 8.5 8.5 0 0 1 18 18.5" />
    </svg>
  );
}
export function SessionsIcon() {
  return (
    <svg {...common}>
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  );
}

export function OverviewIcon() {
  return (
    <svg {...common}>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </svg>
  );
}

export function ProjectsIcon() {
  return (
    <svg {...common}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

export function RefreshIcon() {
  return (
    <svg {...common}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36M21 4v5h-5" />
    </svg>
  );
}

export function SunIcon() {
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  );
}

export function MoonIcon() {
  return (
    <svg {...common}>
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
  );
}

export function CloseIcon() {
  return (
    <svg {...common}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function ChevronIcon() {
  return (
    <svg {...common} width={16} height={16} strokeWidth={2.5}>
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

export function TooltipIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...props}>
      <circle cx="12" cy="12" r="10"></circle>
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path>
      <line x1="12" y1="17" x2="12.01" y2="17"></line>
    </svg>
  );
}

export function FilesIcon() {
  return (
    <svg {...common}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M12 17v-6m-3 3 3-3 3 3" />
    </svg>
  );
}

export function SettingsIcon() {
  return (
    <svg {...common}>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function TerminalIcon() {
  return (
    <svg {...common}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="m7 9 3 3-3 3M13 15h4" />
    </svg>
  );
}

export function ChevronDownIcon() {
  return (
    <svg {...common} width={20} height={20}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/** Two stacked windows: the switch-terminal button. */
export function SwitchTerminalIcon() {
  return (
    <svg {...common}>
      <rect x="3" y="7" width="14" height="13" rx="2" />
      <path d="M7 7V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-2" />
    </svg>
  );
}

/** A left chevron: the phone header's back button. */
export function ChevronLeftIcon() {
  return (
    <svg {...common} width={24} height={24}>
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

export function SendIcon() {
  return (
    <svg {...common} width={24} height={24}>
      <path d="M12 19V5M5 12l7-7 7 7" />
    </svg>
  );
}

export function ShieldIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} width={24} height={24} {...props}>
      <path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z" />
    </svg>
  );
}

// The small indicators of the phone Terminals list: they size themselves, 16 px unless given another.
const SMALL = { width: 16, height: 16 };

export function BranchIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...SMALL} {...props}>
      <circle cx="6" cy="6" r="2" />
      <circle cx="6" cy="18" r="2" />
      <circle cx="18" cy="8" r="2" />
      <path d="M6 8v8M18 10c0 4-6 3-12 6" />
    </svg>
  );
}

/** A chip: the model a session runs. */
export function ModelIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...SMALL} {...props}>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
    </svg>
  );
}

/** Stacked layers: a session's background tasks. */
export function TasksIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...SMALL} {...props}>
      <path d="m12 3 9 5-9 5-9-5z" />
      <path d="m3 13 9 5 9-5" />
    </svg>
  );
}

/** A cross: a background task that failed. */
export function CrossIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...SMALL} {...props}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

/** A tick: a background task that is done. */
export function CheckIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...SMALL} {...props}>
      <path d="m5 12 5 5 9-10" />
    </svg>
  );
}

export function PencilIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...SMALL} {...props}>
      <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
    </svg>
  );
}

export function EyeIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...SMALL} {...props}>
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function BanIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...SMALL} {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M5.6 5.6l12.8 12.8" />
    </svg>
  );
}

export function BoltIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...SMALL} {...props}>
      <path d="M13 2 4 14h7l-1 8 9-12h-7z" />
    </svg>
  );
}

export function MonitorIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...SMALL} {...props}>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  );
}

export function WarningIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...SMALL} {...props}>
      <path d="M12 3 2 20h20z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  );
}

export function FolderIcon(props?: React.SVGProps<SVGSVGElement>) {
  return (
    <svg {...common} {...SMALL} {...props}>
      <path d="M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

export function InfoIcon() {
  return (
    <svg {...common} width={24} height={24}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6M12 7.5h.01" />
    </svg>
  );
}

export function PlusIcon() {
  return (
    <svg {...common} width={20} height={20}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** A window with a side column: opens the list of terminals. */
export function SidebarIcon() {
  return (
    <svg {...common}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </svg>
  );
}
