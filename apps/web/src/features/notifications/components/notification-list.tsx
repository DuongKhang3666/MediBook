'use client';

import type { Notification } from '@medibook/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { describeError } from '@/features/auth/components/form-error';
import { notificationKeys, notificationsApi } from '../api';

const dateTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** Full notification list (SYSTEM_DESIGN 12.2). `linkFor` maps a notification to a page, if any. */
export function NotificationList({ linkFor }: { linkFor?: (n: Notification) => string | null }) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const queryClient = useQueryClient();
  const list = useInfiniteQuery({
    queryKey: notificationKeys.list(unreadOnly),
    queryFn: ({ pageParam }) => notificationsApi.list({ unread: unreadOnly, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.meta.page * last.meta.pageSize < last.meta.total ? last.meta.page + 1 : undefined,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: notificationKeys.all });
  const markRead = useMutation({
    mutationFn: (id: string) => notificationsApi.markRead(id),
    onSuccess: refresh,
  });
  const markAll = useMutation({
    mutationFn: () => notificationsApi.markAllRead(),
    onSuccess: refresh,
  });

  const items = list.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Lọc thông báo"
          className="flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm"
        >
          {[
            { value: false, label: 'Tất cả' },
            { value: true, label: 'Chưa đọc' },
          ].map((opt) => (
            <button
              key={opt.label}
              type="button"
              aria-pressed={unreadOnly === opt.value}
              onClick={() => setUnreadOnly(opt.value)}
              className={`rounded-md px-3 py-1 ${unreadOnly === opt.value ? 'bg-brand-600 text-white' : 'text-slate-600'}`}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <Button
          variant="secondary"
          className="ml-auto"
          loading={markAll.isPending}
          onClick={() => markAll.mutate()}
        >
          Đánh dấu tất cả đã đọc
        </Button>
      </div>

      {list.isPending ? (
        <div className="h-32 animate-pulse rounded-lg bg-white" />
      ) : list.isError ? (
        <p role="alert" className="text-sm text-red-600">
          {describeError(list.error)}
        </p>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">
          {unreadOnly ? 'Không có thông báo chưa đọc.' : 'Chưa có thông báo nào.'}
        </p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {items.map((n) => {
            const href = linkFor?.(n) ?? null;
            const unread = !n.readAt;
            const content = (
              <>
                <div className="flex items-start gap-2">
                  {unread ? (
                    <span
                      aria-hidden="true"
                      className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-600"
                    />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm ${unread ? 'font-semibold' : 'font-medium text-slate-700'}`}
                    >
                      {n.title}
                      {unread ? <span className="sr-only"> (chưa đọc)</span> : null}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-600">{n.body}</p>
                  </div>
                  <time dateTime={n.createdAt} className="shrink-0 text-xs text-slate-400">
                    {dateTime.format(new Date(n.createdAt))}
                  </time>
                </div>
              </>
            );
            const onOpen = () => {
              if (unread) markRead.mutate(n.id);
            };
            return (
              <li key={n.id}>
                {href ? (
                  <Link href={href} onClick={onOpen} className="block px-4 py-3 hover:bg-slate-50">
                    {content}
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={onOpen}
                    className="block w-full px-4 py-3 text-left hover:bg-slate-50"
                  >
                    {content}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {list.hasNextPage ? (
        <Button
          variant="secondary"
          className="w-full"
          loading={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          Xem thêm
        </Button>
      ) : null}
    </div>
  );
}
