import { createFileRoute } from '@tanstack/react-router';
import {
  studioPaymentProvider,
  studioPaymentProviders,
  studioProducts,
  studioRegionalPrice,
  studioVideoOffer,
} from '@/server/payment/storefront';

import { getAllConfigs } from '@/modules/config/service';
import { respData, respErr } from '@/lib/resp';
import type { StudioPrice } from '@/lib/studio-payment';

export const Route = createFileRoute('/api/payment/plans')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const configs = await getAllConfigs();
          const providers = studioPaymentProviders(configs);
          const products = studioProducts(request);
          const videoOffer = studioVideoOffer();
          const regionalPrices: Record<string, StudioPrice> = {};
          if (providers.includes('stripe')) {
            for (const product of [...products, videoOffer]) {
              if (!product) continue;
              const price = studioRegionalPrice(product, 'stripe', request);
              if (price) regionalPrices[product.productId] = price;
            }
          }
          return respData(
            {
              products,
              videoOffer,
              regionalPrices,
              providers,
              provider: studioPaymentProvider(configs),
            },
            { headers: { 'cache-control': 'no-store' } }
          );
        } catch {
          return respErr('Plans are temporarily unavailable.', { status: 503 });
        }
      },
    },
  },
});
