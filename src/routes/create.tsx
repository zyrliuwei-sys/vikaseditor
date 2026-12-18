import { createFileRoute } from '@tanstack/react-router';

import { TEMPLATE_PAGES } from '@/config/template-pages';
import { vikasPageHead } from '@/lib/vikas-seo';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { Footer } from '@/blocks/footer';
import { Header } from '@/blocks/header';
import { VikasCreate } from '@/blocks/vikas/create';

export const Route = createFileRoute('/create')({
  validateSearch: (search: Record<string, unknown>) => ({
    ...(search.mode === 'video' || search.mode === 'image'
      ? { mode: search.mode }
      : {}),
    ...(typeof search.template === 'string' &&
    TEMPLATE_PAGES.some((item) => item.id === search.template)
      ? { template: search.template }
      : {}),
    // Set on the way back from sign-in; see useBuyIntent.
    ...(search.buy ? { buy: String(search.buy) } : {}),
  }),
  loader: () => ({ locale: getLocale() }),
  head: ({ loaderData }) => {
    const locale = loaderData?.locale ?? 'en';
    return vikasPageHead(
      '/create',
      m['vikas.create.meta_title']({}, { locale }),
      m['vikas.create.meta_description']({}, { locale }),
      locale
    );
  },
  component: CreatePage,
});
function CreatePage() {
  const { template } = Route.useSearch();
  return (
    <div className="vikas-site">
      <Header />
      <main id="main-content">
        <p className="vikas-entry-notice">
          {m['vikas.template_page.availability']()}
        </p>
        <VikasCreate mode="video" templateId={template} />
      </main>
      <Footer />
    </div>
  );
}
