interface CsvImportMobileNoticeProps {
  readonly entityType: 'shift' | 'expense';
}

/**
 * Static, calm notice for the mobile PWA. Importing is a desktop-only flow
 * (full column mapping, dry-run preview, presets); mobile keeps the
 * read-only ledger and simply points users to a larger screen.
 */
export function CsvImportMobileNotice({ entityType }: CsvImportMobileNoticeProps) {
  return (
    <div className="import-mobile-notice" role="status">
      <strong>CSV import is a desktop feature</strong>
      <p>
        To import {entityType === 'shift' ? 'shifts' : 'expenses'} from a CSV file, open GigDocket on a
        computer (desktop view, 960&nbsp;px or wider). You&apos;ll get column mapping,
        a validation preview, duplicate detection, and saved presets.
      </p>
      <p className="import-mobile-notice-tip">Your existing entries stay fully editable on mobile — nothing changes here.</p>
    </div>
  );
}
