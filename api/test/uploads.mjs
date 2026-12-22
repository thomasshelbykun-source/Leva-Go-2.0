import { join } from 'node:path';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

// Tocar no controlo e verificar qual selector o navegador abriu antes de escolher.
export async function choosePhoto(page, label, files) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByLabel(label, {exact:true}).tap(),
  ]);
  const capture = await chooser.element().getAttribute('capture');
  if (capture !== (label === 'Tirar fotografia' ? 'environment' : null)) throw new Error('Selector errado para ' + label);
  await chooser.setFiles(files);
}

// O ficheiro grande é gerado no Chromium. Estes testes não lêem fotos de utilizadores.
async function pickLargeImage(input) {
  return input.evaluate(async element => {
    const canvas = document.createElement('canvas');
    canvas.width = 1500;
    canvas.height = 1250;
    const ctx = canvas.getContext('2d');
    const pixels = ctx.createImageData(canvas.width, canvas.height);
    for (let n = 0; n < pixels.data.length; n += 65536) crypto.getRandomValues(pixels.data.subarray(n, n + 65536));
    ctx.putImageData(pixels, 0, 0);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([png], 'documento-grande.png', {type:'image/png'}));
    element.files = transfer.files;
    element.dispatchEvent(new Event('change', {bubbles:true}));
    return png.size;
  });
}

export async function testUploads({api, open, winner, cli, adminToken, incidentId, PNG, ok}) {
  console.log('Envio de imagens e documentos no telemóvel');
  const gallery = 'input[aria-label="Galeria"]';
  const docPicker = 'input[aria-label="Ficheiros ou PDF"]';
  const image = {name:'prova.png', mimeType:'image/png', buffer:PNG};
  const width = async page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  for (const app of ['estafeta','cliente']) {
    const legacy = app === 'estafeta';
    const {page,context,errors} = await open(app,'/'+app+'/perfil?app=android',undefined,{
      hasTouch:true, isMobile:true,
      userAgent:'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/132 Mobile Safari/537.36 LevaGoApp/2.0' + (legacy ? '' : ' NativePhotoPicker'),
    });
    page.setDefaultTimeout(15000);
    await page.setViewportSize({width:360,height:800});
    const card = page.locator('.profile-photo');
    const picker = card.locator(gallery);
    ok(await picker.getAttribute('accept') === (legacy ? null : 'image/*'), 'selector da galeria compatível com Android ' + (legacy ? 'anterior' : 'actual'));
    await choosePhoto(page, 'Tirar fotografia', image);
    await card.getByRole('button',{name:'Cancelar'}).click();
    await choosePhoto(page, 'Ficheiros', {...image,mimeType:'application/octet-stream'});
    await card.getByRole('button',{name:'Cancelar'}).click();
    const dir = await mkdtemp(join(tmpdir(), 'levago-fotos-'));
    try {
      const path = join(dir, 'A minha fotografia.png');
      await writeFile(path, PNG);
      for (let attempt=0; attempt<2; attempt++) {
        await choosePhoto(page,'Galeria',path);
        await card.getByRole('button',{name:'Guardar fotografia'}).waitFor();
        if (!attempt) await card.getByRole('button',{name:'Cancelar'}).click();
      }
    } finally {
      await rm(dir,{recursive:true,force:true});
    }
    await card.getByRole('button',{name:'Guardar fotografia'}).click();
    await card.getByText('Fotografia guardada.').waitFor();
    await page.reload();
    await card.getByRole('img',{name:'Fotografia de perfil'}).waitFor();
    ok(await card.locator('img').evaluate(img=>img.decode().then(()=>img.naturalWidth>0)) && await width(page), 'perfil de '+app+' conserva a fotografia após recarregar e cabe em 360 px');
    await card.getByRole('button',{name:'Remover fotografia'}).click();
    await page.getByRole('dialog').getByRole('button',{name:'Remover',exact:true}).click();
    await card.getByText('Fotografia removida.').waitFor();
    if (app==='estafeta') {
      await page.getByRole('link',{name:'Candidatura e documentos'}).click();
      await page.getByLabel('Tipo de documento').selectOption('outro');
      const send = page.getByRole('button',{name:'Enviar Outro'});
      await page.locator(docPicker).setInputFiles({name:'vazio.pdf',mimeType:'application/pdf',buffer:Buffer.alloc(0)});
      await page.getByText(/ficheiro está vazio/).waitFor();
      await page.locator(docPicker).setInputFiles({name:'grande.pdf',mimeType:'application/pdf',buffer:Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(4194304)])});
      await page.getByText(/O PDF tem mais de 4 MB/).waitFor();
      ok(await send.isDisabled() && await page.locator(gallery).isEnabled(),'PDF acima do limite tem aviso e permite seleccionar outro ficheiro');
      const originalSize = await pickLargeImage(page.locator(gallery));
      const response = page.waitForResponse(r=>r.url().endsWith('/v1/courier/documents') && r.request().method()==='POST');
      await send.click();
      const sent = await (await response).json();
      await page.getByText(/Envio concluído. Outro/).waitFor();
      const docs = (await api('GET','/admin/couriers/'+winner.user.id,{token:adminToken})).data.documents;
      ok(originalSize > 4194304 && docs.some(d=>d.id===sent.id && d.content_type==='image/jpeg' && d.status==='pending'), 'fotografia de mais de 4 MB reduzida no estafeta e recebida pelo ADM');
      ok(await width(page),'documentos cabem em 360 px');
      if (process.env.E2E_SHOTS) await page.screenshot({path:join(process.env.E2E_SHOTS,'upload-estafeta.png'),fullPage:true});
    }
    ok(!errors.length, 'sem erros de ecrã ao enviar ficheiros em '+app);
    await context.close();
  }
  const {page,context,errors} = await open('cliente','/cliente/ocorrencias/'+incidentId);
  page.setDefaultTimeout(15000);
  await page.setViewportSize({width:360,height:800});
  const pdf = {name:'recibo.pdf',mimeType:'application/pdf',buffer:await page.pdf()};
  let uploads = 0, replies = 0;
  await context.route('**/v1/evidence/upload', async route => {
    if (route.request().method()==='POST' && ++uploads===2) return route.abort();
    return route.continue();
  });
  page.on('request', r => { if (r.url().endsWith('/reply') && r.method()==='POST') replies++; });
  const detail = async () => (await api('GET','/incidents/'+incidentId,{token:cli.token})).data;
  const before = (await detail()).photos.length;
  await page.getByLabel('Responder ou acrescentar informação').fill('Envio o comprovativo e uma fotografia.');
  await page.locator(gallery).setInputFiles([image,{...image,name:'retirar.png'}]);
  await page.getByRole('button',{name:'Remover retirar.png'}).waitFor();
  await page.locator(docPicker).setInputFiles(pdf);
  await page.getByRole('button',{name:'Remover retirar.png'}).click();
  if (process.env.E2E_SHOTS) await page.screenshot({path:join(process.env.E2E_SHOTS,'upload-cliente.png'),fullPage:true});
  const send = page.getByRole('button',{name:'Enviar resposta'});
  await send.click();
  await page.getByRole('alert').getByText(/recibo.pdf/).waitFor();
  ok(replies===0 && (await detail()).photos.length===before,'uma falha no segundo anexo não envia a resposta incompleta');
  await send.click();
  await page.locator('.note').getByText('Envio o comprovativo e uma fotografia.',{exact:true}).waitFor();
  ok(uploads===3 && replies===1 && (await detail()).photos.length===before+2,'cliente retoma só o anexo em falta e envia a resposta uma vez');
  ok(await width(page) && !errors.length,'anexos do cliente em 360 px sem erros');
  await context.close();
  const admin = await open('admin','/admin/seguranca/'+incidentId);
  admin.page.setDefaultTimeout(15000);
  await admin.page.getByRole('button',{name:'Ver PDF'}).last().click();
  await admin.page.waitForFunction(()=>document.querySelector('.pdf-sheet canvas')?.width>300);
  ok(!admin.errors.length,'o ADM abre o PDF enviado na ocorrência');
  await admin.context.close();
}
