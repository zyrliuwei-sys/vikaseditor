import { useEffect, useRef, useState } from 'react';
import type { GenerationResult } from '@/types/vikas';
import { ArrowRight, Clock3, RefreshCw } from 'lucide-react';

import { track } from '@/lib/track';
import { m } from '@/paraglide/messages.js';

export function StudioDeliveryWait({
  result,
  purchaseLabel,
  onPurchase,
  onRefresh,
}: {
  result: GenerationResult;
  purchaseLabel?: string;
  onPurchase: () => void;
  onRefresh: () => void;
}) {
  const seconds = result.delivery?.remainingSeconds ?? 0;
  const deadline = useRef(Date.now() + seconds * 1000);
  const [remaining, setRemaining] = useState(seconds);
  useEffect(() => {
    deadline.current = Date.now() + seconds * 1000;
    setRemaining(seconds);
    const timer = window.setInterval(() => {
      setRemaining(
        Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000))
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, [seconds, result.id]);
  useEffect(() => {
    track('free_wait_viewed', { task_id: result.id });
    const hidden = () => {
      if (document.visibilityState === 'hidden')
        track('free_wait_hidden', {
          task_id: result.id,
          remaining_seconds: Math.max(
            0,
            Math.ceil((deadline.current - Date.now()) / 1000)
          ),
        });
    };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, [result.id]);
  const time = `${Math.floor(remaining / 60)
    .toString()
    .padStart(2, '0')}:${(remaining % 60).toString().padStart(2, '0')}`;
  return (
    <div className="vs-state vs-delivery-wait">
      <Clock3 size={28} aria-hidden="true" />
      <h3>
        {result.status === 'success'
          ? m['vikas.studio.wait_ready']()
          : m['vikas.studio.wait_title']()}
      </h3>
      <p>{m['vikas.studio.wait_hint']()}</p>
      <span
        className="vs-delivery-timer"
        role="timer"
        aria-live="off"
        aria-label={m['vikas.studio.wait_timer']({ time })}
      >
        {time}
      </span>
      <p>
        {remaining > 0
          ? m['vikas.studio.wait_return']()
          : m['vikas.studio.wait_checking']()}
      </p>
      {purchaseLabel && (
        <>
          <strong className="vs-delivery-upsell">
            {m['vikas.studio.wait_upgrade_hint']()}
          </strong>
          <button
            type="button"
            className="vs-text-button vs-delivery-purchase"
            onClick={onPurchase}
          >
            {purchaseLabel}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
          <p className="vs-delivery-terms">
            {m['vikas.studio.wait_purchase_terms']()}
          </p>
        </>
      )}
      <button type="button" className="vs-text-button" onClick={onRefresh}>
        <RefreshCw size={14} aria-hidden="true" />
        {m['vikas.studio.check_status']()}
      </button>
    </div>
  );
}
