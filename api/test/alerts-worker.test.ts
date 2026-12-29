import { buildSync } from 'esbuild';
import { Miniflare, Request as WorkerRequest, Response as WorkerResponse } from 'miniflare';
import { generateKeyPair, exportPKCS8 } from 'jose';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('o runtime do Pages envia avisos Web Push e FCM sem seguir redireccionamentos', async () => {
  const { privateKey } = await generateKeyPair('RS256',{extractable:true});
  const account = JSON.stringify({client_email:'example@example.test',project_id:'test',private_key:await exportPKCS8(privateKey)});
  const script = buildSync({
    entryPoints:[fileURLToPath(new URL('./fixtures/alerts-worker.mjs', import.meta.url))],
    bundle:true,format:'esm',write:false,
  }).outputFiles[0].text;
  let redirect = false;
  const calls: string[] = [];
  async function simulate(req: WorkerRequest) {
    calls.push(req.url);
    if (redirect) return WorkerResponse.redirect('https://outra.example.test/',307);
    if (req.url==='https://oauth2.googleapis.com/token') return WorkerResponse.json({access_token:'mock'});
    if (req.url.endsWith('levago-mock')) return new WorkerResponse(null,{status:req.headers.get('content-encoding')==='aes128gcm'?201:400});
    return new WorkerResponse(null,{status:req.headers.get('authorization')==='Bearer mock'?200:400});
  }
  const runtime = new Miniflare({cf:false,workers:[{
    config:{name:'push-test',compatibilityDate:'2025-09-01',manifest:{mainModule:'worker.mjs',
      modules:{'worker.mjs':{type:'esm',contents:script}}}},
    dev:{outboundService:{type:'fetcher',handler:simulate}},
  }]});
  try {
    const run = async () => (await runtime.dispatchFetch('http://localhost',{method:'POST',body:account})).json();
    expect(await run()).toEqual(['browser','phone']);
    redirect = true;
    expect(await run()).toEqual([]);
    expect(calls).toHaveLength(5);
    expect(calls).not.toContain('https://outra.example.test/');
  } finally { await runtime.dispose(); }
},15000);
