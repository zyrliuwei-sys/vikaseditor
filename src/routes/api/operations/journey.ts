import { createFileRoute } from '@tanstack/react-router';
import { recordRequestJourney } from '@/server/visitor-journey';

import { readVisitorCookie } from '@/lib/operations-cookie';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respErr, respOk } from '@/lib/resp';
import { journeyClientEvent } from '@/lib/visitor-journey';

async function POST({ request }: { request: Request }) {
  if (request.headers.get('origin') !== new URL(request.url).origin)
    return respErr('Same-origin request required', { status: 403 });
  const visitorId = readVisitorCookie(request.headers);
  if (!visitorId) return respOk({ status: 425 });
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return respErr('JSON required', { status: 415 });
  try {
    const reader = request.body?.getReader();
    if (!reader) return respErr('Missing event', { status: 400 });
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 1024) {
          await reader.cancel();
          return respErr('Event too large', { status: 413 });
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const event = journeyClientEvent.safeParse(
      JSON.parse(Buffer.concat(chunks).toString('utf8'))
    );
    if (!event.success) return respErr('Invalid event', { status: 400 });
    const limited = enforceMinIntervalRateLimit(request, {
      intervalMs: 75,
      keyPrefix: `visitor-journey-ip:${event.data.kind}`,
    });
    if (limited) return limited;
    const visitorLimited = enforceMinIntervalRateLimit(request, {
      intervalMs: 500,
      keyPrefix: `visitor-journey:${event.data.kind}`,
      extraKey: visitorId,
    });
    if (visitorLimited) return visitorLimited;
    await recordRequestJourney(
      request.headers,
      event.data.kind,
      event.data.detail
    );
    return respOk();
  } catch {
    return respErr('Invalid event', { status: 400 });
  }
}

export const Route = createFileRoute('/api/operations/journey')({
  server: { handlers: { POST } },
});
