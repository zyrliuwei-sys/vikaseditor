import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { eq } from 'drizzle-orm';

const directory = await mkdtemp(join(tmpdir(), 'vikas-generations-test-'));
Object.assign(process.env, {
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${directory}/test.db`,
  AUTH_SECRET: 'generation-test-only-not-a-credential',
  NODE_ENV: 'test',
});
execFileSync(
  process.execPath,
  [
    'node_modules/drizzle-kit/bin.cjs',
    'push',
    '--dialect=sqlite',
    '--schema=./src/config/db/schema.sqlite.ts',
    `--url=${process.env.DATABASE_URL}`,
    '--force',
  ],
  { stdio: 'pipe', env: process.env }
);
let disposeD1: (() => Promise<void>) | undefined;
if (process.env.ATOMIC_D1 === '1') {
  // Copy the pushed SQLite schema into a throwaway local D1, then point the
  // app's D1 driver at it the way src/server.ts does on Workers.
  const { createClient } = await import('@libsql/client');
  const sqlite = createClient({ url: process.env.DATABASE_URL! });
  const ddl = (
    await sqlite.execute(
      "select sql from sqlite_master where sql is not null and name not like 'sqlite_%' and name not like '__drizzle%' order by type = 'index'"
    )
  ).rows.map((r) => String(r.sql));
  sqlite.close();
  const { getPlatformProxy } = await import('wrangler');
  const proxy = await getPlatformProxy<{ DB: any }>({
    configPath: 'wrangler.jsonc',
    // Never use the live database, even when development shares remote D1.
    remoteBindings: false,
    persist: { path: join(directory, 'd1') },
  });
  for (const statement of ddl) await proxy.env.DB.prepare(statement).run();
  (globalThis as any).__CF_ENV__ = proxy.env;
  process.env.DATABASE_PROVIDER = 'd1';
  disposeD1 = proxy.dispose;
}
const { db } = await import('../src/core/db');
const { atomic, setAtomicModeForTests } = await import('../src/core/db/atomic');
const schema = await import('../src/config/db/schema');
const {
  createGeneration,
  acceptGeneration,
  findGeneration,
  finishGeneration,
  listGenerations,
  listGenerationsForSync,
  markGenerationUncertain,
  generationResponse,
  imageTrialAccess,
  TRIAL_BUDGET_KEY,
} = await import('../src/modules/ai-tasks/generations');
const {
  planRevoke,
  imageTrialId,
  imageTrialAvailable,
  getPaidBalance,
  planConsume,
} = await import('../src/modules/credits/service');
const { syncGeneration, visibleGeneration } =
  await import('../src/server/generations/handlers');
const {
  parseGenerationInput,
  readGenerationInput,
  generationIdentity,
  generationProviderInput,
} = await import('../src/lib/generation-input');
const { FalProvider, FalRequestError } = await import('../src/core/ai/fal');
const { AIMediaType, AITaskStatus } = await import('../src/core/ai/types');
const { MAX_GENERATION_BODY_BYTES, FREE_IMAGE_WAIT_SECONDS } =
  await import('../src/config/generation');

const photo =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1cAAAAASUVORK5CYII=';
const base = {
  requestId: crypto.randomUUID(),
  mediaType: 'image' as const,
  prompt: 'Create a cinematic portrait',
  aspectRatio: '3:4' as const,
};
let count = 0;
async function account(credits = 255, usedTrial = true) {
  const id = `generation-user-${count++}`;
  await db()
    .insert(schema.user)
    .values({
      id,
      email: `${id}@example.test`,
      name: 'Test creator',
      emailVerified: false,
    });
  await db()
    .insert(schema.order)
    .values({
      id: `order-${id}`,
      orderNo: `order-${id}`,
      userId: id,
      status: 'paid',
      amount: credits,
      currency: 'usd',
      paymentProvider: 'test',
      checkoutInfo: '{}',
    });
  if (usedTrial)
    await db()
      .insert(schema.credit)
      .values({
        id: imageTrialId(id),
        userId: id,
        transactionNo: imageTrialId(id),
        transactionType: 'grant',
        transactionScene: 'image_trial',
        credits: 51,
        remainingCredits: 0,
        status: 'active',
      });
  await db()
    .insert(schema.credit)
    .values({
      id: `grant-${id}`,
      userId: id,
      transactionNo: `grant-${id}`,
      transactionType: 'grant',
      transactionScene: 'payment',
      orderNo: `order-${id}`,
      credits,
      remainingCredits: credits,
      status: 'active',
    });
  return id;
}
async function balance(userId: string) {
  const rows = await db()
    .select()
    .from(schema.credit)
    .where(eq(schema.credit.userId, userId));
  return rows
    .filter((r: any) => r.transactionType === 'grant')
    .reduce((sum: number, row: any) => sum + row.remainingCredits, 0);
}
async function taskParams(userId: string, requestId = crypto.randomUUID()) {
  const input = parseGenerationInput({
    ...base,
    requestId,
    usePaidCredits: true,
  });
  const identity = await generationIdentity(userId, input);
  const provider = generationProviderInput(input);
  return {
    ...identity,
    userId,
    mediaType: input.mediaType,
    model: provider.model,
    prompt: input.prompt,
    aspectRatio: input.aspectRatio,
    credits: provider.credits,
    usePaidCredits: input.usePaidCredits,
    quotedFreeWaitSeconds: FREE_IMAGE_WAIT_SECONDS,
  };
}

before(() => setAtomicModeForTests('batch'));
after(async () => {
  setAtomicModeForTests(undefined);
  await disposeD1?.();
  await rm(directory, { recursive: true, force: true });
});

test('only bounded raster data URLs and known request fields are accepted', async () => {
  assert.equal(parseGenerationInput({ ...base, image: photo }).image, photo);
  for (const image of [
    'https://example.test/selfie.jpg',
    'http://127.0.0.1/internal',
    'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    'data:image/jpeg;base64,' + Buffer.alloc(100).toString('base64'),
  ]) {
    assert.throws(() => parseGenerationInput({ ...base, image }));
  }
  assert.throws(() => parseGenerationInput({ ...base, costCredits: 0 }));
  assert.throws(() =>
    parseGenerationInput({ ...base, model: 'arbitrary/provider' })
  );
  assert.throws(() => parseGenerationInput({ ...base, mediaType: 'video' }));
  assert.throws(() =>
    parseGenerationInput({ ...base, prompt: 'a'.repeat(2001) })
  );
  assert.throws(() => parseGenerationInput({ ...base, aspectRatio: '100:1' }));
  const video = generationProviderInput(
    parseGenerationInput({ ...base, image: photo, mediaType: 'video' })
  );
  assert.equal(video.credits, 300);
  assert.equal(video.options.duration, 5);
  assert.equal(video.options.aspect_ratio, 'adaptive');
});

test('request streaming limit applies even without content-length', async () => {
  const request = new Request('http://localhost/api/generations', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: ' '.repeat(MAX_GENERATION_BODY_BYTES + 1),
  });
  await assert.rejects(readGenerationInput(request), /5 MB/);
});

test('a duplicate request claims one provider submission and one debit under concurrency', async () => {
  const user = await account(51);
  const params = await taskParams(user);
  let submissions = 0;
  const results = await Promise.all(
    Array.from({ length: 12 }, async () => {
      const result = await createGeneration(params);
      if (result.created) submissions++;
      return result;
    })
  );
  assert.equal(submissions, 1);
  assert.equal(new Set(results.map((r) => r.task.id)).size, 1);
  assert.equal(await balance(user), 0);
  const debits = await db()
    .select()
    .from(schema.credit)
    .where(eq(schema.credit.userId, user));
  assert.equal(
    debits.filter((r: any) => r.transactionType === 'consume').length,
    1
  );
  assert.equal((await listGenerations(user)).length, 1);
});

test('separate concurrent requests cannot overdraw the same last credits', async () => {
  const user = await account(51);
  const a = await taskParams(user),
    b = await taskParams(user);
  const results = await Promise.allSettled([
    createGeneration(a),
    createGeneration(b),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await balance(user), 0);
  assert.equal((await listGenerations(user)).length, 1);
});

test('the idempotency key is scoped to owner and rejects a different payload', async () => {
  const user = await account(),
    other = await account();
  const params = await taskParams(user);
  const { task } = await createGeneration(params);
  assert.equal(await findGeneration(task.id, other), undefined);
  assert.equal((await listGenerations(other)).length, 0);
  await assert.rejects(
    createGeneration({ ...params, fingerprint: 'changed' }),
    /different generation/
  );
  const one = await generationIdentity(user, base),
    two = await generationIdentity(other, base);
  assert.notEqual(one.id, two.id);
  assert.equal(await balance(user), 204);
});

test('provider id persists separately and never loses the consumption reference', async () => {
  const user = await account();
  const { task } = await createGeneration(await taskParams(user));
  const accepted = await acceptGeneration(task, 'provider-job-id');
  assert.equal(accepted.taskId, 'provider-job-id');
  assert.equal(accepted.creditId, task.creditId);
  assert.equal(JSON.parse(accepted.taskInfo!).creditId, task.creditId);
  assert.equal(accepted.status, 'processing');
  assert.equal(accepted.options?.includes('data:image'), false);
});

test('concurrent failure settlement restores credits exactly once and terminal state cannot regress', async () => {
  const user = await account();
  const { task } = await createGeneration(await taskParams(user));
  await Promise.all(
    Array.from({ length: 8 }, () =>
      finishGeneration(task, { status: 'failed', error: 'Provider failed' })
    )
  );
  assert.equal(await balance(user), 255);
  assert.equal((await findGeneration(task.id, user))!.status, 'failed');
  await finishGeneration(task, {
    status: 'success',
    url: 'https://fal.media/result.jpg',
  });
  await acceptGeneration(task, 'late-acceptance');
  assert.equal((await findGeneration(task.id, user))!.status, 'failed');
});

test('racing success and failure settle together with the correct final balance', async () => {
  const user = await account();
  const { task } = await createGeneration(await taskParams(user));
  await Promise.all([
    finishGeneration(task, {
      status: 'success',
      url: 'https://fal.media/result.jpg',
    }),
    finishGeneration(task, { status: 'failed', error: 'Failure' }),
  ]);
  const saved = (await findGeneration(task.id, user))!;
  assert.equal(await balance(user), saved.status === 'success' ? 204 : 255);
});

test('a failure later in a refund batch rolls back the task and restored grant', async () => {
  const user = await account();
  const { task } = await createGeneration(await taskParams(user));
  const refund = await planRevoke(task.creditId!);
  assert.ok(refund);
  await assert.rejects(
    atomic((q) => [
      q
        .update(schema.aiTask)
        .set({ status: 'failed' })
        .where(eq(schema.aiTask.id, task.id)),
      ...refund.steps(q),
      q.insert(schema.aiTask).values({ ...task }),
    ])
  );
  assert.equal(await balance(user), 204);
  assert.equal((await findGeneration(task.id, user))!.status, 'pending');
});

test('ambiguous submissions keep their unique claim and do not pretend to fail or refund', async () => {
  const user = await account();
  const params = await taskParams(user);
  const { task } = await createGeneration(params);
  const uncertain = await markGenerationUncertain(task);
  assert.equal(uncertain.status, 'processing');
  assert.match(generationResponse(uncertain).error!, /uncertain/);
  assert.equal((await createGeneration(params)).created, false);
  assert.equal(await balance(user), 204);
});

test('Fal errors expose only status and preserve transient polling failures', async () => {
  const savedFetch = globalThis.fetch;
  const provider = new FalProvider({
    apiKey: 'test-placeholder',
    timeoutMs: 1000,
  });
  try {
    globalThis.fetch = async () =>
      new Response('secret provider detail', { status: 422 });
    await assert.rejects(
      provider.generate({
        params: {
          model: 'fal-ai/flux/dev',
          prompt: base.prompt,
          mediaType: AIMediaType.IMAGE,
        },
      }),
      (error: unknown) =>
        error instanceof FalRequestError &&
        error.status === 422 &&
        !error.message.includes('secret')
    );
    let calls = 0;
    globalThis.fetch = async () =>
      ++calls === 1
        ? Response.json({ status: 'COMPLETED' })
        : Response.json({
            images: [{ url: 'https://fal.media/image.jpg' }],
            has_nsfw_concepts: [true],
          });
    assert.equal(
      (
        await provider.query({
          taskId: 'id',
          model: 'fal-ai/flux/dev',
          mediaType: AIMediaType.IMAGE,
        })
      ).taskStatus,
      AITaskStatus.FAILED
    );
    globalThis.fetch = async () => new Response('', { status: 503 });
    await assert.rejects(
      provider.query({
        taskId: 'id',
        model: 'fal-ai/flux/dev',
        mediaType: AIMediaType.IMAGE,
      }),
      FalRequestError
    );
  } finally {
    globalThis.fetch = savedFetch;
  }
});

test('an unverified new account gets exactly one free image across concurrent distinct requests', async () => {
  const user = await account(0, false);
  const params = await Promise.all(
    Array.from({ length: 12 }, () => taskParams(user))
  );
  const results = await Promise.allSettled(params.map(createGeneration));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await imageTrialAvailable(user, 51), false);
  assert.equal(await getPaidBalance(user), 0);
  assert.equal((await listGenerations(user)).length, 1);
  await assert.rejects(
    createGeneration(await taskParams(user)),
    /Not enough credits/
  );
});

test('trial is image-only, gifts cannot fund videos, and failed free images refund once', async () => {
  const user = await account(5000, false);
  await db()
    .update(schema.credit)
    .set({ orderNo: '', transactionScene: 'gift' })
    .where(eq(schema.credit.id, `grant-${user}`));
  const video = {
    ...(await taskParams(user)),
    mediaType: 'video' as const,
    model: 'seedance-2.0-image-to-video',
    credits: 300,
  };
  await assert.rejects(createGeneration(video), /Not enough credits/);
  assert.equal(await imageTrialAvailable(user, 51), true);
  const { task } = await createGeneration(await taskParams(user));
  assert.equal(JSON.parse(task.options!).funding, 'image_trial');
  await Promise.all(
    Array.from({ length: 8 }, () =>
      finishGeneration(task, { status: 'failed', error: 'test failure' })
    )
  );
  assert.equal(await imageTrialAvailable(user, 51), true);
  const retry = await createGeneration(await taskParams(user));
  await finishGeneration(retry.task, {
    status: 'success',
    url: 'https://files.evolink.ai/result.png',
  });
  await assert.rejects(
    createGeneration(await taskParams(user)),
    /Not enough credits/
  );
  assert.equal(await getPaidBalance(user), 0);
});

test('concurrent free quotes cannot spend purchased credits after another tab uses the trial', async () => {
  const user = await account(255, false);
  const params = await Promise.all(
    Array.from({ length: 4 }, () => taskParams(user))
  );
  const results = await Promise.allSettled(
    params.map((p) => createGeneration({ ...p, usePaidCredits: false }))
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await getPaidBalance(user), 255);
  assert.equal((await listGenerations(user)).length, 1);
  const staleQuote = { ...(await taskParams(user)), usePaidCredits: false };
  await assert.rejects(
    createGeneration(staleQuote),
    /Free image availability changed/
  );
  assert.equal(await getPaidBalance(user), 255);
  await assert.rejects(
    createGeneration({ ...staleQuote, usePaidCredits: undefined }),
    /Refresh this page/
  );
  assert.equal(await getPaidBalance(user), 255);
  const paid = await createGeneration({ ...staleQuote, usePaidCredits: true });
  assert.equal(JSON.parse(paid.task.options!).funding, 'paid');
  assert.equal(await getPaidBalance(user), 204);
});

test('paid credits enable video and cannot be spent twice concurrently', async () => {
  const user = await account(300, false);
  const params = await Promise.all([taskParams(user), taskParams(user)]);
  const results = await Promise.allSettled(
    params.map((p) =>
      createGeneration({ ...p, mediaType: 'video', credits: 300 })
    )
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await getPaidBalance(user), 0);
  assert.equal(await imageTrialAvailable(user, 51), true);
});

test('a paid-only debit aborts atomically when its payment begins refunding', async () => {
  const user = await account(1000);
  const plan = await planConsume({
    userId: user,
    credits: 300,
    paidOnly: true,
  });
  assert.ok(plan);
  await db()
    .update(schema.order)
    .set({ status: 'refunding' })
    .where(eq(schema.order.orderNo, `order-${user}`));
  await assert.rejects(atomic(plan.steps));
  assert.equal(await balance(user), 1000);
  assert.equal(await getPaidBalance(user), 0);
});

test('a video pass requires positive settled payment, cannot fund an image, and is spent by only one concurrent video', async () => {
  const user = await account(300);
  const video = async () => ({
    ...(await taskParams(user)),
    mediaType: 'video' as const,
    model: 'seedance-2.0-image-to-video',
    credits: 300,
  });
  await db()
    .update(schema.credit)
    .set({ transactionScene: 'video_pass' })
    .where(eq(schema.credit.id, `grant-${user}`));

  await db()
    .update(schema.order)
    .set({ status: 'created' })
    .where(eq(schema.order.orderNo, `order-${user}`));
  await assert.rejects(createGeneration(await video()), /Not enough credits/);
  await db()
    .update(schema.order)
    .set({ status: 'paid', paymentAmount: 0 })
    .where(eq(schema.order.orderNo, `order-${user}`));
  await assert.rejects(createGeneration(await video()), /Not enough credits/);
  assert.equal((await listGenerations(user)).length, 0);

  await db()
    .update(schema.order)
    .set({ paymentAmount: 399 })
    .where(eq(schema.order.orderNo, `order-${user}`));
  assert.equal(await getPaidBalance(user), 0);
  assert.equal(await getPaidBalance(user, true), 300);
  await assert.rejects(
    createGeneration(await taskParams(user)),
    /Not enough credits/
  );
  const requests = await Promise.all(Array.from({ length: 4 }, video));
  const attempts = await Promise.allSettled(requests.map(createGeneration));
  assert.equal(
    attempts.filter((attempt) => attempt.status === 'fulfilled').length,
    1
  );
  assert.equal(await getPaidBalance(user, true), 0);
  const [task] = await listGenerations(user);
  await Promise.all([
    finishGeneration(task, { status: 'failed', error: 'Confirmed failure' }),
    finishGeneration(task, { status: 'failed', error: 'Confirmed failure' }),
  ]);
  assert.equal(await getPaidBalance(user, true), 300);
  assert.equal(await getPaidBalance(user), 0);
});

test('an accepted task can settle server-side when the browser has stopped polling', async () => {
  const user = await account(51);
  const { task } = await createGeneration(await taskParams(user));
  await acceptGeneration(task, 'scheduled-test-task');
  const now = new Date(Date.now() + 60_000);
  const active = (await listGenerationsForSync(now)).find(
    (entry) => entry.id === task.id
  );
  assert.ok(active);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    assert.equal(
      String(input),
      'https://api.evolink.ai/v1/tasks/scheduled-test-task'
    );
    assert.notEqual(init?.method, 'POST');
    return Response.json({
      id: 'scheduled-test-task',
      status: 'completed',
      results: ['https://files.evolink.ai/scheduled-image.png'],
    });
  };
  try {
    const settled = await Promise.all(
      Array.from({ length: 2 }, () =>
        syncGeneration(active, { evolink_api_key: 'fixture-only' })
      )
    );
    assert.deepEqual(
      settled.map((entry) => entry.status),
      ['success', 'success']
    );
    assert.equal(
      (await listGenerationsForSync(now)).some((entry) => entry.id === task.id),
      false
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('unverified accounts can claim a free image without changing their identity or spending paid credits', async () => {
  const id = await account(51, false);
  const access = await imageTrialAccess(id, 51);
  assert.deepEqual(access, { freeImageAvailable: true, trialPaused: false });
  const { task } = await createGeneration({
    ...(await taskParams(id)),
    usePaidCredits: false,
  });
  assert.equal(JSON.parse(task.options!).funding, 'image_trial');
  assert.equal(await getPaidBalance(id), 51);
  assert.equal((await imageTrialAccess(id, 51)).freeImageAvailable, false);
  const [saved] = await db()
    .select()
    .from(schema.user)
    .where(eq(schema.user.id, id));
  assert.equal(saved.emailVerified, false);
  await assert.rejects(
    createGeneration({ ...(await taskParams(id)), usePaidCredits: false }),
    /Free image availability changed/
  );
  assert.equal((await listGenerations(id)).length, 1);
  const paid = await createGeneration(await taskParams(id));
  assert.equal(JSON.parse(paid.task.options!).funding, 'paid');
  assert.equal(await getPaidBalance(id), 0);
});

test('already verified accounts retain their free image eligibility', async () => {
  const id = await account(0, false);
  await db()
    .update(schema.user)
    .set({ emailVerified: true })
    .where(eq(schema.user.id, id));
  assert.equal((await imageTrialAccess(id, 51)).freeImageAvailable, true);
  const { task } = await createGeneration({
    ...(await taskParams(id)),
    usePaidCredits: false,
  });
  assert.equal(JSON.parse(task.options!).funding, 'image_trial');
});

test('the site-wide free-image limit holds across concurrent accounts and retries', async () => {
  const [before] = await db()
    .select()
    .from(schema.config)
    .where(eq(schema.config.name, TRIAL_BUDGET_KEY));
  const day = new Date().toISOString().slice(0, 10);
  await db()
    .insert(schema.config)
    .values({
      name: TRIAL_BUDGET_KEY,
      value: JSON.stringify({ day, used: 49 }),
    })
    .onConflictDoUpdate({
      target: schema.config.name,
      set: { value: JSON.stringify({ day, used: 49 }) },
    });
  try {
    const ids = await Promise.all([account(0, false), account(0, false)]);
    const params = await Promise.all(ids.map((id) => taskParams(id)));
    const results = await Promise.allSettled(params.map(createGeneration));
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const [budget] = await db()
      .select()
      .from(schema.config)
      .where(eq(schema.config.name, TRIAL_BUDGET_KEY));
    assert.equal(JSON.parse(budget.value!).used, 50);
    const winner = results.findIndex((r) => r.status === 'fulfilled');
    assert.equal((await createGeneration(params[winner])).created, false);
    assert.equal(
      (await imageTrialAccess(ids[1 - winner], 51)).trialPaused,
      true
    );
    assert.equal((await listGenerations(ids[1 - winner])).length, 0);
    const paid = await account(51, false);
    const paidParams = await taskParams(paid);
    await assert.rejects(
      createGeneration({ ...paidParams, usePaidCredits: false }),
      /today’s limit/
    );
    assert.equal(
      await getPaidBalance(paid),
      51,
      'a stale free offer cannot silently debit paid credits'
    );
    const authorized = { ...paidParams, usePaidCredits: true };
    const paidResults = await Promise.all([
      createGeneration(authorized),
      createGeneration(authorized),
    ]);
    assert.equal(paidResults.filter((r) => r.created).length, 1);
    assert.equal(JSON.parse(paidResults[0].task.options!).funding, 'paid');
    assert.equal(await getPaidBalance(paid), 0);
    assert.equal(
      await imageTrialAvailable(paid, 51),
      true,
      'paid generation keeps the unused trial'
    );
    const [afterPaid] = await db()
      .select()
      .from(schema.config)
      .where(eq(schema.config.name, TRIAL_BUDGET_KEY));
    assert.equal(JSON.parse(afterPaid.value!).used, 50);
    await db()
      .update(schema.config)
      .set({ value: JSON.stringify({ day: '2020-01-01', used: 50 }) })
      .where(eq(schema.config.name, TRIAL_BUDGET_KEY));
    assert.equal(
      (await imageTrialAccess(ids[1 - winner], 51)).freeImageAvailable,
      true
    );
  } finally {
    if (before)
      await db()
        .update(schema.config)
        .set({ value: before.value })
        .where(eq(schema.config.name, TRIAL_BUDGET_KEY));
    else
      await db()
        .delete(schema.config)
        .where(eq(schema.config.name, TRIAL_BUDGET_KEY));
  }
});

test('free wait must be disclosed before a new entitlement is consumed', async () => {
  const id = await account(0, false);
  const params = { ...(await taskParams(id)), usePaidCredits: false };
  for (const quotedFreeWaitSeconds of [
    undefined,
    0,
    FREE_IMAGE_WAIT_SECONDS - 1,
  ]) {
    await assert.rejects(
      createGeneration({ ...params, quotedFreeWaitSeconds }),
      /Free image wait changed/
    );
  }
  assert.equal((await listGenerations(id)).length, 0);
  assert.equal(await imageTrialAvailable(id, 51), true);
  const { task } = await createGeneration(params);
  assert.equal(JSON.parse(task.options!).funding, 'image_trial');
  assert.equal(await getPaidBalance(id), 0);
});

test('free delivery survives concurrent retries and preserves the real provider outcome', async () => {
  const id = await account(0, false);
  const params = { ...(await taskParams(id)), usePaidCredits: false };
  const responses = await Promise.all([
    createGeneration(params),
    createGeneration(params),
  ]);
  assert.equal(responses.filter((r) => r.created).length, 1);
  const { task } = responses[0];
  const deadline = Date.parse(JSON.parse(task.options!).deliveryNotBefore);
  assert.ok(
    deadline >= task.createdAt.getTime() + (FREE_IMAGE_WAIT_SECONDS - 2) * 1000
  );
  assert.ok(
    deadline <= task.createdAt.getTime() + (FREE_IMAGE_WAIT_SECONDS + 2) * 1000
  );
  assert.equal(
    JSON.parse(responses[1].task.options!).deliveryNotBefore,
    new Date(deadline).toISOString()
  );
  const accepted = await acceptGeneration(task, 'free-delivery-job');
  const complete = await finishGeneration(accepted, {
    status: 'success',
    url: 'https://files.evolink.ai/result.webp',
  });
  const hidden = generationResponse(complete, { now: deadline - 30_000 });
  assert.equal(
    hidden.status,
    'success',
    'completed work must not be mislabeled as processing'
  );
  assert.equal(hidden.delivery?.remainingSeconds, 30);
  assert.equal(hidden.delivery?.waiting, true);
  assert.equal(hidden.url, undefined);
  assert.equal(
    generationResponse(complete, { now: deadline - 1 }).url,
    undefined
  );
  assert.equal(
    generationResponse(complete, { now: deadline }).url,
    'https://files.evolink.ai/result.webp'
  );
  assert.equal(
    generationResponse(complete, { now: deadline + 1 }).delivery
      ?.remainingSeconds,
    0
  );
  assert.equal((await listGenerations(id)).length, 1);
  const again = await createGeneration(params);
  assert.equal(again.created, false);
  assert.equal(
    JSON.parse(again.task.options!).deliveryNotBefore,
    new Date(deadline).toISOString()
  );
});

test('only settled image credits unlock early delivery without another debit or task', async () => {
  const id = await account(0, false);
  const { task } = await createGeneration({
    ...(await taskParams(id)),
    usePaidCredits: false,
  });
  const complete = await finishGeneration(task, {
    status: 'success',
    url: 'https://files.evolink.ai/priority.webp',
  });
  assert.equal((await visibleGeneration(complete)).url, undefined);
  await db()
    .update(schema.credit)
    .set({ credits: 900, remainingCredits: 900 })
    .where(eq(schema.credit.id, `grant-${id}`));
  await db()
    .update(schema.order)
    .set({ amount: 900, status: 'created' })
    .where(eq(schema.order.id, `order-${id}`));
  assert.equal(
    (await visibleGeneration(complete)).url,
    undefined,
    'unpaid checkout does not unlock'
  );
  await db()
    .update(schema.order)
    .set({ status: 'paid' })
    .where(eq(schema.order.id, `order-${id}`));
  await db()
    .update(schema.credit)
    .set({ transactionScene: 'video_pass' })
    .where(eq(schema.credit.id, `grant-${id}`));
  assert.equal(
    (await visibleGeneration(complete)).url,
    undefined,
    'video-only passes do not buy image priority'
  );
  await db()
    .update(schema.credit)
    .set({ transactionScene: 'payment' })
    .where(eq(schema.credit.id, `grant-${id}`));
  const priority = await visibleGeneration(complete);
  assert.equal(priority.url, 'https://files.evolink.ai/priority.webp');
  assert.equal(priority.delivery?.priority, true);
  assert.equal(priority.delivery?.waiting, false);
  assert.equal(await getPaidBalance(id), 900);
  assert.equal((await listGenerations(id)).length, 1);
  await db()
    .update(schema.order)
    .set({ status: 'refunding' })
    .where(eq(schema.order.id, `order-${id}`));
  assert.equal((await visibleGeneration(complete)).url, undefined);
});

test('free failures restore the trial immediately; legacy and paid images have no new wait', async () => {
  const id = await account(0, false);
  const { task } = await createGeneration({
    ...(await taskParams(id)),
    usePaidCredits: false,
  });
  const failed = await finishGeneration(task, {
    status: 'failed',
    error: 'Provider failed',
  });
  const response = generationResponse(failed);
  assert.equal(response.delivery, undefined);
  assert.equal(response.error, 'Provider failed');
  assert.equal(await imageTrialAvailable(id, 51), true);
  const legacy = {
    ...task,
    options: JSON.stringify({ funding: 'image_trial' }),
    status: 'success',
    taskResult: JSON.stringify({ url: 'https://files.evolink.ai/legacy.webp' }),
  };
  assert.equal(
    generationResponse(legacy).url,
    'https://files.evolink.ai/legacy.webp'
  );
  const paidUser = await account(255, true);
  const paid = await createGeneration(await taskParams(paidUser));
  assert.equal(JSON.parse(paid.task.options!).deliveryNotBefore, undefined);
  const paidResult = await finishGeneration(paid.task, {
    status: 'success',
    url: 'https://files.evolink.ai/paid.webp',
  });
  assert.equal(
    generationResponse(paidResult).url,
    'https://files.evolink.ai/paid.webp'
  );
  const firstPaidUser = await account(900, false);
  const priorityFree = await createGeneration({
    ...(await taskParams(firstPaidUser)),
    usePaidCredits: false,
  });
  assert.equal(JSON.parse(priorityFree.task.options!).funding, 'image_trial');
  assert.equal(
    JSON.parse(priorityFree.task.options!).deliveryNotBefore,
    undefined
  );
  assert.equal(await getPaidBalance(firstPaidUser), 900);
});
