import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
} from 'drizzle-orm';

import { db } from '@/core/db';
import { atomic, AtomicGuardError, guard } from '@/core/db/atomic';
import { envConfigs } from '@/config';
import { aiTask, config } from '@/config/db/schema';
import { FREE_IMAGE_WAIT_SECONDS } from '@/config/generation';
import {
  getPaidBalance,
  imageTrialAvailable,
  planConsume,
  planImageTrial,
  planRevoke,
} from '@/modules/credits/service';

const SCENE = 'vikas_studio';
const ACTIVE = ['pending', 'processing'];
export const TRIAL_BUDGET_KEY = 'vikas_image_trial_budget';

export async function imageTrialBudget(now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const [row] = await db()
    .select()
    .from(config)
    .where(eq(config.name, TRIAL_BUDGET_KEY))
    .limit(1);
  const initial = JSON.stringify({ day, used: 0 });
  const previous: string = row?.value ?? initial;
  let state;
  try {
    state = JSON.parse(previous);
  } catch {
    state = null;
  }
  const rawLimit = Number(envConfigs.image_trial_daily_limit);
  const limit =
    Number.isInteger(rawLimit) && rawLimit >= 0 && rawLimit <= 10000
      ? rawLimit
      : 0;
  const valid =
    state &&
    typeof state.day === 'string' &&
    Number.isSafeInteger(state.used) &&
    state.used >= 0;
  const used = valid && state.day !== day ? 0 : state?.used;
  return {
    day,
    previous,
    initial,
    used,
    available: Boolean(valid && used < limit),
  };
}

export async function imageTrialAccess(userId: string, credits: number) {
  const [unused, budget] = await Promise.all([
    imageTrialAvailable(userId, credits),
    imageTrialBudget(),
  ]);
  return {
    freeImageAvailable: Boolean(unused && budget.available),
    trialPaused: Boolean(unused && !budget.available),
  };
}
export type GenerationTask = typeof aiTask.$inferSelect;

export class GenerationTaskError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

function parsed(value: string | null): Record<string, unknown> {
  try {
    return value ? JSON.parse(value) : {};
  } catch {
    return {};
  }
}

export async function findGeneration(
  id: string,
  userId: string
): Promise<GenerationTask | undefined> {
  const [task] = await db()
    .select()
    .from(aiTask)
    .where(
      and(
        eq(aiTask.id, id),
        eq(aiTask.userId, userId),
        eq(aiTask.scene, SCENE),
        isNull(aiTask.deletedAt)
      )
    )
    .limit(1);
  return task;
}

export async function listGenerations(
  userId: string
): Promise<GenerationTask[]> {
  return db()
    .select()
    .from(aiTask)
    .where(
      and(
        eq(aiTask.userId, userId),
        eq(aiTask.scene, SCENE),
        isNull(aiTask.deletedAt)
      )
    )
    .orderBy(desc(aiTask.createdAt))
    .limit(50);
}

export async function listGenerationsForSync(now: Date) {
  return db()
    .select()
    .from(aiTask)
    .where(
      and(
        eq(aiTask.scene, SCENE),
        isNull(aiTask.deletedAt),
        isNotNull(aiTask.taskId),
        inArray(aiTask.status, ACTIVE),
        gte(aiTask.createdAt, new Date(now.getTime() - 30 * 86_400_000)),
        lte(aiTask.updatedAt, new Date(now.getTime() - 45_000))
      )
    )
    .orderBy(asc(aiTask.updatedAt))
    .limit(16) as Promise<GenerationTask[]>;
}

export async function noteGenerationSync(task: GenerationTask, now: Date) {
  await db()
    .update(aiTask)
    .set({ updatedAt: now })
    .where(
      and(
        eq(aiTask.id, task.id),
        inArray(aiTask.status, ACTIVE),
        lte(aiTask.updatedAt, now)
      )
    );
}

function matchingTask(task: GenerationTask, fingerprint: string) {
  if (parsed(task.options).fingerprint !== fingerprint) {
    throw new GenerationTaskError(
      'This request was already used for a different generation. Start a new generation.',
      409
    );
  }
  return { task, created: false };
}

/** A unique task primary key claims submission and the debit in one D1 batch. */
export async function createGeneration(params: {
  id: string;
  userId: string;
  fingerprint: string;
  mediaType: 'image' | 'video';
  model: string;
  prompt: string;
  aspectRatio: string;
  credits: number;
  usePaidCredits?: boolean;
  quotedFreeWaitSeconds?: number;
}): Promise<{ task: GenerationTask; created: boolean }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await findGeneration(params.id, params.userId);
    if (existing) return matchingTask(existing, params.fingerprint);
    const unusedTrial =
      params.mediaType === 'image' &&
      (await imageTrialAvailable(params.userId, params.credits));
    const currentBudget = unusedTrial ? await imageTrialBudget() : null;
    if (currentBudget && !currentBudget.available && !params.usePaidCredits)
      throw new GenerationTaskError(
        'Free images have reached today’s limit. Please try again tomorrow.',
        429
      );
    // A depleted trial must never silently become a paid request. The client
    // opts in only after showing the paid cost; prices still come from catalog.
    const budget = currentBudget?.available ? currentBudget : null;
    const freeImage = Boolean(budget);
    const delayedFreeImage =
      freeImage && (await getPaidBalance(params.userId)) <= 0;
    if (
      delayedFreeImage &&
      params.quotedFreeWaitSeconds !== FREE_IMAGE_WAIT_SECONDS
    )
      throw new GenerationTaskError(
        'Free image wait changed. Refresh to review the waiting time before generating.',
        409
      );
    // Another tab may have consumed this account's trial since its quote.
    // An explicit free quote must never fall through to a paid debit, even
    // after an atomic guard retries the request with the latest balance.
    if (!freeImage && params.usePaidCredits !== true)
      throw new GenerationTaskError(
        params.usePaidCredits === false
          ? 'Free image availability changed. Review the updated price before generating.'
          : 'Refresh this page and review the current price before using purchased credits.',
        409
      );
    const plan = freeImage
      ? planImageTrial(params.userId, params.credits, params.id)
      : await planConsume({
          userId: params.userId,
          credits: params.credits,
          scene: SCENE,
          description: `AI ${params.mediaType} generation`,
          metadata: JSON.stringify({ taskId: params.id }),
          paidOnly: true,
          includeVideoPass: params.mediaType === 'video',
        });
    if (!plan) {
      // A concurrent duplicate may have spent the last credits while we read.
      const concurrent = await findGeneration(params.id, params.userId);
      if (concurrent) return matchingTask(concurrent, params.fingerprint);
      throw new GenerationTaskError(
        'Not enough credits. Add credits before generating.',
        402
      );
    }
    const row: typeof aiTask.$inferInsert = {
      id: params.id,
      userId: params.userId,
      mediaType: params.mediaType,
      provider: 'evolink',
      model: params.model,
      prompt: params.prompt,
      options: JSON.stringify({
        fingerprint: params.fingerprint,
        aspectRatio: params.aspectRatio,
        funding: freeImage ? 'image_trial' : 'paid',
        ...(delayedFreeImage
          ? {
              deliveryNotBefore: new Date(
                Date.now() + FREE_IMAGE_WAIT_SECONDS * 1000
              ).toISOString(),
            }
          : {}),
      }),
      status: 'pending',
      scene: SCENE,
      costCredits: params.credits,
      creditId: plan.consumedCredit.id,
      taskInfo: JSON.stringify({ creditId: plan.consumedCredit.id }),
    };
    try {
      await atomic((q) => [
        ...(budget
          ? [
              q
                .insert(config)
                .values({ name: TRIAL_BUDGET_KEY, value: budget.initial })
                .onConflictDoNothing(),
              guard({
                table: config,
                column: 'name',
                where: eq(config.name, TRIAL_BUDGET_KEY),
                require: eq(config.value, budget.previous),
                message: 'Trial budget changed',
              }),
              q
                .update(config)
                .set({
                  value: JSON.stringify({
                    day: budget.day,
                    used: budget.used + 1,
                  }),
                })
                .where(eq(config.name, TRIAL_BUDGET_KEY)),
            ]
          : []),
        q.insert(aiTask).values(row),
        ...plan.steps(q),
      ]);
      const task = await findGeneration(params.id, params.userId);
      if (!task) throw new Error('Created generation missing');
      return { task, created: true };
    } catch (error) {
      const concurrent = await findGeneration(params.id, params.userId);
      if (concurrent) return matchingTask(concurrent, params.fingerprint);
      if (error instanceof AtomicGuardError) continue;
      throw error;
    }
  }
  throw new GenerationTaskError(
    'Credits changed while generating. Please try again.',
    402
  );
}

export async function acceptGeneration(
  task: GenerationTask,
  providerId: string
) {
  await db()
    .update(aiTask)
    .set({
      status: 'processing',
      taskId: providerId,
      taskInfo: JSON.stringify({
        ...parsed(task.taskInfo),
        creditId: task.creditId,
      }),
      taskResult: null,
    })
    .where(
      and(
        eq(aiTask.id, task.id),
        eq(aiTask.userId, task.userId),
        eq(aiTask.status, 'pending')
      )
    );
  return (await findGeneration(task.id, task.userId))!;
}

/** Never automatically resubmit a request with an unknown provider outcome. */
export async function markGenerationUncertain(task: GenerationTask) {
  await db()
    .update(aiTask)
    .set({
      status: 'processing',
      taskResult: JSON.stringify({
        error:
          'Submission status is uncertain. Please contact support before trying again.',
      }),
    })
    .where(
      and(
        eq(aiTask.id, task.id),
        eq(aiTask.userId, task.userId),
        eq(aiTask.status, 'pending'),
        isNull(aiTask.taskId)
      )
    );
  return (await findGeneration(task.id, task.userId))!;
}

export async function finishGeneration(
  task: GenerationTask,
  result:
    { status: 'success'; url: string } | { status: 'failed'; error: string }
) {
  const latest = await findGeneration(task.id, task.userId);
  if (!latest || !ACTIVE.includes(latest.status)) return latest || task;
  const revoke =
    result.status === 'failed' && latest.creditId
      ? await planRevoke(latest.creditId)
      : null;
  try {
    await atomic((q) => [
      guard({
        table: aiTask,
        column: 'userId',
        where: and(eq(aiTask.id, latest.id), eq(aiTask.userId, latest.userId)),
        require: inArray(aiTask.status, ACTIVE),
        message: 'Generation already settled',
      }),
      q
        .update(aiTask)
        .set({
          status: result.status,
          taskResult: JSON.stringify(
            result.status === 'success'
              ? { url: result.url }
              : { error: result.error }
          ),
        })
        .where(eq(aiTask.id, latest.id)),
      ...(revoke ? revoke.steps(q) : []),
    ]);
  } catch (error) {
    if (!(error instanceof AtomicGuardError)) throw error;
  }
  return (await findGeneration(latest.id, latest.userId))!;
}

export function generationResponse(
  task: GenerationTask,
  {
    priority = false,
    now = Date.now(),
  }: { priority?: boolean; now?: number } = {}
) {
  const result = parsed(task.taskResult);
  const options = parsed(task.options);
  const notBefore =
    typeof options.deliveryNotBefore === 'string'
      ? Date.parse(options.deliveryNotBefore)
      : NaN;
  const delivery =
    options.funding === 'image_trial' &&
    task.mediaType === 'image' &&
    Number.isFinite(notBefore) &&
    !['failed', 'canceled'].includes(task.status)
      ? {
          availableAt: new Date(notBefore).toISOString(),
          remainingSeconds: priority
            ? 0
            : Math.max(0, Math.ceil((notBefore - now) / 1000)),
          waiting: !priority && now < notBefore,
          priority,
        }
      : undefined;
  const staleSubmission =
    !task.taskId &&
    ACTIVE.includes(task.status) &&
    Date.now() - new Date(task.createdAt).getTime() > 120_000;
  return {
    id: task.id,
    status: task.status,
    mediaType: task.mediaType,
    prompt: task.prompt,
    freeImage: options.funding === 'image_trial',
    ...(delivery ? { delivery } : {}),
    ...(typeof result.url === 'string' &&
    task.status === 'success' &&
    !delivery?.waiting
      ? { url: result.url }
      : {}),
    ...(typeof result.error === 'string'
      ? { error: result.error }
      : staleSubmission
        ? {
            error:
              'Submission status is uncertain. Please contact support before trying again.',
          }
        : {}),
    createdAt: new Date(task.createdAt).toISOString(),
  };
}
