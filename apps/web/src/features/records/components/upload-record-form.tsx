'use client';

import type { MedicalRecord } from '@medibook/shared';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { describeError } from '@/features/auth/components/form-error';
import { RecordFileError, validateRecordFile } from '../api';

/** File + title form; `upload` does the presigned PUT and saves the metadata. */
export function UploadRecordForm({
  upload,
  onUploaded,
  submitLabel = 'Tải lên',
}: {
  upload: (file: File, title: string) => Promise<MedicalRecord>;
  onUploaded: () => void | Promise<void>;
  submitLabel?: string;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: ({ f, t }: { f: File; t: string }) => upload(f, t),
    onSuccess: async () => {
      setFile(null);
      setTitle('');
      if (fileRef.current) fileRef.current.value = '';
      await onUploaded();
    },
    onError: (err) => setError(err instanceof RecordFileError ? err.message : describeError(err)),
  });

  return (
    <form
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        if (!file) return setError('Vui lòng chọn tệp.');
        if (!title.trim()) return setError('Vui lòng đặt tên cho hồ sơ.');
        try {
          validateRecordFile(file);
        } catch (err) {
          return setError((err as Error).message);
        }
        mutation.mutate({ f: file, t: title.trim() });
      }}
    >
      <div className="space-y-1.5">
        <label htmlFor="record-file" className="block text-sm font-medium text-slate-700">
          Tệp (PDF, JPG, PNG, tối đa 10MB)
        </label>
        <input
          ref={fileRef}
          id="record-file"
          type="file"
          accept="application/pdf,image/jpeg,image/png"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setFile(f);
            if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, ''));
          }}
          className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-brand-700"
        />
      </div>
      <FormField
        label="Tên hồ sơ"
        value={title}
        maxLength={200}
        onChange={(e) => setTitle(e.target.value)}
      />
      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      ) : null}
      <Button type="submit" loading={mutation.isPending}>
        {submitLabel}
      </Button>
    </form>
  );
}
