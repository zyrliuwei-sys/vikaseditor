import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { VikasTemplate } from '@/types/vikas';
import { ArrowRight, Film, Pause, Play, Sparkles } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import { trackMarketingEvent } from '@/lib/marketing-analytics';
import { m } from '@/paraglide/messages.js';
import { VikasArtwork } from '@/components/vikas/artwork';

/** One template per artwork, so the strip never repeats a picture. */
const STYLE_COUNT = 6;

export function VikasHero({
  templates,
  onTemplate,
}: {
  templates: VikasTemplate[];
  onTemplate: (template: VikasTemplate) => void;
}) {
  // Real links, so a tap still works while the page is loading its scripts.
  const templateLink = (template: VikasTemplate) => ({
    href: `/create?template=${encodeURIComponent(template.id)}`,
    onClick: (event: MouseEvent) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      onTemplate(template);
    },
    'aria-label': `${template.title}: ${m['vikas.gallery.use']()}`,
  });
  return (
    <section className="vikas-hero" aria-labelledby="vikas-hero-title">
      <div className="vikas-hero-layout">
        <div className="vikas-hero-content">
          <p className="vikas-eyebrow">{m['vikas.hero.eyebrow']()}</p>
          <h1 id="vikas-hero-title">
            {m['vikas.hero.title1']()} <span>{m['vikas.hero.title2']()}</span>
          </h1>
          <p className="vikas-hero-description">
            {m['vikas.hero.description']()}
          </p>
          <div className="vikas-hero-actions">
            <Link
              href="/create/video#studio"
              className="vikas-button"
              onClick={() => {
                trackMarketingEvent('hero_video_clicked', {
                  mode: 'video',
                });
              }}
            >
              <Film size={18} />
              {m['vikas.hero.upload']()}
            </Link>
            <a href="#templates" className="vikas-hero-explore">
              {m['vikas.nav.templates']()}
              <ArrowRight size={17} />
            </a>
          </div>
          <p className="vikas-hero-free-note">{m['vikas.hero.free_note']()}</p>
        </div>
        <div className="vikas-hero-art">
          <div className="vikas-stage">
            <Link
              className="vikas-stage-link"
              {...templateLink(templates[0])}
            />
            <StageVideo />
            <span className="vikas-stage-badge">
              <Sparkles size={12} aria-hidden="true" />
              {m['vikas.studio.video_example_after']()}
            </span>
            <figure className="vikas-stage-source">
              <img
                src="/imgs/vikas/portrait-0.webp"
                alt={m['vikas.studio.video_example_source']()}
                width="512"
                height="512"
              />
              <figcaption>
                {m['vikas.studio.video_example_before']()}
              </figcaption>
            </figure>
          </div>
          <nav className="vikas-style-strip" aria-label={m['vikas.hero.try']()}>
            {templates.slice(0, STYLE_COUNT).map((template) => (
              <Link key={template.id} {...templateLink(template)}>
                <VikasArtwork index={template.artwork} alt="" />
                <span>{template.title}</span>
              </Link>
            ))}
          </nav>
          <p className="vikas-stage-note">{m['vikas.hero.examples']()}</p>
        </div>
      </div>
    </section>
  );
}

/** A real generation from the source photo shown beside it; muted loop. */
function StageVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  function play() {
    const video = ref.current;
    if (!video) return;
    // React does not render `muted` into the HTML, and autoplay needs it.
    video.muted = true;
    // Refused in low-power mode: the poster and play button stay.
    void video.play().catch(() => {});
  }

  useEffect(() => {
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) play();
  }, []);

  return (
    <>
      <video
        ref={ref}
        muted
        loop
        playsInline
        preload="none"
        src="/imgs/vikas/portrait-motion-example.mp4"
        poster="/imgs/vikas/portrait-0.webp"
        aria-hidden="true"
        tabIndex={-1}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      <button
        type="button"
        className="vikas-stage-toggle"
        aria-label={playing ? m['vikas.hero.pause']() : m['vikas.hero.play']()}
        onClick={() => (playing ? ref.current?.pause() : play())}
      >
        {playing ? <Pause size={15} /> : <Play size={15} />}
      </button>
    </>
  );
}
