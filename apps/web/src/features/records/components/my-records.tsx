'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { describeError } from '@/features/auth/components/form-error';
import { recordKeys, recordsApi } from '../api';
import { RecordList } from './record-list';
import { UploadRecordForm } from './upload-record-form';

export function MyRecords() {
  const qc = useQueryClient();
  const records = useQuery({ queryKey: recordKeys.mine, queryFn: recordsApi.mine });
  const refresh = () => qc.invalidateQueries({ queryKey: recordKeys.mine });

  return (
    <div className="space-y-6">
      <UploadRecordForm upload={(f, t) => recordsApi.uploadMine(f, t)} onUploaded={refresh} />
      <section className="space-y-3">
        <h2 className="font-semibold">Hồ sơ đã lưu</h2>
        {records.isPending ? (
          <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
        ) : records.isError ? (
          <p role="alert" className="text-sm text-red-600">
            {describeError(records.error)}
          </p>
        ) : (
          <RecordList
            records={records.data}
            getDownloadUrl={recordsApi.mineDownload}
            canDelete={(r) => r.uploadedBy === 'PATIENT'}
            onDelete={async (id) => {
              await recordsApi.remove(id);
              await refresh();
            }}
          />
        )}
      </section>
    </div>
  );
}
