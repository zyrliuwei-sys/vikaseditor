import { z } from 'zod';

export const journeyClientKinds = [
  'studio_viewed',
  'pricing_viewed',
  'template_cta_clicked',
  'photo_selected',
  'auth_prompt_clicked',
  'auth_method_selected',
  'generation_attempted',
  'paywall_viewed',
  'purchase_cta_clicked',
  'plan_selected',
  'payment_provider_selected',
  'checkout_error',
  'checkout_returned',
  'checkout_canceled',
  'draft_restored',
] as const;

export const journeyDetail = z
  .object({
    mode: z.enum(['image', 'video']).optional(),
    source: z.enum(['pricing', 'studio']).optional(),
    product: z
      .enum([
        'vikas_single_video',
        'vikas_starter_once',
        'vikas_creator_once',
        'vikas_studio_once',
        'vikas_starter_monthly',
        'vikas_creator_monthly',
        'vikas_studio_monthly',
      ])
      .optional(),
    provider: z.enum(['stripe', 'paypal']).optional(),
    currency: z.enum(['usd', 'inr']).optional(),
    amount: z.number().int().positive().max(100_000_000).optional(),
    method: z.enum(['email', 'google', 'github']).optional(),
    reason: z
      .enum([
        'video_payment_required',
        'insufficient_credits',
        'trial_paused',
        'trial_unavailable',
      ])
      .optional(),
    restored: z.enum(['ready', 'photo_missing', 'failed']).optional(),
    has_photo: z.boolean().optional(),
    free_image: z.boolean().optional(),
  })
  .strict();

export const journeyClientEvent = z
  .object({
    kind: z.enum(journeyClientKinds),
    detail: journeyDetail.optional(),
  })
  .strict();

export type JourneyClientKind = (typeof journeyClientKinds)[number];
export type JourneyKind =
  | JourneyClientKind
  | 'page_visited'
  | 'account_created'
  | 'auth_succeeded'
  | 'checkout_created'
  | 'payment_confirmed'
  | 'email_verification_sent'
  | 'email_verified'
  | 'generation_accepted'
  | 'generation_completed'
  | 'generation_failed'
  | 'download_served';

export interface JourneyVisitor {
  id: string;
  userId: string | null;
  source: string;
  country: string;
  entryPath: string;
  lastAt: string;
}

export interface JourneyEvent {
  id: string;
  kind: JourneyKind;
  at: string;
  detail: Record<string, string | number | boolean>;
}

export type JourneyResponse =
  | { visitors: JourneyVisitor[]; hasMore: boolean }
  | { visitor: JourneyVisitor; events: JourneyEvent[]; hasMore: boolean };
