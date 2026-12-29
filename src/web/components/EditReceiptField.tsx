import type { ChangeEvent, RefObject } from 'react';
import { api } from '../api/client.js';
import type { ReceiptMetadata } from '../api/types.js';
import { ReceiptIcon } from './Icons.js';

interface EditReceiptFieldProps {
  readonly expenseId: string;
  readonly receipt: ReceiptMetadata | null;
  readonly receiptBusy: boolean;
  readonly saving: boolean;
  readonly receiptInputRef: RefObject<HTMLInputElement | null>;
  readonly onUpload: (e: ChangeEvent<HTMLInputElement>) => Promise<void>;
  readonly onRemove: () => Promise<void>;
}

/** Receipt preview, replace, and remove controls inside `EditEntrySheet`. */
export function EditReceiptField({
  expenseId,
  receipt,
  receiptBusy,
  saving,
  receiptInputRef,
  onUpload,
  onRemove,
}: EditReceiptFieldProps) {
  return (
    <div className="field">
      <label htmlFor="edit-receipt-input">Receipt Photo</label>
      <input
        ref={receiptInputRef}
        id="edit-receipt-input"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only-input"
        onChange={(e) => void onUpload(e)}
      />
      {receipt ? (
        <div className="receipt-preview">
          <a
            href={api.getExpenseReceiptUrl(expenseId, receipt.id)}
            target="_blank"
            rel="noopener noreferrer"
            title="Open full receipt image"
          >
            <img
              src={api.getExpenseReceiptUrl(expenseId, receipt.id)}
              alt="Attached expense receipt"
              className="receipt-thumb"
            />
          </a>
          <div className="receipt-actions">
            <button
              type="button"
              className="btn-secondary"
              disabled={receiptBusy || saving}
              onClick={() => receiptInputRef.current?.click()}
            >
              {receiptBusy ? 'Uploading…' : 'Replace Receipt'}
            </button>
            <button
              type="button"
              className="btn-ghost danger"
              disabled={receiptBusy || saving}
              onClick={() => void onRemove()}
            >
              Remove Receipt
            </button>
          </div>
        </div>
      ) : (
        <div>
          <button
            type="button"
            className="btn-secondary"
            disabled={receiptBusy || saving}
            onClick={() => receiptInputRef.current?.click()}
          >
            <ReceiptIcon />
            {receiptBusy ? 'Uploading…' : 'Attach Receipt'}
          </button>
        </div>
      )}
    </div>
  );
}
