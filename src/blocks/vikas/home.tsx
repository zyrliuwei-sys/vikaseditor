import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { MediaMode, StudioSelection, VikasTemplate } from '@/types/vikas';

import { Link } from '@/core/i18n/navigation';
import { m } from '@/paraglide/messages.js';
import {
  VikasIntroduction,
  VikasPromptGuide,
  VikasStyleGuide,
} from '@/blocks/vikas/editorial';
import { VikasGallery } from '@/blocks/vikas/gallery';
import { VikasGuides } from '@/blocks/vikas/guides';
import { VikasHero } from '@/blocks/vikas/hero';
import {
  VikasFAQ,
  VikasHowItWorks,
  VikasVideoStory,
} from '@/blocks/vikas/story';
import { getVikasTemplates } from '@/blocks/vikas/templates';

const VikasStudio = lazy(() =>
  import('@/blocks/vikas/studio').then((m) => ({ default: m.VikasStudio }))
);

export function VikasHome() {
  const templates = getVikasTemplates();
  const [studioVisible, setStudioVisible] = useState(false);
  const studioRef = useRef<HTMLDivElement>(null);
  // The studio sits right under the hero: load it as soon as the page is live.
  useEffect(() => setStudioVisible(true), []);
  const [selection, setSelection] = useState<StudioSelection>({
    mode: 'video',
    templateId: templates[0].id,
    revision: 0,
  });
  function revealStudio() {
    setStudioVisible(true);
    requestAnimationFrame(() => {
      // The wrapper, not #studio: that element is swapped when the lazy studio
      // loads, which would cancel the scroll halfway.
      studioRef.current?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'instant'
          : 'smooth',
        block: 'start',
      });
    });
  }
  function create(mode: MediaMode, prompt?: string) {
    setSelection((s) => ({
      mode,
      prompt,
      revision: s.revision + 1,
    }));
    revealStudio();
  }
  function selectTemplate(template: VikasTemplate) {
    setSelection((s) => ({
      mode: template.mediaType,
      templateId: template.id,
      picked: true,
      prompt: template.prompt,
      revision: s.revision + 1,
    }));
    revealStudio();
  }
  return (
    <>
      <VikasHero templates={templates} onTemplate={selectTemplate} />
      <div ref={studioRef} className="vikas-home-studio">
        <Suspense fallback={<StudioPlaceholder />}>
          {studioVisible ? (
            <VikasStudio templates={templates} selection={selection} />
          ) : (
            <StudioPlaceholder />
          )}
        </Suspense>
      </div>
      <VikasGallery templates={templates} />
      <VikasHowItWorks />
      <VikasVideoStory onCreate={() => selectTemplate(templates[7])} />
      <VikasIntroduction />
      <VikasStyleGuide />
      <VikasPromptGuide onUse={(prompt) => create('video', prompt)} />
      <VikasGuides />
      <VikasFAQ />
    </>
  );
}

function StudioPlaceholder() {
  return (
    <section id="studio" className="vikas-studio-placeholder">
      <h2>{m['vikas.studio.title']()}</h2>
      <p>{m['vikas.studio.subtitle']()}</p>
      {/* A real link: it works before the scripts have loaded. */}
      <Link href="/create/video" className="vikas-button">
        {m['vikas.nav.start']()}
      </Link>
    </section>
  );
}
