// Reprodução da ficha com dois BI aprovados e uma bicicleta rejeitada.
export async function testCourierRegistration({api, adminToken, admin2Token, cli, login, ok, PNG}) {
  const account = {
    account:'new', phone:'845632190', name:'Estafeta de teste', password:'segredo123',
    legal_version:'2026-12-07', consent_terms:true, consent_privacy:true,
    link_type:'independente', vehicle_kind:'bicicleta', ownership:'particular', capacity_kg:8, consent:true,
  };
  const submit = (body, token=admin2Token) => api('POST','/admin/couriers',{token,body});
  ok((await submit(account, cli.token)).status===403, 'cliente não regista estafetas pelo painel');
  ok((await submit({...account, consent:false})).status===400, 'registo assistido requer consentimento');
  ok((await submit({...account, vehicle_kind:'motorizada'})).status===400, 'dados de veículo inválidos não criam conta');
  const created = await submit(account);
  ok(created.status===201 && created.data.status==='pending' && !created.data.token, 'ADM regista conta e candidatura sem receber sessão do estafeta');
  const { user_id, application_id, vehicle_id } = created.data;
  const token = await login(account.phone, 'estafeta');
  const state = async () => (await api('GET','/courier/me',{token})).data;
  ok(!!token && (await state()).application.id===application_id, 'estafeta entra com a própria palavra-passe');
  ok((await submit({...account, password:'alterada123'})).status===409, 'um segundo registo não pode substituir a conta');
  const existing = {account:'existing', phone:cli.user.phone, link_type:'proprio', vehicle_kind:'bicicleta', ownership:'empresa',capacity_kg:7,consent:true};
  const repeated = await Promise.all([submit(existing),submit(existing)]);
  ok(repeated.filter(r=>r.status===201 && r.data.user_id===cli.user.id).length===1 && repeated.some(r=>r.status===409), 'registo concorrente de conta existente cria uma só candidatura');
  const detail = async () => (await api('GET','/admin/couriers/'+user_id,{token:adminToken})).data;
  const attach = async (kind, auth=admin2Token) => {
    const form = new FormData();
    form.set('kind',kind);
    form.set('file',new Blob([PNG],{type:'image/png'}),'teste.png');
    return api('POST',`/admin/couriers/${user_id}/documents`,{token:auth,form});
  };
  const review = (id,status='approved',auth=adminToken)=>api('POST',`/admin/documents/${id}/review`,{token:auth,body:{status}});
  const approve = (auth=adminToken,vehicle_status='rejected',approve_document_id)=>api('POST',`/admin/applications/${application_id}/review`,{
    token:auth,body:{decision:'approved', approve_vehicle_id:vehicle_id, vehicle_status, approve_document_id},
  });
  ok((await attach('bi',cli.token)).status===403, 'ficheiros de outro estafeta são reservados ao painel');
  for(const kind of ['bi','bi','outro']) {
    const result=await attach(kind);
    ok(result.status===201 && (await review(result.data.id)).data.status==='approved', 'anexar e validar documento no painel ('+kind+')');
  }
  const snapshot = await detail();
  ok(snapshot.documents.every(d=>d.status==='approved') && snapshot.vehicles[0].missing_docs.join(',')==='foto','dois BI aprovados não substituem a fotografia');
  await api('POST',`/admin/vehicles/${vehicle_id}/review`,{token:admin2Token,body:{status:'rejected'}});
  ok((await approve()).status===409, 'documentação incompleta impede a aprovação conjunta');
  const before = await state();
  ok(before.profile.status==='pending' && !before.is_courier && before.application.status==='pending' && before.vehicles[0].status==='rejected','falha preserva veículo, conta, perfil e candidatura');
  const photo = (await attach('foto')).data;
  const otherUser = repeated.find(r => r.status === 201).data;
  const foreignForm = new FormData();
  foreignForm.set('kind','foto');
  foreignForm.set('file',new Blob([PNG],{type:'image/png'}),'teste.png');
  const foreign = await api('POST',`/admin/couriers/${otherUser.user_id}/documents`,{token:admin2Token,form:foreignForm});
  ok((await approve(adminToken,'rejected',foreign.data.id)).status===409,'aprovação conjunta recusa a fotografia de outra pessoa');
  ok((await approve(admin2Token,'rejected',photo.id)).status===403,'ADM normal não confirma todas as etapas em conjunto');
  ok((await review(photo.id,'rejected')).data.status==='rejected' && (await detail()).vehicles[0].missing_docs.includes('foto'), 'rejeição fica gravada sem pedir motivo');
  await review(photo.id);
  ok((await detail()).vehicles[0].missing_docs.length===0, 'nova decisão fica gravada ao reabrir a ficha');
  ok((await approve(admin2Token)).status===403, 'apenas o super ADM pode aprovar veículo e candidatura numa só decisão');
  ok((await approve(adminToken,'pending')).status===409,'recusa anterior exige confirmação explícita do estado correcto');
  const results = await Promise.all([approve(),approve()]);
  ok(results.filter(r=>r.status===200 && r.data.active).length===1 && results.some(r=>r.status===409), 'aprovação simultânea activa o estafeta uma única vez');
  const after=await state();
  ok(after.is_courier && after.profile.status==='active' && after.application.status==='approved' && after.vehicle.id===vehicle_id, 'a mesma sessão já reconhece o estafeta e o veículo aprovados');
  ok((await api('POST','/courier/availability',{token,body:{online:true}})).status===200, 'o estafeta aprovado pelo super ADM pode ficar online');
  await api('POST','/courier/availability',{token,body:{online:false}});
}
