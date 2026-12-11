'use client';

import type { StaffAppointment } from '@medibook/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { describeError } from '@/features/auth/components/form-error';
import { recordKeys, recordsApi } from '@/features/records/api';
import { RecordList } from '@/features/records/components/record-list';
import { UploadRecordForm } from '@/features/records/components/upload-record-form';

/** A patient's records for the treating doctor; every view is audited server-side. */
export function PatientRecordsPanel({ appt }: { appt: StaffAppointment }) {
  const qc = useQueryClient();
  const key = recordKeys.ofPatient(appt.patient.id);
  const records = useQuery({ queryKey: key, queryFn: () => recordsApi.ofPatient(appt.patient.id) });
  const canAttach = appt.status === 'CHECKED_IN' || appt.status === 'COMPLETED';

  return (
    <div className="max-h-[70vh] space-y-4 overflow-y-auto">
      {records.isPending ? (
        <div className="h-20 animate-pulse rounded-xl bg-slate-100" />
      ) : records.isError ? (
        <p role="alert" className="text-sm text-red-600">
          {describeError(records.error)}
        </p>
      ) : (
        <RecordList records={records.data} getDownloadUrl={recordsApi.doctorDownload} />
      )}
      {canAttach ? (
        <UploadRecordForm
          submitLabel="Đính kèm vào lịch khám"
          upload={(file, title) => recordsApi.attachToAppointment(appt.id, file, title)}
          onUploaded={() => qc.invalidateQueries({ queryKey: key })}
        />
      ) : (
        <p className="text-xs text-slate-500">Có thể đính kèm tệp sau khi bệnh nhân check-in.</p>
      )}
    </div>
  );
}
