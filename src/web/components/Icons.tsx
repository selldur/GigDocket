interface TabIconProps {
  readonly filled?: boolean;
}

interface ChevronIconProps {
  readonly open?: boolean;
}

/** Cohesive hex-framed home icon for the Hive tab. */
export function TodayIcon({ filled = false }: TabIconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {filled ? (
        <>
          <path
            d="M12 2.2L20.5 7.1V16.9L12 21.8L3.5 16.9V7.1L12 2.2Z"
            fill="currentColor"
          />
          <path
            d="M8.4 12.2L12 9.1L15.6 12.2V15.6H8.4V12.2Z"
            fill="var(--surface)"
          />
        </>
      ) : (
        <>
          <path
            d="M12 2.6L20.1 7.3V16.7L12 21.4L3.9 16.7V7.3L12 2.6Z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path
            d="M8.4 12.4L12 9.2L15.6 12.4V15.6H8.4V12.4Z"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
}

/** Cohesive hex-accented route & vehicle icon for the Shifts tab. */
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
          <path d="M8 12.8L9.3 13.55V15.05L8 15.8L6.7 15.05V13.55L8 12.8Z" fill="var(--surface)" />
          <path d="M16 12.8L17.3 13.55V15.05L16 15.8L14.7 15.05V13.55L16 12.8Z" fill="var(--surface)" />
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
          <path d="M8 12.8L9.3 13.55V15.05L8 15.8L6.7 15.05V13.55L8 12.8Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M16 12.8L17.3 13.55V15.05L16 15.8L14.7 15.05V13.55L16 12.8Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        </>
      )}
    </svg>
  );
}

/** Cohesive hex-framed receipt icon for the Expenses tab. */
export function ExpensesIcon({ filled = false }: TabIconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {filled ? (
        <>
          <path
            d="M12 2.2L20.5 7.1V16.9L12 21.8L3.5 16.9V7.1L12 2.2Z"
            fill="currentColor"
          />
          <path
            d="M8.2 7.2H15.8V16.8L14 15.6L12 16.8L10 15.6L8.2 16.8V7.2Z"
            fill="var(--surface)"
          />
          <path d="M10.1 10.2H13.9M10.1 12.8H12.9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </>
      ) : (
        <>
          <path
            d="M6.2 3.6H17.8V20.4L15 18.6L12 20.4L9 18.6L6.2 20.4V3.6Z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M9.2 8.4H14.8M9.2 11.8H14.8M9.2 15.2H12.6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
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

/** Hex-framed pulse icon for Diagnostics & Analytics. */
export function DiagIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 2.6L20.1 7.3V16.7L12 21.4L3.9 16.7V7.3L12 2.6Z" />
      <polyline points="6.8 12.5 9.2 12.5 10.9 8.8 13.1 15.2 14.8 11.5 17.2 11.5" strokeWidth="1.7" />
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

/** Calm hex-framed route illustration for empty Hive/Shifts/Expenses states. */
export function EmptyRoadIllustration() {
  return (
    <svg width="68" height="68" viewBox="0 0 68 68" fill="none" aria-hidden="true">
      <path
        d="M34 4L60 19V49L34 64L8 49V19L34 4Z"
        fill="var(--accent-soft)"
        stroke="var(--accent)"
        strokeOpacity="0.48"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M23 44 C23 36 45 36 45 26"
        stroke="var(--accent-text)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeDasharray="3.5 3.5"
      />
      <circle cx="23" cy="44" r="3.4" fill="var(--accent)" />
      <path
        d="M45 19 C42.2 19 40 21.1 40 23.8 C40 27.1 45 31.4 45 31.4 C45 31.4 50 27.1 50 23.8 C50 21.1 47.8 19 45 19 Z"
        fill="var(--positive)"
      />
      <circle cx="45" cy="23.8" r="1.8" fill="var(--surface)" />
    </svg>
  );
}
