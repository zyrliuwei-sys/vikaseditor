import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { GenerationCapabilities } from '@/types/vikas';
import { ArrowRight, Film } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link, useRouter } from '@/core/i18n/navigation';
import { apiGet } from '@/lib/api-client';
import { trackMarketingEvent } from '@/lib/marketing-analytics';
import { formatStudioPrice, studioPlanPrice } from '@/lib/studio-payment';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { useBuyIntent } from '@/hooks/use-buy-intent';
import { useStudioCheckout } from '@/hooks/use-studio-checkout';
import { VikasArtwork } from '@/components/vikas/artwork';
import { VikasPricingCards } from '@/components/vikas/pricing-cards';

import { RedoPromise } from './photo-motion-preview';
import { StudioPaymentDialog } from './studio-payment-dialog';

function equivalent(videos: number) {
  return videos === 1
    ? m['vikas.pricing.video_equivalent_one']()
    : m['vikas.pricing.video_equivalent']({ videos });
}

export function VikasCredits() {
  const [billingChoice, setBilling] = useState<'one-time' | 'subscription'>(
    'one-time'
  );
  const { data: session, isPending: sessionPending } = useSession();
  const router = useRouter();
  const payment = useStudioCheckout({
    source: 'pricing',
    redirect: '/create?payment=success',
  });
  const { plans } = payment;
  const videoOffer = plans.data?.videoOffer;
  // Some regions (India) are sold one-time packs only; the API omits monthly.
  const hasMonthly = Boolean(
    plans.data?.products.some((p) => p.type === 'subscription')
  );
  const billing = hasMonthly || !plans.data ? billingChoice : 'one-time';
  const showUsdRate =
    billing === 'subscription' ||
    !Object.keys(plans.data?.regionalPrices ?? {}).length;

  useEffect(() => {
    trackMarketingEvent('pricing_viewed');
  }, []);

  function findPlan(id: string) {
    return id === videoOffer?.productId
      ? videoOffer
      : plans.data?.products.find((p) => p.productId === id);
  }

  const [buyIntent, clearBuyIntent] = useBuyIntent();
  useEffect(() => {
    // Right after sign-in the session can still be empty: wait, do not give up.
    if (!buyIntent || !session?.user || plans.isPending) return;
    clearBuyIntent();
    const plan = findPlan(buyIntent);
    if (!plan) return;
    if (plan.type === 'subscription') setBilling('subscription');
    payment.choose(plan);
  });

  function buy(id: string) {
    trackMarketingEvent('purchase_cta_clicked', {
      source: 'pricing',
      product: id,
    });
    if (!session?.user) {
      router.push(
        `/sign-in?callbackUrl=${encodeURIComponent(`/pricing?buy=${id}`)}`
      );
      return;
    }
    const plan = findPlan(id);
    if (!plan) return;
    payment.choose(plan);
  }
  const config = useQuery({
    queryKey: ['vikas-generation-config'],
    queryFn: () => apiGet<GenerationCapabilities>('/api/generations/config'),
    staleTime: 60_000,
    retry: 1,
  });
  const formats = [
    {
      title: m['vikas.credits.video'](),
      description: m['vikas.credits.video_detail'](),
      cost: config.data?.videoCredits,
      icon: Film,
      artwork: 2,
    },
  ];
  return (
    <div className="vikas-credits-page">
      <div className="vikas-credits-heading">
        <p className="vikas-eyebrow">{m['vikas.footer.credits']()}</p>
        <h1>{m['vikas.credits.title']()}</h1>
        <p>
          {hasMonthly || !plans.data
            ? m['vikas.credits.description']()
            : m['vikas.credits.description_once']()}
        </p>
      </div>
      {videoOffer && Boolean(plans.data?.providers.length) && (
        <div className="vikas-single-video-offer">
          <div>
            <strong>{m['vikas.pricing.single_video']()}</strong>
            <p>{m['vikas.pricing.single_video_allowance']()}</p>
            <RedoPromise />
          </div>
          <button
            type="button"
            className="vikas-button"
            disabled={sessionPending}
            onClick={() => buy(videoOffer.productId)}
          >
            {m['vikas.studio.buy_video']({
              price: formatStudioPrice(
                studioPlanPrice(videoOffer, plans.data),
                getLocale(),
                true
              ),
            })}
            <ArrowRight size={16} />
          </button>
        </div>
      )}
      {hasMonthly && (
        <div
          className="vikas-billing-tabs"
          role="group"
          aria-label={m['vikas.pricing.billing_label']()}
        >
          <button
            type="button"
            aria-pressed={billing === 'one-time'}
            onClick={() => setBilling('one-time')}
          >
            {m['vikas.pricing.once']()}
          </button>
          <button
            type="button"
            aria-pressed={billing === 'subscription'}
            onClick={() => setBilling('subscription')}
          >
            {m['vikas.pricing.monthly']()}
          </button>
        </div>
      )}
      {showUsdRate && (
        <p className="vikas-pricing-rate">{m['vikas.pricing.rate']()}</p>
      )}
      {plans.isPending && <p role="status">{m['vikas.pricing.loading']()}</p>}
      {plans.isError && (
        <p role="alert" className="vikas-credit-status">
          {m['vikas.pricing.load_error']()}{' '}
          <button onClick={() => void plans.refetch()}>
            {m['vikas.studio.retry']()}
          </button>
        </p>
      )}
      {plans.data && (
        <VikasPricingCards
          disabled={sessionPending || !plans.data.providers.length}
          onChoose={buy}
          cards={plans.data.products
            .filter((p) => p.type === billing)
            .map((p, index) => ({
              id: p.productId,
              name: [
                m['vikas.pricing.starter'](),
                m['vikas.pricing.creator'](),
                m['vikas.pricing.studio'](),
              ][index],
              price: formatStudioPrice(
                studioPlanPrice(p, plans.data),
                getLocale()
              ),
              period:
                billing === 'subscription'
                  ? m['vikas.pricing.per_month']()
                  : m['vikas.pricing.one_payment'](),
              credits: m['vikas.pricing.credit_amount']({
                count: p.credits.toLocaleString(getLocale()),
              }),
              badge: index === 1 ? m['vikas.pricing.popular']() : undefined,
              button: !plans.data.providers.length
                ? m['vikas.pricing.unavailable_button']()
                : !session?.user
                  ? m['vikas.studio.continue_price']({
                      price: formatStudioPrice(
                        studioPlanPrice(p, plans.data),
                        getLocale()
                      ),
                    })
                  : billing === 'subscription'
                    ? m['vikas.pricing.subscribe']()
                    : m['vikas.pricing.buy'](),
              details: [
                equivalent(
                  Math.floor(p.credits / (config.data?.videoCredits || 300))
                ),
                m['vikas.pricing.all_models'](),
                billing === 'subscription'
                  ? m['vikas.pricing.month_expiry']()
                  : m['vikas.pricing.no_expiry'](),
                billing === 'subscription'
                  ? m['vikas.pricing.cancel']()
                  : m['vikas.pricing.no_renewal'](),
              ],
            }))}
        />
      )}
      {plans.data && !plans.data.providers.length && (
        <p className="vikas-credit-status" role="status">
          {m['vikas.pricing.unavailable']()}
        </p>
      )}
      <StudioPaymentDialog payment={payment} />
      <p className="vikas-pricing-terms">
        {billing === 'subscription'
          ? m['vikas.pricing.month_terms']()
          : m['vikas.pricing.once_terms']()}
      </p>
      <div className="vikas-credits-grid">
        {formats.map((format) => (
          <article className="vikas-credit-card" key={format.title}>
            <div className="vikas-credit-detail">
              <format.icon size={24} />
              <h2>{format.title}</h2>
              <p className="vikas-credit-number">
                <strong>{format.cost ?? '…'}</strong>
                {m['vikas.credits.unit']()}
              </p>
              <small>{m['vikas.credits.label']()}</small>
              <p>{format.description}</p>
            </div>
            <div className="vikas-credit-art">
              <VikasArtwork index={format.artwork} alt="" />
            </div>
          </article>
        ))}
      </div>
      <div className="vikas-credit-explainer">
        <h2>{m['vikas.credits.note_title']()}</h2>
        <p>{m['vikas.credits.note']()}</p>
      </div>
      {config.isError && (
        <p className="vikas-credit-status" role="status">
          {m['vikas.studio.config_error']()}{' '}
          <button onClick={() => void config.refetch()}>
            {m['vikas.studio.retry']()}
          </button>
        </p>
      )}
      {config.data && !config.data.configured && (
        <p className="vikas-credit-status">
          {m['vikas.studio.configuration_hint']()}
        </p>
      )}
      <div className="vikas-credit-links">
        <Link href="/create/video" className="vikas-button">
          {m['vikas.nav.start']()}
          <ArrowRight size={16} />
        </Link>
        <Link href="/settings/credits" className="vikas-button-secondary">
          {m['vikas.credits.balance']()}
        </Link>
      </div>
    </div>
  );
}
