import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getToken, setToken } from './api';
import { Logo } from './brand';
import { useSession } from './session';
import { Button, ButtonLink, Card, ErrorBox, Field, Notice, Page, useAction } from './ui';

function Scope() {
  return <Card className="stack">
    <h2>O que acontece aos teus dados?</h2>
    <p>Uma só conta dá acesso às áreas de cliente e de estafeta. A eliminação é definitiva nas duas áreas e termina todas as sessões.</p>
    <p><strong>Apagamos de imediato</strong> os contactos do perfil, nome, palavra-passe, moradas, mensagens de apoio, foto de perfil, documentos de candidatura, veículos e última localização.</p>
    <p><strong>Conservamos</strong> a referência de eliminação e registos de operações, auditoria, ocorrências e provas de entrega, que podem incluir notas e fotos. Servem para contabilidade, segurança e reclamações. Não há expiração automática. Consulta o apoio para saber o prazo aplicável ao teu caso.</p>
    <Link to="/privacidade">Política de privacidade</Link>
  </Card>;
}

function Help() {
  return <Card>
    <h2>Precisas de ajuda?</h2>
    <p>Se perdeste o acesso ou tens uma operação pendente, pede a eliminação pelo <a href="https://wa.me/258842770696?text=Quero%20pedir%20a%20elimina%C3%A7%C3%A3o%20da%20minha%20conta%20LevaGo.">WhatsApp da LevaGo</a> ou liga para <a href="tel:+258842770696">+258 84 277 0696</a>. A equipa vai confirmar a tua identidade. Nunca envies a palavra-passe nem códigos.</p>
  </Card>;
}

export function DeletionInfo() {
  const { state } = useLocation();
  const receipt = state?.receipt;
  if (state?.pending) return <main className="page">
    <Logo size={30} />
    <Notice>O pedido foi registado, mas a eliminação ainda não foi confirmada. Contacta o apoio para acompanhar o pedido.</Notice>
    <Help />
  </main>;
  if (typeof receipt === 'string') {
    return <main className="page">
      <Logo size={30} />
      <Card className="stack">
        <h1>Conta eliminada</h1>
        <p>Terminámos todas as sessões. Guarda esta referência para o caso de precisares de apoio.</p>
        <code style={{ overflowWrap: 'anywhere' }}>{receipt}</code>
        <ButtonLink to="/">Voltar ao início</ButtonLink>
      </Card>
    </main>;
  }
  return <main className="page">
    <Logo size={30} />
    <Card className="stack">
      <h1>Eliminar a conta LevaGo</h1>
      <p>Podes fazer tudo aqui, sem instalar a aplicação. Escolhe a tua área, entra na conta e confirma a eliminação com a tua palavra-passe.</p>
      <ButtonLink to="/cliente/eliminar-conta">Sou cliente</ButtonLink>
      <ButtonLink kind="secondary" to="/estafeta/eliminar-conta">Sou estafeta</ButtonLink>
      <p>Na aplicação, abre <strong>Perfil</strong> e escolhe <strong>Eliminar conta</strong>.</p>
      <p>Primeiro, conclui as entregas e regulariza saldos, ganhos, créditos, pagamentos e reembolsos pendentes com o apoio.</p>
    </Card>
    <Scope />
    <Help />
  </main>;
}

export function DeleteAccount() {
  const s = useSession();
  const me = s.me!;
  const nav = useNavigate();
  const action = useAction();
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const profile = s.base + '/perfil';
  return <Page title="Eliminar conta" back={profile}>
    <Card>
      <h2>{me.name}</h2>
      <p>{me.phone}</p>
      <small>Se esta não é a tua conta, cancela e termina a sessão.</small>
    </Card>
    <Scope />
    <form className="card stack" onSubmit={async e => {
      e.preventDefault();
      if (!confirmed || !password || action.busy) return;
      const token = getToken(s.app);
      const result = await action.run(() => s.api.post<{ receipt?: string }>('/account/delete', {
        password, confirm_user_id: me.id,
      }));
      setPassword('');
      if (!result) return;
      // Nunca apresentar uma resposta da API antiga (pedido pendente) como eliminação concluída.
      if (!result.receipt) {
        nav('/eliminar-conta', { replace: true, state: { pending: true } });
      } else {
        try {
          for (const kind of ['envio', 'recolha']) localStorage.removeItem(`levago.cliente.rascunho.${me.id}.${kind}`);
        } catch { /* armazenamento indisponível */ }
        nav('/eliminar-conta', { replace: true, state: { receipt: result.receipt } });
      }
      if (getToken(s.app) === token) setToken(s.app, null);
    }}>
      <Field label="Palavra-passe actual">
        <input type="password" autoComplete="current-password" required maxLength={128} value={password}
          onChange={e => setPassword(e.target.value)} />
      </Field>
      <label className="check">
        <input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
        <span>Compreendo que não vou poder recuperar esta conta.</span>
      </label>
      <ErrorBox error={action.error} />
      <Button type="submit" kind="danger" busy={action.busy} disabled={!confirmed || !password}>Eliminar definitivamente</Button>
      <Button type="button" kind="secondary" disabled={action.busy} onClick={() => nav(profile)}>Cancelar</Button>
    </form>
    <Help />
  </Page>;
}
