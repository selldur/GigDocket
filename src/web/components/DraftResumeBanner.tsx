import { formatDraftAge } from '../utils/draftCheckpoint.js';

interface DraftResumeBannerProps {
  readonly savedAt: number;
  readonly onResume: () => void;
  readonly onDiscard: () => void;
}

/** Explicit opt-in banner for restoring a locally saved form draft. */
export function DraftResumeBanner({
  savedAt,
  onResume,
  onDiscard,
}: DraftResumeBannerProps) {
  const age = formatDraftAge(savedAt);

  return (
    <div className="draft-banner" role="status" aria-live="polite">
      <span className="draft-banner-text">Saved draft from {age}.</span>
      <div className="draft-banner-actions">
        <button type="button" className="btn-secondary" onClick={onResume}>
          Resume
        </button>
        <button type="button" className="btn-ghost" onClick={onDiscard}>
          Discard
        </button>
      </div>
    </div>
  );
}
