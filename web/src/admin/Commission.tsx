import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../shared/session';
import type { PublicConfig } from '../shared/config';
import { mt } from '../shared/format';
import { Icon } from '../shared/brand';
import { Badge, Button, Card, Confirm, Field, Loaded, Page, useLoad } from '../shared/ui';

type CommissionSetting = {
  platform_bps: number;
  own_per_delivery_cents: number;
  version: number;
  fee_bps: number;
  fee_version: number;
};
const cents = (value: string) => /^\d{1,8}([,.]\d{1,2})?$/.test(value.trim()) ? Math.round(Number(value.replace(',', '.')) * 100) : NaN;
const inRange = (n: number) => Number.isInteger(n) && n >= 0 && n <= 10000;

const percent = (bps: number) => (bps / 100).toLocaleString('pt-MZ', { maximumFractionDigits: 2, useGrouping: false });

export function Commission() {
  const { api } = useSession();
  const q = useLoad(() => api.get<CommissionSetting>('/admin/commission'), []);
  const status = useLoad(() => api.get<PublicConfig>('/config'), []);
  return (
    <Page title="Comissão da LevaGo" wide className="commission-page">
      <p className="muted">Taxas da plataforma e remuneração por viagem</p>
      <Loaded q={q}>
        {(current) => <CommissionForm current={current} onSaved={q.setData} />}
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
  const { api, me } = useSession();
  const [input, setInput] = useState(percent(current.platform_bps));
  const [contract, setContract] = useState(percent(current.own_per_delivery_cents));
  const [receipt, setReceipt] = useState(percent(current.fee_bps));
  const [confirm, setConfirm] = useState<'receipt' | 'commission' | null>(null);
  const [amount, setAmount] = useState('100');
  const [link, setLink] = useState('independente');
  const bps = cents(input);
  const own = cents(contract);
  const fee = cents(receipt);
  const price = cents(amount);
  const valid = inRange(bps) && own >= 0 && own <= 2147483647;
  const courier = link === 'interno' ? 0 : link === 'proprio' ? own : Math.round(price * (10000 - bps) / 10000);
  const cost = Math.round(price * fee / 10000);
  const net = price - courier - cost;
  const manager = me?.roles.includes('super_admin');
  return (
    <div className="commission-grid">
      <Card className="stack">
        <h3>Comissão em vigor · {percent(current.platform_bps)}%</h3>
        <p>Para cada viagem de um independente, a LevaGo fica com a percentagem indicada antes da taxa PaySuite.</p>
        <Field label="Percentagem da LevaGo (%)" error={inRange(bps) ? null : 'Indique de 0 a 100, com até duas casas decimais.'}>
          <input inputMode="decimal" value={input} onChange={e => setInput(e.target.value)} />
        </Field>
        {inRange(bps) && <strong>Estafeta independente · {percent(10000 - bps)}%</strong>}
        <Field label="Estafeta próprio · valor por entrega (MT)" error={own >= 0 && own <= 2147483647 ? null : 'Verifique o valor por contrato.'}>
          <input inputMode="decimal" value={contract} onChange={e => setContract(e.target.value)} />
        </Field>
        <small>Interno · sem comissão por viagem</small>
        <Button disabled={!valid || (bps === current.platform_bps && own === current.own_per_delivery_cents)}
          onClick={() => setConfirm('commission')}>Guardar comissão</Button>
      </Card>
      <Card className="stack">
        <h3>Taxa PaySuite · {percent(current.fee_bps)}%</h3>
        <p>Estimativa de recebimento sobre pagamentos de encomendas e pacotes. A taxa fica guardada quando se inicia o pagamento.</p>
        <Field label="Taxa de recebimento (%)" error={inRange(fee) ? null : 'Indique uma percentagem de 0 a 100.'}>
          <input disabled={!manager} inputMode="decimal" value={receipt} onChange={e => setReceipt(e.target.value)} />
        </Field>
        <small>Este ajuste só afecta os cálculos da LevaGo. O prestador pode cobrar pelo levantamento.</small>
        {manager && <Button disabled={!inRange(fee) || fee === current.fee_bps} onClick={() => setConfirm('receipt')}>Guardar taxa PaySuite</Button>}
      </Card>
      <Card className="commission-simulator">
        <h2>Simular uma entrega</h2>
        <small>Usa os valores preenchidos, mesmo antes de guardar.</small>
        <Field label="Vínculo do estafeta"><select value={link} onChange={e => setLink(e.target.value)}>
          <option value="independente">Independente</option>
          <option value="proprio">Próprio</option>
          <option value="interno">Interno</option>
        </select></Field>
        <Field label="Valor da entrega (MT)" error={price >= 0 ? null : 'Indique o valor em meticais.'}>
          <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} />
        </Field>
        {valid && inRange(fee) && price >= 0 && <div className="commission-result" aria-live="polite">
          <div><span>Taxa PaySuite</span><strong>{mt(cost)}</strong></div>
          <div><span>Estafeta</span><strong>{mt(courier)}</strong></div>
          <div><span>Líquido da LevaGo</span><strong>{mt(net)}</strong></div>
          {net < 0 && <small>A soma dos custos ultrapassa o preço da entrega.</small>}
        </div>}
      </Card>
      {confirm && <Confirm title={confirm === 'commission' ? 'Alterar a comissão da LevaGo?' : 'Alterar a taxa PaySuite?'}
        text={confirm === 'commission' ?
          'Nas novas encomendas, o independente recebe ' + percent(10000-bps) + '%, o próprio recebe ' + mt(own) + ' e o interno continua sem comissão.' :
          'Os novos pagamentos passam a usar ' + percent(fee) + '%. Os pagamentos anteriores mantêm a taxa original.'}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const saved = confirm === 'commission'
            ? await api.put<Partial<CommissionSetting>>('/admin/commission', {platform_bps:bps, own_per_delivery_cents:own, version:current.version})
            : await api.put<Partial<CommissionSetting>>('/admin/receipt-fee', {fee_bps:fee, version:current.fee_version});
          onSaved({ ...current, ...saved });
          return true;
        }} />}
    </div>
  );
}
