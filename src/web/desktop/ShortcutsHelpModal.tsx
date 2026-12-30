import { useEffect } from 'react';

interface ShortcutsHelpModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const SHORTCUTS: readonly { readonly keys: string; readonly label: string }[] = [
  { keys: '1 – 4', label: 'Switch Summary / Shifts / Expenses / Analytics' },
  { keys: '/', label: 'Focus table search input' },
  { keys: 'j / k  or  ↓ / ↑', label: 'Move active table row' },
  { keys: 'Space', label: 'Toggle row selection' },
  { keys: 'Enter', label: 'Inline edit focused row' },
  { keys: 'r', label: 'Open receipt lightbox (Expenses)' },
  { keys: '← / →', label: 'Previous / next receipt in lightbox' },
  { keys: 'Esc', label: 'Close modal or cancel inline edit' },
  { keys: '?', label: 'Show / hide this shortcut guide' },
  { keys: 'Ctrl/Cmd + Shift + L', label: 'Open Diagnostics' },
];

/** Concise keyboard shortcut overlay for Desktop Command Center power users. */
export function ShortcutsHelpModal({ open, onClose }: ShortcutsHelpModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="shortcuts-modal">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 className="desk-card-title" style={{ fontSize: 17 }}>Keyboard Shortcuts</h2>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <div>
          {SHORTCUTS.map((item) => (
            <div className="shortcuts-row" key={item.keys}>
              <span>{item.label}</span>
              <span className="desk-nav-kbd" style={{ marginLeft: 0 }}>
                {item.keys}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
