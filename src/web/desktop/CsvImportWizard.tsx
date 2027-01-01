import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  ColumnMapping,
  ImportEntityType,
  ImportPreset,
  ImportPreviewResult,
} from '../api/importTypes.js';
import { CloseIcon } from '../components/Icons.js';
import { ImportHistoryPanel } from './ImportHistoryPanel.js';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]):not([hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

const SHIFT_FIELDS: readonly { readonly key: string; readonly label: string; readonly required?: boolean }[] = [
  { key: 'date', label: 'Date', required: true },
  { key: 'platform', label: 'Platform', required: true },
  { key: 'startOdometer', label: 'Start odometer', required: true },
  { key: 'endOdometer', label: 'End odometer', required: true },
  { key: 'gross', label: 'Gross pay', required: true },
  { key: 'tips', label: 'Tips' },
  { key: 'stops', label: 'Stops' },
  { key: 'notes', label: 'Notes' },
];

const EXPENSE_FIELDS: readonly { readonly key: string; readonly label: string; readonly required?: boolean }[] = [
  { key: 'date', label: 'Date', required: true },
  { key: 'category', label: 'Category', required: true },
  { key: 'amount', label: 'Amount', required: true },
  { key: 'store', label: 'Store / merchant' },
  { key: 'location', label: 'Location' },
  { key: 'odometer', label: 'Odometer' },
  { key: 'fuelGallons', label: 'Fuel (gallons)' },
  { key: 'isFullTank', label: 'Full tank' },
  { key: 'notes', label: 'Notes' },
];

type Step = 1 | 2 | 3 | 4;

interface CsvImportWizardProps {
  readonly entityType: ImportEntityType;
  readonly onClose: () => void;
  readonly onImported: () => void;
}

function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read the selected file'));
    reader.readAsText(file);
  });
}

function apiMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

/**
 * Four-step desktop CSV import wizard: upload, map columns (with saved
 * presets), dry-run preview with errors/duplicates, then atomic commit.
 * Desktop-only (`>= 960px` shell); the mobile PWA shows a static notice.
 */
export function CsvImportWizard({ entityType, onClose, onImported }: CsvImportWizardProps) {
  const [step, setStep] = useState<Step>(1);
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [headers, setHeaders] = useState<readonly string[]>([]);
  const [rowCount, setRowCount] = useState(0);
  const [previewRows, setPreviewRows] = useState<readonly (readonly string[])[]>([]);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [presets, setPresets] = useState<readonly ImportPreset[]>([]);
  const [presetError, setPresetError] = useState('');
  const [presetName, setPresetName] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ batchId: string | null; imported: number; duplicates: number; errors: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const fields = entityType === 'shift' ? SHIFT_FIELDS : EXPENSE_FIELDS;

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    if (dialog) {
      const firstFocusable = dialog.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (firstFocusable ?? dialog).focus();
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusables.length === 0) {
        e.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !dialogRef.current.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialogRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus && previousFocus.isConnected) previousFocus.focus();
    };
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    api.listImportPresets(entityType)
      .then((res) => { if (!cancelled) setPresets(res.presets); })
      .catch(() => { /* Presets are optional; a failed fetch just hides the picker. */ });
    return () => { cancelled = true; };
  }, [entityType]);

  const handleFile = useCallback(async (next: File | null) => {
    setError(''); setPreview(null); setResult(null);
    if (!next) return;
    if (!/\.csv$/i.test(next.name)) {
      setError('Choose a .csv file to import.');
      return;
    }
    if (next.size > MAX_IMPORT_BYTES) {
      setError('That file is too large — imports are limited to 10 MB.');
      return;
    }
    setBusy(true);
    try {
      const contents = await readFileText(next);
      const parsed = await api.parseImportCsv(contents);
      const detected = await api.detectImportMapping(parsed.headers, entityType);
      setFile(next); setText(contents);
      setHeaders(parsed.headers); setRowCount(parsed.rowCount);
      setPreviewRows(parsed.previewRows); setMapping(detected.mapping);
      setStep(2);
    } catch (err) {
      setError(apiMessage(err, 'That CSV could not be read. Check the file and try again.'));
    } finally {
      setBusy(false);
    }
  }, [entityType]);

  const setFieldHeader = (fieldKey: string, header: string) => {
    setMapping((prev) => {
      const next: Record<string, string> = { ...prev };
      if (header === '') delete next[fieldKey];
      else next[fieldKey] = header;
      return next;
    });
  };

  const runPreview = useCallback(async () => {
    if (!text) return;
    setBusy(true); setError(''); setPreview(null);
    try {
      setPreview(await api.previewImport({ text, mapping, entityType }));
      setStep(3);
    } catch (err) {
      setError(apiMessage(err, 'Preview failed. Check the mapping and try again.'));
    } finally {
      setBusy(false);
    }
  }, [text, mapping, entityType]);

  const applyPreset = (preset: ImportPreset) => {
    setPresetError('');
    const applicable = Object.fromEntries(
      Object.entries(preset.columnMapping).filter(
        ([field, header]) => fields.some((f) => f.key === field) && headers.includes(header),
      ),
    );
    if (Object.keys(applicable).length === 0) {
      setPresetError(`"${preset.name}" does not match any column in this file.`);
      return;
    }
    setMapping(applicable);
  };

  const savePreset = async () => {
    const name = presetName.trim();
    if (!name || Object.keys(mapping).length === 0) {
      setPresetError('Give the preset a name and map at least one column first.');
      return;
    }
    setSavingPreset(true); setPresetError('');
    try {
      const { preset } = await api.saveImportPreset({ name, entityType, columnMapping: mapping });
      setPresets((prev) => [preset, ...prev.filter((p) => p.id !== preset.id)]);
      setPresetName('');
    } catch (err) {
      setPresetError(apiMessage(err, 'Preset could not be saved.'));
    } finally {
      setSavingPreset(false);
    }
  };

  const deletePreset = async (id: string) => {
    try {
      await api.deleteImportPreset(id);
      setPresets((prev) => prev.filter((p) => p.id !== id));
    } catch {
      setPresetError('Preset could not be deleted.');
    }
  };

  const commit = async () => {
    if (!text) return;
    setBusy(true); setError(''); setResult(null);
    try {
      const res = await api.commitImport({ text, mapping, entityType, fileName: file?.name });
      setResult({ batchId: res.batchId, imported: res.importedCount, duplicates: res.duplicateCount, errors: res.errorCount });
      setStep(4);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        setError('Import was rolled back — nothing was saved. Fix the highlighted rows and try again.');
      } else {
        setError(apiMessage(err, 'Import failed. Nothing was saved.'));
      }
    } finally {
      setBusy(false);
    }
  };

  const requiredMissing = fields.some((f) => f.required && !mapping[f.key]);

  return (
    <div className="lightbox-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        ref={dialogRef}
        className="import-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Import ${entityType === 'shift' ? 'shifts' : 'expenses'}`}
        tabIndex={-1}
      >
        <div className="import-head">
          <div>
            <h2 className="desk-card-title" style={{ fontSize: 17 }}>Import {entityType === 'shift' ? 'Shifts' : 'Expenses'} from CSV</h2>
            <p className="desk-card-note">Step {step} of 4 · {['Choose a file', 'Map columns', 'Preview & validate', 'Confirm import'][step - 1]}</p>
          </div>
          <button type="button" className="btn-ghost" aria-label="Close import wizard" onClick={onClose}><CloseIcon /></button>
        </div>

        {error && <p className="import-error" role="alert">{error}</p>}

        {step === 1 && (
          <div className="import-body">
            <label
              className={`import-dropzone${file ? ' has-file' : ''}${dragging ? ' is-dragging' : ''}`}
              htmlFor="import-csv-file"
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void handleFile(e.dataTransfer.files?.[0] ?? null);
              }}
            >
              {file ? (
                <>
                  <strong>{file.name}</strong>
                  <span>{rowCount} data row{rowCount === 1 ? '' : 's'} · ready to map</span>
                </>
              ) : (
                <>
                  <strong>Drop a .csv file here, or click to choose</strong>
                  <span>Header row required · Max 10 MB · Uber, DoorDash, Instacart, bank and card exports</span>
                </>
              )}
            </label>
            <input
              ref={inputRef}
              id="import-csv-file"
              type="file"
              accept=".csv,text/csv"
              hidden
              onChange={(e) => void handleFile(e.target.files?.[0] ?? null)}
            />
            {file && (
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => { setFile(null); inputRef.current?.click(); }}>
                Choose a different file
              </button>
            )}
            {busy && <p className="desk-card-note">Reading file…</p>}
            <ImportHistoryPanel entityType={entityType} onUndoComplete={onImported} />
          </div>
        )}

        {step === 2 && (
          <div className="import-body">
            {presets.length > 0 && (
              <div className="import-presets">
                <span className="desk-card-note">Saved presets</span>
                <div className="import-preset-row">
                  {presets.map((preset) => (
                    <span key={preset.id} className="import-preset-chip">
                      <button type="button" className="btn-ghost import-preset-apply" onClick={() => applyPreset(preset)}>{preset.name}</button>
                      <button type="button" className="btn-ghost import-preset-delete" aria-label={`Delete preset ${preset.name}`} onClick={() => void deletePreset(preset.id)}>×</button>
                    </span>
                  ))}
                </div>
              </div>
            )}
            {presetError && <p className="import-error" role="alert">{presetError}</p>}
            <div className="import-mapping">
              {fields.map((field) => (
                <label key={field.key} className="import-map-row">
                  <span>{field.label}{field.required ? ' *' : ''}</span>
                  <select aria-label={`CSV column for ${field.label}`} value={mapping[field.key] ?? ''} onChange={(e) => setFieldHeader(field.key, e.target.value)}>
                    <option value="">— Not mapped —</option>
                    {headers.map((header) => (
                      <option key={header} value={header}>{header}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            {previewRows.length > 0 && (
              <div className="import-sample" aria-label="Sample rows">
                <p className="desk-card-note">First rows as parsed</p>
                <pre>{previewRows.map((r) => r.join(' · ')).join('\n')}</pre>
              </div>
            )}
            <div className="import-preset-save">
              <input
                type="text"
                placeholder="Save this mapping as a preset…"
                aria-label="Preset name"
                value={presetName}
                maxLength={100}
                onChange={(e) => setPresetName(e.target.value)}
              />
              <button type="button" className="btn-secondary" disabled={savingPreset || !presetName.trim()} onClick={() => void savePreset()}>
                {savingPreset ? 'Saving…' : 'Save preset'}
              </button>
            </div>
            <div className="import-actions">
              <button type="button" className="btn-ghost" onClick={() => setStep(1)}>Back</button>
              <button type="button" className="btn-primary" disabled={busy || requiredMissing} onClick={() => void runPreview()}>
                {busy ? 'Previewing…' : 'Preview import'}
              </button>
            </div>
            {requiredMissing && <p className="desk-card-note">Map every required field marked * before previewing.</p>}
          </div>
        )}

        {step === 3 && preview && (
          <div className="import-body">
            <p className="import-summary">
              <strong>{preview.validCount}</strong> ready · <strong>{preview.duplicateCount}</strong> duplicate{preview.duplicateCount === 1 ? '' : 's'} skipped · <strong>{preview.errorCount}</strong> with errors · {preview.totalRows} total
            </p>
            <div className="import-preview-table" role="region" aria-label="Preview rows" tabIndex={0}>
              <table>
                <thead><tr><th>Row</th><th>Values</th><th>Status</th></tr></thead>
                <tbody>
                  {preview.rows.map((row) => (
                    <tr key={row.rowIndex} className={row.duplicate ? 'is-duplicate' : row.errors.length > 0 ? 'has-error' : 'is-valid'}>
                      <td className="tabular">{row.rowIndex + 1}</td>
                      <td>{row.values.join(' · ')}</td>
                      <td>
                        {row.errors.length > 0
                          ? row.errors.join('; ')
                          : row.duplicate
                            ? `Duplicate — ${row.duplicateReason ?? 'skipped'}`
                            : 'Ready'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="import-actions">
              <button type="button" className="btn-ghost" onClick={() => setStep(2)}>Back to mapping</button>
              <button type="button" className="btn-primary" disabled={busy || preview.validCount === 0} onClick={() => void commit()}>
                {busy ? 'Importing…' : `Import ${preview.validCount} record${preview.validCount === 1 ? '' : 's'}`}
              </button>
            </div>
            {preview.validCount === 0 && <p className="desk-card-note">No valid rows to import. Fix the errors or adjust the mapping.</p>}
          </div>
        )}

        {step === 4 && result && (
          <div className="import-body import-done">
            <h3 className="desk-card-title" style={{ fontSize: 16 }}>Import complete</h3>
            <p className="desk-card-note">
              {result.imported} imported · {result.duplicates} duplicate{result.duplicates === 1 ? '' : 's'} skipped · {result.errors} row{result.errors === 1 ? '' : 's'} with errors skipped.
            </p>
            {result.batchId && (
              <ImportHistoryPanel entityType={entityType} onUndoComplete={onImported} />
            )}
            <div className="import-actions">
              <button type="button" className="btn-primary" onClick={() => { onImported(); onClose(); }}>Done</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
