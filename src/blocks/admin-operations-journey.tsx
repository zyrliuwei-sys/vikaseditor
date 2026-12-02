import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { tDynamic } from '@/core/i18n/dynamic';
import { Link } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { formatOperationsMoney } from '@/lib/operations';
import type { JourneyEvent, JourneyResponse } from '@/lib/visitor-journey';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';

function eventDetail(event: JourneyEvent) {
  const {
    amount,
    currency,
    product,
    duration_s,
    free_image,
    has_photo,
    ...context
  } = event.detail;
  const labels: string[] = [];
  if (typeof amount === 'number' && typeof currency === 'string')
    labels.push(formatOperationsMoney(amount, currency, getLocale()));
  if (typeof product === 'string')
    labels.push(tDynamic('admin.operations.journey_value.' + product));
  if (typeof duration_s === 'number')
    labels.push(m['admin.operations.journey_elapsed']({ count: duration_s }));
  if (free_image === true)
    labels.push(m['admin.operations.journey_free_image']());
  if (has_photo === true)
    labels.push(m['admin.operations.journey_has_photo']());
  for (const [key, value] of Object.entries(context)) {
    labels.push(
      [
        'mode',
        'source',
        'reason',
        'restored',
        'page',
        'device',
        'status',
      ].includes(key)
        ? tDynamic('admin.operations.journey_value.' + value)
        : String(value)
    );
  }
  return labels.join(' · ');
}

export function OperationsJourney({ days }: { days: number }) {
  const [country, setCountry] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const params = new URLSearchParams({
    days: String(days),
    page: String(page),
  });
  if (/^[A-Z]{2}$/.test(country)) params.set('country', country);
  const list = useQuery({
    queryKey: ['operations-journeys', days, page, country],
    queryFn: () =>
      apiGet<JourneyResponse>('/api/admin/operations/journey?' + params),
  });
  const detail = useQuery({
    queryKey: ['operations-journey', selected],
    queryFn: () =>
      apiGet<JourneyResponse>(
        '/api/admin/operations/journey?visitor=' + selected
      ),
    enabled: selected !== null,
  });
  const time = new Intl.DateTimeFormat(getLocale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'UTC',
  });
  const visitors = list.data && 'visitors' in list.data ? list.data : undefined;
  const journey =
    detail.data && 'events' in detail.data ? detail.data : undefined;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">
            {m['admin.operations.journey']()}
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">
            {m['admin.operations.journey_desc']()}
          </p>
        </div>
        <label className="grid gap-1 text-sm">
          {m['admin.operations.country']()}
          <input
            value={country}
            onChange={(event) => {
              setCountry(
                event.target.value
                  .toUpperCase()
                  .replace(/[^A-Z]/g, '')
                  .slice(0, 2)
              );
              setPage(1);
              setSelected(null);
            }}
            placeholder="IN"
            maxLength={2}
            className="border-input bg-background h-9 w-32 rounded-md border px-3 text-sm"
          />
        </label>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <div className="border-border min-w-0 rounded-xl border">
          {list.isPending && (
            <p className="p-4 text-sm" role="status">
              {m['admin.operations.loading']()}
            </p>
          )}
          {list.isError && (
            <p className="text-destructive p-4 text-sm" role="alert">
              {m['admin.operations.load_error']()}
            </p>
          )}
          {visitors?.visitors.length === 0 && (
            <p className="text-muted-foreground p-4 text-sm">
              {m['admin.operations.journey_empty']()}
            </p>
          )}
          {visitors?.visitors.map((visitor) => (
            <button
              key={visitor.id}
              type="button"
              aria-pressed={selected === visitor.id}
              onClick={() => setSelected(visitor.id)}
              className="hover:bg-muted/40 aria-pressed:bg-muted flex w-full flex-col gap-1 border-b px-4 py-3 text-left text-sm"
            >
              <span className="flex w-full flex-wrap justify-between gap-2">
                <span className="font-medium">
                  #{visitor.id.slice(0, 8)} · {visitor.country || '—'}
                </span>
                <time
                  className="text-muted-foreground text-xs"
                  dateTime={visitor.lastAt}
                >
                  {time.format(new Date(visitor.lastAt))}
                </time>
              </span>
              <span className="text-muted-foreground w-full truncate text-xs">
                {visitor.source || m['admin.operations.journey_direct']()} ·{' '}
                {visitor.entryPath}
              </span>
            </button>
          ))}
          {visitors && (page > 1 || visitors.hasMore) && (
            <div className="flex justify-between p-3">
              <Button
                variant="outline"
                size="sm"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                {m['admin.operations.journey_previous']()}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!visitors.hasMore}
                onClick={() => setPage(page + 1)}
              >
                {m['admin.operations.journey_next']()}
              </Button>
            </div>
          )}
        </div>
        <div className="border-border min-w-0 rounded-xl border p-4">
          {!selected && (
            <p className="text-muted-foreground text-sm">
              {m['admin.operations.journey_select']()}
            </p>
          )}
          {selected && detail.isPending && (
            <p className="text-sm" role="status">
              {m['admin.operations.loading']()}
            </p>
          )}
          {detail.isError && (
            <p className="text-destructive text-sm" role="alert">
              {m['admin.operations.load_error']()}
            </p>
          )}
          {journey && (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">
                  #{journey.visitor.id.slice(0, 8)} ·{' '}
                  <span className="text-muted-foreground text-xs">UTC</span>
                </p>
                {journey.visitor.userId && (
                  <Link
                    href={'/admin/users/' + journey.visitor.userId}
                    className="text-sm underline"
                  >
                    {m['admin.operations.journey_account']()}
                  </Link>
                )}
              </div>
              {journey.hasMore && (
                <p className="text-muted-foreground mb-2 text-xs">
                  {m['admin.operations.journey_recent_events']()}
                </p>
              )}
              <ol className="divide-border divide-y">
                {journey.events.map((event) => (
                  <li
                    key={event.id}
                    className="grid gap-1 py-3 text-sm sm:grid-cols-[9.5rem_minmax(0,1fr)]"
                  >
                    <time
                      dateTime={event.at}
                      className="text-muted-foreground tabular-nums"
                    >
                      {time.format(new Date(event.at))}
                    </time>
                    <div>
                      <p className="font-medium">
                        {tDynamic(
                          'admin.operations.journey_event.' + event.kind
                        )}
                      </p>
                      <p className="text-muted-foreground text-xs break-words">
                        {eventDetail(event)}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
