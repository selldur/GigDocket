import { useEffect, type ReactNode } from 'react';

interface BottomSheetProps {
  readonly open: boolean;
  readonly titleId: string;
  readonly header: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/**
 * Clean Native iOS modal bottom sheet with drag grabber, backdrop tap dismiss,
 * and `Esc` keyboard dismissal. Registers zero listeners when closed.
 */
export function BottomSheet({
  open,
  titleId,
  header,
  onClose,
  children,
}: BottomSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="sheet-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="sheet-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="sheet-grabber-wrap" aria-hidden="true">
          <div className="sheet-grabber" />
        </div>
        <div className="sheet-header">{header}</div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}
