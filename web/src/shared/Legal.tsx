import { Link } from 'react-router-dom';

export const legalVersion = '2026-12-07';
export type LegalKind = 'termos' | 'privacidade';

export function Legal({ kind, onBack = () => history.back() }: { kind: LegalKind; onBack?: () => void }) {
  return <main className="page">
    <header className="page-head">
      <button type="button" className="icon-btn" aria-label="Voltar" onClick={onBack}>←</button>
      <h1>{kind === 'termos' ? 'Termos de utilização' : 'Política de privacidade'}</h1>
    </header>
    <article className="card stack">
      <small>LevaGo · Versão de 7 de Dezembro de 2026</small>
      {kind === 'termos' ? <>
        <h2>Entregas em Quelimane</h2>
        <p>Ao pedir uma entrega, indica os locais de recolha e destino, o peso, o conteúdo e um contacto válido para o destinatário. O serviço depende da zona, do horário e da disponibilidade de estafetas. A cotação mostra o preço em meticais antes da confirmação.</p>
        <p>Embala a encomenda de forma adequada e descreve qualquer fragilidade. Entrega o código de recolha quando entregares o volume ao estafeta. O destinatário deve confirmar o estado da embalagem antes de indicar o código de entrega.</p>
        <h2>Pagamentos e pacotes</h2>
        <p>Ao escolher PaySuite, concluis o pagamento na página do prestador. A LevaGo apresenta o estado da operação na encomenda ou no pacote. Cada entrega incluída usa uma viagem do pacote activo, sem custo adicional. Fora do pacote, podes pagar por viagem. Consulta a validade e as modalidades incluídas antes de comprar. A renovação do pacote é manual.</p>
        <h2>Cancelamentos e apoio</h2>
        <p>Abre o pedido para consultar o estado e as opções de cancelamento disponíveis. Se houve uma cobrança, acompanha a devolução no apoio. Para comunicar atraso, dano, perda ou divergência de pagamento, abre uma ocorrência ou um pedido em Apoio e indica o código da encomenda.</p>
      </> : <>
        <h2>Dados usados para prestar o serviço</h2>
        <p>A LevaGo trata os dados de conta e contacto, locais de recolha e entrega, dados do destinatário, encomendas, pagamentos e pedidos de apoio. Para verificar estafetas e documentar as entregas, trata também dados do veículo, documentos, fotografias e registos de recolha e entrega.</p>
        <h2>Quem recebe os dados</h2>
        <p>A equipa operacional e o estafeta atribuído usam os dados necessários para executar a entrega. O cliente pode acompanhar a localização do estafeta durante a entrega activa. A PaySuite recebe os dados necessários para processar o pagamento. A LevaGo guarda o valor, a referência e o estado da operação. Introduz as credenciais da carteira apenas no canal indicado pelo prestador.</p>
        <p>Os prestadores de alojamento, base de dados e comunicações dão suporte ao funcionamento da plataforma e ao envio de códigos. O acesso administrativo é reservado à equipa autorizada.</p>
        <h2>Consulta, correcção e eliminação</h2>
        <p>Podes consultar e corrigir os dados de contacto em Perfil, escolher <Link to="/eliminar-conta">Eliminar conta</Link> na aplicação ou no site e contactar a equipa em Apoio. A eliminação abrange a conta de cliente e de estafeta e retira os dados pessoais do perfil, as moradas e os documentos de candidatura. Os registos necessários para tratar entregas, pagamentos, reclamações e obrigações legais podem continuar conservados após o encerramento da conta.</p>
      </>}
      <h2>Apoio LevaGo em Quelimane</h2>
      <p>Para questões sobre entregas, pagamentos ou os teus dados, liga para <a href="tel:+258842770696">+258 84 277 0696</a> ou <a href="https://wa.me/258842770696">fala connosco pelo WhatsApp</a>.</p>
    </article>
  </main>;
}
