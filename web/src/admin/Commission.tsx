import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../shared/session';
import type { PublicConfig } from '../shared/config';
import { mt } from '../shared/format';
import { Icon } from '../shared/brand';
import { Badge, Button, Card, Confirm, Field, Loaded, Page, useLoad } from '../shared/ui';

type CommissionSetting = { platform_bps: number; version: number };

const percent = (bps: number) => (bps / 100).toLocaleString('pt-MZ', { maximumFractionDigits: 2 });

export function Commission() {
  const { api } = useSession();
  const q = useLoad(() => api.get<CommissionSetting>('/admin/commission'), []);
  const status = useLoad(() => api.get<PublicConfig>('/config'), []);
  return (
    <Page title="Comissão da LevaGo" wide className="commission-page">
      <p className="muted">Entregas de estafetas independentes</p>
      <Loaded q={q}>
        {(current) => <CommissionForm key={current.version} current={current} onSaved={q.setData} />}
      </Loaded>
      <section className="admin-review-links"><h2>Configuração financeira</h2>
        <Link to="/admin/tarifas"><Icon name="tag" /><span>Tarifas de entrega</span>
          {status.data && <Badge tone={status.data.pricing_published ? 'ok' : 'muted'}>{status.data.pricing_published ? 'Publicadas' : 'Por publicar'}</Badge>}<Icon name="chevronRight" size={16} /></Link>
        <Link to="/admin/paysuite"><Icon name="card" /><span>PaySuite</span>
          {status.data && <Badge tone={status.data.payment_methods.paysuite ? 'ok' : 'muted'}>{status.data.payment_methods.paysuite ? 'Ligada' : 'Desligada'}</Badge>}<Icon name="chevronRight" size={16} /></Link>
      </section>
    </Page>
  );
}

function CommissionForm({ current, onSaved }: { current: CommissionSetting; onSaved: (value: CommissionSetting) => void }) {
  const { api } = useSession();
  const [input, setInput] = useState(percent(current.platform_bps));
  const [confirm, setConfirm] = useState(false);
  const validNumber = /^\d{1,3}([,.]\d{1,2})?$/.test(input.trim());
  const bps = Math.round(Number(input.trim().replace(',', '.')) * 100);
  const valid = validNumber && bps >= 0 && bps <= 10000;
  const [amount, setAmount] = useState('100');
  const amountValid = /^\d{1,8}([,.]\d{1,2})?$/.test(amount.trim());
  const cents = Math.round(Number(amount.replace(',', '.')) * 100);
  const courier = Math.round(cents * (10000 - bps) / 10000);
  return (
    <div className="commission-grid"><Card className="stack">
      <h3>Comissão em vigor · {percent(current.platform_bps)}%</h3>
      <p>A LevaGo retém esta parte do preço da entrega. O estafeta independente recebe o restante. Os estafetas próprios seguem o valor por contrato.</p>
      <Field label="Percentagem da LevaGo (%)" error={valid ? null : 'Indique de 0 a 100, com até duas casas decimais.'}>
        <input inputMode="decimal" value={input} onChange={e => setInput(e.target.value)} />
      </Field>
      <Button disabled={!valid || bps === current.platform_bps} onClick={() => setConfirm(true)}>Guardar comissão</Button>
      {confirm && <Confirm title="Alterar a comissão da LevaGo?" text={`A comissão passa a ${percent(bps)}% nas novas encomendas.`}
        reasonLabel="Motivo da alteração" onClose={() => setConfirm(false)}
        onConfirm={async reason => {
          const saved = await api.put<CommissionSetting>('/admin/commission', { platform_bps: bps, version: current.version, reason });
          onSaved(saved);
          return true;
        }} />}
    </Card>
    <Card className="commission-simulator">
      <h2>Simular uma entrega</h2>
      <Field label="Valor da entrega (MT)" error={amountValid ? null : 'Indique um valor em MT com até duas casas decimais.'}>
        <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
      </Field>
      {valid && amountValid && <div className="commission-result" aria-live="polite">
        <div className="commission-bar" aria-hidden="true"><span style={{ width: `${bps / 100}%` }} /></div>
        <div><span>LevaGo · {percent(bps)}%</span><strong>{mt(cents - courier)}</strong></div>
        <div><span>Estafeta · {percent(10000 - bps)}%</span><strong>{mt(courier)}</strong></div>
      </div>}
    </Card></div>
  );
}
