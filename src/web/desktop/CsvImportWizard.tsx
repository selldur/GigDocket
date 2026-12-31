import { useState, useEffect, useCallback } from 'react';
import { Button } from '@/web/components/ui/Button';
import { Select } from '@/web/components/ui/Select';
import { Checkbox } from '@/web/components/ui/Checkbox';
import { Input } from '@/web/components/ui/Input';
import { Card } from '@/web/components/ui/Card';
import { Spinner } from '@/web/components/ui/Spinner';
import { useApi } from '@/web/hooks/useApi';
import type { ImportType, ImportPreset } from '@/web/types/import';

const SHIFT_FIELDS = ['date', 'platform', 'store', 'start_time', 'end_time', 'hours', 'gross_pay', 'net_pay', 'mileage', 'notes'];
const EXPENSE_FIELDS = ['date', 'category', 'description', 'amount', 'mileage', 'receipt_url', 'notes'];

interface CsvImportWizardProps {
  importType: ImportType;
  onClose: () => void;
}

export function CsvImportWizard({ importType, onClose }: CsvImportWizardProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState('');
  const [delimiter, setDelimiter] = useState(',');
  const [hasHeader, setHasHeader] = useState(true);
  const [columns, setColumns] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [presetId, setPresetId] = useState('');
  const [previewRows, setPreviewRows] = useState<string[][]>([]);
  const [summary, setSummary] = useState<{ valid: number; duplicates: number; errors: number; errorRows: number[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [importing, setImporting] = useState(false);
  const [importComplete, setImportComplete] = useState(false);

  const { post, get } = useApi();

  const fields = importType === 'shifts' ? SHIFT_FIELDS : EXPENSE_FIELDS;

  const parseCsvPreview = useCallback(async () => {
    if (!file) return;
    setLoading(true);
    setColumns([]);
    setPreviewRows([]);
    setSummary(null);
    setMapping({});

    const reader = new FileReader();
    reader.onload = async (e) => {
      const text = e.target?.result as string;
      try {
        const result = await post('/api/import/parse', {
          csv: text,
          delimiter,
          hasHeader,
        });

        if (result.columns) {
          setColumns(result.columns);
        }
        if (result.previewRows) {
          setPreviewRows(result.previewRows);
        }
        setLoading(false);
      } catch (err) {
        console.error('CSV parse error:', err);
        setLoading(false);
      }
    };
    reader.readAsText(file);
  }, [file, delimiter, hasHeader, post]);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (selected) {
      setFile(selected);
      setFileName(selected.name);
      setStep(1);
    }
  };

  const updateMapping = (csvColumn: string, targetField: string) => {
    setMapping((prev) => ({ ...prev, [csvColumn]: targetField }));
  };

  const runPreview = useCallback(async () => {
    if (!file) return;
    setLoading(true);
    setSummary(null);

    const reader = new FileReader();
    reader.onload = async (e) => {
      const text = e.target?.result as string;
      try {
        const result = await post(`/api/import/${importType}/preview`, {
          csv: text,
          delimiter,
          hasHeader,
          columnMapping: mapping,
          platformId: mapping.platform || null,
        });
        setSummary(result);
        setLoading(false);
      } catch (err) {
        console.error('Preview error:', err);
        setLoading(false);
      }
    };
    reader.readAsText(file);
  }, [file, importType, delimiter, hasHeader, mapping, post]);

  const commitImport = useCallback(async () => {
    if (!file || !summary) return;
    setImporting(true);
    setImportComplete(false);

    const reader = new FileReader();
    reader.onload = async (e) => {
      const text = e.target?.result as string;
      try {
        const result = await post(`/api/import/${importType}/commit`, {
          csv: text,
          delimiter,
          hasHeader,
          columnMapping: mapping,
          platformId: mapping.platform || null,
        });
        setImportComplete(true);
        setImporting(false);
      } catch (err) {
        console.error('Import error:', err);
        setImporting(false);
      }
    };
    reader.readAsText(file);
  }, [file, importType, delimiter, hasHeader, mapping, post, summary]);

  const savePreset = async () => {
    if (!presetName || !file) return;
    setSavingPreset(true);
    try {
      const result = await post('/api/import/presets', {
        name: presetName,
        importType,
        fileName: fileName,
        delimiter,
        hasHeaderRow: hasHeader,
        columnMapping: mapping,
      });
      if (result.id) {
        setPresetId(String(result.id));
      }
    } catch (err) {
      console.error('Preset save error:', err);
    }
    setSavingPreset(false);
  };

  const loadPreset = async (id: string) => {
    setPresetId(id);
    try {
      const result = await get(`/api/import/presets/${id}`);
      if (result.delimiter) setDelimiter(result.delimiter);
      if (result.hasHeaderRow !== undefined) setHasHeader(result.hasHeaderRow);
      if (result.columnMapping) setMapping(result.columnMapping);
    } catch (err) {
      console.error('Preset load error:', err);
    }
  };

  return (
    <div className="import-wizard" style={{ maxWidth: 800, margin: '0 auto' }}>
      <Card>
        <div style={{ marginBottom: 16 }}>
          <h2>Import {importType === 'shifts' ? 'Shifts' : 'Expenses'}</h2>
          <p style={{ color: '#8E8E93', fontSize: 14 }}>
            Upload a CSV file and map its columns to GigDocket fields.
          </p>
        </div>

        {/* Step Indicator */}
        <div style={{ display: 'flex', gap: 12, marginBottom: 24 }}>
          {[1, 2, 3].map((s) => (
            <div
              key={s}
              style={{
                flex: 1,
                padding: 8,
                textAlign: 'center',
                background: step >= s ? '#007AFF' : '#E5E5EA',
                color: step >= s ? 'white' : '#8E8E93',
                borderRadius: 8,
                fontSize: 13,
              }}
            >
              {s === 1 ? 'Upload' : s === 2 ? 'Map & Preview' : 'Import'}
            </div>
          ))}
        </div>

        {loading && <Spinner />}

        {/* Step 1: Upload */}
        {step === 1 && (
          <div>
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', marginBottom: 8, fontWeight: 600 }}>CSV File</label>
              <input
                type="file"
                accept=".csv,.txt"
                onChange={handleFileSelect}
                style={{ width: '100%' }}
              />
              {fileName && (
                <p style={{ marginTop: 8, fontSize: 13, color: '#8E8E93' }}>
                  Selected: {fileName}
                </p>
              )}
            </div>

            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', marginBottom: 8, fontWeight: 600 }}>Delimiter</label>
              <Select
                value={delimiter}
                onChange={(v) => setDelimiter(v)}
                options={[
                  { value: ',', label: 'Comma (,)' },
                  { value: '\t', label: 'Tab' },
                  { value: ';', label: 'Semicolon (;)' },
                ]}
              />
            </div>

            <div style={{ marginBottom: 24 }}>
              <Checkbox
                checked={hasHeader}
                onChange={(v) => setHasHeader(v)}
                label="First row is a header"
              />
            </div>

            <Button
              variant="primary"
              onClick={() => {
                if (file) {
                  parseCsvPreview();
                  setStep(2);
                }
              }}
              disabled={!file}
            >
              Next: Map Columns
            </Button>
          </div>
        )}

        {/* Step 2: Map & Preview */}
        {step === 2 && (
          <div>
            <div style={{ marginBottom: 16 }}>
              <h3 style={{ marginBottom: 12 }}>Column Mapping</h3>
              <p style={{ fontSize: 13, color: '#8E8E93' }}>
                Match each CSV column to a GigDocket field.
              </p>
            </div>

            <div style={{ marginBottom: 16, maxHeight: 400, overflowY: 'auto' }}>
              {columns.map((col, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    marginBottom: 8,
                    padding: 8,
                    background: '#F2F2F7',
                    borderRadius: 8,
                  }}
                >
                  <span style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>
                    {col}
                  </span>
                  <Select
                    value={mapping[col] || ''}
                    onChange={(v) => updateMapping(col, v)}
                    options={[
                      { value: '', label: '— Ignore —' },
                      ...fields.map((f) => ({
                        value: f,
                        label: f.charAt(0).toUpperCase() + f.slice(1),
                      })),
                    ]}
                    style={{ flex: 1 }}
                  />
                </div>
              ))}
            </div>

            {/* Preview */}
            {previewRows.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <h4 style={{ marginBottom: 8 }}>Preview (first 5 rows)</h4>
                <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
                  {hasHeader && (
                    <thead>
                      <tr>
                        {columns.map((col, i) => (
                          <th
                            key={i}
                            style={{
                              padding: 8,
                              borderBottom: '2px solid #D1D1D6',
                              textAlign: 'left',
                              background: '#E5E5EA',
                            }}
                          >
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                  )}
                  <tbody>
                    {previewRows.slice(0, 5).map((row, ri) => (
                      <tr key={ri}>
                        {row.map((cell, ci) => (
                          <td
                            key={ci}
                            style={{
                              padding: 8,
                              borderBottom: '1px solid #E5E5EA',
                              maxWidth: 150,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                            }}
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Duplicate detection */}
            {previewRows.length > 0 && (
              <Button
                variant="secondary"
                onClick={runPreview}
                style={{ marginBottom: 16 }}
              >
                Check for Duplicates
              </Button>
            )}

            {summary && (
              <div
                style={{
                  padding: 12,
                  background: '#E8F5E9',
                  borderRadius: 8,
                  marginBottom: 16,
                }}
              >
                <p style={{ fontSize: 13, margin: 0 }}>
                  <strong>Preview:</strong> {summary.valid} valid, {summary.duplicates} duplicates, {summary.errors} errors
                </p>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8 }}>
              <Button variant="ghost" onClick={() => setStep(1)}>
                Back
              </Button>
              <Button
                variant="primary"
                onClick={() => setStep(3)}
                disabled={!summary}
              >
                Next: Import
              </Button>
            </div>
          </div>
        )}

        {/* Step 3: Import */}
        {step === 3 && (
          <div>
            <div style={{ marginBottom: 16 }}>
              <h3 style={{ marginBottom: 12 }}>Confirm Import</h3>
              {summary && (
                <p style={{ fontSize: 13, color: '#8E8E93' }}>
                  Ready to import {summary.valid} records. {summary.duplicates > 0 ? `${summary.duplicates} duplicates will be skipped.` : ''}
                </p>
              )}
            </div>

            {/* Save as preset */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                <Input
                  placeholder="Preset name (optional)"
                  value={presetName}
                  onChange={(v) => setPresetName(v)}
                  style={{ flex: 1 }}
                />
                <Button
                  variant="secondary"
                  onClick={savePreset}
                  disabled={savingPreset || !presetName}
                >
                  {savingPreset ? 'Saving...' : 'Save Preset'}
                </Button>
              </div>
              {presetId && (
                <p style={{ fontSize: 12, color: '#34C759', marginTop: 4 }}>
                  Preset saved!
                </p>
              )}
            </div>

            {importing && <Spinner />}

            {!importing && !importComplete && (
              <Button
                variant="primary"
                onClick={commitImport}
                size="large"
              >
                Import Now
              </Button>
            )}

            {importComplete && (
              <div style={{ padding: 16, background: '#E8F5E9', borderRadius: 8, marginBottom: 16 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>Import complete!</p>
              </div>
            )}

            <Button variant="ghost" onClick={onClose} style={{ marginTop: 8 }}>
              Close
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
