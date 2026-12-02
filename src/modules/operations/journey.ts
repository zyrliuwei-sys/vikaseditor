import { and, asc, desc, eq, gte, inArray, isNull, max } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  aiTask,
  analyticsVisitEvent,
  analyticsVisitor,
  order,
  user,
} from '@/config/db/schema';
import { getUuid } from '@/lib/hash';
import type {
  JourneyEvent,
  JourneyKind,
  JourneyResponse,
  JourneyVisitor,
} from '@/lib/visitor-journey';

const lookbackDays = 30;
const lowerBound = () => new Date(Date.now() - lookbackDays * 86400_000);

export async function recordJourneyEvent(input: {
  visitorId: string;
  kind: JourneyKind;
  detail?: JourneyEvent['detail'];
  reference?: string;
}) {
  const [visitor] = await db()
    .select({ excluded: analyticsVisitor.excluded })
    .from(analyticsVisitor)
    .where(eq(analyticsVisitor.id, input.visitorId))
    .limit(1);
  if (!visitor || visitor.excluded) return;
  await db()
    .insert(analyticsVisitEvent)
    .values({
      id: getUuid(),
      visitorId: input.visitorId,
      kind: input.kind,
      detail: input.detail ? JSON.stringify(input.detail) : null,
      reference: input.reference,
      createdAt: new Date(),
    });
}

const visitorColumns = {
  id: analyticsVisitor.id,
  userId: analyticsVisitor.userId,
  source: analyticsVisitor.source,
  country: analyticsVisitor.country,
  entryPath: analyticsVisitor.entryPath,
};

export async function listJourneys(input: {
  days: number;
  page: number;
  country?: string;
}): Promise<JourneyResponse> {
  const cutoff = new Date(Date.now() - input.days * 86400_000);
  const lastAt = max(analyticsVisitEvent.createdAt);
  const pageSize = 20;
  const rows: Array<Omit<JourneyVisitor, 'lastAt'> & { lastAt: Date }> =
    await db()
      .select({ ...visitorColumns, lastAt })
      .from(analyticsVisitEvent)
      .innerJoin(
        analyticsVisitor,
        eq(analyticsVisitEvent.visitorId, analyticsVisitor.id)
      )
      .where(
        and(
          eq(analyticsVisitor.excluded, false),
          gte(analyticsVisitEvent.createdAt, cutoff),
          input.country
            ? eq(analyticsVisitor.country, input.country)
            : undefined
        )
      )
      .groupBy(...Object.values(visitorColumns))
      .orderBy(desc(lastAt), asc(analyticsVisitor.id))
      .limit(pageSize + 1)
      .offset((input.page - 1) * pageSize);
  return {
    visitors: rows.slice(0, pageSize).map((row) => ({
      ...row,
      lastAt: new Date(row.lastAt).toISOString(),
    })),
    hasMore: rows.length > pageSize,
  };
}

export async function getJourney(
  id: string
): Promise<JourneyResponse | undefined> {
  const [visitor] = await db()
    .select(visitorColumns)
    .from(analyticsVisitor)
    .where(
      and(eq(analyticsVisitor.id, id), eq(analyticsVisitor.excluded, false))
    )
    .limit(1);
  if (!visitor) return;

  const limit = 100;
  const rows: (typeof analyticsVisitEvent.$inferSelect)[] = await db()
    .select()
    .from(analyticsVisitEvent)
    .where(
      and(
        eq(analyticsVisitEvent.visitorId, id),
        gte(analyticsVisitEvent.createdAt, lowerBound())
      )
    )
    .orderBy(desc(analyticsVisitEvent.createdAt), desc(analyticsVisitEvent.id))
    .limit(limit + 1);
  if (!rows.length) return;
  const selected = rows.slice(0, limit);
  const referenceIds = (kind: JourneyKind) => [
    ...new Set(
      selected.flatMap((row) =>
        row.kind === kind && row.reference ? [row.reference] : []
      )
    ),
  ];
  // Keep D1's bound parameters below 100 even on a saturated timeline.
  const sessionIds = referenceIds('checkout_created').slice(0, 90);
  const taskIds = referenceIds('generation_accepted').slice(0, 90);
  const accounts = referenceIds('account_created').slice(0, 90);

  const [payments, tasks, users]: [
    {
      ref: string | null;
      paidAt: Date | null;
      status: string;
      amount: number | null;
      currency: string | null;
    }[],
    { id: string; status: string; updatedAt: Date; mode: string }[],
    { id: string }[],
  ] = await Promise.all([
    sessionIds.length
      ? db()
          .select({
            ref: order.paymentSessionId,
            paidAt: order.paidAt,
            status: order.status,
            amount: order.paymentAmount,
            currency: order.paymentCurrency,
          })
          .from(order)
          .where(
            and(
              inArray(order.paymentSessionId, sessionIds),
              isNull(order.deletedAt)
            )
          )
      : [],
    taskIds.length
      ? db()
          .select({
            id: aiTask.id,
            status: aiTask.status,
            updatedAt: aiTask.updatedAt,
            mode: aiTask.mediaType,
          })
          .from(aiTask)
          .where(and(inArray(aiTask.id, taskIds), isNull(aiTask.deletedAt)))
      : [],
    accounts.length
      ? db()
          .select({ id: user.id })
          .from(user)
          .where(inArray(user.id, accounts))
      : [],
  ]);
  const events: JourneyEvent[] = [];
  const used = new Set<string>();
  for (const row of selected) {
    if (
      row.kind === 'account_created' &&
      !users.some((account) => account.id === row.reference)
    )
      continue;
    const detail = row.detail ? JSON.parse(row.detail) : {};
    const payment =
      row.kind === 'checkout_created'
        ? payments.find((candidate) => candidate.ref === row.reference)
        : undefined;
    events.push({
      id: row.id,
      kind: row.kind as JourneyKind,
      at: row.createdAt.toISOString(),
      detail:
        payment && !payment.paidAt
          ? { ...detail, status: payment.status }
          : detail,
    });
    if (!row.reference) continue;
    const referenceKey = row.kind + ':' + row.reference;
    if (used.has(referenceKey)) continue;
    if (row.kind === 'checkout_created') {
      if (payment?.paidAt && (payment.amount ?? 0) > 0)
        events.push({
          id: row.id + '-paid',
          kind: 'payment_confirmed',
          at: payment.paidAt.toISOString(),
          detail: {
            ...detail,
            amount: payment.amount!,
            currency: payment.currency || detail.currency,
            status: payment.status,
          },
        });
    } else if (row.kind === 'generation_accepted') {
      const task = tasks.find((candidate) => candidate.id === row.reference);
      if (task && (task.status === 'success' || task.status === 'failed'))
        events.push({
          id: row.id + '-result',
          kind:
            task.status === 'success'
              ? 'generation_completed'
              : 'generation_failed',
          at: task.updatedAt.toISOString(),
          detail: {
            mode: task.mode,
            duration_s: Math.max(
              0,
              Math.round((+task.updatedAt - +row.createdAt) / 1000)
            ),
          },
        });
    }
    used.add(referenceKey);
  }
  return {
    visitor: { ...visitor, lastAt: rows[0].createdAt.toISOString() },
    events: events.sort((a, b) => a.at.localeCompare(b.at)),
    hasMore: rows.length > limit,
  };
}
