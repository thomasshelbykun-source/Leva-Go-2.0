# Eliminação da conta LevaGo

## Percurso do titular

- Em Cliente ou Estafeta abre **Perfil → Eliminar conta**. Confere o telefone, lê o que fica guardado, introduz a palavra-passe e confirma a operação irreversível. A mesma conta pode ser usada nas duas áreas.
- Na web abre [Eliminar a conta LevaGo](https://levago.pages.dev/eliminar-conta), escolhe a área e entra com as credenciais habituais. A página explica o procedimento e dá acesso ao apoio sem exigir a instalação da aplicação. Uma visita ou o início de sessão por si só nunca elimina dados.
- Quem não conseguir entrar pode pedir a eliminação pelo canal de apoio apresentado na página. A equipa deve confirmar a titularidade sem pedir palavras-passe nem códigos de acesso. Uma conta com funções administrativas precisa de transferir essas funções antes da eliminação.

## Funcionamento e limites

A migração `0016_eliminacao_conta.sql` não executa pedidos de eliminação. A API só processa uma nova confirmação para a conta da sessão, com verificação da palavra-passe, limite de tentativas e uma transacção no PostgreSQL. Se a conta tiver uma entrega em curso, fundos, movimentos pendentes, ganhos por liquidar, contestações de ganhos ou créditos por regularizar, preserva os dados e indica o impedimento. O apoio deve conseguir resolver o pedido mesmo quando o titular não pode utilizar um crédito ou aguarda o prestador.

A operação concluída termina as sessões, destrói as credenciais, invalida códigos de recuperação, liberta os contactos e remove moradas, notificações, localização corrente, mensagens de apoio, candidaturas, veículos, documentos e ficheiros pessoais. As cotações usadas e as encomendas concluídas perdem os contactos e locais do cliente. O navegador apaga os rascunhos locais desse titular no dispositivo em que confirmou.

Para preservar referências e obrigações de auditoria, a linha da conta fica com identificador interno, estado terminal e dados de substituição. Mantêm-se o comprovativo, consentimentos, operações financeiras, registos de segurança, ocorrências e cadeia de custódia, incluindo notas e provas protegidas que podem conter dados pessoais. Não há uma expiração automática geral destes registos. Não se eliminam cópias de segurança, dados noutros dispositivos ou dados em fornecedores externos nesta operação.

## Antes da publicação

1. Rever os períodos de conservação por categoria com o responsável pelo tratamento, incluindo as provas, ocorrências, cópias e prestadores. Documentar os prazos e a rotina de expurgo na política. Validar o contacto público e o procedimento de apoio.
2. Consultar separadamente a fila antiga de pedidos pendentes. Confirmar a identidade e a intenção de cada titular antes de intervir. A nova confirmação conclui também os pedidos anteriores da mesma conta.
3. Aplicar a migração antes da API e do site. O fluxo Cloudflare do repositório tem este passo quando a publicação automática está configurada. Confirmar o resultado da execução.
4. Abrir a ligação de eliminação e a [política de privacidade](https://levago.pages.dev/privacidade) numa janela privada e numa instalação Android. Confirmar o acesso ao apoio. Inserir a ligação de eliminação no formulário de Segurança dos dados da Play Console apenas após a validação pública.
5. Repetir o teste com contas descartáveis isoladas. Verificar cancelamento, palavra-passe errada, saldo, encomenda em curso, fim de sessões, impossibilidade de entrar com as antigas credenciais e novo registo sem histórico. Nunca usar um cliente real.

[Requisitos de eliminação de contas da Google Play](https://support.google.com/googleplay/android-developer/answer/13327111)
