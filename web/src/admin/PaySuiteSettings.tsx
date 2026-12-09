import { useState } from 'react';
import { useSession } from '../shared/session';
import { Badge, Button, Card, ErrorBox, Field, Loaded, Notice, Page, useAction, useLoad } from '../shared/ui';

type Status = {version: number; enabled: boolean; ready: boolean; token_set: boolean; webhook_set: boolean; webhook_url: string};

export function PaySuitePage() {
  const { api } = useSession();
  const q = useLoad(() => api.get<Status>('/admin/settings/paysuite'), []);
  return <Page title="PaySuite"><Loaded q={q}>{current => <GatewayForm current={current} onSaved={q.setData} />}</Loaded></Page>;
}

function GatewayForm({ current, onSaved }: {current: Status; onSaved: (value: Status) => void}) {
  const { api, me } = useSession();
  const editable = me?.roles.includes('super_admin');
  const [enabled, setEnabled] = useState(current.enabled);
  const [token, setToken] = useState('');
  const [webhook, setWebhook] = useState('');
  const [message, setMessage] = useState('');
  const save = useAction();
  const bothKeys = (current.token_set || token.trim()) && (current.webhook_set || webhook.trim());
  const changed = enabled !== current.enabled || token.trim() || webhook.trim();

  return <Card className="stack">
    <div className="row-between"><h3>Credenciais e ligação</h3><Badge tone={current.ready ? 'ok' : 'warn'}>{current.ready ? 'Ligada' : 'Desligada'}</Badge></div>
    <p>O cliente paga a entrega ou o pacote na página da PaySuite.</p>
    <label><input type="checkbox" checked={enabled} disabled={!editable || save.busy} onChange={e => { setEnabled(e.target.checked); setMessage(''); }} /> Ligar PaySuite</label>
    <Field label="Token da API" hint={current.token_set ? 'Gravado. Preencha apenas para substituir.' : 'Vazio. Na PaySuite, abra Settings → API Access.'}>
      <input type="password" autoComplete="new-password" spellCheck={false} maxLength={4096} value={token} disabled={!editable || save.busy}
        onChange={e => { setToken(e.target.value); setMessage(''); }} />
    </Field>
    <Field label="URL do webhook" hint="Use este endereço ao criar o webhook na conta PaySuite da LevaGo.">
      <input type="url" readOnly value={current.webhook_url} onFocus={e => e.target.select()} />
    </Field>
    <Field label="Segredo do webhook" hint={current.webhook_set ? 'Gravado. Preencha apenas para substituir.' : 'Vazio. A PaySuite apresenta o segredo quando cria o webhook.'}>
      <input type="password" autoComplete="new-password" spellCheck={false} maxLength={4096} value={webhook} disabled={!editable || save.busy}
        onChange={e => { setWebhook(e.target.value); setMessage(''); }} />
    </Field>
    {enabled && !bothKeys && <Notice>Preencha os dois campos de credenciais para ligar o pagamento automático.</Notice>}
    <ErrorBox error={save.error} />
    {message && <p role="status">{message}</p>}
    {editable ? <Button busy={save.busy} disabled={!changed || (enabled && !bothKeys)} onClick={async () => {
      const updated = await save.run(() => api.put<Status>('/admin/settings/paysuite', {
        version: current.version, enabled, token: token.trim() || undefined, webhook: webhook.trim() || undefined,
      }));
      if (updated) {
        setToken('');
        setWebhook('');
        setMessage('Configuração da PaySuite guardada.');
        onSaved(updated);
      }
    }}>Guardar PaySuite</Button> : <Notice>Só o super-administrador pode alterar estas definições.</Notice>}
  </Card>;
}
