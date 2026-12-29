// Apenas o servidor Node iniciado pelo teste importa este ficheiro.
const api = 'https://paysuite.invalid/api/v1/payments';
const payments = new Map();
const transfers = new Map();
const root = 'https://paysuite.invalid/api/v1/';

const orderReads = new Map();
const openingAttempts = new Map();
let failNextList = false;
const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).startsWith('https://paysuite.tech/')) throw new Error('Acesso Live proibido nos testes');
  if (String(url)==='https://fcm.googleapis.com/fcm/send/levago-mock') {
    const h = new Headers(init.headers);
    return new Response(null,{status: h.get('content-encoding')==='aes128gcm' &&
      h.get('authorization')?.startsWith('vapid ') && init.body.length>100 ? 201 : 400});
  }
  if (String(url).startsWith(root+'payouts') || String(url).startsWith(root+'refunds')) {
    if (init.headers.Authorization!=='Bearer token-do-painel-de-teste') return new Response(null,{status:401});
    if (init.method==='POST') {
      const b=JSON.parse(init.body);
      if (!/^LGW[a-f0-9]{27}$/.test(b.reference) || !/^8[2-7]\d{7}$/.test(b.beneficiary.phone)
        || b.currency!=='MZN' || !b.beneficiary.holder || !b.webhook_url.endsWith('/payments/webhook/paysuite') || b.amount===5)
        return new Response(null,{status:422});
      const id=crypto.randomUUID();
      const item={...b,id,status:'completed'};
      transfers.set(id,item);
      if (b.amount===6) throw new TypeError('Resposta perdida');
      return Response.json({status:'success',data:{...item,status:'pending'}},{status:201});
    }
    if (String(url).includes('?')) return Response.json({status:'success',data:String(url).includes('/refunds')?[]:[...transfers.values()]});
    if (String(url)===root+'refunds/RF001') {
      const original=[...payments.values()].find(item=>item.amount==='100.00');
      return Response.json({status:'success',data:{id:'RF001',payment_id:original.id,amount:2,status:'completed',reference:'RFA1'}});
    }
    const item=transfers.get(String(url).split('/').pop());
    if (item?.amount===7) return Response.json({status:'success',data:{...item,beneficiary:{...item.beneficiary,phone:'841112222'}}});
    return item?Response.json({status:'success',data:item}):new Response(null,{status:404});
  }
  if (url !== api && !String(url).startsWith(api + '/') && !String(url).startsWith(api + '?')) return fetchOriginal(url, init);
  if (init?.headers?.Authorization !== 'Bearer token-do-painel-de-teste') return new Response(null, {status:401});
  if (String(url).startsWith(api + '?') && init.method === 'GET') {
    if (failNextList) {
      failNextList = false;
      return new Response(null,{status:503});
    }
    const page = Number(new URL(url).searchParams.get('page'));
    const data = page === 1 ? [{id:'UQ1',reference:'OutraAplicacao',amount:1900,status:'completed'}] : [...payments.values()];
    return Response.json({status:'success',data,meta:{current_page:page,last_page:2}});
  }
  if (url === api && init.method === 'POST') {
    const b = JSON.parse(init.body);
    if (/^LGD[a-f0-9]{27}$/.test(b.reference)) {
      const id=crypto.randomUUID();
      const item={...b,id,status:'completed',checkout_url:'https://paysuite.tech/checkout/'+id};
      payments.set(id,item);
      return Response.json({status:'success',data:{...item,status:'pending'}},{status:201});
    }
    if (!/^LG[a-f0-9]{32}$/.test(b.reference) || !/^\d+\.\d{2}$/.test(b.amount) ||
        b.webhook_url !== 'https://levago.pages.dev/v1/payments/webhook/paysuite' ||
        !b.return_url.startsWith('https://levago.pages.dev/cliente/pagar')) return new Response(null,{status:422});
    const attempt = (openingAttempts.get(b.reference) ?? 0) + 1;
    openingAttempts.set(b.reference, attempt);
    if ([...payments.values()].some(p => p.reference === b.reference)) return new Response(null,{status:422});
    if (b.amount === '311.02' && attempt === 1) {
      failNextList = true;
      throw new TypeError('Falha simulada antes da abertura');
    }
    const id = crypto.randomUUID();
    const payment = { id, reference:b.reference, amount:b.amount, currency:'MZN',
      status:'completed', checkout_url:'https://checkout.example.test/' + id };
    if (b.description === 'Entrega LevaGo') orderReads.set(id, 0);
    if (b.amount === '311.01' || b.amount === '311.02') payment.status = 'pending';
    payments.set(id,payment);
    if (b.amount === '311.01' && attempt === 1) throw new TypeError('Resposta perdida depois da abertura');
    return Response.json({status:'success',data:payment},{status:201});
  }
  const payment = payments.get(String(url).split('/').pop());
  if (payment?.amount==='9.15') return Response.json({status:'success',data:{...payment,amount:9}});
  if (payment && orderReads.has(payment.id)) {
    const reads = orderReads.get(payment.id);
    orderReads.set(payment.id, reads + 1);
    if (reads === 0) return new Response(null, {status:503});
    if (reads === 1) return Response.json({status:'success',data:{...payment, status:'pending'}});
  }
  return payment ? Response.json({status:'success',data:payment}) : new Response(null,{status:404});
};
