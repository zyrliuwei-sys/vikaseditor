import { trackClarityEvent } from './clarity';
import {
  journeyClientKinds,
  journeyDetail,
  type JourneyClientKind,
} from './visitor-journey';

type MarketingProperty = string | number | boolean;

type Plausible = (
  event: string,
  options?: { props?: Record<string, MarketingProperty> }
) => void;

declare global {
  interface Window {
    plausible?: Plausible;
  }
}

/** Anonymous funnel events; analytics must never block the product flow. */
export function trackMarketingEvent(
  event: string,
  props?: Record<string, MarketingProperty>
) {
  if (typeof window === 'undefined') return;
  try {
    window.plausible?.(event, props ? { props } : undefined);
  } catch {
    // Analytics must never break creation or navigation.
  }
  if (journeyClientKinds.includes(event as JourneyClientKind)) {
    const sanitized = journeyDetail.strip().safeParse(props || {});
    if (sanitized.success) {
      const send = () =>
        fetch('/api/operations/journey', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ kind: event, detail: sanitized.data }),
          keepalive: true,
        });
      void send()
        .then((response) => {
          // The first page event can race the response that sets the visitor cookie.
          if (response.status === 425) {
            window.setTimeout(() => void send().catch(() => {}), 650);
          }
        })
        .catch(() => {});
    }
  }
  try {
    trackClarityEvent(event);
  } catch {
    // The replay script is optional too.
  }
}
