import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from './session';
import { dateTime, lbl, mt } from './format';
import { Badge, Button, Card, Field, Loaded, Notice, Page, useLoad } from './ui';

type Trip = {
  id: string;
  code: string;
  created_at: string;
  amount_cents: number;
  courier_link_type: string | null;
  state: 'credited' | 'settled' | 'pending';
};
const states = { credited: 'Na carteira', settled: 'Liquidado', pending: 'Por transferir' };
type Totals = {
  user_id: string;
  name: string;
  link_type: string;
  trips: number;
  deliveries: number;
  adjustments: number;
  credited: number;
  settled: number;
  pending: number;
};

export function TripList({ courier, total }: { courier?: string; total: number }) {
  const { api } = useSession();
  const [page, setPage] = useState(1);
  const path = '/wallet/trips?page=' + page + (courier ? '&courier_id=' + encodeURIComponent(courier) : '');
  const q = useLoad(async () => ({ ...(await api.get<{ entries: Trip[]; more: boolean }>(path)), path }), [path]);
  return (
    <Card className="stack">
      <div className="row-between wrap">
        <h3>Ganhos por viagem</h3>
        <strong>{mt(total)}</strong>
      </div>
      <small>Total das entregas concluídas, incluindo valores já transferidos e liquidados.</small>
      <Loaded q={{ ...q, data: q.data?.path === path ? q.data : null }}>
        {(d) => (
          <>
            {!d.entries.length && <p className="muted">Ainda não há viagens concluídas.</p>}
            {d.entries.map((trip) => (
              <div className="trip-row" key={trip.id}>
                <div><strong>{trip.code}</strong><small>{dateTime(trip.created_at)}</small></div>
                <div>
                  <strong>{mt(trip.amount_cents)}</strong>
                  <small>{trip.courier_link_type === 'interno' ? 'Sem comissão' : states[trip.state]}</small>
                </div>
              </div>
            ))}
            {(d.more || page > 1) && <div className="row-between wrap">
              <Button kind="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Anteriores</Button>
              <Button kind="secondary" disabled={!d.more} onClick={() => setPage(page + 1)}>Seguintes</Button>
            </div>}
          </>
        )}
      </Loaded>
    </Card>
  );
}

export function CourierWallets() {
  const { api, base } = useSession();
  const q = useLoad(() => api.get<Totals[]>('/wallet/couriers'), []);
  const [selected, setSelected] = useState('');
  const [filter, setFilter] = useState('');
  return (
    <Page title="Carteiras dos estafetas" className="wallet" back={base + '/carteira'} wide>
      <Link className="link" to={base + '/carteira'}>Voltar à carteira principal</Link>
      <Loaded q={q}>
        {(rows) => {
          const current = rows.find(row => row.user_id === selected);
          if (current) return (
            <>
              <Card className="stack">
                <div className="row-between wrap">
                  <h2>{current.name}</h2>
                  <button className="link" onClick={() => setSelected('')}>Todos os estafetas</button>
                </div>
                <div><Badge>{lbl(current.link_type)}</Badge></div>
                <div className="row-between wrap"><span>Viagens concluídas</span><strong>{current.deliveries}</strong></div>
                {!!current.adjustments && <div className="row-between wrap"><span>Ajustes</span><strong>{mt(current.adjustments)}</strong></div>}
                <div className="row-between wrap"><span>Por liquidar</span><strong>{mt(current.pending)}</strong></div>
                <div className="row-between wrap"><span>Transferido para a carteira</span><strong>{mt(current.credited)}</strong></div>
                <div className="row-between wrap"><span>Liquidado directamente</span><strong>{mt(current.settled)}</strong></div>
                <Link className="link" to={base + '/estafetas/' + current.user_id}>Abrir ficha do estafeta</Link>
              </Card>
              <TripList key={current.user_id} courier={current.user_id} total={current.trips} />
            </>
          );
          const visible = rows.filter(row => row.name.toLowerCase().includes(filter.toLowerCase().trim()));
          return (
            <>
              <Notice>Os ganhos de cada viagem já foram descontados do limite da LevaGo. Os depósitos pessoais ficam fora desta lista.</Notice>
              <Field label="Pesquisar estafeta"><input type="search" value={filter} onChange={e => setFilter(e.target.value)} /></Field>
              {!visible.length && <p>Nenhum estafeta encontrado.</p>}
              <div className="wallet-stats">
                {visible.map(row => (
                  <Card className="stack" key={row.user_id}>
                    <h3>{row.name}</h3>
                    <div><Badge>{lbl(row.link_type)}</Badge></div>
                    <small>{row.deliveries} viagens concluídas</small>
                    <strong>{mt(row.trips)}</strong>
                    <small>Por liquidar · {mt(row.pending)}</small>
                    <Button kind="secondary" onClick={() => setSelected(row.user_id)}>Ver viagens</Button>
                  </Card>
                ))}
              </div>
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}
