import { formatStudioPrice, studioPlanPrice } from '@/lib/studio-payment';
import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import type { useStudioCheckout } from '@/hooks/use-studio-checkout';
import { VikasPaymentDialog } from '@/components/vikas/payment-dialog';

export function StudioPaymentDialog({
  payment,
}: {
  payment: ReturnType<typeof useStudioCheckout>;
}) {
  const plan = payment.selectedPlan;
  const videoPlan = plan?.kind === 'video_pass' ? plan : undefined;
  const monthly = plan?.type === 'subscription';
  const plans = payment.plans.data;
  const locale = getLocale();
  const quote = plan && studioPlanPrice(plan, plans);
  const price = quote && formatStudioPrice(quote, locale, Boolean(videoPlan));
  return (
    <VikasPaymentDialog
      open={Boolean(plan)}
      onOpenChange={(open) => {
        if (!open) payment.close();
      }}
      title={m['common.pricing.choose_payment']()}
      description={m['vikas.pricing.choose_provider_hint']()}
      planName={
        videoPlan
          ? m['vikas.pricing.single_video']()
          : (plan?.productName ?? '')
      }
      price={
        price
          ? `${price} ${monthly ? m['vikas.pricing.per_month']() : m['vikas.pricing.one_payment']()}`
          : ''
      }
      credits={
        videoPlan
          ? m['vikas.pricing.single_video_allowance']()
          : m['vikas.pricing.credit_amount']({
              count: (plan?.credits ?? 0).toLocaleString(locale),
            })
      }
      terms={
        videoPlan
          ? m['vikas.pricing.single_video_terms']()
          : monthly
            ? m['vikas.pricing.month_terms']()
            : m['vikas.pricing.once_terms']()
      }
      options={(plans?.providers ?? []).map((id) => ({
        id,
        label: id === 'stripe' ? m['vikas.pricing.stripe']() : 'PayPal',
        description:
          id === 'stripe'
            ? m['vikas.pricing.stripe_hint']()
            : m['vikas.pricing.paypal_hint'](),
        price:
          plan && quote?.currency === 'inr'
            ? formatStudioPrice(studioPlanPrice(plan, plans, id), locale, true)
            : undefined,
      }))}
      pendingProvider={payment.pendingProvider}
      error={
        payment.checkoutError ? m['vikas.pricing.checkout_error']() : undefined
      }
      onSelect={payment.chooseProvider}
    />
  );
}
