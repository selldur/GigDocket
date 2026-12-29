interface TabIconProps {
  readonly filled?: boolean;
}

interface ChevronIconProps {
  readonly open?: boolean;
}

/** SF-Symbols-style chart card icon for the Today tab. */
export function TodayIcon({ filled = false }: TabIconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {filled ? (
        <>
          <rect x="2.5" y="3.5" width="19" height="17" rx="4.2" fill="currentColor" />
          <path
            d="M7.5 14.2l2.7-2.7 2.2 2.2 4.1-4.1"
            stroke="var(--surface, #fff)"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <>
          <rect x="3" y="4" width="18" height="16" rx="3.8" stroke="currentColor" strokeWidth="1.8" />
          <path
            d="M7.5 14.2l2.7-2.7 2.2 2.2 4.1-4.1"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
}

/** SF-Symbols-style vehicle icon for the Shifts tab. */
export function ShiftsIcon({ filled = false }: TabIconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {filled ? (
        <>
          <path
            d="M5 16.5L6.4 10.4A2 2 0 0 1 8.35 8.9h7.3a2 2 0 0 1 1.95 1.5L19 16.5a1.4 1.4 0 0 1-1.4 1.6H6.4A1.4 1.4 0 0 1 5 16.5Z"
            fill="currentColor"
          />
          <path d="M8.8 8.9l1.1-3h4.2l1.1 3H8.8Z" fill="currentColor" />
          <circle cx="8" cy="14.2" r="1.35" fill="var(--surface, #fff)" />
          <circle cx="16" cy="14.2" r="1.35" fill="var(--surface, #fff)" />
        </>
      ) : (
        <>
          <path
            d="M5 16.5h14l-1.4-6.1A2 2 0 0 0 15.65 8.9h-7.3a2 2 0 0 0-1.95 1.5L5 16.5Z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M8.8 8.9l1.1-3h4.2l1.1 3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="8" cy="14.2" r="1.35" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="16" cy="14.2" r="1.35" stroke="currentColor" strokeWidth="1.6" />
        </>
      )}
    </svg>
  );
}

/** SF-Symbols-style receipt icon for the Expenses tab. */
export function ExpensesIcon({ filled = false }: TabIconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {filled ? (
        <>
          <path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2v-17Z" fill="currentColor" />
          <path d="M9 8.5h6M9 12h6M9 15.5h3.5" stroke="var(--surface, #fff)" strokeWidth="1.8" strokeLinecap="round" />
        </>
      ) : (
        <>
          <path
            d="M6 3.5h12v17l-3-2-3 2-3-2-3 2v-17Z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M9 8.5h6M9 12h6M9 15.5h3.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

/** User profile icon. */
export function UserIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="3.8" />
      <path d="M4.5 20c0-3.3 3.4-6 7.5-6s7.5 2.7 7.5 6" />
    </svg>
  );
}

/** Pulse/waveform icon for Diagnostics. */
export function DiagIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="3.5 13.5 7.8 13.5 10.2 7.5 13.8 16.5 16.2 11.5 20.5 11.5" />
    </svg>
  );
}

/** Sign-out doorway icon. */
export function LogoutIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

/** Close (X) icon for sheets and modals. */
export function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

/** Copy-to-clipboard icon. */
export function CopyIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="9" width="11.5" height="11.5" rx="2.4" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4.5a2 2 0 0 1 2-2h8.5a2 2 0 0 1 2 2V5.5" />
    </svg>
  );
}

/** Download/export icon. */
export function DownloadIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

/** Pencil edit icon. */
export function EditIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

/** Trash delete icon. */
export function TrashIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="3 6 5 6 21 6" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

/** Small receipt attachment icon. */
export function ReceiptIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 2.5v19l2.5-1.5 2.5 1.5 2.5-1.5 2.5 1.5 2.5-1.5 2.5 1.5v-19L17 4l-2.5-1.5L12 4 9.5 2.5 7 4 4.5 2.5Z" />
      <path d="M8.5 8h7M8.5 12h7M8.5 15.8h4.5" />
    </svg>
  );
}

/** Magnifying glass search icon. */
export function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <line x1="20" y1="20" x2="16.2" y2="16.2" />
    </svg>
  );
}

/** Filter sliders icon. */
export function FilterIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="7" y1="12" x2="17" y2="12" />
      <line x1="10" y1="18" x2="14" y2="18" />
    </svg>
  );
}

/** Disclosure chevron that rotates smoothly when `open` is true. */
export function ChevronIcon({ open = false }: ChevronIconProps) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={open ? 'chevron-icon is-open' : 'chevron-icon'}
    >
      <polyline points="9 6 15 12 9 18" />
    </svg>
  );
}

/** Calm minimal road illustration for empty shift/expense states. */
export function EmptyRoadIllustration() {
  return (
    <svg width="72" height="56" viewBox="0 0 72 56" fill="none" aria-hidden="true">
      <rect x="6" y="8" width="60" height="40" rx="12" fill="currentColor" fillOpacity="0.08" />
      <path
        d="M26 42L32 14H40L46 42"
        stroke="currentColor"
        strokeOpacity="0.34"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <line x1="36" y1="20" x2="36" y2="25" stroke="currentColor" strokeOpacity="0.54" strokeWidth="2.4" strokeLinecap="round" />
      <line x1="36" y1="30" x2="36" y2="36" stroke="currentColor" strokeOpacity="0.54" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}
