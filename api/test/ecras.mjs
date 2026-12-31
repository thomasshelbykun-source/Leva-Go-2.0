import { choosePhoto, testUploads } from './uploads.mjs';
// Testes de ecrã: abre cada ecrã das três apps num browser real (Chromium) contra a API do teste e verifica:
// 1) o ecrã abre sem erro (sem caixa de erro e sem excepção JavaScript); 2) o ecrã mostra o conteúdo esperado.
// Também percorre a nova encomenda por bairros até à página de pagamento.
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

export const SCREEN_PORT = 8798;
export const SCREEN_ORIGIN = `http://127.0.0.1:${SCREEN_PORT}`;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

/** Compila a app web a apontar para a API do teste e serve-a com recurso a index.html (SPA). */
function buildAndServe(apiUrl) {
  const out = mkdtempSync(join(tmpdir(), 'levago-web-'));
  const web = resolve(import.meta.dirname, '../../web');
  execFileSync('npx', ['vite', 'build', '--outDir', out, '--emptyOutDir'], { cwd: web, stdio: 'pipe', env: { ...process.env, VITE_API_URL: apiUrl } });
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, SCREEN_ORIGIN).pathname);
    let file = join(out, path);
    if (!file.startsWith(out) || !existsSync(file) || statSync(file).isDirectory()) file = join(out, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  return new Promise((r) => server.listen(SCREEN_PORT, '127.0.0.1', () => r(server)));
}

async function testarAberturaDoCheckout(browser, token, ok) {
  const checkout = 'https://checkout.example.test/plus';
  const paymentPage = SCREEN_ORIGIN + '/cliente/pagar-plano/plus-checkout-teste';
  for (const mode of ['directo','imediato','recuperado','atrasado']) {
    const context = await browser.newContext({viewport:{width:390,height:844}, serviceWorkers:'block'});
    try {
      await context.addInitScript(t => localStorage.setItem('levago.cliente.token',t), token);
      let pending = mode === 'recuperado';
      let link = null;
      const intent = () => ({id:'intent-plus-teste',provider:'paysuite',amount_cents:100000,status:'pending',checkout_url:link});
      let openings = 0;
      await context.route(checkout, route => {
        openings++;
        return route.fulfill({contentType:'text/html', body:'<main>Checkout de teste</main>'});
      });
      await context.route('**/v1/config', async route => {
        const response = await route.fetch();
        const cfg = await response.json();
        await route.fulfill({response,json:{...cfg,payment_methods:{paysuite:true}}});
      });
      await context.route('**/v1/subscriptions/plus-checkout-teste', route => route.fulfill({
        json:{status:'pending_payment',price_cents:100000,plan_name:'Plus',payment:pending ? intent() : null},
      }));
      await context.route('**/v1/payments/intents', route => {
        pending = true;
        if (mode === 'imediato' || mode === 'directo') link = checkout;
        return route.fulfill({status:link ? 201 : 202,json:intent()});
      });
      await context.route('**/v1/payments/intents/intent-plus-teste', route => route.fulfill({json:intent()}));
      await context.route('**/v1/payments/intents/intent-plus-teste/resume', route => {
        link = checkout;
        return route.fulfill({json:{message:'Link disponível.'}});
      });
      const page = await context.newPage();
      if (mode === 'directo') {
        await context.route('**/v1/plans', route => route.fulfill({json:{plans:[{
          id:'plano-plus', name:'Plus', price_cents:100000, period_days:60, deliveries_included:13,
        }]}}));
        await context.route('**/v1/subscriptions', route => route.fulfill({json:{id:'plus-checkout-teste'}}));
        await page.goto(SCREEN_ORIGIN + '/cliente/planos');
        await page.getByRole('button',{name:'Contratar'}).click();
        await page.waitForURL(checkout);
        ok(openings === 1, 'Contratar abre directamente o checkout da PaySuite');
        continue;
      }
      await page.goto(paymentPage);
      if (mode === 'recuperado') {
        await page.getByRole('button',{name:'Retomar pagamento'}).click();
      } else {
        await page.getByRole('button',{name:'Continuar'}).click();
        if (mode === 'atrasado') {
          await page.getByRole('button',{name:'Retomar pagamento'}).waitFor();
          link = checkout;
        }
      }
      await page.waitForURL(checkout,{timeout:12000});
      await page.getByText('Checkout de teste').waitFor();
      await page.goBack();
      await page.getByRole('link',{name:'Abrir pagamento na PaySuite'}).waitFor();
      ok(openings === 1 && page.url() === paymentPage, 'Plano Plus abre o checkout ' + mode + ' e permite voltar à LevaGo');
    } finally {
      await context.unrouteAll({behavior: 'wait'});
      await context.close();
    }
  }
}

export async function testarEcras(ctx) {
  const { ok, api, apiOrigin, cli, winner, adminToken, orderId, incidentId, subscriptionId, ticketId, payOrderId } = ctx;
  const server = await buildAndServe(apiOrigin);
  const browser = await chromium.launch();
  const tokens = { cliente: cli.token, estafeta: winner.token, admin: adminToken };

  /** Abre um ecrã com sessão iniciada e devolve a página aberta. */
  async function open(app, path, token = tokens[app], options = {}) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
    await context.addInitScript(([k, t]) => localStorage.setItem(k, t), [`levago.${app}.token`, token]);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(SCREEN_ORIGIN + path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    return { page, errors, context };
  }

  async function screen(app, path, expect, label) {
    const { page, errors, context } = await open(app, path);
    // Uma caixa de erro de carregamento tem o botão «Tentar de novo»; os avisos operacionais (ex.: falhas por resolver) não.
    const alerts = await page.locator('[role=alert]:has-text("Não foi possível concluir"), [role=alert]:has-text("Sem ligação"), [role=alert]:has-text("Sem permissão")').allInnerTexts();
    ok(errors.length === 0 && alerts.length === 0, `${label}: abre sem erro${errors.length || alerts.length ? ` (${[...errors, ...alerts].join(' | ').slice(0, 160)})` : ''}`);
    const body = await page.locator('body').innerText();
    const want = Array.isArray(expect) ? expect : [expect];
    const miss = want.filter((w) => !body.includes(w));
    ok(miss.length === 0, `${label}: mostra ${want.map((w) => `«${w}»`).join(', ')}${miss.length ? ` (falta ${miss.join(', ')})` : ''}`);
    await context.close();
  }

  try {
    {
      const context = await browser.newContext({viewport:{width:360,height:780},serviceWorkers:'block'});
      await context.addInitScript(t => {
        localStorage.setItem('levago.cliente.token',t);
        window.configured = [];
        window.LevaGoAlerts = { postMessage(raw) {
          const msg = JSON.parse(raw);
          if (msg.action==='permission') window.dispatchEvent(new CustomEvent('levago:permission',
            {detail:{allowed:true,app:msg.app,token:null}}));
          if (msg.action==='configure') window.configured.push(msg.key);
        }};
      },cli.token);
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const path = '/cliente/encomendas/'+ctx.orderId;
      const ack = {id:'test-avisos-1',title:'LevaGo · LG-1',body:'A sua encomenda foi aceite.',path};
      let items = [];
      await page.route('**/v1/alerts',route=>route.fulfill({json:items}));
      await page.goto(SCREEN_ORIGIN+'/cliente?app=android',{waitUntil:'networkidle'});
      items = [ack];
      await page.evaluate(()=>window.dispatchEvent(new Event('online')));
      const banner = page.locator('.order-alert');
      await banner.waitFor();
      ok(await banner.locator('a').getAttribute('href')===path && (await banner.innerText()).includes(ack.body),
        'quando a rede volta, o aviso de aceite abre a encomenda certa');
      await banner.getByRole('button',{name:'Fechar aviso'}).click();
      await page.reload({waitUntil:'networkidle'});
      ok(await banner.count()===0,'reabrir a app não repete um aviso dispensado');
      const controls=page.locator('.order-alert-setting');
      await controls.getByRole('button',{name:'Activar',exact:true}).click();
      await controls.getByRole('button',{name:'Desactivar'}).waitFor();
      ok(await page.evaluate(()=>window.configured[0]?.length===36 && document.documentElement.scrollWidth<=360),
        'a autorização Android simulada regista uma chave limitada e cabe no telemóvel');
      await controls.getByRole('button',{name:'Desactivar'}).click();
      await controls.getByRole('button',{name:'Activar',exact:true}).waitFor();
      ok(await page.evaluate(()=>window.configured.at(-1)===''),'desactivar retira o dispositivo Android do painel');
      await context.close();
    }
    {
      const { page, context } = await open('cliente','/cliente/perfil?app=android');
      await page.getByRole('link',{name:'Eliminar conta'}).click();
      ok(await page.getByRole('button',{name:'Eliminar definitivamente'}).isDisabled(),
        'o perfil de cliente abre a confirmação sem eliminar');
      await page.getByRole('button',{name:'Cancelar'}).click();
      await page.getByRole('heading',{name:'Perfil e definições'}).waitFor();
      await context.close();
    }
    // A página pública usa a autenticação normal e só elimina após confirmação explícita.
    {
      const {other, adminSql, dbUrl, PNG} = ctx;
      const token = other.token;
      const uid = other.user.id;
      const apply = await api('POST','/courier/apply',{token,body:{
        link_type:'independente',vehicle_kind:'bicicleta',ownership:'particular',capacity_kg:5,consent:true,
      }});
      ok(apply.status===201,'candidatura temporária para testar eliminação');
      for (const path of ['/profile/photo','/courier/documents']) {
        const form = new FormData();
        form.append('file',new Blob([PNG],{type:'image/png'}),'foto.png');
        form.append('kind','bi');
        ok((await api('POST',path,{token,form})).status < 300,'ficheiro temporário carregado em '+path);
      }
      const context = await browser.newContext({ viewport: {width:360,height:740} });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await page.goto(SCREEN_ORIGIN+'/privacidade');
      await page.getByRole('link',{name:'Eliminar conta'}).click();
      await page.getByRole('heading',{name:'Eliminar a conta LevaGo'}).waitFor();
      ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'página pública de eliminação cabe no telemóvel');
      await page.getByRole('link',{name:'Sou estafeta'}).click();
      await page.getByLabel('Número de telefone').fill('846000001');
      await page.locator('input[type=password]').fill('segredo123');
      await page.getByRole('button',{name:'Entrar',exact:true}).click();
      const confirm = page.getByRole('button',{name:'Eliminar definitivamente'});
      await confirm.waitFor();
      ok(await confirm.isDisabled(),'login regressa à confirmação sem eliminar');
      await page.getByRole('button',{name:'Cancelar'}).click();
      await page.getByRole('link',{name:'Eliminar conta'}).click();
      await page.getByLabel('Palavra-passe actual').fill('errada123');
      await page.getByRole('checkbox').check();
      await confirm.click();
      await page.getByText('Palavra-passe incorrecta.').waitFor();
      ok(await confirm.isDisabled(),'palavra-passe incorrecta mostra erro e limpa o campo');
      await page.getByLabel('Palavra-passe actual').fill('segredo123');
      await confirm.click();
      await page.getByRole('heading',{name:'Conta eliminada'}).waitFor();
      ok(!await page.evaluate(()=>localStorage.getItem('levago.estafeta.token')) &&
        (await api('GET','/auth/me',{token})).status===401,'eliminação pelo estafeta fecha também a sessão de cliente');
      const files = await adminSql(dbUrl,`SELECT 1 FROM file_blobs WHERE key='profiles/'||$1 OR starts_with(key,'couriers/'||$1||'/')
        UNION ALL SELECT 1 FROM courier_applications WHERE user_id=$1
        UNION ALL SELECT 1 FROM vehicles WHERE courier_id=$1
        UNION ALL SELECT 1 FROM courier_documents WHERE courier_id=$1`,[uid]);
      ok(files.rowCount===0,'documentos, foto, candidatura e veículo apagados');
      await context.close();
    }
    await testUploads({...ctx, open});
    for (const app of ['admin','cliente','estafeta']) {
      const {page,context,errors}=await open(app,'/'+app+'/carteira?app=android');
      await page.getByRole('heading',{name:'Movimentos',exact:true}).waitFor({timeout:5000});
      const main=app==='admin';
      ok((await page.getByRole('button',{name:'Extracto PaySuite'}).count()===1)===main,'extracto global isolado em '+app);
      ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'carteira cabe no telemóvel em '+app);
      if (process.env.E2E_SHOTS) await page.screenshot({path:join(process.env.E2E_SHOTS,'wallet-'+app+'.png'),fullPage:true});
      if (app==='estafeta') {
        await page.getByRole('heading',{name:'Ganhos por viagem'}).waitFor({timeout:5000});
        ok((await page.locator('.trip-row').count())>0,'estafeta vê os ganhos por viagem na sua carteira');
      }
      await page.getByLabel('Filtrar movimentos').selectOption('failed');
      await page.getByLabel('Filtrar movimentos').selectOption('all');
      await page.getByRole('heading',{name:'Movimentos',exact:true}).waitFor({timeout:5000});
      if (main) {
        ok((await page.getByText('Entradas menos saídas confirmadas').count())===1,'a carteira principal abre no extracto da PaySuite');
        await page.getByRole('button',{name:'LevaGo',exact:true}).click();
        await page.getByText('Limite de levantamento da LevaGo',{exact:true}).waitFor({timeout:5000});
        await page.getByRole('link',{name:'Carteiras dos estafetas'}).click();
        await page.getByLabel('Pesquisar estafeta').fill(winner.user.name);
        await page.getByRole('button',{name:'Ver viagens'}).first().click();
        await page.locator('.trip-row').first().waitFor({timeout:5000});
        ok(await page.getByRole('button',{name:'Levantar',exact:true}).count()===0 &&
           await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'ADM vê as viagens sem poder levantar da conta individual');
        if (process.env.E2E_SHOTS) await page.screenshot({path:join(process.env.E2E_SHOTS,'carteiras-secundarias.png')});
        await page.getByRole('link',{name:'Voltar à carteira principal'}).click();
        await page.getByRole('button',{name:'LevaGo',exact:true}).click();
        await page.setViewportSize({width:1330,height:900});
        if (process.env.E2E_SHOTS) await page.screenshot({path:join(process.env.E2E_SHOTS,'wallet-desktop.png')});
      }
      // As credenciais dos testes estão desligadas. O browser nunca envia dinheiro.
      const checkout='https://paysuite.tech/checkout/teste-carteira';
      let accepted=0;
      const snapshot=(await api('GET','/wallet',{token:tokens[app]})).data;
      if (main) {
        await page.setViewportSize({width:360,height:800});
        Object.assign(snapshot.summary,{gross_sales:30000,fee_bps:600,processing_fees:1800,available:28200,
          admin_deposits:0,admin_withdrawals:0,admin_refunds:0,courier_earnings:0,trip_earnings:0,min_fee_bps:600,max_fee_bps:600});
      }
      await context.route('**/v1/wallet**',async route=>{
        const request=route.request();
        if (request.url().includes('/wallet/trips')) return route.continue();
        if (request.method()==='GET') {
          return route.fulfill({json:{...snapshot,ready:true,enabled:true}});
        }
        if (request.url().endsWith('/sync')) return route.fulfill({json:[]});
        if (request.url().endsWith('/operations') && request.postDataJSON().kind==='deposit' &&
            request.postDataJSON().amount_cents===2530 && request.headers()['idempotency-key']) {
          accepted++;
          return route.fulfill({json:{checkout_url:checkout,status:'pending'}});
        }
        return route.abort();
      });
      await context.route(checkout,route=>route.fulfill({contentType:'text/html',body:'<main>Checkout da carteira</main>'}));
      await page.reload({waitUntil:'networkidle'});
      if (main) {
        const card=page.locator('.wallet-head');
        await card.getByText('282,00 MT',{exact:true}).waitFor({timeout:5000});
        const contents=await card.innerText();
        ok(['Entradas brutas','300,00 MT','Taxas PaySuite (6%)','−18,00 MT','Taxa dos estafetas','Disponível para levantamento'].every(t=>contents.includes(t)),
          'carteira principal mostra entradas, taxas e disponível');
        ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'resumo do ADM cabe no telemóvel');
        if (process.env.E2E_SHOTS) await page.screenshot({path:join(process.env.E2E_SHOTS,'fees-preview.png')});
      }
      await page.getByRole('button',{name:'Depositar',exact:true}).click({timeout:5000});
      await page.getByPlaceholder('0,00').fill('25,30');
      const dialog=page.getByRole('dialog');
      if (process.env.E2E_SHOTS) await page.screenshot({path:join(process.env.E2E_SHOTS,'deposito-'+app+'.png')});
      await dialog.getByRole('button',{name:'Abrir checkout'}).click();
      await page.getByText('Checkout da carteira').waitFor({timeout:5000});
      ok(accepted===1,'depósito aceita centavos e abre directamente um único checkout simulado em '+app);
      await context.unrouteAll({behavior:'wait'});
      ok(!errors.length,'carteira sem erros em '+app);
      await context.close();
    }
    {
      const {page,context}=await open('admin','/admin/estafetas',adminToken,{viewport:{width:360,height:800}});
      await page.getByRole('tab',{name:'Internos'}).click();
      await page.getByRole('link',{name:'Registar interno'}).click();
      ok(await page.locator('[name=link_type]').inputValue()==='interno','o registo interno já abre sem comissão');
      if (process.env.E2E_SHOTS) await page.screenshot({path:join(process.env.E2E_SHOTS,'interno.png'),fullPage:true});
      await context.close();
    }
    console.log('Registo assistido e aprovação de estafetas no telemóvel');
    {
      const { page, context, errors } = await open('admin', '/admin/estafetas', ctx.admin2Token);
      page.setDefaultTimeout(12000);
      await page.setViewportSize({width:360,height:800});
      await page.getByRole('link',{name:'Registar estafeta'}).click();
      await page.getByRole('tab',{name:'Conta existente'}).click();
      ok(await page.locator('input[name=password]').count()===0,'o ADM não pede a palavra-passe de uma conta existente');
      await page.getByRole('tab',{name:'Nova conta'}).click();
      await page.getByLabel('Nome completo').fill('Rita Estafeta');
      await page.getByLabel('Telemóvel').fill('846554433');
      await page.getByLabel('Propriedade').selectOption('empresa');
      await page.getByLabel('Capacidade de carga').fill('10');
      await page.locator('[name=terms]').check();
      await page.locator('[name=consent]').check();
      if (process.env.E2E_SHOTS) await page.screenshot({path:join(process.env.E2E_SHOTS,'courier-create.png'),fullPage:true});
      await page.locator('input[name=password]').fill('teste-conta123');
      await page.getByRole('button',{name:'Registar e abrir ficha'}).click();
      await page.getByText('0 de 2 aprovados').waitFor();
      const path = new URL(page.url()).pathname;
      for (const kind of ['bi','foto']) {
        await page.getByRole('button',{name:'Anexar documento'}).click();
        ok(await page.getByLabel('Tipo de documento').inputValue()===kind, 'tipo sugerido no registo assistido: '+kind);
        await page.getByLabel('Galeria', {exact:true}).setInputFiles({name:'teste.png',mimeType:'image/png',buffer:ctx.PNG});
        await page.getByRole('button',{name:/Enviar (Bilhete|Fotografia)/}).click();
        await page.getByRole('button',{name:'Anexar documento'}).waitFor();
      }
      const vehicle = page.locator('.card').filter({has:page.getByRole('heading',{name:'Veículo',exact:true})});
      const rejectVehicle = async () => {
        await vehicle.getByRole('button',{name:'Rejeitar',exact:true}).click();
        await page.getByRole('dialog').getByRole('button',{name:'Confirmar',exact:true}).click();
        await vehicle.getByText('Rejeitado',{exact:true}).first().waitFor();
      };
      await rejectVehicle();
      const session = await api('POST','/auth/login',{body:{phone:'846554433',password:'teste-conta123',app:'estafeta'}});
      if (!session.data.token) throw new Error('Não foi possível iniciar a sessão do candidato de teste.');
      const applicant = await open('estafeta','/estafeta/veiculo',session.data.token);
      const mobile = applicant.page;
      mobile.setDefaultTimeout(10000);
      await mobile.setViewportSize({width:360,height:800});
      await mobile.getByRole('button',{name:'Reenviar para revisão',exact:true}).click();
      await mobile.getByText(/Veículo enviado para revisão/).waitFor();
      await page.reload();
      await vehicle.getByText('Pendente',{exact:true}).first().waitFor();
      ok(await vehicle.getByText('10 kg',{exact:true}).isVisible(),'reenvio sem alterar os 10 kg chega à revisão do ADM');
      await rejectVehicle();
      await mobile.reload();
      await mobile.getByRole('button',{name:'Alterar dados'}).click();
      await mobile.getByLabel('Capacidade (kg)').fill('8,5');
      await mobile.getByRole('button',{name:'Enviar para revisão',exact:true}).click();
      await mobile.getByText(/Veículo enviado para revisão/).waitFor();
      if (process.env.E2E_SHOTS) await mobile.screenshot({path:join(process.env.E2E_SHOTS,'vehicle-resubmitted.png')});
      await mobile.reload();
      await mobile.getByText('Em análise',{exact:true}).waitFor();
      ok(await mobile.getByText('8.5 kg',{exact:true}).isVisible() && !applicant.errors.length && !await mobile.getByRole('alert').count(),
        'dados corrigidos persistem no telemóvel antes da aprovação do estafeta');
      await applicant.context.close();
      await context.close();
      const supervisor = await open('admin',path);
      const ficha = supervisor.page;
      ficha.setDefaultTimeout(12000);
      await ficha.setViewportSize({width:360,height:800});
      for (const [i,label] of ['Bilhete de identidade','Fotografia'].entries()) {
        await ficha.getByRole('button',{name:'Rever '+label}).click();
        await ficha.getByRole('dialog').locator('img').waitFor();
        if (i === 0) {
          await ficha.getByRole('button',{name:'Aprovar documento'}).click();
          await ficha.getByText('1 de 2 aprovados').waitFor();
          await ficha.reload();
          await ficha.getByText('1 de 2 aprovados').waitFor();
        } else {
          await ficha.getByRole('dialog').getByRole('button',{name:'Aprovar e activar estafeta'}).click();
          await ficha.getByText(/Validar o documento «Fotografia»/).waitFor();
          ok(await ficha.getByRole('dialog').getByText(/8\.5 kg/).isVisible(),'super ADM confirma a capacidade corrigida pelo candidato');
          if (process.env.E2E_SHOTS) await ficha.screenshot({path:join(process.env.E2E_SHOTS,'courier-combined.png')});
        }
      }
      await ficha.getByRole('button',{name:'Confirmar',exact:true}).click();
      await ficha.getByText(/Estafeta aprovado e registado/).waitFor();
      await ficha.reload();
      await ficha.getByRole('button',{name:'Suspender', exact:true}).waitFor();
      ok(await ficha.locator('.document-row').getByText('Aprovado',{exact:true}).count()===2,'aprovação conjunta deixa ambos os documentos aprovados na ficha');
      if (process.env.E2E_SHOTS) await ficha.screenshot({path:join(process.env.E2E_SHOTS,'courier-active.png'),fullPage:true});
      ok(await ficha.evaluate(()=>document.documentElement.scrollWidth<=innerWidth) && !errors.length && !supervisor.errors.length,'registo pelo ADM e activação pelo super ADM persistem ao reabrir a ficha');
      await supervisor.context.close();
    }
    console.log('Recolha e entrega só por bairro, sem mapa nem GPS');
    {
      const created = await api('POST', '/admin/bairros', { token: adminToken, body: { name: 'Saguar' } });
      const dest = await api('POST', '/admin/bairros', { token: adminToken, body: { name: 'Ivagalane' } });
      ok(created.status === 201 && dest.status === 201, 'dois bairros criados só com nome');
      const web = await open('cliente', '/cliente/nova', undefined, { viewport: {width:360, height:760} });
      const { page, errors } = web;
      const geo = [];
      page.on('request', r => { if (/\/locais|\/places|nominatim|openstreetmap/i.test(r.url())) geo.push(r.url()); });
      await page.evaluate(() => {
        window.gpsRequests = 0;
        const request = () => { window.gpsRequests++; };
        Object.defineProperty(navigator, 'geolocation', { value:{watchPosition:request,getCurrentPosition:request} });
      });
      const inputs = page.getByPlaceholder('Escreve o nome do bairro');
      const next = page.getByRole('button', { name: /Continuar/ }).first();
      await inputs.first().fill('Saguar');
      ok(await next.isDisabled(), 'é preciso escolher o bairro de entrega');
      await inputs.nth(1).fill('Ivagalane');
      ok(await next.isEnabled(), 'Saguar para Ivagalane permite continuar só com os bairros');
      await page.getByLabel('Referência de entrega').fill('Casa azul');
      await inputs.nth(1).fill('Saguar');
      await page.getByText(/No mesmo bairro/).waitFor();
      ok(await next.isEnabled() && !(await page.getByLabel('Referência de entrega').inputValue()), 'entrega no mesmo bairro permitida e referência anterior removida');
      await inputs.nth(1).fill('Ivagalane');
      ok(await page.locator('.leaflet-container').count() === 0 && await page.getByText(/minha localização|no mapa|procurar|escolha um local/i).count() === 0, 'formulário sem pesquisa no mapa ou botão de localização');
      ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'campos cabem no telemóvel');
      if (process.env.E2E_SHOTS) await page.screenshot({path:join(process.env.E2E_SHOTS, 'bairro-centro.png'), fullPage:true});
      ok(await page.evaluate(() => window.gpsRequests) === 0 && !geo.length && !errors.length, 'sem consulta de GPS ou de geocodificação');
      await web.page.route('**/v1/bairros', async route => {
        const response = await route.fetch();
        const list = await response.json();
        await route.fulfill({response, json:list.filter(b => b.id !== created.data.id)});
      });
      await web.page.reload();
      await web.page.getByText(/A lista de bairros mudou/).waitFor();
      ok(await web.page.getByRole('button', { name: /Continuar/ }).first().isDisabled(), 'um bairro removido do rascunho exige nova escolha');
      await web.context.close();
    }
    console.log('Página inicial (sem sessão)');
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      // Os botões de entrada devem funcionar mesmo enquanto os horários e a versão Android estão a carregar.
      let releaseConfig;
      const gate = new Promise(resolve => { releaseConfig = resolve; });
      await page.route('**/v1/config', async route => {
        await gate;
        await route.continue();
      });
      try {
        await page.goto(SCREEN_ORIGIN + '/', { waitUntil: 'domcontentloaded' });
        await page.getByRole('link', { name: 'Entrar', exact: true }).waitFor();
        ok(await page.getByRole('link', { name: 'Criar conta' }).isVisible(), 'boas-vindas permite entrar e registar antes da resposta da API');
      } finally {
        releaseConfig();
      }
      await page.waitForLoadState('networkidle');
      await page.unroute('**/v1/config');
      ok(page.url().endsWith('/cliente/boas-vindas'), 'abrir o site sem sessão vai para a página inicial');
      const body = await page.locator('body').innerText();
      ok(body.includes('Criar conta') && body.includes('Entrar'), 'página inicial mostra Criar conta e Entrar');
      const download = page.getByRole('link', { name: 'Baixar a app Android' });
      ok(await download.count() === 0, 'Sem APK de distribuição verificado o site não oferece o APK de depuração');
      await page.route('**/v1/config', async route => {
        const response = await route.fetch();
        const config = await response.json();
        await route.fulfill({response, json:{...config, app:{...config.app, android_release_build:42}}});
      });
      await page.reload({waitUntil:'networkidle'});
      const dl = await download.getAttribute('href');
      ok(dl === 'https://github.com/thomasshelbykun-source/Leva-Go-2.0/releases/download/apk-42/LevaGo-2.0.42.apk', 'O botão aponta ao APK verificado pelo número da versão');
      await page.getByRole('link', {name:'Criar conta'}).first().click();
      const nameField = page.locator('input[autocomplete="name"]');
      await nameField.fill('Teste Formulário');
      for (const title of ['Termos de Utilização', 'Política de Privacidade']) {
        await page.getByRole('link', {name:title}).click();
        await page.getByRole('heading', {name:title, exact:false}).waitFor();
        ok(await page.locator('a[href="tel:+258842770696"]').count() === 1 &&
          await page.locator('a[href="https://wa.me/258842770696"]').count() === 1, `Contactos públicos disponíveis em ${title}`);
        await page.getByRole('button', {name:'Voltar'}).click();
        ok(await nameField.inputValue() === 'Teste Formulário', `Registo preserva os dados ao ler ${title}`);
      }
      await page.getByLabel('Número de telefone', { exact: true }).fill('844998811');
      await page.locator('input[autocomplete="email"]').fill('formulario@teste.levago.mz');
      await page.locator('input[autocomplete="new-password"]').fill('teste-directo42');
      for (const box of await page.getByRole('checkbox').all()) await box.check();
      await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
      await page.waitForURL('**/cliente', {timeout: 15000});
      ok(!!await page.evaluate(() => localStorage.getItem('levago.cliente.token')), 'Criar conta abre a área de cliente directamente, sem mensagens');
      await page.goto(SCREEN_ORIGIN + '/estafeta/boas-vindas?app=android', { waitUntil: 'networkidle' });
      ok((await page.getByRole('link', { name: 'Baixar a app Android' }).count()) === 0, 'dentro da app Android o link para baixar não aparece');
      await context.close();
    }

    console.log('Manter sessão e voltar ao mesmo sítio');
    {
      // Abre o site com a sessão e a última página guardadas, como quem fechou a app sem querer.
      const reopen = async (store) => {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        await context.addInitScript((entries) => {
          if (sessionStorage.getItem('t.done')) return;
          sessionStorage.setItem('t.done', '1');
          for (const [k, v] of entries) localStorage.setItem(k, v);
        }, Object.entries(store));
        const page = await context.newPage();
        await page.goto(SCREEN_ORIGIN + '/', { waitUntil: 'networkidle' });
        await page.waitForTimeout(300);
        return { page, context };
      };
      let r = await reopen({ 'levago.cliente.token': tokens.cliente, 'levago.ultima-pagina': '/cliente/encomendas' });
      ok(new URL(r.page.url()).pathname === '/cliente/encomendas', 'cliente volta à última página ao abrir o site');
      await r.context.close();
      r = await reopen({ 'levago.estafeta.token': tokens.estafeta });
      ok(new URL(r.page.url()).pathname.startsWith('/estafeta'), 'estafeta com sessão abre a app de estafeta (não a página inicial)');
      await r.context.close();
      r = await reopen({ 'levago.admin.token': tokens.admin, 'levago.ultima-pagina': '/admin' });
      ok(new URL(r.page.url()).pathname.startsWith('/admin'), 'admin volta ao painel ao abrir o site');
      await r.context.close();

      const draft = {
        saved: Date.now(), step: 'detalhes', est: { establishment_type: 'restaurante', establishment_name: '', order_ref: '', paid_confirmed: false },
        pickup: null, dropoff: null, otherWeight: false, d: { description: 'Livro guardado a meio' }, service: 'normal', when: 'agora', date: '2000-01-01',
      };
      r = await reopen({ 'levago.cliente.token': tokens.cliente, 'levago.ultima-pagina': '/cliente/nova', [`levago.cliente.rascunho.${cli.user.id}.envio`]: JSON.stringify(draft) });
      const body = await r.page.locator('body').innerText();
      const values = await r.page.locator('input, textarea').evaluateAll((els) => els.map((e) => e.value));
      ok(new URL(r.page.url()).pathname === '/cliente/nova' && body.includes('Continuámos o pedido'), 'pedido a meio: volta ao pedido e avisa');
      ok(values.includes('Livro guardado a meio'), 'pedido a meio: os dados escritos continuam lá');
      await r.context.close();
      r = await reopen({ 'levago.cliente.token': tokens.cliente, 'levago.ultima-pagina': '/cliente/nova', [`levago.cliente.rascunho.${cli.user.id}.envio`]: JSON.stringify({ ...draft, saved: Date.now() - 4 * 3_600_000 }) });
      ok(!(await r.page.locator('body').innerText()).includes('Continuámos o pedido'), 'pedido a meio com mais de 3 horas já não volta');
      await r.context.close();

      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      await page.goto(SCREEN_ORIGIN + '/cliente/entrar', { waitUntil: 'networkidle' });
      const box = page.getByLabel('Manter sessão iniciada');
      ok((await box.count()) === 1 && (await box.isChecked()), 'Entrar mostra «Manter sessão iniciada», marcado por omissão');
      await context.close();
    }

    console.log('Ecrãs do Cliente');
    await screen('cliente', '/cliente', ['Início','Pagar por viagem','Tarifas por viagem','Enviar encomenda','Pedir recolha'], 'Início sem saldo');
    {
      const { page, context } = await open('cliente', '/cliente');
      await page.getByText('Tarifas por viagem', { exact: true }).click();
      const rates = await page.locator('details.cx-rates').innerText();
      ok(rates.includes('Normal') && rates.includes('Expressa') && rates.includes('/km') && rates.includes('Mínimo'), 'tarifas por viagem disponíveis ao cliente');
      if (process.env.E2E_SHOTS) await page.screenshot({path: join(process.env.E2E_SHOTS, 'home-avulso.png'), fullPage:true});
      await context.close();
    }
    await screen('cliente', '/cliente/encomendas', 'Pedidos', 'Pedidos');
    await screen('cliente', `/cliente/encomendas/${orderId}`, 'Entregue', 'Acompanhar pedido');
    await screen('cliente', `/cliente/encomendas/${orderId}/comprovativo`, 'Comprovativo', 'Comprovativo');
    await screen('cliente', '/cliente/planos', 'Subscrição', 'Subscrição');
    await screen('cliente', '/cliente/notificacoes', 'Notificações', 'Notificações');
    await screen('cliente', '/cliente/perfil', 'Perfil', 'Perfil');
    await screen('cliente', '/cliente/apoio', 'Apoio', 'Apoio');
    await screen('cliente', '/cliente/ocorrencias', 'Ocorrências', 'Ocorrências');
    await screen('cliente', `/cliente/ocorrencias/${incidentId}`, 'A caixa chegou amassada', 'Detalhe da reclamação');
    await screen('cliente', `/cliente/pagar/${payOrderId}`, ['Pagamento', 'Como queres pagar?'], 'Pagamento da encomenda');

    await testarAberturaDoCheckout(browser, cli.token, ok);
    console.log('Pagamento do plano (antes aparecia em branco)');
    await screen('cliente', `/cliente/pagar-plano/${subscriptionId}`, ['Pagamento', 'Plano '], 'Pagamento do plano');

    console.log('Nova encomenda por bairros, com e sem pacote');
    for (const covered of [false, true]) {
      const { page, errors, context } = await open('cliente', covered ? '/cliente/nova?app=android' : '/cliente/nova', covered ? ctx.pc.token : cli.token);
      const shot = async (n) => process.env.E2E_SHOTS && page.screenshot({ path: join(process.env.E2E_SHOTS, `nova-${covered ? 'pacote-' : ''}${n}.png`), fullPage: true });
      if (covered) ok(await page.getByText('1 de 1 entrega disponível').isVisible(), 'Android mostra o saldo do pacote ao escolher os locais');
      await shot('1-locais');
      const fields = page.getByPlaceholder('Escreve o nome do bairro');
      await fields.nth(0).fill('icid');
      ok(await page.getByRole('button', { name: 'Icídua' }).isVisible(), 'Locais: escrever parte do nome sem acento sugere «Icídua»');
      await page.getByRole('button', { name: 'Icídua' }).click();
      await fields.nth(1).fill('Bairro que não existe');
      ok(await page.getByText('Não encontrámos este bairro').isVisible(), 'Locais: bairro desconhecido mostra aviso');
      await fields.nth(1).fill('Coalane');
      if (covered) {
        await fields.first().fill('Saguar');
        await fields.nth(1).fill('Ivagalane');
        await page.getByLabel('Referência de recolha').fill('Avenida 25 de Setembro');
        await page.getByLabel('Referência de entrega').fill('Casa azul, junto à escola');
        await shot('1-bairros');
      }
      const requestedQuote = page.waitForRequest(r => r.url().endsWith('/v1/quotes') && r.method() === 'POST');
      await page.getByRole('button', { name: /Continuar/ }).first().click();
      ok(await page.getByText('Dados da encomenda').isVisible(), 'Encomenda: passo 2 abre depois dos bairros');
      await shot('2-encomenda');
      ok(await page.locator('.cx-steps li').count() === 4, 'Nova encomenda mostra os quatro passos');
      const savedAreas = covered ? ['Saguar', 'Ivagalane'] : ['Icídua', 'Coalane'];
      await page.locator('.page-cx .page-head').getByRole('button', { name: 'Voltar' }).click();
      ok(await fields.first().inputValue() === savedAreas[0] && await fields.nth(1).inputValue() === savedAreas[1],
        'Voltar regressa a Locais e mantém os dois bairros');
      await page.getByRole('button', { name: /Continuar/ }).first().click();
      const cont2 = page.getByRole('button', { name: 'Continuar' });
      ok(await cont2.isDisabled(), 'Encomenda: Continuar fica bloqueado sem os dados');
      await page.getByText('≤ 1 kg').click();
      await page.getByPlaceholder('Ex.: Envelope').fill('Documentos');
      await page.getByLabel('Nome de quem recebe').fill('Dino Destinatário');
      await page.getByLabel('Telemóvel de quem recebe').fill('843000001');
      await page.getByText('Declaro que o conteúdo').click();
      await cont2.click();
      ok(await page.getByText('Quando desejas a entrega?').isVisible() && await page.getByText('Tipo de entrega').isVisible(), 'Serviço: mostra quando e tipo de entrega');
      ok(await page.getByText('A previsão inclui a atribuição do estafeta').isVisible(), 'Serviço: mostra a nota da previsão');
      ok(await page.getByText(/prioridade/i).count() === 0, 'tipo de entrega sem prioridade');
      if (covered) await page.getByRole('button', {name: /Expressa/}).click();
      await shot('3-servico');
      await page.getByRole('button', { name: 'Continuar' }).click();
      await page.getByText('Resumo').waitFor({ timeout: 15000 });
      await shot('4-pagamento');
      const body = await page.locator('body').innerText();
      const sent = (await requestedQuote).postDataJSON();
      ok([sent.pickup, sent.dropoff].every(p => p.bairro_id && Object.keys(p).every(k => ['bairro_id','reference'].includes(k))), 'a cotação só envia bairro e referência em cada local');
      ok(covered ? body.includes('Saguar: Avenida 25 de Setembro') && body.includes('Ivagalane: Casa azul, junto à escola') && !body.includes('Distância aproximada') : body.includes('Icídua') && body.includes('Coalane'), 'resumo mostra bairros e referências sem inventar quilómetros');
      const confirmBtn = page.getByRole('button', { name: /Confirmar/ });
      const radios = page.locator('input[name="metodo"]');
      if (covered) {
        ok((await radios.count()) === 0 && body.includes('Sem pagamento adicional') && body.includes('0 de 1') && body.includes('Expressa') && !body.includes('Suplemento'), 'Expressa incluída mostra o saldo previsto sem pedir pagamento');
      } else {
        ok((await radios.count()) > 0 && body.includes('Pagamento por viagem') && body.includes('Total a pagar'), 'sem saldo vê o preço e escolhe como pagar');
      }
      ok((await radios.count()) < 2 || (await confirmBtn.isDisabled()), 'Pagamento: com vários métodos, Confirmar espera pela escolha');
      if ((await radios.count()) > 0) await radios.last().check();
      ok(await confirmBtn.isEnabled(), 'Pagamento: Confirmar fica activo depois de escolher o método');
      await confirmBtn.click();
      // Uma navegação interna pode estar em networkidle antes de o novo ecrã receber a resposta.
      await page.waitForURL(covered ? /\/cliente\/encomendas\// : /\/cliente\/pagar\//, { timeout: 15000 });
      if (covered) {
        await page.getByText('Ivagalane: Casa azul, junto à escola', {exact:true}).first().waitFor({ timeout: 15000 });
        const home = (await api('GET', '/home', {token:ctx.pc.token})).data;
        ok(page.url().includes('/cliente/encomendas/') && home.subscription.remaining === 0, 'vai directo para a encomenda e desconta só uma viagem');
        const id = new URL(page.url()).pathname.split('/').pop();
        const codes = await page.evaluate(key => ({
          pickup:sessionStorage.getItem('levago.pickup.'+key), delivery:sessionStorage.getItem('levago.code.'+key),
        }), id);
        const courier = await open('estafeta','/estafeta?app=android',undefined,{hasTouch:true,isMobile:true});
        const task = courier.page;
        task.setDefaultTimeout(12000);
        await task.addInitScript(() => {
          window.gpsRequests = 0;
          const denied = (_, reject) => { window.gpsRequests++; reject({code:1}); return 42; };
          Object.defineProperty(navigator, 'geolocation', {value:{watchPosition:denied,getCurrentPosition:denied,clearWatch:()=>{}}});
        });
        await task.goto(SCREEN_ORIGIN+'/estafeta/tarefa/'+id+'?app=android');
        await task.getByText(/Zona aproximada: Ivagalane/).waitFor();
        ok(!(await task.locator('body').innerText()).includes('Casa azul'), 'o estafeta só vê o bairro de destino antes de aceitar');
        await task.getByRole('button',{name:'Aceitar pedido'}).tap();
        await task.getByText('Inspecção na recolha').waitFor();
        await task.waitForLoadState('networkidle');
        ok(await task.evaluate(()=>window.gpsRequests)===0, 'aceita pedido real de teste sem pedir GPS');
        ok((await task.locator('body').innerText()).includes('Ivagalane: Casa azul, junto à escola'), 'estafeta recebe a referência depois de aceitar');
        await choosePhoto(task,'Galeria',{name:'recolha.png',mimeType:'image/png',buffer:ctx.PNG});
        await task.getByLabel(/Código de recolha/).fill(codes.pickup);
        await task.getByRole('button',{name:'Encomenda recolhida'}).tap();
        await task.getByRole('button',{name:'Iniciar transporte'}).tap();
        await task.getByText('Finalizar entrega').waitFor();
        ok(await task.evaluate(()=>window.gpsRequests)===0, 'recolhe com fotografia da galeria e inicia transporte sem activar GPS');
        await task.getByRole('button',{name:/Partilhar localização/}).tap();
        await task.getByText(/Pode continuar a entrega sem GPS/).waitFor();
        await task.getByLabel(/Código de entrega/).fill(codes.delivery);
        await task.getByRole('button',{name:'Confirmar entrega'}).tap();
        await task.getByText(/Entrega concluída. Obrigado/).waitFor();
        ok(await task.evaluate(()=>window.gpsRequests)===1 && !courier.errors.length,'entrega concluída após recusar partilha opcional sem voltar a pedir GPS');
        await courier.context.close();
      } else {
        await page.getByText(/^Encomenda LG-/).waitFor({ timeout: 15000 });
        await page.locator('.price').first().waitFor({ timeout: 15000 });
        ok(page.url().includes('/cliente/pagar/'), 'pedido avulso abre pagamento com o código e o valor da encomenda');
      }
      ok((await page.locator('body').innerText()).trim().length > 40 && errors.length === 0, 'página seguinte não fica em branco');
      await context.close();
    }

    console.log('Ecrãs do Estafeta');
    await screen('estafeta', '/estafeta', 'Online', 'Início do estafeta');
    await screen('estafeta', '/estafeta/historico', 'Histórico', 'Histórico');
    await screen('estafeta', '/estafeta/ganhos', 'Ganhos', 'Ganhos');
    await screen('estafeta', '/estafeta/veiculo', 'Veículo', 'Veículo');
    await screen('estafeta', '/estafeta/perfil', 'Perfil', 'Perfil do estafeta');
    await screen('estafeta', '/estafeta/notificacoes', 'Notificações', 'Notificações do estafeta');
    await screen('estafeta', '/estafeta/apoio', 'Apoio', 'Apoio do estafeta');

    console.log('Ecrãs do Admin');
    await screen('admin', '/admin', ['Operação de hoje', 'Atribuição de entregas', 'Candidaturas pendentes'], 'Painel');
    {
      const { page, context } = await open('admin', '/admin');
      const pending = page.locator('.dispatch-board tr').filter({ has: page.getByRole('button', { name: 'Atribuir', exact: true }) }).first();
      const orderLink = await pending.getByRole('link').getAttribute('href');
      const assign = pending.getByRole('button', { name: 'Atribuir' });
      const dialog = page.getByRole('dialog');
      const confirm = dialog.getByRole('button', { name: 'Confirmar atribuição' });
      const eligibleUrl = '**/v1/admin/orders/*/eligible-couriers';
      await page.route(eligibleUrl, route => route.fulfill({ json: [] }));
      await assign.click();
      await dialog.getByText('Nenhum estafeta elegível para esta entrega.').waitFor();
      ok(await dialog.locator('input, textarea, select').count() === 0 && await confirm.count() === 0, 'sem estafeta elegível só é possível voltar');
      if (process.env.E2E_SHOTS) await page.screenshot({ path: join(process.env.E2E_SHOTS, 'admin-sem-estafetas.png') });
      await dialog.getByRole('button', { name: 'Voltar' }).click();
      await page.unroute(eligibleUrl);
      await assign.click();
      ok(await confirm.isDisabled(), 'atribuição aguarda a escolha de estafeta');
      await page.getByLabel('Estafeta elegível').selectOption({ index: 1 });
      ok(await confirm.isEnabled() && await dialog.locator('textarea').count() === 0, 'basta escolher o estafeta para confirmar');
      if (process.env.E2E_SHOTS) await page.screenshot({ path: join(process.env.E2E_SHOTS, 'admin-atribuir.png') });
      await confirm.click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      ok((await api('GET', orderLink.replace('/encomendas/', '/orders/'), { token: adminToken })).data.status === 'ATRIBUIDO', 'atribuição na fila actualiza a encomenda');
      await page.getByRole('button', { name: 'Mais', exact: true }).click();
      ok(await page.getByRole('link', { name: 'Tarifas de entrega' }).isVisible(), 'as opções financeiras ficam visíveis ao abrir o menu');
      await page.getByRole('link', { name: 'Comissão da LevaGo', exact: true }).click();
      await page.getByRole('heading', { name: 'Simular uma entrega' }).waitFor();
      ok(await page.getByRole('heading', { name: 'Simular uma entrega' }).isVisible(), 'menu móvel abre o simulador de comissão');
      await page.setViewportSize({ width: 1366, height: 768 });
      ok(await page.getByRole('button', { name: 'Financeiro' }).getAttribute('aria-expanded') === 'true', 'grupo da página aberto no computador');
      await page.goto(SCREEN_ORIGIN + '/admin/definicoes?seccao=pagamento-automatico');
      await page.waitForURL('**/admin/paysuite');
      await page.getByLabel(/Token da API/).waitFor();
      ok(await page.getByLabel(/Token da API/).isVisible(), 'ligação antiga abre a nova área PaySuite');
      const pdf = await page.pdf();
      const upload = async (kind, file) => {
        const form = new FormData();
        form.set('kind', kind);
        form.set('file', new Blob([file], { type: 'application/pdf' }), 'documento-teste.pdf');
        if (kind === 'livrete') form.set('vehicle_id', ctx.reviewVehicleId);
        return (await api('POST', '/courier/documents', { token: ctx.bike.token, form })).data.id;
      };
      const carta = await upload('carta_conducao', pdf);
      await api('POST', `/admin/documents/${carta}/review`, { token: adminToken, body: { status: 'approved', reason: 'Documento de teste' } });
      await upload('livrete', pdf);
      await page.setViewportSize({ width: 360, height: 800 });
      await page.goto(SCREEN_ORIGIN + '/admin/estafetas/' + ctx.bike.user.id);
      await page.getByText('3 de 4 aprovados').waitFor();
      const decision = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Aprovar candidatura' }) }).getByRole('button', { name: 'Aprovar', exact: true });
      ok(await decision.isDisabled(), 'candidatura aguarda os documentos do veículo certo');
      await page.getByRole('button', { name: 'Rever Livrete' }).click();
      await page.waitForFunction(() => document.querySelector('.pdf-sheet canvas')?.width > 300 && !document.querySelector('.pdf-sheet p'));
      ok(await page.getByRole('dialog').locator('textarea').count() === 0, 'aprovação sem motivo para documento');
      await page.getByRole('button', { name: 'Aprovar documento' }).click();
      await page.getByText('4 de 4 aprovados').waitFor();
      ok(await page.getByRole('button', {name:'Aprovar e activar estafeta'}).isEnabled(), 'super ADM pode validar o veículo e activar o estafeta em conjunto');
      const motor = page.locator('tr').filter({ hasText: 'TESTE-3' });
      await motor.getByRole('button', { name: 'Aprovar', exact: true }).click();
      ok(await page.getByRole('dialog').locator('textarea').count() === 0, 'confirmação sem motivo para veículo');
      await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
      await page.getByText('Pronta para decisão').waitFor();
      await decision.click();
      ok(await page.getByRole('dialog').locator('textarea').count() === 0, 'confirmação sem motivo para candidatura');
      await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
      await page.getByRole('heading', { name: 'Estafeta', exact: true }).waitFor();
      ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'revisão de candidatura cabe em 360 px');
      await context.close();
    }
    await screen('admin', '/admin/bairros', ['Bairros', 'Adicionar bairro', 'Icídua'], 'Bairros');
    {
      const { page, errors, context } = await open('admin', '/admin/bairros');
      await page.getByRole('button', { name: '+ Adicionar bairro' }).click();
      await page.getByLabel('Nome do bairro').fill('Saguar Teste');
      ok(await page.locator('form input, form textarea, form select').count() === 1 && await page.getByText(/mapa|latitude|altitude|longitude/i).count() === 0, 'Bairros: adicionar só pede o nome');
      await page.getByRole('button', { name: 'Guardar e adicionar outro' }).click();
      await page.getByText('«Saguar Teste» guardado.').waitFor({ timeout: 10000 });
      ok((await page.getByLabel('Nome do bairro').inputValue()) === '', 'Bairros: depois de guardar, o formulário fica pronto para o próximo bairro');
      if (process.env.E2E_SHOTS) await page.screenshot({ path: join(process.env.E2E_SHOTS, 'admin-bairros.png'), fullPage: true });
      const bairros = await (await fetch(`${apiOrigin}/v1/bairros`, { headers: { authorization: `Bearer ${tokens.cliente}` } })).json().catch(() => null);
      ok(JSON.stringify(bairros ?? '').includes('Saguar Teste'), 'Bairros: o bairro novo aparece logo ao cliente');
      await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
      await page.getByLabel('Procurar bairro').fill('Saguar Teste');
      await page.getByRole('button', { name: 'Editar', exact: true }).click();
      await page.getByLabel('Nome do bairro').fill('Saguar Teste Editado');
      await page.getByRole('button', { name: 'Guardar', exact: true }).click();
      await page.getByText('«Saguar Teste Editado» guardado.').waitFor();
      await page.getByRole('button', { name: '+ Adicionar bairro' }).click();
      await page.getByLabel('Nome do bairro').fill('ságuar    teste editado');
      await page.getByRole('button', { name: 'Editar bairro existente' }).waitFor();
      ok(await page.getByRole('button', { name: 'Guardar', exact: true }).isDisabled(), 'o painel identifica um bairro repetido antes de guardar');
      await page.getByRole('button', { name: 'Editar bairro existente' }).click();
      await page.getByLabel('Activo', { exact: true }).uncheck();
      await page.getByRole('button', { name: 'Guardar', exact: true }).click();
      await page.getByText('«Saguar Teste Editado» guardado.').waitFor();
      await page.getByRole('button', { name: '+ Adicionar bairro' }).click();
      await page.getByLabel('Nome do bairro').fill('Saguar Teste Editado');
      await page.getByRole('button', { name: 'Abrir para reactivar' }).click();
      await page.getByLabel('Activo', { exact: true }).check();
      await page.getByRole('button', { name: 'Guardar', exact: true }).click();
      await page.getByText('«Saguar Teste Editado» guardado.').waitFor();
      const live = await api('GET', '/bairros', { token: tokens.cliente });
      ok(live.data.filter(b => b.name === 'Saguar Teste Editado').length === 1, 'reactivar repõe o mesmo bairro na lista sem duplicar');
      ok(errors.length === 0, 'Bairros: edição sem motivo e sem coordenadas');
      await context.close();
    }
    await screen('admin', '/admin/encomendas', 'Encomendas', 'Encomendas');
    await screen('admin', `/admin/encomendas/${orderId}`, 'Entregue', 'Detalhe da encomenda');
    await screen('admin', '/admin/clientes', 'Carla', 'Clientes');
    await screen('admin', `/admin/clientes/${cli.user.id}`, 'Carla', 'Ficha do cliente');
    await screen('admin', '/admin/estafetas', 'Estafeta', 'Estafetas');
    await screen('admin', `/admin/estafetas/${winner.user.id}`, winner.user.name.split(' ')[0], 'Ficha do estafeta');
    await screen('admin', '/admin/subscricoes', 'Planos', 'Subscrições');
    await screen('admin', '/admin/pagamentos', 'Pagamentos', 'Pagamentos');
    await screen('admin', '/admin/tarifas', 'Tarifas', 'Tarifas');
    {
      const { page, context } = await open('admin', '/admin/tarifas');
      await page.getByRole('main').getByRole('link', { name: 'Comissão da LevaGo' }).click();
      const field = page.getByLabel('Percentagem da LevaGo (%)', { exact: true });
      await field.fill('18,75');
      ok(await page.getByText('81,25 MT', { exact: true }).isVisible(), 'pré-visualização da repartição em meticais');
      const receipt = page.getByLabel('Taxa de recebimento (%)', { exact: true });
      await receipt.fill('5,25');
      await page.getByRole('button', { name: 'Guardar comissão' }).click();
      ok(await page.getByRole('dialog').locator('textarea').count() === 0, 'confirmação sem motivo para comissão');
      await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
      await page.getByRole('heading', { name: /Comissão em vigor.*18,75%/ }).waitFor();
      ok(await receipt.inputValue() === '5,25', 'guardar a comissão preserva a simulação da taxa PaySuite');
      await page.reload();
      ok(await field.inputValue() === '18,75', 'percentagem guardada continua visível ao reabrir');
      await page.getByLabel('Vínculo do estafeta').selectOption('interno');
      ok(await page.getByText('94,00 MT',{exact:true}).isVisible(),'interno com 6% da PaySuite deixa 94 MT numa viagem de 100 MT');
      await page.getByLabel('Taxa de recebimento (%)',{exact:true}).fill('5');
      ok(await page.getByText('95,00 MT',{exact:true}).isVisible(),'simulação da taxa de recebimento sem a guardar');
      if (process.env.E2E_SHOTS) await page.screenshot({path:join(process.env.E2E_SHOTS,'taxas-adm.png'),fullPage:true});
      await field.fill('100,01');
      ok(await page.getByRole('button', { name: 'Guardar comissão' }).isDisabled(), 'painel bloqueia percentagens acima de 100%');
      await context.close();
    }
    {
      const { page, context } = await open('admin', '/admin/pagamentos');
      await page.getByRole('link', {name:'Configurar PaySuite'}).click();
      const token = page.getByLabel(/Token da API/);
      const webhook = page.getByLabel(/Segredo do webhook/);
      ok(await token.getAttribute('type') === 'password' && await webhook.getAttribute('type') === 'password', 'os dois campos PaySuite estão mascarados');
      ok(await token.inputValue() === '' && await webhook.inputValue() === '', 'o painel reabre sem revelar credenciais');
      await token.fill('token-teste-do-formulario');
      await page.getByRole('button', {name:'Guardar PaySuite'}).click();
      await page.getByText('Configuração da PaySuite guardada.').waitFor();
      await page.reload();
      ok(await token.inputValue() === '' && await page.getByText(/está gravado\. Preencha apenas/).count() === 2, 'guarda no painel, conserva o outro campo e reabre ambos como gravados');
      await context.close();
    }
    await screen('admin', '/admin/zonas', ['Zonas e cobertura', 'Bairros'], 'Zonas e cobertura');
    await screen('admin', '/admin/seguranca', 'Segurança', 'Centro de segurança');
    await screen('admin', '/admin/suporte', 'Apoio', 'Apoio (tickets)');
    await screen('admin', `/admin/suporte/${ticketId}`, 'Dúvida sobre pagamento', 'Detalhe do ticket');
    await screen('admin', '/admin/relatorios', 'Relatórios', 'Relatórios');
    await screen('admin', '/admin/definicoes', 'Configurações do sistema', 'Definições');
    void api;
  } finally {
    await browser.close();
    server.close();
  }
}
