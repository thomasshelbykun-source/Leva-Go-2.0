// Reprodução da ficha com dois BI aprovados e uma bicicleta rejeitada.
export async function testCourierRegistration({api, adminToken, admin2Token, cli, login, ok, PNG}) {
  const account = {
    account:'new', phone:'845632190', name:'Estafeta de teste', password:'segredo123',
    legal_version:'2026-12-07', consent_terms:true, consent_privacy:true,
    link_type:'independente', vehicle_kind:'bicicleta', ownership:'empresa', capacity_kg:10, consent:true,
  };
  const submit = (body, token=admin2Token) => api('POST','/admin/couriers',{token,body});
  ok((await submit(account, cli.token)).status===403, 'cliente não regista estafetas pelo painel');
  ok((await submit({...account, consent:false})).status===400, 'registo assistido requer consentimento');
  ok((await submit({...account, vehicle_kind:'motorizada'})).status===400, 'dados de veículo inválidos não criam conta');
  const internal = {...account,link_type:'interno'};
  ok((await submit(internal)).status===403 && (await api('POST','/courier/apply',{token:cli.token,body:internal})).status===403,
    'o vínculo interno está reservado ao super administrador');
  const internalAccount=await submit({...internal,phone:'846543298'},adminToken);
  ok(internalAccount.status===201 && (await api('GET','/admin/couriers/'+internalAccount.data.user_id,{token:adminToken})).data.profile.link_type==='interno',
    'o super administrador pode registar um interno ainda sujeito a aprovação');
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
  const approve = (auth=adminToken,vehicle_status='rejected',approve_document_id,vehicle_updated_at)=>api('POST',`/admin/applications/${application_id}/review`,{
    token:auth,body:{decision:'approved', approve_vehicle_id:vehicle_id, vehicle_status, approve_document_id, vehicle_updated_at},
  });
  ok((await attach('bi',cli.token)).status===403, 'ficheiros de outro estafeta são reservados ao painel');
  for(const kind of ['bi','bi','outro']) {
    const result=await attach(kind);
    ok(result.status===201 && (await review(result.data.id)).data.status==='approved', 'anexar e validar documento no painel ('+kind+')');
  }
  const snapshot = await detail();
  ok(snapshot.documents.every(d=>d.status==='approved') && snapshot.vehicles[0].missing_docs.join(',')==='foto','dois BI aprovados não substituem a fotografia');
  const reviewVehicle = (status, extra = {}) => api('POST',`/admin/vehicles/${vehicle_id}/review`,{token:admin2Token,body:{status,...extra}});
  const resend = (capacity_kg, extra = {}, auth = token) => api('PATCH',`/courier/vehicles/${vehicle_id}`,{token:auth,body:{capacity_kg,...extra}});
  await reviewVehicle('rejected',{reason:'Verificar a capacidade'});
  const rejected = (await state()).vehicles[0];
  ok((await resend(9,{},cli.token)).status===403, 'um candidato não pode modificar a bicicleta de outro candidato');
  ok((await resend(16)).status===400, 'capacidade inválida não reabre a revisão');
  const retry = await resend(10,{updated_at:rejected.updated_at});
  ok(retry.status===200 && retry.data.status==='pending', 'candidato reenvia bicicleta rejeitada com os mesmos 10 kg (HTTP '+retry.status+')');
  const previous = (await state()).vehicles[0];
  const edited = await resend(8.5,{updated_at:previous.updated_at});
  const revised = await detail();
  ok(edited.status===200 && revised.vehicles[0].status==='pending' && revised.vehicles[0].capacity_kg===8.5 && !revised.vehicles[0].review_note, 'ADM recebe a capacidade corrigida e o veículo volta à revisão');
  const fleet = (await api('GET','/admin/couriers',{token:admin2Token})).data.couriers;
  ok(fleet.find(c=>c.user_id===user_id)?.vehicle_pending,'a frota indica o veículo por rever');
  ok((await resend(10,{updated_at:previous.updated_at})).status===409, 'o formulário antigo não substitui os dados enviados');
  ok((await reviewVehicle('rejected',{updated_at:previous.updated_at})).status===409, 'ADM não decide sobre uma ficha desactualizada');
  ok(!(await state()).is_courier && (await api('POST','/courier/availability',{token,body:{online:true}})).status===403, 'reenviar não activa o estafeta');
  await reviewVehicle('rejected');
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
  ok((await approve(adminToken,'rejected',undefined,rejected.updated_at)).status===409,'aprovação conjunta recusa dados anteriores ao reenvio');
  const results = await Promise.all([approve(),approve()]);
  ok(results.filter(r=>r.status===200 && r.data.active).length===1 && results.some(r=>r.status===409), 'aprovação simultânea activa o estafeta uma única vez');
  const after=await state();
  ok(after.is_courier && after.profile.status==='active' && after.application.status==='approved' && after.vehicle.id===vehicle_id, 'a mesma sessão já reconhece o estafeta e o veículo aprovados');
  ok((await resend(11,{updated_at:before.vehicles[0].updated_at})).status===409, 'reenvio atrasado não desfaz a decisão do super ADM');
  ok((await api('POST','/courier/availability',{token,body:{online:true}})).status===200, 'o estafeta aprovado pelo super ADM pode ficar online');
  await api('POST','/courier/availability',{token,body:{online:false}});
}
