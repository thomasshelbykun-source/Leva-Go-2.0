# LevaGo 2.0

Plataforma de entregas de encomendas para Quelimane. Este repositório tem:

- `api/`: a API (Hono num Cloudflare Worker) e a base de dados Postgres no Neon. Os ficheiros privados ficam na própria base.
- `web/`: o site (PWA em React) com três áreas: Cliente (`/cliente`), Estafeta (`/estafeta`) e Admin (`/admin`).

A versão Android (APK) vem depois, com Capacitor, a partir do mesmo site.

## Regras principais

- Distância máxima de 15 km por estrada e peso máximo de 15 kg.
- Modalidades normal e expressa. Moeda MZN. Hora de Maputo.
- Estados da encomenda: AGUARDA_PAGAMENTO, PENDENTE_ATRIBUICAO, ATRIBUIDO, ACEITE, RECOLHIDO, EM_TRANSPORTE, ENTREGUE, e também CANCELADO, FALHA_ENTREGA, DEVOLUCAO_PENDENTE e DEVOLVIDO.
- Os pagamentos M-Pesa e e-Mola estão simulados até haver as APIs oficiais. Em staging existe o método "Pagamento de teste (simulado)".

## Publicar (Cloudflare e Neon)

A API corre num Cloudflare Worker (`levago-api`) e o site no Cloudflare Pages (`levago`). A base de dados é o Postgres no Neon.
Pode publicar sozinho pelo GitHub em cada envio para `main`, ou à mão no painel da Cloudflare. Os passos estão em [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md).

### Base de dados

As tabelas estão em `api/db/`. Para aplicar as migrações a uma base nova:

```bash
cd api
DATABASE_URL='postgres://...' npm run db:migrate   # tabelas
ENVIRONMENT=staging DATABASE_URL='postgres://...' npm run db:seed      # zona e tarifa de teste (só staging)
```

### Separação dos pagamentos

A migração `0018_isolar_sandbox.sql` inicia a base em Live. Em produção use `ENVIRONMENT=production` e apenas `db:migrate`. O modo Live da LevaGo não certifica o tipo de conta nem as taxas do prestador.

Para simular pagamentos, use outra base, vazia, com `ENVIRONMENT=staging` e `db:seed`. Não copie credenciais, clientes nem movimentos da produção. Em desenvolvimento e staging a API desliga a PaySuite. Nos testes automáticos o prestador é simulado localmente.

Os relatórios financeiros e as liquidações devem consultar as vistas `payment_intents`, `subscriptions`, `invoices`, `refunds`, `express_credits` e `earnings_ledger`. As tabelas subjacentes conservam o histórico isolado. Se a migração detectar recebimentos reais ou ganhos já transferidos nos registos a separar, a transacção é interrompida para reconciliação.

### Tarefas periódicas

A API cancela pedidos por pagar, expira subscrições e limpa dados antigos. Na Cloudflare corre a cada 15 minutos pelo agendador do Worker (`api/wrangler.toml`).

## Viagens incluídas e avulsas

Com uma subscrição activa, a aplicação usa uma viagem por envio ou recolha abrangido pelas condições contratadas, incluindo Expressa quando prevista no pacote. A confirmação não abre a PaySuite. O cancelamento permitido restitui a viagem.

Sem saldo, com subscrição pendente ou expirada, ou fora das condições do pacote, o cliente vê o preço da viagem e decide se quer pagar. O primeiro quilograma está incluído. O adicional é calculado por kg iniciado.

Em **Admin → Tarifas**, edite as duas modalidades, simule os valores e publique a nova versão aprovada. A tabela de teste não activa cobranças em produção. A migração `0013_viagens_incluidas.sql` permite usar o pacote mesmo numa instalação sem qualquer versão publicada. Os pedidos e pagamentos anteriores mantêm o seu histórico.

## Enviar imagens e documentos

- O cliente e o estafeta podem guardar ou remover a fotografia em **Perfil**. A fotografia pertence à conta e fica separada dos comprovativos e do processo de candidatura.
- Em **Estafeta → Perfil → Candidatura e documentos**, escolha o tipo de documento, seleccione um ficheiro e confirme o envio. O ADM pode fazer o mesmo na ficha da candidatura.
- Nos pedidos, use **Reportar problema** para juntar até seis imagens ou PDFs por envio. A recolha e a entrega aceitam apenas fotografias da embalagem.
- O site reduz imagens grandes antes do envio. Cada PDF deve ter até 4 MB. Os ficheiros aceites são JPG, PNG, WEBP e, onde indicado, PDF.

## Registar e activar um estafeta

1. Em **Admin → Estafetas → Registar estafeta**, crie uma conta ou indique o telemóvel de uma conta existente. A associação mantém a palavra-passe actual.
2. Na ficha, use **Anexar documento** e confira o tipo de cada ficheiro. Para uma bicicleta são necessários BI e fotografia. Para uma motorizada são ainda necessários carta de condução e livrete da própria motorizada.
3. Abra **Rever** em cada documento. A aprovação individual grava a decisão sobre esse ficheiro. Um segundo BI não substitui a fotografia.
4. Ao rever o último documento obrigatório, o super ADM pode escolher **Aprovar e activar estafeta**. Confira o veículo antes de confirmar, em especial se tiver sido rejeitado. A operação valida o documento, aprova o veículo e activa a conta numa só transacção. Também é possível concluir a aprovação pela ficha depois de validar os documentos separadamente.

## Primeiro administrador

1. Crie uma conta normal no site, em `/cliente/registo`.
2. Dê o papel de administrador a essa conta:

   ```bash
   cd api
   DATABASE_URL='postgres://...' npm run make-admin -- +258841234567
   ```

3. Entre em `/admin` com o mesmo telemóvel e palavra-passe.

## Desenvolvimento local

Precisa de Node 22.

```bash
npm install
cd api
cp .env.example .env.local   # DATABASE_URL de um Postgres local
npm run db:migrate
ENVIRONMENT=dev npm run db:seed
npm run dev                  # API em http://localhost:8787
```

Noutro terminal:

```bash
cd web
cp .env.example .env.local    # VITE_API_URL=http://localhost:8787
npm run dev                   # site em http://localhost:5173
```

O registo cria a conta e inicia a sessão imediatamente. A recuperação da palavra-passe utiliza um código enviado ao e-mail associado ou por SMS quando a conta só tem telemóvel.

## Testes

```bash
cd api
npx vitest run        # regras de negócio
TEST_DATABASE_URL='postgres://postgres@localhost:5432/postgres' npm run test:e2e   # fluxo completo com uma base temporária
```

## Segurança

- Nunca coloque tokens ou chaves no código nem no repositório. Use apenas os segredos do GitHub e da Cloudflare.
- As palavras-passe usam PBKDF2. As sessões guardam só o hash do token.
- O PIN de pagamento nunca é guardado.
- Os estados finais da encomenda não mudam. Todas as acções do Admin ficam na auditoria.

## Pendências

- Integração real com M-Pesa e e-Mola.
- Provedor de SMS (variáveis `SMS_PROVIDER_URL` e `SMS_PROVIDER_KEY`).
- Servidor de rotas próprio (o OSRM público serve só para testes).
- Publicação de preços finais aprovados pela direcção para viagens avulsas.
- Versão APK com Capacitor.
