import { useEffect } from 'react';
import type { MediaMode } from '@/types/vikas';

import { trackMarketingEvent } from '@/lib/marketing-analytics';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { VikasStudio } from '@/blocks/vikas/studio';
import { getVikasTemplates } from '@/blocks/vikas/templates';

export function VikasCreate({
  mode = 'video',
  entry,
  templateId,
  onModeChange,
}: {
  mode?: MediaMode;
  entry?: MediaMode;
  templateId?: string;
  onModeChange?: (mode: MediaMode) => void;
}) {
  useEffect(() => {
    trackMarketingEvent('studio_viewed', { mode });
  }, [mode]);

  const templates = getVikasTemplates();
  const template =
    templates.find(
      (item) => item.id === templateId && item.mediaType === mode
    ) ?? templates.find((item) => item.mediaType === mode)!;
  return (
    <div className="vikas-create-page">
      <div className="vikas-create-heading">
        <div>
          <p className="vikas-eyebrow">{m['vikas.nav.studio']()}</p>
          <h1>
            {getLocale() === 'en' && entry
              ? 'Photo to Video AI'
              : m['vikas.create.title']()}
          </h1>
          <p>{m['vikas.create.description']()}</p>
          <p className="vikas-create-free-note">
            {m['vikas.create.free_note']()}
          </p>
        </div>
        <div className="vikas-create-mark">
          <img src="/logo.svg" alt="" width="64" height="64" />
          <span>{m['vikas.create.note']()}</span>
        </div>
      </div>
      <VikasStudio
        onModeChange={onModeChange}
        templates={templates}
        selection={{
          mode,
          templateId: template.id,
          picked: template.id === templateId,
          revision: templates.findIndex((item) => item.id === template.id),
        }}
      />
    </div>
  );
}
