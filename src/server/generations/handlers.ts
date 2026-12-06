import { recordRequestJourney } from '@/server/visitor-journey';

import {
  EvoLinkProvider,
  EvoLinkRequestError,
  validEvoLinkConfig,
} from '@/core/ai/evolink';
import { FalProvider, FalRequestError } from '@/core/ai/fal';
import { AIMediaType, AITaskStatus } from '@/core/ai/types';
import { getAuth } from '@/core/auth';
import {
  FREE_IMAGE_WAIT_SECONDS,
  GENERATION_CATALOG,
  IMAGE_GENERATION_ENABLED,
} from '@/config/generation';
import {
  acceptGeneration,
  createGeneration,
  findGeneration,
  finishGeneration,
  generationResponse,
  GenerationTaskError,
  imageTrialAccess,
  listGenerations,
  listGenerationsForSync,
  markGenerationUncertain,
  noteGenerationSync,
  type GenerationTask,
} from '@/modules/ai-tasks/generations';
import { getAllConfigs } from '@/modules/config/service';
import { getPaidBalance } from '@/modules/credits/service';
import { safeGenerationDownloadUrl } from '@/lib/generation-download';
import {
  generationIdentity,
  GenerationInputError,
  generationProviderInput,
  readGenerationInput,
} from '@/lib/generation-input';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respData, respErr } from '@/lib/resp';

const PRIVATE = { headers: { 'cache-control': 'no-store' } };
const fail = (message: string, status: number) =>
  respErr(message, { ...PRIVATE, status });

async function authenticate(
  request: Request,
  intervalMs: number,
  scope: string
) {
  const limited = enforceMinIntervalRateLimit(request, {
    intervalMs,
    keyPrefix: `generation-${scope}-ip`,
  });
  if (limited) return limited;
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session?.user)
    return fail('Sign in to generate and view your creations.', 401);
  const userLimited = enforceMinIntervalRateLimit(request, {
    intervalMs,
    keyPrefix: `generation-${scope}-user`,
    extraKey: session.user.id,
  });
  return userLimited || session.user.id;
}

function safeError(error: unknown) {
  if (error instanceof GenerationInputError) return fail(error.message, 400);
  if (error instanceof GenerationTaskError)
    return fail(error.message, error.status);
  return fail(
    'The generation service is temporarily unavailable. Please try again later.',
    503
  );
}

/** Apply the same server-side delivery gate to polls, history and downloads. */
export async function visibleGeneration(task: GenerationTask) {
  return generationResponse(task, {
    priority: (await getPaidBalance(task.userId)) > 0,
  });
}

export async function generationConfig() {
  try {
    const config = await getAllConfigs();
    return respData(
      {
        configured: validEvoLinkConfig(config),
        imageCredits: GENERATION_CATALOG.image.credits,
        videoCredits: GENERATION_CATALOG.video.credits,
        freeImageWaitSeconds: FREE_IMAGE_WAIT_SECONDS,
      },
      PRIVATE
    );
  } catch {
    return fail('Generation settings are temporarily unavailable.', 503);
  }
}

export async function generationAccess({ request }: { request: Request }) {
  try {
    const userId = await authenticate(request, 200, 'access');
    if (userId instanceof Response) return userId;
    const [paidCredits, videoPaidCredits, trial] = await Promise.all([
      getPaidBalance(userId),
      getPaidBalance(userId, true),
      IMAGE_GENERATION_ENABLED
        ? imageTrialAccess(userId, GENERATION_CATALOG.image.credits)
        : { freeImageAvailable: false, trialPaused: false },
    ]);
    return respData(
      {
        paidCredits,
        videoPaidCredits,
        ...trial,
      },
      PRIVATE
    );
  } catch (error) {
    return safeError(error);
  }
}

export async function generationList({ request }: { request: Request }) {
  try {
    const userId = await authenticate(request, 300, 'history');
    if (userId instanceof Response) return userId;
    const [tasks, paidCredits] = await Promise.all([
      listGenerations(userId),
      getPaidBalance(userId),
    ]);
    return respData(
      tasks.map((task) =>
        generationResponse(task, { priority: paidCredits > 0 })
      ),
      PRIVATE
    );
  } catch (error) {
    return safeError(error);
  }
}

export async function generationCreate({ request }: { request: Request }) {
  try {
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin)
      return fail('Cross-origin generation requests are not allowed.', 403);
    const userId = await authenticate(request, 2000, 'create');
    if (userId instanceof Response) return userId;
    const input = await readGenerationInput(request);
    if (input.mediaType === 'image' && !IMAGE_GENERATION_ENABLED)
      return fail(
        'Image generation is no longer available. Upload a photo to create a 5-second video.',
        410
      );
    const config = await getAllConfigs();
    if (!validEvoLinkConfig(config))
      return fail(
        'AI generation is not enabled yet. You can still explore templates and copy prompts.',
        503
      );
    const identity = await generationIdentity(userId, input);
    const providerInput = generationProviderInput(input);
    const { task, created } = await createGeneration({
      ...identity,
      userId,
      mediaType: input.mediaType,
      model: providerInput.model,
      prompt: input.prompt,
      aspectRatio: input.aspectRatio,
      credits: providerInput.credits,
      usePaidCredits: input.usePaidCredits,
      quotedFreeWaitSeconds: input.quotedFreeWaitSeconds,
    });
    if (!created) return respData(await visibleGeneration(task), PRIVATE);
    const provider = new EvoLinkProvider({
      apiKey: config.evolink_api_key,
      timeoutMs: 30_000,
    });
    try {
      const result = await provider.generate({
        params: {
          mediaType:
            input.mediaType === 'video' ? AIMediaType.VIDEO : AIMediaType.IMAGE,
          model: providerInput.model,
          prompt: input.prompt,
          options: providerInput.options,
        },
      });
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(result.taskId))
        throw new Error('Invalid provider job reference');
      const accepted = await acceptGeneration(task, result.taskId);
      await recordRequestJourney(
        request.headers,
        'generation_accepted',
        {
          mode: input.mediaType,
          free_image: generationResponse(accepted).freeImage === true,
        },
        accepted.id,
        config
      );
      return respData(await visibleGeneration(accepted), PRIVATE);
    } catch (error) {
      // A concrete queue rejection means no job was accepted. Network errors,
      // timeouts and 5xx responses may have accepted a paid job: do not resubmit.
      if (
        error instanceof EvoLinkRequestError &&
        (error.phase === 'upload' ||
          [400, 401, 402, 403, 404, 413, 422, 429].includes(error.status))
      ) {
        const failed = await finishGeneration(task, {
          status: 'failed',
          error:
            'The provider could not accept this generation. Your credits were restored.',
        });
        return respData(await visibleGeneration(failed), PRIVATE);
      }
      const uncertain = await markGenerationUncertain(task);
      return respData(await visibleGeneration(uncertain), PRIVATE);
    }
  } catch (error) {
    return safeError(error);
  }
}

export async function generationGet({
  request,
  params,
}: {
  request: Request;
  params: { id: string };
}) {
  try {
    const userId = await authenticate(request, 1000, 'poll');
    if (userId instanceof Response) return userId;
    if (!/^gen_[a-f0-9]{64}$/.test(params.id))
      return fail('Generation not found.', 404);
    const task = await findGeneration(params.id, userId);
    if (!task) return fail('Generation not found.', 404);
    if (!['pending', 'processing'].includes(task.status) || !task.taskId)
      return respData(await visibleGeneration(task), PRIVATE);
    const config = await getAllConfigs();
    try {
      return respData(
        await visibleGeneration(await syncGeneration(task, config)),
        PRIVATE
      );
    } catch {
      return fail(
        'Still checking your generation. Please try again shortly.',
        503
      );
    }
  } catch (error) {
    return safeError(error);
  }
}

export async function syncGeneration(
  task: GenerationTask,
  config: Record<string, string>
) {
  if (!task.taskId) return task;

  const provider =
    task.provider === 'evolink'
      ? validEvoLinkConfig(config) &&
        new EvoLinkProvider({
          apiKey: config.evolink_api_key,
          timeoutMs: 15_000,
        })
      : config.fal_api_key?.trim() &&
        new FalProvider({ apiKey: config.fal_api_key, timeoutMs: 15_000 });
  if (!provider) throw new Error('Generation provider is unavailable');

  try {
    const result = await provider.query({
      taskId: task.taskId,
      model: task.model,
      mediaType:
        task.mediaType === 'video' ? AIMediaType.VIDEO : AIMediaType.IMAGE,
    });
    if (result.taskStatus === AITaskStatus.SUCCESS) {
      const url =
        task.mediaType === 'video'
          ? result.taskInfo?.videos?.[0]?.videoUrl
          : result.taskInfo?.images?.[0]?.imageUrl;
      const parsed = URL.canParse(url || '') ? new URL(url!) : null;
      return parsed?.protocol === 'https:' &&
        !parsed.username &&
        !parsed.password
        ? finishGeneration(task, { status: 'success', url: url! })
        : finishGeneration(task, {
            status: 'failed',
            error: 'No usable result was returned. Your credits were restored.',
          });
    }
    if (
      result.taskStatus === AITaskStatus.FAILED ||
      result.taskStatus === AITaskStatus.CANCELED
    ) {
      return finishGeneration(task, {
        status: 'failed',
        error:
          'This generation could not be completed. Your credits were restored.',
      });
    }
    return task;
  } catch (error) {
    if (error instanceof FalRequestError && error.status === 422) {
      return finishGeneration(task, {
        status: 'failed',
        error:
          'This generation could not be completed. Your credits were restored.',
      });
    }
    // A transient error does not settle the task or restore a reservation.
    throw error;
  }
}

export async function syncPendingGenerations(now = new Date()) {
  const tasks = await listGenerationsForSync(now);
  if (!tasks.length) return;
  const config = await getAllConfigs();
  for (let index = 0; index < tasks.length; index += 4) {
    await Promise.allSettled(
      tasks.slice(index, index + 4).map(async (task) => {
        await noteGenerationSync(task, now);
        await syncGeneration(task, config);
      })
    );
  }
}

export async function generationDownload({
  request,
  params,
}: {
  request: Request;
  params: { id: string };
}) {
  try {
    const userId = await authenticate(request, 300, 'download');
    if (userId instanceof Response) return userId;
    const task = await findGeneration(params.id, userId);
    const result = task && (await visibleGeneration(task));
    if (result?.delivery?.waiting)
      return fail(
        'This free image will unlock automatically when the countdown ends.',
        425
      );
    const url =
      result?.status === 'success' && result.url
        ? safeGenerationDownloadUrl(result.url)
        : null;
    if (!url) return fail('Download not found.', 404);
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
    });
    const mime =
      response.headers.get('content-type')?.split(';')[0].trim() || '';
    const extension = (
      {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/webp': 'webp',
        'video/mp4': 'mp4',
      } as Record<string, string>
    )[mime];
    const maxBytes = 128 * 1024 * 1024;
    if (
      !response.ok ||
      !response.body ||
      !extension ||
      Number(response.headers.get('content-length')) > maxBytes
    ) {
      await response.body?.cancel();
      return fail(
        'This download is no longer available. Results are temporary; download them within 24 hours.',
        410
      );
    }
    let received = 0;
    const bounded = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          received += chunk.byteLength;
          if (received > maxBytes) throw new Error('Download too large');
          controller.enqueue(chunk);
        },
      })
    );
    await recordRequestJourney(request.headers, 'download_served', {
      mode: task!.mediaType,
    });
    return new Response(bounded, {
      headers: {
        'Content-Type': mime,
        'Content-Disposition': `attachment; filename="vikas-${task!.mediaType}-${task!.id.slice(-12)}.${extension}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return fail('Unable to download this result. Please try again.', 503);
  }
}
