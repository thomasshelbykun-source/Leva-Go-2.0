import { createCheckout } from '../../src/lib/paysuite.ts';

export default {
  async fetch() {
    const intent = {
      id: '11111111-1111-4111-8111-111111111111',
      amount_cents: 100000,
      order_id: null,
      subscription_id: 'plano-plus-teste',
    };
    let saved = null;
    const db = {
      prepare() {
        return {
          bind(providerId, url) {
            return {
              async run() {
                saved = { providerId, url };
                return { meta: { changes: 1 } };
              },
            };
          },
        };
      },
    };
    const link = await createCheckout({ DB: db, ENVIRONMENT: 'production' }, intent, 'token-de-teste');
    return Response.json({ link, saved });
  },
};
