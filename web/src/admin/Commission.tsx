import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../shared/session';
import { Button, Card, Confirm, Field, Loaded, Page, useLoad } from '../shared/ui';

type CommissionSetting = { platform_bps: number; version: number };

const percent = (bps: number) => (bps / 100).toLocaleString('pt-MZ', { maximumFractionDigits: 2 });

export function Commission() {
  const { api } = useSession();
  const q = useLoad(() => api.get<CommissionSetting>('/admin/commission'), []);
  return (
    <Page title="Comissão da LevaGo" actions={<Link className="link" to="/admin/tarifas">Tarifas</Link>}>
      <Loaded q={q}>
        {(current) => <CommissionForm key={current.version} current={current} onSaved={q.setData} />}
      </Loaded>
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
  return (
    <Card className="stack">
      <h3>Comissão em vigor · {percent(current.platform_bps)}%</h3>
      <p>A LevaGo retém esta parte do preço da entrega. O estafeta independente recebe o restante. Os estafetas próprios seguem o valor por contrato.</p>
      <Field label="Percentagem da LevaGo (%)" error={valid ? null : 'Indique de 0 a 100, com até duas casas decimais.'}>
        <input inputMode="decimal" value={input} onChange={e => setInput(e.target.value)} />
      </Field>
      {valid && <p>Por cada 100 MT de entrega, a LevaGo fica com <strong>{percent(bps)} MT</strong> e o estafeta com <strong>{percent(10000 - bps)} MT</strong>.</p>}
      <Button disabled={!valid || bps === current.platform_bps} onClick={() => setConfirm(true)}>Guardar comissão</Button>
      {confirm && <Confirm title="Alterar a comissão da LevaGo?" text={`A comissão passa a ${percent(bps)}% nas novas encomendas.`}
        reasonLabel="Motivo da alteração" onClose={() => setConfirm(false)}
        onConfirm={async reason => {
          const saved = await api.put<CommissionSetting>('/admin/commission', { platform_bps: bps, version: current.version, reason });
          onSaved(saved);
          return true;
        }} />}
    </Card>
  );
}
