import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useSession } from '../shared/session';
import { legalVersion } from '../shared/Legal';
import { Button, Card, ErrorBox, Field, Page, Tabs, useAction } from '../shared/ui';

export function RegisterCourier() {
  const { api, me } = useSession();
  const manager = me?.roles.includes('super_admin');
  const [params] = useSearchParams();
  const [link, setLink] = useState(manager && params.get('vinculo') === 'interno' ? 'interno' : 'independente');
  const nav = useNavigate();
  const a = useAction();
  const [account, setAccount] = useState<'new' | 'existing'>('new');
  const [vehicle, setVehicle] = useState('bicicleta');
  return (
    <Page title="Registar estafeta" back="/admin/estafetas" wide>
      <form className="stack courier-register" onSubmit={async e => {
        e.preventDefault();
        if (a.busy) return;
        const fields = new FormData(e.currentTarget);
        const body = {
          ...Object.fromEntries(fields), account, vehicle_kind: vehicle,
          capacity_kg: Number(String(fields.get('capacity_kg')).replace(',', '.')),
          consent: fields.has('consent'),
          ...(account === 'new' && { consent_terms: fields.has('terms'), consent_privacy: fields.has('terms'), legal_version: legalVersion }),
        };
        const result = await a.run(() => api.post<{user_id: string}>('/admin/couriers', body));
        if (result) nav('/admin/estafetas/' + result.user_id + '?registado=1', { replace: true });
      }}>
        <Card className="stack">
          <h2>Conta do estafeta</h2>
          <Tabs value={account} onChange={value => { setAccount(value); a.setError(null); }}
            options={[['new','Nova conta'], ['existing','Conta existente']]} />
          {account === 'new' && <Field label="Nome completo"><input name="name" required minLength={2} maxLength={80} autoComplete="off" /></Field>}
          <Field label="Telemóvel" hint={account === 'existing' ? 'Usa o número da conta actual. A palavra-passe mantém-se.' : 'Número de Moçambique com 9 dígitos.'}>
            <input name="phone" type="tel" autoComplete="off" required placeholder="84 000 0000" />
          </Field>
          {account === 'new' && <>
            <Field label="E-mail (opcional)"><input type="email" name="email" autoComplete="off" maxLength={120} /></Field>
            <Field label="Palavra-passe do estafeta" hint="Pede ao estafeta que introduza pelo menos 8 caracteres, com letras e números.">
              <input type="password" name="password" autoComplete="new-password" minLength={8} maxLength={128} required />
            </Field>
          </>}
        </Card>
        <Card className="stack">
          <h2>Dados da candidatura</h2>
          <Field label="Vínculo" hint={link === 'interno' ? 'As entregas contam para o histórico, sem gerar comissão.' :
            link === 'proprio' ? 'Recebe o valor por entrega definido no contrato.' : 'Recebe a percentagem definida pela LevaGo.'}>
            <select name="link_type" value={link} onChange={e => setLink(e.target.value)}>
            <option value="independente">Independente · por comissão</option>
            <option value="proprio">Próprio · por contrato</option>
            {manager && <option value="interno">Interno · sem comissão</option>}
          </select></Field>
          <Field label="Veículo"><select value={vehicle} onChange={e => setVehicle(e.target.value)}>
            <option value="bicicleta">Bicicleta</option><option value="motorizada">Motorizada</option>
          </select></Field>
          {vehicle === 'motorizada' && <Field label="Matrícula"><input name="plate" required maxLength={20} /></Field>}
          <Field label="Propriedade"><select name="ownership">
            <option value="particular">Particular</option><option value="empresa">Da LevaGo</option>
          </select></Field>
          <Field label="Capacidade de carga (kg)" hint="De 0,5 a 15 kg."><input name="capacity_kg" inputMode="decimal" required /></Field>
          {account === 'new' && <label className="check"><input name="terms" type="checkbox" required />O estafeta aceitou os Termos de Utilização e a Política de Privacidade.</label>}
          <label className="check"><input name="consent" type="checkbox" required />O estafeta autorizou a verificação dos documentos.</label>
          <p className="small">Depois do registo, anexa os documentos e confirma a aprovação na ficha do estafeta.</p>
          <ErrorBox error={a.error} />
          <Button type="submit" busy={a.busy}>Registar e abrir ficha</Button>
        </Card>
      </form>
    </Page>
  );
}
