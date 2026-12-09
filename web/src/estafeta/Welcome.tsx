import { Link } from 'react-router-dom';
import { AppDownload } from '../shared/AppDownload';
import { IN_APP } from '../shared/inapp';
import { HeroSheet } from '../shared/Hero';
import { ButtonLink } from '../shared/ui';

export function CourierWelcome() {
  return (
    <HeroSheet img="estafeta">
      <div className="hs-head">
        <h1 className="hs-title">Faz parte da LevaGo</h1>
        <p className="hs-sub">Aplicação do Estafeta</p>
      </div>
      <ul className="ticks">
        <li>Entregas, ganhos e liberdade.</li>
        <li>Escolhe os teus horários dentro do horário de serviço.</li>
        <li>Recebe pedidos na tua zona e aumenta os teus ganhos.</li>
      </ul>
      <ButtonLink to="/estafeta/entrar">Entrar</ButtonLink>
      <ButtonLink to="/estafeta/registo" kind="secondary">
        Quero ser estafeta
      </ButtonLink>
      <AppDownload />
      <p className="small center">
        <Link to="/cliente/boas-vindas" reloadDocument={IN_APP}>Mudar de área</Link>
      </p>
    </HeroSheet>
  );
}
