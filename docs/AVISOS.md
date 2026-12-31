# Avisos de encomendas e pacote Básico

## Publicação

1. Aplicar as migrações com `npm run db:migrate -w api` na base de dados da aplicação. Na publicação automática isto já acontece antes do site. A [0017](../api/db/0017_pacote_e_avisos.sql) introduz os avisos e o pacote Básico. Na [instalação manual](CLOUDFLARE.md), aplique também as migrações posteriores em falta.
2. Publicar o site com a API em `/v1`. O pacote **levago-site** da acção Cloudflare contém ambos. Os avisos no painel funcionam quando a aplicação está aberta, inclusive no APK anterior. Ao recuperar a ligação, a aplicação volta a consultar as encomendas válidas.
3. Para receber avisos do sistema, escolher **Avisos de encomendas → Activar** na página inicial de cada painel e autorizar as notificações do dispositivo. O navegador precisa de suportar Web Push por HTTPS. No iPhone, abrir o site a partir do ecrã principal. A API cria uma chave VAPID uma única vez. Guardar a tabela privada `alert_vapid` nas cópias de segurança.
4. A versão Android com notificações nativas precisa de um APK novo. Sem Firebase, a sincronização periódica usa o WorkManager com rede disponível, num intervalo mínimo de 15 minutos. O Android pode adiá-la para poupar bateria. Uma aplicação forçada a parar precisa de ser reaberta.

## Alertas imediatos no Android

- A aplicação principal é a **LevaGo 2.0**. No projecto Firebase `leva-go-12345`, basta o registo Android de `mz.levago.levago.nova`. A API de envio restringe as mensagens FCM a esse identificador. Confirmar a activação da [API Firebase Cloud Messaging HTTP v1](https://console.cloud.google.com/apis/library/fcm.googleapis.com?project=leva-go-12345).
- Colocar o conteúdo completo de `google-services.json` na [variável de Actions](https://github.com/thomasshelbykun-source/Leva-Go-2.0/settings/variables/actions/new) `GOOGLE_SERVICES_JSON`. Para uma compilação local, usar `mobile/google-services.json`, excluído do Git. Restringir a chave de cliente no Google Cloud à aplicação e aos serviços usados. Seguir as [instruções de assinatura da LevaGo 2.0](../mobile/README.md).
- Para o servidor, usar uma conta de serviço do mesmo projecto com a permissão `cloudmessaging.messages.create`. Guardar o JSON dessa conta apenas no [segredo de Actions](https://github.com/thomasshelbykun-source/Leva-Go-2.0/settings/secrets/actions/new) `FCM_SERVICE_ACCOUNT` para a publicação automática, ou nos segredos do Pages e do Worker na publicação manual. Nunca o enviar por mensagem nem o colocar na aplicação ou no repositório. O sinal do Firebase indica apenas que há encomendas a consultar.
- O Worker corre a manutenção periódica. No Pages sem Worker, configurar uma tarefa regular que invoque `GET /v1/internal/housekeeping` com o segredo `CRON_SECRET` no cabeçalho de autorização Bearer, para processar agendamentos sem tráfego. Pedidos novos e aceites iniciam o envio logo após a transacção.

## Verificação antes da distribuição

Usar um ambiente de teste com dados fictícios e sem cobranças reais. O APK deste repositório aponta por defeito para o site de produção, mesmo quando executado no emulador.

- Com o ecrã bloqueado, confirmar que a administração recebe a encomenda pronta para atribuir. Os estafetas devem estar activos, online, disponíveis e com veículo aprovado que suporte o peso. Pedidos agendados entram na fila aberta 30 minutos antes da hora. Atribuições directas são avisadas ao estafeta indicado.
- Recusar uma oferta aberta num aparelho e aceitar noutro. Só o cliente da encomenda recebe o aviso de aceite. Tocar no aviso abre o pedido. Verificar também o regresso da rede, a troca de conta e a revogação da sessão.
- Verificar o Básico de **150 MT para uma entrega** em Planos. A migração altera só o Básico anterior de 300 MT e três entregas. Mantém a validade e as condições do plano e conserva os direitos adquiridos. Uma nova escolha substitui qualquer tentativa pendente com preço ou quantidade desactualizados.
