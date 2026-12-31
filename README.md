# LevaGo 2.0

A LevaGo organiza entregas e recolhas em Quelimane, Moçambique. Clientes, estafetas e administração usam a mesma plataforma no [site](https://levago.pages.dev) e na aplicação Android **LevaGo**. Os valores são apresentados em meticais (MT) e os horários seguem a hora de Maputo.

| Área | O que permite fazer |
| --- | --- |
| [Cliente](https://levago.pages.dev/cliente) | Pedir uma entrega ou recolha, contratar um pacote, acompanhar uma encomenda e avaliar o serviço. |
| [Estafeta](https://levago.pages.dev/estafeta) | Apresentar a candidatura, indicar disponibilidade, aceitar ou recusar tarefas e consultar ganhos. |
| [Administração](https://levago.pages.dev/admin) | Gerir bairros, tarifas, encomendas, estafetas, pagamentos e carteiras, de acordo com as permissões da conta. |

## Operação

### Encomendas e preços

1. Em **Administração → Bairros**, adicione os bairros pelo nome. O cliente escolhe os bairros de recolha e de entrega e pode indicar referências sem marcar pontos no mapa.
2. Em **Tarifas de entrega**, configure e simule os preços de Normal e Expressa. Publique a versão aprovada para disponibilizar viagens avulsas. As regras de teste ficam fora do tarifário de produção.
3. Em **Nova encomenda**, o cliente percorre quatro passos — Locais, Encomenda, Serviço e Pagamento. A seta permite voltar ao passo anterior conservando os dados. **Pedir recolha** inclui um passo inicial para o estabelecimento.
4. A administração acompanha os pedidos prontos para atribuição. Os estafetas elegíveis recebem ofertas e o cliente é avisado quando um estafeta aceita. Consulte [Avisos de encomendas](docs/AVISOS.md) para configurar Web Push, Firebase e as permissões dos aparelhos.

Os limites de referência são **15 kg** e **25 km por estrada** quando existe um percurso medido. Consulte `limits` na [configuração pública](https://levago.pages.dev/v1/config) para os limites da instalação. A cotação soma a base, o percurso medido e o adicional por quilograma iniciado acima do primeiro. Aplica-se o mínimo da modalidade. Sem percurso medido, a cotação por bairros não cobra quilómetros.

O **Básico** passou a incluir **uma entrega por 150 MT** na [migração 0017](api/db/0017_pacote_e_avisos.sql). Os direitos já adquiridos mantêm-se. Uma viagem abrangida por um pacote activo consome uma unidade sem abrir outro pagamento. O cancelamento permitido restitui a unidade. Fora da cobertura do pacote, a modalidade precisa de tarifa publicada.

### Registar e activar um estafeta

1. Em **Estafetas → Registar estafeta**, crie a conta ou indique o telemóvel de uma conta existente. A associação preserva a palavra-passe. O super administrador pode escolher **Registar interno** para uma pessoa sem comissão por viagem.
2. Em **Anexar documento**, escolha o tipo de ficheiro. Para uma bicicleta são necessários BI e fotografia. Para uma motorizada são também necessários carta de condução e livrete da motorizada.
3. Abra **Rever** para cada documento. Ao aprovar o último documento obrigatório, o super administrador pode escolher **Aprovar e activar estafeta**. Confira o veículo antes de confirmar. Também pode concluir a aprovação pela ficha depois da revisão individual.
4. Para mudar o vínculo de uma pessoa sem tarefas em curso, abra a ficha, seleccione **Alterar vínculo** e confirme em **Guardar vínculo**. Os ganhos anteriores ficam intactos.

### Pagamentos e carteiras

A [configuração da PaySuite](docs/CLOUDFLARE.md#configurar-a-paysuite) controla a disponibilidade do checkout. A activação dos movimentos da carteira é independente. A confirmação de um pagamento exige verificação da transacção pelo servidor.

| Onde consultar | O que aparece |
| --- | --- |
| **Financeiro → Carteira principal** | Entradas brutas, taxa estimada da PaySuite, remuneração dos estafetas, ajustes, reservas e limite de levantamento da LevaGo. O super administrador pode consultar o extracto da PaySuite e usar **Levantar** quando os movimentos estão activos. |
| **Carteiras dos estafetas → Ver viagens** | Entregas concluídas, valores por liquidar, transferidos para a carteira e liquidados directamente. Os depósitos pessoais ficam fora deste resumo. |
| **Minha carteira → Ganhos por viagem** | Cada estafeta vê as suas próprias entregas, o valor recebido e o estado da liquidação. |

Em **Ajustar taxas**, simule uma entrega antes de guardar. O independente recebe a percentagem complementar à da LevaGo, o próprio recebe o valor contratado por entrega e o interno recebe zero de comissão. A estimativa da PaySuite é configurada separadamente e fica associada ao pagamento quando este é iniciado. Uma taxa de levantamento do prestador pode reduzir o montante recebido. Veja [Carteiras e taxas](docs/CARTEIRA.md) para o cálculo e as permissões.

### Documentos e ocorrências

Em **Perfil**, clientes e estafetas podem guardar ou remover a fotografia da conta. Os documentos do estafeta ficam em **Candidatura e documentos**. Use **Reportar problema** para juntar até seis imagens ou PDFs por envio. Cada PDF pode ter até 4 MB. A recolha e a entrega aceitam apenas fotografias da embalagem. Partilhe cada código de confirmação só com a pessoa que o deve usar e no momento indicado.

## Instalação e publicação

| Componente | Tecnologia e guia |
| --- | --- |
| [web/](web/) e [functions/](functions/) | React, PWA e API em `/v1` no Cloudflare Pages. [Publicação por ZIP ou por GitHub](docs/CLOUDFLARE.md). |
| [api/](api/) | Hono, Cloudflare Workers e PostgreSQL no Neon. O Worker autónomo executa as tarefas agendadas a cada 15 minutos. |
| [mobile/](mobile/) | Flutter para Android, com o identificador `mz.levago.levago.nova`. [Preparar e verificar o APK](mobile/README.md) ou [gerar o AAB para a Google Play](docs/google-play/README.md). |

O ZIP do Pages contém o site e a API. Uma alteração nativa no Android, como o nome no ecrã do telemóvel ou a configuração do Firebase, requer uma nova compilação assinada.

### Base de dados e ambientes

Na raiz do repositório, use Node.js 22 e `npm ci`. Antes da publicação manual, defina `DATABASE_URL` no ambiente seguro do terminal e execute `npm run db:migrate -w api`. O comando aplica apenas as [migrações](api/db/) pendentes, por ordem, e regista cada uma em `schema_migrations`.

| Migração | Efeito |
| --- | --- |
| [0017](api/db/0017_pacote_e_avisos.sql) | Pacote Básico e avisos de pedidos. |
| [0018](api/db/0018_isolar_sandbox.sql) | Isolamento dos movimentos de Sandbox e Live. |
| [0019](api/db/0019_taxas_paysuite_adm.sql) | Taxa de recebimento no cálculo do limite da carteira principal. |
| [0020](api/db/0020_estafetas_internos.sql) | Vínculo interno, remuneração por viagem e taxa de recebimento ajustável. |

Em produção, use `ENVIRONMENT=production` e apenas `db:migrate`. Os relatórios e as liquidações devem consultar as vistas `payment_intents`, `subscriptions`, `invoices`, `refunds`, `express_credits` e `earnings_ledger`. Se o isolamento detectar recebimentos reais ou ganhos já transferidos nos registos a separar, a transacção é interrompida para reconciliação. O modo Live da LevaGo, por si só, não confirma a modalidade da conta PaySuite.

### Primeiro administrador

Crie uma conta em [Registo](https://levago.pages.dev/cliente/registo) na instalação pretendida. Com `DATABASE_URL` dessa instalação, substitua o número de exemplo pelo da conta autorizada e execute uma única vez na raiz do projecto.

```bash
npm run make-admin -w api -- +258841234567
```

O comando atribui os papéis de administrador e super administrador. Entre em `/admin` com as credenciais da conta. O registo é directo e o e-mail é opcional. A [recuperação de acesso](docs/CLOUDFLARE.md#registo-e-recuperação-de-acesso) usa o e-mail associado ou SMS para contas só com telemóvel.

## Desenvolvimento local

Use uma base PostgreSQL vazia e exclusiva para desenvolvimento, sem credenciais, clientes nem movimentos de produção. Em desenvolvimento e staging a API desliga a PaySuite.

```bash
npm ci
cp -n api/.env.example api/.env.local
cp -n web/.env.example web/.env.local
```

Ajuste `api/.env.local` para a base local e confirme `ENVIRONMENT=dev`. Na raiz, carregue o mesmo ficheiro nos comandos de preparação da base.

```bash
(cd api && node --env-file=.env.local --import tsx scripts/migrate.ts --seed)
npm run dev:api
```

Noutro terminal, execute `npm run dev:web`. A API fica em `http://localhost:8787` e o site em `http://localhost:5173`.

### Testes

```bash
npm run typecheck -w api
npm test
python3 -B mobile/tool/test_prepare_apk.py
npx playwright install chromium
TEST_DATABASE_URL='postgres://postgres@localhost:5432/postgres' npm run test:e2e -w api
```

A conta de testes precisa de poder criar uma base temporária. Os testes de pagamentos usam respostas simuladas. Para repetir o fluxo no ambiente do Worker, defina também `E2E_RUNTIME=workers` e `E2E_DB_DRIVER=http`. Consulte o [fluxo de testes](.github/workflows/test.yml).

Guarde tokens, chaves de assinatura, credenciais de serviço e ligações privadas fora do repositório. As palavras-passe usam PBKDF2 e apenas o resumo do token de sessão fica guardado. A LevaGo não guarda o PIN da carteira móvel.
