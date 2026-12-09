import { buildSync } from 'esbuild';
import { Miniflare, Request as WorkerRequest, Response as WorkerResponse } from 'miniflare';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('abre o checkout no runtime do Pages e preserva o token perante uma resposta 307', async () => {
  const script = buildSync({
    entryPoints: [fileURLToPath(new URL('./fixtures/paysuite-checkout-worker.mjs', import.meta.url))],
    bundle: true,
    format: 'esm',
    write: false,
  }).outputFiles[0].text;
  const endpoint = 'https://paysuite.tech/api/v1/payments';
  const checkout = 'https://checkout.example.test/plano-plus';
  const calls: string[] = [];
  let redirect = false;

  async function provider(req: WorkerRequest) {
    calls.push(req.url);
    if (req.url !== endpoint || req.method !== 'POST') return new WorkerResponse(null, { status: 400 });
    const body = await req.json() as { amount: string; reference: string };
    if (req.headers.get('Authorization') !== 'Bearer token-de-teste' || body.amount !== '1000.00')
      return new WorkerResponse(null, { status: 403 });
    if (redirect) return WorkerResponse.redirect('https://outra.example.test/', 307);
    return WorkerResponse.json({ data: { id: 'PS-test', reference: body.reference, checkout_url: checkout } }, { status: 201 });
  }

  const runtime = new Miniflare({
    cf: false,
    workers: [{
      config: {
        name: 'checkout-test',
        compatibilityDate: '2025-09-01',
        manifest: { mainModule: 'worker.mjs', modules: { 'worker.mjs': { type: 'esm', contents: script } } },
      },
      dev: { outboundService: { type: 'fetcher', handler: provider } },
    }],
  });
  try {
    const run = async () => (await runtime.dispatchFetch('http://localhost/test')).json();
    expect(await run()).toEqual({ link: checkout, saved: { providerId: 'PS-test', url: checkout } });
    redirect = true;
    expect(await run()).toEqual({ link: null, saved: null });
    expect(calls).toEqual([endpoint, endpoint]);
  } finally {
    await runtime.dispose();
  }
}, 30_000);
