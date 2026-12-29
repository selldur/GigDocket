interface LoadErrorBoxProps {
  readonly message: string;
  readonly onRetry: () => void;
  readonly onOpenDiagnostics: () => void;
}

/** Shared error state panel with Retry and Open Diagnostics actions. */
export function LoadErrorBox({
  message,
  onRetry,
  onOpenDiagnostics,
}: LoadErrorBoxProps) {
  return (
    <section className="surface state-box" role="alert">
      <p className="muted" style={{ margin: 0 }}>
        {message}
      </p>
      <div className="state-actions">
        <button type="button" className="btn-secondary" onClick={onRetry}>
          Retry
        </button>
        <button
          type="button"
          className="btn-ghost"
          onClick={onOpenDiagnostics}
        >
          Open Diagnostics
        </button>
      </div>
    </section>
  );
}
