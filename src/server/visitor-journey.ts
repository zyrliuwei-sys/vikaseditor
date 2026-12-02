import { getAllConfigs } from '@/modules/config/service';
import { recordJourneyEvent } from '@/modules/operations/journey';
import { getCookieFromHeader } from '@/lib/cookie';
import { readVisitorCookie } from '@/lib/operations-cookie';
import type { JourneyEvent, JourneyKind } from '@/lib/visitor-journey';

export function allowsVisitorJourney(
  headers: Headers,
  configs: Record<string, string>
) {
  const consent = getCookieFromHeader(headers.get('cookie'), 'cookie_consent');
  return (
    consent !== 'rejected' &&
    (configs.cookie_consent_enabled !== 'true' || consent === 'accepted') &&
    headers.get('dnt') !== '1' &&
    headers.get('sec-gpc') !== '1' &&
    !/bot|crawler|spider|headless/i.test(headers.get('user-agent') || '')
  );
}

/** Writes associated telemetry without changing the outcome of the action. */
export async function recordRequestJourney(
  headers: Headers,
  kind: JourneyKind,
  detail?: JourneyEvent['detail'],
  reference?: string,
  configs?: Record<string, string>
) {
  const visitorId = readVisitorCookie(headers);
  if (!visitorId) return;
  try {
    if (!allowsVisitorJourney(headers, configs ?? (await getAllConfigs())))
      return;
    await recordJourneyEvent({ visitorId, kind, detail, reference });
  } catch {
    // Telemetry can be unavailable while the database migration rolls out.
  }
}

export function journeyDevice(headers: Headers): JourneyEvent['detail'] {
  const ua = headers.get('user-agent') || '';
  const device = /ipad|tablet/i.test(ua)
    ? 'tablet'
    : /mobile|iphone|android/i.test(ua)
      ? 'mobile'
      : 'desktop';
  const browser = /edg/i.test(ua)
    ? 'Edge'
    : /firefox|fxios/i.test(ua)
      ? 'Firefox'
      : /chrome|crios/i.test(ua)
        ? 'Chrome'
        : /safari/i.test(ua)
          ? 'Safari'
          : 'Other';
  const language = headers
    .get('accept-language')
    ?.match(/^[a-z]{2,3}(?:-[a-z]{2,4})?/i)?.[0];
  return { device, browser, ...(language ? { language } : {}) };
}
