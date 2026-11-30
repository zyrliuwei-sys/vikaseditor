import type { PricingProduct } from '@/config/pricing';

import { apiPost } from './api-client';

export type StudioPaymentProvider = 'stripe' | 'paypal';

export type StudioPrice = { amount: number; currency: string };

export interface StudioPaymentPlans {
  products: PricingProduct[];
  providers: StudioPaymentProvider[];
  /** Default provider, retained for clients loaded before the selector shipped. */
  provider: StudioPaymentProvider | null;
  videoOffer?: PricingProduct | null;
  /** Alternate Stripe quotes for the requesting visitor, keyed by product. */
  regionalPrices?: Record<string, StudioPrice>;
}

export async function startStudioCheckout(
  productId: string,
  provider: StudioPaymentProvider,
  locale: string,
  redirect: string,
  cancelRedirect?: string,
  expectedPrice?: StudioPrice
) {
  const result = await apiPost<{
    checkout_url: string;
    payment_provider: string;
  }>('/api/payment/checkout', {
    product_id: productId,
    payment_provider: provider,
    locale,
    redirect,
    cancel_redirect: cancelRedirect,
    expected_price: expectedPrice,
  });
  if (result.payment_provider !== provider)
    throw new Error('Payment method changed');
  return studioCheckoutUrl(result.checkout_url, provider);
}

export function studioPlanPrice(
  plan: PricingProduct,
  plans: StudioPaymentPlans | undefined,
  provider?: StudioPaymentProvider
): StudioPrice {
  const price =
    provider === 'paypal' ? undefined : plans?.regionalPrices?.[plan.productId];
  return price ?? { amount: plan.priceInCents, currency: plan.currency };
}

export function formatStudioPrice(
  price: StudioPrice,
  locale: string,
  explicitUsd = false
) {
  const formatter = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: price.currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: price.amount % 100 === 0 ? 0 : 2,
  });
  if (!explicitUsd || price.currency !== 'usd')
    return formatter.format(price.amount / 100);
  return formatter
    .formatToParts(price.amount / 100)
    .map(({ type, value }) => (type === 'currency' ? 'US$' : value))
    .join('');
}

/** Only redirect to the selected provider's hosted checkout, never a supplied lookalike. */
export function studioCheckoutUrl(
  value: string,
  provider: StudioPaymentProvider
) {
  const url = new URL(value);
  const hosts =
    provider === 'stripe'
      ? ['checkout.stripe.com']
      : ['www.paypal.com', 'www.sandbox.paypal.com'];
  if (
    url.protocol !== 'https:' ||
    !hosts.includes(url.hostname) ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new Error('Invalid checkout destination');
  }
  return url.href;
}
