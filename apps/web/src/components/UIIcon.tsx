import { CircuitGlyph } from "./CircuitGlyph";

/** Original stroke icons for application controls; circuit symbols have their own semantics. */
const shapes = {
  fork: <><circle cx="6" cy="5" r="2" /><circle cx="18" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><path d="M6 7v10m12-10v1a5 5 0 0 1-5 5h-2a5 5 0 0 0-5 5" /></>,
  pin: <path d="M8 3h8m-7 0v6l-4 5v1h14v-1l-4-5V3m-3 12v6" />,
  attach: (
    <path d="m20 11-8.5 8.5a6 6 0 0 1-8.5-8.5l8.5-8.5a4 4 0 0 1 5.7 5.7l-8.5 8.5a2 2 0 0 1-2.9-2.8l8-8" />
  ),
  projectPanel: (
    <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /><path fill="currentColor" opacity=".2" d="M4 5h5v14H4z" /></>
  ),
  bottomPanel: (
    <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 14h18" /><path fill="currentColor" opacity=".2" d="M4 14h16v5H4z" /></>
  ),
  changes: (
    <>
      <path d="M5 3h10l4 4v14H5zM14 3v5h5M9 10h4m-2-2v4m-2 4h6" />
    </>
  ),
  server: (
    <>
      <rect x="3" y="4" width="18" height="6" rx="2" />
      <rect x="3" y="14" width="18" height="6" rx="2" />
      <path d="M7 7h1M7 17h1" />
    </>
  ),
  terminal: (
    <>
      <rect x="2.5" y="4" width="19" height="16" rx="3" />
      <path d="m6.5 9 3 3-3 3m6 0h4" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10" width="14" height="11" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2" />
    </>
  ),
  warning: (
    <>
      <path d="m10.2 4-8 14a2 2 0 0 0 1.8 3h16a2 2 0 0 0 1.8-3l-8-14a2 2 0 0 0-3.6 0Z" />
      <path d="M12 9v4m0 3v.1" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 7v5h-5M4 17v-5h5" />
      <path d="M6.2 6a8 8 0 0 1 13.5 4M4.3 14a8 8 0 0 0 13.5 4" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="13" rx="2" />
      <path d="M15 4V3H4v13h1" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 5 5" />
    </>
  ),
  undo: (
    <>
      <path d="m8 5-5 5 5 5" />
      <path d="M3 10h10a7 7 0 0 1 7 7v2" />
    </>
  ),
  redo: (
    <>
      <path d="m16 5 5 5-5 5" />
      <path d="M21 10H11a7 7 0 0 0-7 7v2" />
    </>
  ),
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  moveUp: <path d="M12 20V4m-6 6 6-6 6 6" />,
  trash: (
    <>
      <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
    </>
  ),
  download: (
    <>
      <path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4" />
    </>
  ),
  save: (
    <>
      <path d="M14 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V10l-7-7Z" />
      <path d="M8 3v6h8M7 21v-7h10v7" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h16M4 17h16" />
      <circle cx="9" cy="7" r="2.5" fill="var(--surface, #2d2d30)" />
      <circle cx="15" cy="17" r="2.5" fill="var(--surface, #2d2d30)" />
    </>
  ),
  expand: <path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6" />,
  restore: <path d="M3 9h6V3m6 0v6h6M9 21v-6H3m18 0h-6v6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  tree: (
    <>
      <path d="M5 4v14h5M5 8h5M15 8h5M15 18h5" />
      <path d="M10 5h5v6h-5zm0 10h5v6h-5z" />
    </>
  ),
  file: (
    <>
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Z" />
      <path d="M14 3v6h6" />
    </>
  ),
  newFolder: (
    <path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z M12 10v7m-3.5-3.5h7" />
  ),
  folder: (
    <path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
  ),
  collapse: <path d="m11 7-5 5 5 5m7-10-5 5 5 5" />,
  layers: <path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5" />,
  plug: <path d="M8 3v5m8-5v5M5 8h14m-2 0v3a5 5 0 0 1-10 0V8m5 8v5" />,
  chevron: <path d="m9 5 7 7-7 7" />,
  code: <path d="m8 6-6 6 6 6m8-12 6 6-6 6m-3-16-2 20" />,
  circuit: <CircuitGlyph compact />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6m0-10v.1" />
    </>
  ),
  book: (
    <>
      <path d="M12 5v16M3 4h5a4 4 0 0 1 4 2 4 4 0 0 1 4-2h5v15h-5a5 5 0 0 0-4 2 5 5 0 0 0-4-2H3Z" />
    </>
  ),
  edit: <path d="m14 6 4 4M4 20l4.5-1L20 7.5 16.5 4 5 15.5 4 20Z" />,
  moon: <path d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
    </>
  ),
  play: <path d="m8 4 12 8-12 8Z" />,
  follow: (
    <>
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2" />
      <path d="M12 2v3m0 14v3M2 12h3m14 0h3" />
    </>
  ),
  arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  more: (
    <>
      <circle cx="5" cy="12" r=".9" fill="currentColor" />
      <circle cx="12" cy="12" r=".9" fill="currentColor" />
      <circle cx="19" cy="12" r=".9" fill="currentColor" />
    </>
  ),
  tasks: <path d="m3 6 1.5 1.5L8 4m-5 8 1.5 1.5L8 10m-5 8 1.5 1.5L8 16M11 6h10m-10 6h10m-10 6h10" />,
  check: <path d="m4 12 5 5L20 6" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 6v6l4 2" />
    </>
  ),
  workspace: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M9 9v11" />
    </>
  ),
} satisfies Record<string, React.ReactNode>;
export type UIIconName = keyof typeof shapes;
export function UIIcon({
  name,
  size = 16,
  className = "",
}: {
  name: UIIconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={`fq-ui-icon ${className}`}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {shapes[name]}
    </svg>
  );
}
