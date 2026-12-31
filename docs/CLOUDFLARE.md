# Publicar o LevaGo na Cloudflare

O LevaGo tem 2 partes na Cloudflare (conta `e05eeae53ace56c96df2f49e36c750a5`):

| Nome | Tipo | O que é |
| --- | --- | --- |
| `levago-api` | Worker | A API. A base de dados continua no Neon (Postgres). |
| `levago` | Pages | O site (Cliente, Estafeta e Admin). A APK abre este site. |

O site `levago` também tem a API dentro dele, em `/v1` (pasta `functions/`). Assim o site e a API usam o mesmo endereço, por exemplo `https://levago.pages.dev/v1/config`. O Worker `levago-api` só é preciso para a publicação manual pelo painel.

## 0. Projecto Pages ligado ao GitHub (o mais simples)

1. Cloudflare > Workers & Pages > Create > Pages > Connect to Git > repositório `Leva-Go-2.0`. Nome do projecto: `levago`.
2. Production branch: `main`. Framework preset: `None`.
3. Build command: `npm run build`. Build output directory: `web/dist`. Root directory: deixe vazio.
4. Save and Deploy.
5. Depois, em Settings > Variables and Secrets, junte o segredo `DATABASE_URL`. Para recuperar a palavra-passe por e-mail, configure também `RESEND_API_KEY` e um remetente autorizado em `EMAIL_FROM`. Faça Retry deployment.

As definições `nodejs_compat`, `ENVIRONMENT` e `CORS_ORIGINS` vêm do ficheiro `wrangler.toml` na raiz.

Há mais 2 formas de publicar. Pode usar todas.

## Registo e recuperação de acesso

O registo cria a conta e inicia a sessão directamente. O e-mail é opcional e, quando indicado, fica associado à conta. O registo funciona mesmo sem serviços de e-mail ou SMS.

Para recuperar a palavra-passe por e-mail, confirme um domínio no Resend, crie uma chave de API e guarde-a em `RESEND_API_KEY`. Configure `EMAIL_FROM` com um remetente desse domínio. Para contas só com telemóvel, configure `SMS_PROVIDER_URL` e `SMS_PROVIDER_KEY`. Guarde as chaves como segredos nos serviços que executam a API e volte a publicar depois da alteração.

## 1. Publicação automática (GitHub)

Em cada envio para `main`, o GitHub publica a API e o site sozinho (`.github/workflows/cloudflare.yml`).
Também pode correr à mão: GitHub > Actions > Cloudflare > Run workflow.

Configurar 1 vez, em GitHub > Settings > Secrets and variables > Actions > Secrets:

1. `CLOUDFLARE_API_TOKEN`: crie em Cloudflare > My Profile > API Tokens > Create Token > modelo "Edit Cloudflare Workers". Junte a permissão "Cloudflare Pages: Edit".
2. `DATABASE_URL`: o endereço "pooled" da base Neon `levago` (está no painel do Neon: Connection string, opção "Pooled connection").
3. `RESEND_API_KEY`: a chave do Resend para recuperar a palavra-passe por e-mail. O registo funciona sem esta chave.
4. `CRON_SECRET` (opcional): um texto aleatório para chamar a limpeza à mão.

Sem `CLOUDFLARE_API_TOKEN`, o GitHub não publica nada: só gera os pacotes da secção 2.

## 2. Publicação manual (painel da Cloudflare)

Cada execução do workflow "Cloudflare" gera 2 pacotes. Abra a execução em GitHub > Actions > Cloudflare e desça até "Artifacts":

- `levago-site`: a pasta do site, já pronta.
- `levago-api`: o ficheiro `worker.js` da API.

Para gerar os pacotes sem publicar: Run workflow, desmarque "Publicar já", e carregue em Run.

O pacote `levago-site` inclui a interface, a API compilada em `_worker.js` e o mapa de rotas. Os pedidos a `/v1` usam o próprio domínio. No projecto Pages, configure a compatibilidade `nodejs_compat` e o segredo `DATABASE_URL`. A conta PaySuite configura-se na administração da LevaGo. Para aplicar as alterações ao esquema antes de publicar, execute `npm run db:migrate -w api` com a ligação à base da LevaGo. A publicação automática já inclui esta etapa.

### Configurar a PaySuite

1. Entre na LevaGo como super-administrador e abra **Administração → PaySuite**.
2. Copie o **Token da API** da conta comercial da LevaGo em **Settings → API Access** na PaySuite.
3. Se tiver o **Segredo do webhook** que assina as notificações desta conta, cole-o para activar confirmações assinadas. Com o token da API, a LevaGo também consulta directamente os seus pagamentos. Pode conservar o webhook predefinido da UquiorraPay e usar um token da API próprio para cada aplicação. Em cada pagamento, a LevaGo envia o seu endereço `https://levago.pages.dev/v1/payments/webhook/paysuite`. [Documentação da PaySuite](https://paysuite.tech/docs/#webhooks)
4. Marque **Ligar PaySuite** e carregue em **Guardar PaySuite**. Também pode guardar uma chave de cada vez com o interruptor desligado. Deixar um campo vazio conserva o valor gravado.

O interruptor controla novos checkouts de entregas e pacotes. Ao reabrir o pagamento, a LevaGo consulta a PaySuite com o token da tentativa. A tarefa periódica também consulta pagamentos pendentes. No Pages essa tarefa depende de tráfego. As confirmações de tentativas anteriores continuam a ser processadas. A administração vê o estado de cada chave. A configuração pública indica a disponibilidade do método.

As chaves introduzidas no painel ficam cifradas com AES-GCM no Neon. O servidor usa HKDF com a palavra-passe da ligação privada do Neon ou, quando definido, o segredo dedicado `PAYSUITE_VAULT_KEY`. Pages e Worker devem usar as mesmas credenciais de cofre e o mesmo `ENVIRONMENT`. Para mudar a chave do cofre ou a palavra-passe do Neon, tenha à mão as credenciais da PaySuite para as voltar a gravar. Pode definir uma chave de cofre aleatória independente e regravar ambos os campos antes de rodar a palavra-passe do Neon. As instalações que já tenham token e segredo nos bindings continuam a funcionar.

Para consultar o extracto e activar os movimentos da carteira, siga o [guia das carteiras](CARTEIRA.md). A activação da carteira é separada dos checkouts de encomendas e pacotes.

### Subir o site

1. Descarregue `levago-site` e descomprima.
2. Cloudflare > Workers & Pages > `levago` > Create deployment (na primeira vez: Create > Pages > Upload assets, nome `levago`).
3. Arraste a pasta descomprimida e carregue em Deploy.

### Subir a API

1. Descarregue `levago-api` e descomprima: fica o ficheiro `worker.js`.
2. Cloudflare > Workers & Pages > `levago-api` > Edit code (na primeira vez: Create > Worker > nome `levago-api` > Deploy, e depois Edit code).
3. Apague o código que lá está, cole o conteúdo de `worker.js` e carregue em Deploy.

Na primeira vez, configure também o Worker `levago-api` em Settings:

- Runtime > Compatibility flags: `nodejs_compat`. Compatibility date: `2025-09-01`.
- Variables and Secrets:
  - `ENVIRONMENT` = `production`
  - `CORS_ORIGINS` = o endereço do site, por exemplo `https://levago.pages.dev`
  - `DATABASE_URL` (tipo Secret) = endereço "pooled" do Neon
  - `RESEND_API_KEY` (tipo Secret)
- Triggers > Cron Triggers: `*/15 * * * *` (limpeza a cada 15 minutos).

A publicação automática repõe `ENVIRONMENT`, `CORS_ORIGINS`, o cron e as flags a partir de `api/wrangler.toml`. Os segredos nunca são apagados.

## Publicar a partir do computador

Com Node 22, na pasta do projecto:

```bash
npm install
npx --prefix api wrangler login
npm run deploy:api
npm run deploy:site
```
