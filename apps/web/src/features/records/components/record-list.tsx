'use client';

import type { DownloadUrlResponse, MedicalRecord } from '@medibook/shared';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { describeError } from '@/features/auth/components/form-error';
import { formatDateTime } from '@/lib/format';

const TYPE_LABEL: Record<string, string> = {
  'application/pdf': 'PDF',
  'image/jpeg': 'Ảnh JPG',
  'image/png': 'Ảnh PNG',
};

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Records with "Xem" (short-lived signed URL, opened in a new tab) and an optional delete. */
export function RecordList({
  records,
  getDownloadUrl,
  onDelete,
  canDelete,
}: {
  records: MedicalRecord[];
  getDownloadUrl: (id: string) => Promise<DownloadUrlResponse>;
  onDelete?: (id: string) => Promise<void>;
  canDelete?: (r: MedicalRecord) => boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const view = async (id: string) => {
    // Open synchronously (popup blockers), then point the tab at the signed URL.
    // ('noopener' would make window.open return null, so the opener is cut by hand.)
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    setBusy(id);
    setError(null);
    try {
      const { url } = await getDownloadUrl(id);
      if (tab) tab.location.href = url;
      else window.location.assign(url);
    } catch (err) {
      tab?.close();
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  };

  if (records.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600">
        Chưa có hồ sơ nào.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      ) : null}
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {records.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div className="min-w-0">
              <p className="truncate font-medium">{r.title}</p>
              <p className="text-xs text-slate-500">
                {TYPE_LABEL[r.mimeType] ?? r.mimeType} · {formatSize(r.sizeBytes)} ·{' '}
                {formatDateTime(r.createdAt)} ·{' '}
                {r.uploadedBy === 'DOCTOR' ? 'Bác sĩ đính kèm' : 'Bệnh nhân tải lên'}
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                loading={busy === r.id}
                onClick={() => void view(r.id)}
                aria-label={`Xem ${r.title}`}
              >
                Xem
              </Button>
              {onDelete && (canDelete?.(r) ?? true) ? (
                <Button
                  variant="secondary"
                  aria-label={`Xoá ${r.title}`}
                  onClick={() => {
                    if (window.confirm(`Xoá "${r.title}"? Không thể hoàn tác.`)) {
                      onDelete(r.id).catch((err: unknown) => setError(describeError(err)));
                    }
                  }}
                >
                  Xoá
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
