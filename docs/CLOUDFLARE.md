# Publicar a LevaGo na Cloudflare

O projecto Pages `levago` serve o site e a [API no mesmo endereço](https://levago.pages.dev/v1/config). O Worker autónomo `levago-api` também serve a API e executa tarefas agendadas de 15 em 15 minutos. Ambos usam PostgreSQL no Neon. O APK abre o site do Pages.

## Carregar o ZIP no Pages

1. Em [Actions → Cloudflare](https://github.com/thomasshelbykun-source/Leva-Go-2.0/actions/workflows/cloudflare.yml), abra **Run workflow**, seleccione `main`, desmarque **Publicar já** e marque **Disponibilizar o ZIP** para gerar o ficheiro sem alterar a instalação.
2. Nas [versões do GitHub](https://github.com/thomasshelbykun-source/Leva-Go-2.0/releases), abra `cloudflare-<12 primeiros caracteres do commit>`. Descarregue **LevaGo-Cloudflare-Pages.zip**. Confira a soma SHA-256 indicada na versão. O ZIP deve conter `index.html`, `_worker.js`, `_routes.json` e `_headers` na raiz.
3. Antes da primeira publicação ou de uma actualização com alterações à base, defina `DATABASE_URL` num terminal seguro. Na raiz do repositório execute `npm ci` e `npm run db:migrate -w api`. O comando só aplica migrações pendentes. As carteiras dos estafetas internos requerem [0020](../api/db/0020_estafetas_internos.sql). Em produção, nunca carregue os dados de teste.
4. No painel da Cloudflare, abra **Workers & Pages → levago → Create deployment**. Escolha a produção e carregue o ZIP completo. Para um projecto novo de carregamento directo, escolha **Create → Pages → Upload assets**. Configure os parâmetros da tabela abaixo antes de testar.
5. Confirme a versão em **Deployments**, abra a [página de boas-vindas](https://levago.pages.dev/cliente/boas-vindas) e consulte [`/v1/config`](https://levago.pages.dev/v1/config). Verifique `environment`, `app.maintenance`, `pricing_published`, `trip_rates` e `payment_methods.paysuite`. Estes campos descrevem a configuração. Para confirmar uma cobrança é necessário consultar a transacção correspondente.

Para instalar a partir de **Artifacts**, use o pacote `levago-site` da execução escolhida. O artefacto `levago-api` contém apenas o Worker autónomo. O carregamento do ZIP no Pages não actualiza esse Worker nem instala uma nova versão nativa do Android.

## Configuração do serviço

| Definição | Valor ou finalidade |
| --- | --- |
| Compatibilidade | `nodejs_compat`, data `2025-09-01` |
| `ENVIRONMENT` | `production` para a base Live |
| `CORS_ORIGINS` | `https://levago.pages.dev` para a instalação principal |
| `DATABASE_URL` | Segredo com a ligação agrupada ao Neon |
| `PAYSUITE_VAULT_KEY` | Segredo opcional para cifrar as credenciais guardadas pelo painel |
| `FCM_SERVICE_ACCOUNT` | Segredo do servidor para os [avisos Android](AVISOS.md) |
| `CRON_SECRET` | Segredo para autorizar a execução externa de tarefas periódicas |

Se utilizar os dois serviços, mantenha a mesma configuração de produção, a mesma base e os mesmos segredos relevantes no Pages e no Worker. Sem um agendador, as tarefas periódicas do Pages dependem de tráfego.

## Outras formas de publicar

### GitHub Actions

A [acção Cloudflare](../.github/workflows/cloudflare.yml) gera os pacotes quando recebe alterações em `main`, excepto as que afectam apenas o Android ou o fluxo do APK. Para publicação automática, guarde `CLOUDFLARE_API_TOKEN` e `DATABASE_URL` nos segredos de Actions. O token deve permitir editar Workers e Pages na conta da instalação. Configure também os segredos das integrações utilizadas. A publicação automática aplica primeiro as migrações. Sem o token, a acção apenas gera os pacotes.

### Pages ligado ao Git

Para um projecto com integração Git, seleccione a origem `Leva-Go-2.0`, ramo `main`, comando `npm run build` e pasta de saída `web/dist`. Deixe a raiz vazia e escolha **None** como predefinição de framework. O ficheiro [wrangler.toml](../wrangler.toml) define a compatibilidade e as variáveis públicas. Configure os segredos no painel e aplique as migrações antes da publicação. Evite activar dois métodos de publicação automática para a mesma instalação.

### Worker autónomo

Use o artefacto `levago-api` para actualizar o Worker `levago-api`. Configure o agendamento `*/15 * * * *` em **Triggers → Cron Triggers**. As definições de publicação pelo Wrangler estão em [api/wrangler.toml](../api/wrangler.toml).

## Registo e recuperação de acesso

O registo cria a conta e inicia a sessão directamente. O e-mail é opcional e, quando indicado, fica associado à conta. O registo funciona mesmo sem serviços de e-mail ou SMS.

Para recuperar a palavra-passe por e-mail, confirme um domínio no Resend, crie uma chave de API e guarde-a em `RESEND_API_KEY`. Configure `EMAIL_FROM` com um remetente desse domínio. Para contas só com telemóvel, configure `SMS_PROVIDER_URL` e `SMS_PROVIDER_KEY`. Guarde as chaves como segredos nos serviços que executam a API e volte a publicar depois da alteração.

## Configurar a PaySuite

1. Entre na LevaGo como super-administrador e abra **Administração → Financeiro → PaySuite**.
2. Copie o **Token da API** da conta comercial da LevaGo em **Settings → API Access** na PaySuite.
3. Se tiver o **Segredo do webhook** que assina as notificações desta conta, cole-o para activar confirmações assinadas. Com o token da API, a LevaGo também consulta directamente os seus pagamentos. Pode conservar o webhook predefinido da UquiorraPay e usar um token da API próprio para cada aplicação. Em cada pagamento, a LevaGo envia o seu endereço `https://levago.pages.dev/v1/payments/webhook/paysuite`. [Documentação da PaySuite](https://paysuite.tech/docs/#webhooks)
4. Marque **Ligar PaySuite** e carregue em **Guardar PaySuite**. Também pode guardar uma chave de cada vez com o interruptor desligado. Deixar um campo vazio conserva o valor gravado.

O interruptor controla novos checkouts de entregas e pacotes. Ao reabrir o pagamento, a LevaGo consulta a PaySuite com o token da tentativa. A tarefa periódica também consulta pagamentos pendentes. No Pages essa tarefa depende de tráfego. As confirmações de tentativas anteriores continuam a ser processadas. A administração vê o estado de cada chave. A configuração pública indica a disponibilidade do método.

As chaves introduzidas no painel ficam cifradas com AES-GCM no Neon. O servidor usa HKDF com a palavra-passe da ligação privada do Neon ou, quando definido, o segredo dedicado `PAYSUITE_VAULT_KEY`. Pages e Worker devem usar as mesmas credenciais de cofre e o mesmo `ENVIRONMENT`. Para mudar a chave do cofre ou a palavra-passe do Neon, tenha à mão as credenciais da PaySuite para as voltar a gravar. Pode definir uma chave de cofre aleatória independente e regravar ambos os campos antes de rodar a palavra-passe do Neon. As instalações que já tenham token e segredo nos bindings continuam a funcionar.

Para consultar o extracto e activar os movimentos da carteira, siga o [guia das carteiras](CARTEIRA.md). A activação da carteira é separada dos checkouts de encomendas e pacotes.
