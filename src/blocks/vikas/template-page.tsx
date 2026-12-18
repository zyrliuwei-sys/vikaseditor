import { useState } from 'react';
import type { VikasTemplate } from '@/types/vikas';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
} from 'lucide-react';
import { toast } from 'sonner';

import { Link } from '@/core/i18n/navigation';
import {
  templateExamples,
  templatePath,
  type TemplatePage,
} from '@/config/template-pages';
import {
  EDITING_BY_VIKAS_NOTE,
  TEMPLATE_ENGLISH_SEO,
} from '@/config/template-seo';
import { trackMarketingEvent } from '@/lib/marketing-analytics';
import { m } from '@/paraglide/messages.js';
import { getTemplateCopy } from '@/blocks/vikas/template-content';

import '@/styles/vikas-template.css';

export function VikasTemplatePage({
  page,
  template,
  copy,
  prompt,
  related,
}: {
  page: TemplatePage;
  template: VikasTemplate;
  copy: ReturnType<typeof getTemplateCopy>;
  prompt: string;
  related: VikasTemplate[];
}) {
  const [copiedPrompt, setCopiedPrompt] = useState<string | null>(null);
  const copied = copiedPrompt === prompt;
  const [moreOpen, setMoreOpen] = useState(false);
  const images = templateExamples(page);
  const createHref = `/create?template=${encodeURIComponent(template.id)}`;
  const trackUse = () =>
    trackMarketingEvent('template_cta_clicked', {
      template: template.id,
      media: template.mediaType,
    });
  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      // The button label confirms the copy; a toast would cover the mobile nav.
      setCopiedPrompt(prompt);
    } catch {
      toast.error(m['vikas.gallery.copy_failed']());
    }
  }

  return (
    <article className="vikas-template-page">
      <Link href="/#templates" className="vikas-template-back">
        <ArrowLeft size={16} /> {m['vikas.template_page.back']()}
      </Link>
      <div className="vikas-template-intro">
        <header>
          <p className="vikas-eyebrow">{m['vikas.template_page.eyebrow']()}</p>
          <h1>{copy.seo?.name ?? template.title}</h1>
          {copy.seo && (
            <p className="vikas-template-help">{EDITING_BY_VIKAS_NOTE}</p>
          )}
          <p className="vikas-template-effect">{copy.effect}</p>
          <Link href={createHref} className="vikas-button" onClick={trackUse}>
            {m['vikas.template_page.use']()} <ArrowUpRight size={17} />
          </Link>
          <p className="vikas-template-help vikas-template-use-note">
            {m['vikas.template_page.use_note']()}
          </p>
          <p className="vikas-template-availability">
            {m['vikas.template_page.availability']()}
          </p>
        </header>
        <figure>
          <Link
            href={createHref}
            onClick={trackUse}
            aria-label={m['vikas.template_page.make_video']()}
          >
            <img
              src={images[0]}
              alt={
                copy.seo
                  ? `${copy.seo.name} AI photo edit by vikas style example 1`
                  : copy.captions[0]
              }
              width={512}
              height={512}
              fetchPriority="high"
            />
          </Link>
          <figcaption>{copy.captions[0]}</figcaption>
        </figure>
      </div>

      <div className="vikas-template-reading">
        <section id="prompt" aria-labelledby="template-prompt-title">
          <div className="vikas-template-section-heading">
            <h2 id="template-prompt-title">
              {copy.seo
                ? 'The full prompt'
                : m['vikas.template_page.prompt_title']()}
            </h2>
            <button
              type="button"
              className="vikas-button-secondary"
              onClick={copyPrompt}
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              <span aria-live="polite">
                {copied
                  ? m['vikas.gallery.copied']()
                  : m['vikas.gallery.copy']()}
              </span>
            </button>
          </div>
          <blockquote className="vikas-template-prompt" lang="en">
            {prompt}
          </blockquote>
          <Link
            href={createHref}
            className="vikas-button vikas-template-next"
            onClick={trackUse}
          >
            {m['vikas.template_page.make_video']()} <ArrowUpRight size={17} />
          </Link>
          {copy.editorial && (
            <p className="vikas-template-help">{copy.editorial.introduction}</p>
          )}
          <p className="vikas-template-help">
            {m['vikas.template_page.prompt_note']()}
          </p>
        </section>
        <button
          type="button"
          className="vikas-button-secondary vikas-template-more"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((open) => !open)}
        >
          {m['vikas.template_page.more']()}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        <section
          className="vikas-template-fold"
          data-open={moreOpen}
          aria-labelledby="template-occasions-title"
        >
          <h2 id="template-occasions-title">
            {m['vikas.template_page.occasions_title']()}
          </h2>
          <ul className="vikas-template-occasions">
            {copy.occasions.map((occasion) => (
              <li key={occasion}>{occasion}</li>
            ))}
          </ul>
        </section>
      </div>

      {copy.editorial && (
        <div
          className="vikas-template-editorial vikas-template-fold"
          data-open={moreOpen}
        >
          <section aria-labelledby="template-look-title">
            <h2 id="template-look-title">What this look changes</h2>
            {copy.editorial.changes.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </section>
          <section aria-labelledby="template-skin-title">
            <h2 id="template-skin-title">
              Adjusting it for Indian skin tones and sarees
            </h2>
            <p>{copy.editorial.skinTones}</p>
          </section>
          <section aria-labelledby="template-problems-title">
            <h2 id="template-problems-title">Common problems</h2>
            <ul>
              {copy.editorial.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </section>
        </div>
      )}

      <section
        className="vikas-template-examples"
        aria-labelledby="template-examples-title"
      >
        <h2 id="template-examples-title">
          {m['vikas.template_page.examples_title']()}
        </h2>
        <p className="vikas-template-help">
          {m['vikas.template_page.examples_note']()}
        </p>
        {template.mediaType === 'video' && (
          <p className="vikas-template-help">
            {m['vikas.template_page.video_note']()}
          </p>
        )}
        <div className="vikas-template-example-grid">
          {images.slice(1).map((src, index) => (
            <figure key={src}>
              <Link
                href={createHref}
                onClick={trackUse}
                aria-label={m['vikas.template_page.make_video']()}
              >
                <img
                  src={src}
                  alt={
                    copy.seo
                      ? `${copy.seo.name} AI photo edit by vikas style example ${index + 2}`
                      : copy.captions[index + 1]
                  }
                  width={1024}
                  height={1024}
                  loading="lazy"
                  decoding="async"
                />
              </Link>
              <figcaption>{copy.captions[index + 1]}</figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section
        className="vikas-template-related"
        aria-labelledby="template-related-title"
      >
        <h2 id="template-related-title">
          {copy.seo
            ? 'Related editing prompts'
            : m['vikas.template_page.related_title']()}
        </h2>
        <nav aria-label={m['vikas.template_page.all_templates']()}>
          {related.map((item) => (
            <Link href={templatePath(item.id)} key={item.id}>
              <h3>
                {copy.seo
                  ? TEMPLATE_ENGLISH_SEO[item.id as TemplatePage['id']].anchor
                  : item.title}
              </h3>
              <p>{item.description}</p>
              <ArrowUpRight size={18} aria-hidden="true" />
            </Link>
          ))}
        </nav>
        {copy.seo && (
          <p className="vikas-template-help">
            Read the independent guide to{' '}
            <Link href="/guides/editing-by-vikas-templates">
              editing by vikas templates
            </Link>
            .
          </p>
        )}
      </section>
    </article>
  );
}
