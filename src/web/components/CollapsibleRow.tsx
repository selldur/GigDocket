import { useState, type ReactNode } from 'react';
import { ChevronIcon } from './Icons.js';

interface CollapsibleRowProps {
  readonly title: string;
  readonly subtitle: string;
  readonly valueText?: string;
  readonly defaultOpen?: boolean;
  readonly children: ReactNode;
}

/**
 * Inset-grouped iOS disclosure row that keeps secondary tools tucked away
 * until tapped.
 */
export function CollapsibleRow({
  title,
  subtitle,
  valueText,
  defaultOpen = false,
  children,
}: CollapsibleRowProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <section className="surface collapsible-row">
      <button
        type="button"
        className="collapsible-trigger"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <div className="collapsible-main">
          <div className="row-title">{title}</div>
          <div className="row-sub">{subtitle}</div>
        </div>
        <div className="collapsible-meta">
          {valueText && (
            <span className="collapsible-value tabular">{valueText}</span>
          )}
          <ChevronIcon open={open} />
        </div>
      </button>
      {open && <div className="collapsible-body">{children}</div>}
    </section>
  );
}
