import { createFileRoute } from '@tanstack/react-router';
import { resolveCharge } from '@/server/payment/charge';
import {
  matchesStudioPrice,
  selectStudioPaymentProvider,
  studioOneTimeOnly,
  studioRegionalPrice,
} from '@/server/payment/storefront';
import { recordRequestJourney } from '@/server/visitor-journey';

import { getAuth } from '@/core/auth';
import { PaymentType } from '@/core/payment/types';
import { getPricingProduct } from '@/config/pricing';
import { getAllConfigs } from '@/modules/config/service';
import { createCheckout } from '@/modules/payment/service';
import { localizedPath } from '@/lib/locale-path';
import { enforceMinIntervalRateLimit } from '@/lib/rate-limit';
import { respData, respErr } from '@/lib/resp';

function safeSameOriginPath(
  input: string | undefined | null,
  fallbackPath: string,
  baseUrl: string
): string {
  if (!input) return fallbackPath;
  try {
    const appUrl = new URL(baseUrl);
    const candidate = new URL(input, appUrl);
    if (candidate.origin !== appUrl.origin) return fallbackPath;
    return candidate.pathname + candidate.search + candidate.hash;
  } catch {
    return fallbackPath;
  }
}

async function POST({ request }: { request: Request }) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin)
    return respErr('Cross-origin checkout is not allowed.', { status: 403 });
  const limited = enforceMinIntervalRateLimit(request, {
    intervalMs: 1000,
    keyPrefix: 'checkout',
  });
  if (limited) return limited;

  let stage = 'session';
  try {
    const auth = getAuth();
    const session = await auth.api.getSession({ headers: request.headers });

    if (!session?.user) {
      return respErr('Unauthorized');
    }

    // Per account too: one user can't sidestep the IP bucket by switching networks.
    const userLimited = enforceMinIntervalRateLimit(request, {
      intervalMs: 1000,
      keyPrefix: 'checkout',
      extraKey: session.user.id,
    });
    if (userLimited) return userLimited;

    const body = (await request.json().catch(() => ({}))) ?? {};
    const {
      product_id,
      payment_provider,
      redirect,
      cancel_redirect,
      locale,
      expected_price,
    } = body;

    if (!product_id || typeof product_id !== 'string') {
      return respErr('Missing product_id');
    }

    // Look up product in the authoritative server-side catalog.
    // We DO NOT trust price / credits / plan from the request body.
    const product = getPricingProduct(product_id);
    if (!product) {
      return respErr('Unknown product');
    }
    // Guest post packages are bought against an approved submission only.
    if (product.kind === 'guest_post') {
      return respErr('Unknown product');
    }
    if (
      product.productId.startsWith('vikas_') &&
      product.type === PaymentType.SUBSCRIPTION &&
      studioOneTimeOnly(request)
    ) {
      return respErr(
        'Monthly plans are not available in your region. Choose a one-time pack. No payment has been taken.',
        { status: 403 }
      );
    }

    // Catalog price for the chosen provider (CNY providers, admin test
    // amounts): see resolveCharge.
    stage = 'configuration';
    const configs = await getAllConfigs();
    const studioProvider = product.productId.startsWith('vikas_')
      ? selectStudioPaymentProvider(configs, payment_provider)
      : undefined;
    if (studioProvider === null)
      return respErr(
        'The selected payment method is unavailable. Choose another method. No payment has been taken.',
        { status: 503 }
      );
    const selectedProvider = studioProvider || payment_provider;
    stage = 'price';
    // An older tab can still buy at its displayed USD price. New tabs must
    // confirm the server quote for their selected payment method.
    const quotedPurchase =
      studioProvider &&
      product.inrPriceInPaise !== undefined &&
      expected_price !== undefined;
    const charge = quotedPurchase
      ? (studioRegionalPrice(product, studioProvider, request) ?? {
          amount: product.priceInCents,
          currency: product.currency,
        })
      : await resolveCharge({
          product,
          paymentProvider: selectedProvider,
          userId: session.user.id,
          configs,
        });
    if ('error' in charge) return respErr(charge.error);
    if (quotedPurchase && !matchesStudioPrice(expected_price, charge)) {
      return respErr(
        'The price has changed. Review the updated price and try again.',
        { status: 409 }
      );
    }
    const chargeAmount = charge.amount;
    const currency = charge.currency;

    // Build success/cancel URLs — only accept same-origin redirects.
    const baseUrl = configs.app_url || 'http://localhost:3000';
    const safeRedirectPath = safeSameOriginPath(
      redirect,
      '/settings/payments',
      baseUrl
    );
    // Straight to the destination: safeSameOriginPath has already reduced it
    // to a path on this site. The old detour through /auth-callback exists to
    // hand a session token to a desktop client — a browser coming back from
    // checkout is already signed in, and that page isn't part of this app.
    // Back in the buyer's language (the API URL has no locale prefix).
    const finalRedirect = `${baseUrl}${localizedPath(safeRedirectPath, locale)}`;
    const successUrl = `${baseUrl}/api/payment/callback?redirect=${encodeURIComponent(finalRedirect)}`;
    const cancelPath = product.productId.startsWith('vikas_')
      ? safeSameOriginPath(cancel_redirect, '/pricing', baseUrl)
      : '/pricing';
    const cancelUrl = `${baseUrl}${localizedPath(cancelPath, locale)}`;

    stage = 'provider';
    const checkout = await createCheckout({
      userId: session.user.id,
      userEmail: session.user.email,
      productName: product.productName,
      planName: product.planName,
      credits: product.credits,
      creditsValidDays: product.creditsValidDays,
      paymentOrder: {
        productId: product.productId,
        allowPromotionCodes: product.kind === 'video_pass' ? false : undefined,
        price: { amount: chargeAmount, currency },
        type: product.type,
        description: product.description,
        successUrl,
        cancelUrl,
        customer: {
          email: session.user.email,
          name: session.user.name,
        },
        plan: product.plan
          ? {
              name: product.plan.name,
              interval: product.plan.interval,
              intervalCount: product.plan.intervalCount,
            }
          : undefined,
      },
      provider: selectedProvider,
    });

    if (studioProvider && checkout.checkoutInfo.sessionId) {
      await recordRequestJourney(
        request.headers,
        'checkout_created',
        {
          product: product.productId,
          provider: studioProvider,
          amount: chargeAmount,
          currency,
        },
        checkout.checkoutInfo.sessionId,
        configs
      );
    }
    return respData({
      checkout_url: checkout.checkoutInfo.checkoutUrl,
      payment_provider: checkout.provider,
    });
  } catch (error: any) {
    // Keep diagnostics server-side and omit messages/bodies: database errors
    // can embed bound customer data and provider responses can contain tokens.
    console.error('[payment.checkout] failed', {
      stage,
      type: error instanceof Error ? error.name : 'UnknownError',
      frames:
        error instanceof Error
          ? error.stack
              ?.split('\n')
              .filter((line) => /^\s+at /.test(line))
              .slice(0, 5)
          : undefined,
    });
    return respErr('Checkout failed. Please try again later.', { status: 502 });
  }
}

export const Route = createFileRoute('/api/payment/checkout')({
  server: {
    handlers: { POST },
  },
});
