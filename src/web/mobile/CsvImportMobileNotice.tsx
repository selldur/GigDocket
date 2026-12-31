import { useState } from 'react';
import { Button } from '@/web/components/ui/Button';
import { Card } from '@/web/components/ui/Card';
import { useApi } from '@/web/hooks/useApi';
import type { ImportType } from '@/web/types/import';

interface CsvImportMobileNoticeProps {
  importType: ImportType;
}

export function CsvImportMobileNotice({ importType }: CsvImportMobileNoticeProps) {
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<{ success: boolean; message: string } | null>(null);
  const { post } = useApi();

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setUploadResult(null);

    const reader = new FileReader();
    reader.onload = async (ev) => {
      const text = ev.target?.result as string;
      try {
        const result = await post(`/api/import/${importType}/commit`, {
          csv: text,
          delimiter: ',',
          hasHeader: true,
          columnMapping: {},
          platformId: null,
        });
        setUploadResult({
          success: true,
          message: `Imported ${result.imported} records.`,
        });
      } catch (err) {
        setUploadResult({
          success: false,
          message: 'Import failed. Try on desktop for full mapping controls.',
        });
      }
      setUploading(false);
    };
    reader.readAsText(file);
  };

  return (
    <Card style={{ maxWidth: 400, margin: '0 auto', padding: 20 }}>
      <h2>Import {importType === 'shifts' ? 'Shifts' : 'Expenses'}</h2>
      <p style={{ color: '#8E8E93', fontSize: 14, marginBottom: 16 }}>
        For best results, use the desktop import wizard with full column mapping.
        On mobile, you can upload a CSV with automatic column detection.
      </p>

      <div style={{ marginBottom: 16 }}>
        <label style={{ display: 'block', marginBottom: 8, fontWeight: 600 }}>CSV File</label>
        <input
          type="file"
          accept=".csv,.txt"
          onChange={handleFileUpload}
          style={{ width: '100%' }}
          disabled={uploading}
        />
      </div>

      {uploading && <p>Importing...</p>}

      {uploadResult && (
        <div
          style={{
            padding: 12,
            borderRadius: 8,
            background: uploadResult.success ? '#E8F5E9' : '#FDE8E8',
            color: uploadResult.success ? '#34C759' : '#FF3B30',
            fontSize: 13,
          }}
        >
          {uploadResult.message}
        </div>
      )}

      <p style={{ fontSize: 12, color: '#8E8E93', marginTop: 16 }}>
        Tip: Use the desktop app for manual column mapping, duplicate detection,
        and saved import presets.
      </p>
    </Card>
  );
}
