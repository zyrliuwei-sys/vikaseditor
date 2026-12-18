import type { ReactNode } from 'react';
import { ShieldCheck, Sparkles } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { m } from '@/paraglide/messages.js';

/** Per-template look of the in-browser sketch. No AI call, no cost. */
const LOOKS: Record<string, string> = {
  'golden-hour': 'warm dust sweep',
  'emerald-saree': 'warm sweep drift',
  'midnight-city': 'cool rain neon',
  'diwali-glow': 'warm sparkle flicker',
  'sunset-together': 'warm sweep',
  'pink-editorial': 'pink sweep',
  'cinematic-push': '',
  'night-drive': 'cool neon',
  'living-memory': 'soft drift',
};

/**
 * Animates the visitor's own photo with CSS (camera push, light, particles)
 * so they can picture the result before paying. Always labelled as a sketch,
 * never presented as the AI output.
 */
export function PhotoMotionPreview({
  src,
  templateId,
  title,
  action,
  onTap,
  className = '',
}: {
  src: string;
  templateId?: string;
  title?: string;
  action?: ReactNode;
  /** Runs when the picture itself is tapped (same step as `action`). */
  onTap?: () => void;
  className?: string;
}) {
  const look = (templateId && LOOKS[templateId]) || '';
  const layers = look.split(' ').filter(Boolean);
  return (
    <div className={`vs-photo-motion ${className}`}>
      <div className="vs-photo-motion-frame" data-clarity-mask="true">
        <img src={src} alt={m['vikas.studio.uploaded_alt']()} />
        {layers.map((layer) => (
          <span key={layer} className={`vs-fx vs-fx-${layer}`} aria-hidden />
        ))}
        <span className="vs-preview-badge">
          <Sparkles size={12} />
          {m['vikas.studio.sketch_badge']()}
        </span>
        {onTap && (
          <button
            type="button"
            className="vs-tap-area"
            tabIndex={-1}
            aria-hidden
            onClick={onTap}
          />
        )}
      </div>
      <div className="vs-photo-motion-copy">
        <h3>
          {title
            ? m['vikas.studio.sketch_title']({ style: title })
            : m['vikas.studio.sketch_title_plain']()}
        </h3>
        <p>{m['vikas.studio.sketch_hint']()}</p>
        {action}
      </div>
    </div>
  );
}

/** The re-create promise shown next to every way of paying for a video. */
export function RedoPromise({ className = '' }: { className?: string }) {
  return (
    <p className={`vs-redo-promise ${className}`}>
      <ShieldCheck size={14} aria-hidden />
      <span>
        {m['vikas.studio.redo_promise']()}{' '}
        <Link href="/settings/tickets">{m['vikas.studio.redo_contact']()}</Link>
      </span>
    </p>
  );
}
