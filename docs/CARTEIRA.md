# Carteiras da LevaGo

## Super administrador

Em **Financeiro → Carteira principal**, o primeiro separador mostra o extracto devolvido pela chave actual da PaySuite. Apenas uma sessão da administração com o papel de super administrador pode abrir a carteira principal, importar o extracto, autorizar pedidos ou movimentar os fundos da LevaGo.

Nos dois separadores, **Limite de levantamento da LevaGo** mostra as entradas brutas de encomendas e pacotes confirmados pela PaySuite. **Taxas PaySuite** é a estimativa de recebimento arredondada ao centavo em cada pagamento. **Taxa dos estafetas** soma os ganhos das viagens concluídas. Os ajustes aparecem em separado. Cada parcela reduz o limite da empresa uma única vez. O cliente continua a pagar o preço original. A PaySuite poderá aplicar uma taxa adicional ao efectuar o levantamento.

1. Abra **Extracto PaySuite** e carregue em **Sincronizar**. Confira as datas de leitura dos pagamentos, levantamentos e reembolsos. A leitura automática do painel percorre até dez páginas de cada recurso de cada vez. Se ainda houver páginas, volte a sincronizar. Quando a consulta falha, a última leitura é conservada e assinalada.
2. Compare o resultado com o painel oficial. **Entradas menos saídas confirmadas** soma os pagamentos confirmados e desconta levantamentos e reembolsos confirmados. Os três quadros separam confirmados, pendentes e falhados por direcção. A [API pública da PaySuite](https://paysuite.tech/docs/) não documenta uma consulta directa do saldo disponível nem todas as taxas e ajustes. O valor calculado pode diferir do saldo líquido. Se a PaySuite partilhar o histórico da conta entre chaves, o extracto pode incluir outras aplicações.
3. Abra **LevaGo** para conferir os movimentos locais, incluindo encomendas, pacotes, depósitos, levantamentos e reembolsos. Ao valor das vendas após a taxa somam-se os depósitos confirmados da empresa. A LevaGo deduz os reembolsos e levantamentos pendentes ou confirmados e exclui a remuneração dos estafetas. Depósitos pessoais e movimentos externos sem vínculo local não financiam o limite. Um reembolso manual deve usar a referência ou o identificador da devolução efectuada na PaySuite para evitar uma dupla reserva.
4. Antes de activar, confirme que a chave da LevaGo permite criar pagamentos e levantamentos, que leu os custos, que a conta está habilitada para a actividade prevista e que o saldo líquido cobre os fundos dos utilizadores. Para ligar, escolha **Activar depósitos e levantamentos** e confirme a palavra-passe da LevaGo. A activação vale para a versão da configuração e a chave em uso. A carteira volta ao modo de consulta quando a configuração muda. **Pausar movimentos** impede novos pedidos e autorizações. As consultas e a confirmação das operações anteriores continuam.
5. Em **Levantamentos a autorizar**, verifique o titular, número registado, valor e referência. Autorizar envia a transferência à PaySuite. Recusar liberta a reserva. Para levantar da conta principal, indique o titular e o número de destino. A confirmação com a palavra-passe envia o pedido directamente.

### Exemplo de cálculo

Numa venda confirmada de 100 MT com taxa estimada de 6%, a parcela da PaySuite é de 6 MT. Se o independente tiver direito a 20% do preço da viagem, recebe 20 MT e a parcela da LevaGo é de 74 MT. Com um interno, a comissão é zero e ficam 94 MT para a plataforma. O exemplo assume uma única venda avulsa, sem ajustes, reservas ou custos de levantamento. Os valores efectivos dependem das definições guardadas para cada operação.

## Vínculos e taxas

Em **Estafetas → Registar interno**, o super administrador pode inscrever um estafeta interno. A candidatura passa pela aprovação habitual. Para mudar uma ficha existente, abra **Estafetas → Abrir → Alterar vínculo** e confirme em **Guardar vínculo**. Conclua as tarefas em curso antes da mudança. O histórico de ganhos mantém-se.

Em **Carteira principal → Ajustar taxas**, use o simulador para conferir a repartição de uma entrega antes de guardar.

- **Independente** recebe a percentagem que sobra após deduzir a percentagem da LevaGo do preço da viagem. A taxa da PaySuite fica a cargo da plataforma.
- **Próprio** recebe o valor em MT estipulado por entrega.
- **Interno** tem a viagem registada com zero de comissão.

**Guardar comissão** aplica a percentagem e o valor fixo às novas encomendas. **Guardar taxa PaySuite** permite ao super administrador ajustar a estimativa local para pagamentos iniciados daí em diante. O acordo comercial na PaySuite permanece inalterado. Para rever os preços por época, abra **Tarifas de entrega**.

Em **Carteira principal → Carteiras dos estafetas → Ver viagens**, o super administrador pode consultar os ganhos por viagem, os ajustes e as parcelas por liquidar, já transferidas para a carteira ou liquidadas directamente. Esta consulta exclui os depósitos pessoais. Use **Levantar** na carteira principal apenas para fundos disponíveis da LevaGo.

## Clientes e estafetas

Abra **Perfil → Minha carteira**. O estafeta vê os valores das suas entregas concluídas em **Ganhos por viagem**. Os estafetas também podem entrar por **Ganhos** e transferir os ganhos por liquidar. Uma parcela transferida deixa de estar disponível para liquidação manual. Cada carteira pessoal é independente, incluindo quando a mesma pessoa tem os dois perfis.

- Em **Depositar**, introduza o valor em meticais. O checkout abre na PaySuite. O saldo só muda após a confirmação pela API.
- Em **Levantar**, confira o valor, o titular e o número móvel da conta. A LevaGo usa M-Pesa para 84 e 85, e-Mola para 86 e 87 e mKesh para 82 e 83. Introduza a palavra-passe da LevaGo. Nunca forneça o PIN da carteira móvel.
- Um pedido em análise reserva o valor. Um levantamento confirmado mantém o débito e uma recusa liberta a reserva. Se a rede falhar, use **Verificar estado** e guarde a referência antes de iniciar outra operação.

## Operação técnica

A migração `0014_carteiras.sql` cria o registo de movimentos, as reservas e o extracto por chave. O servidor guarda montantes em centavos. A referência original e a chave de idempotência protegem contra envios repetidos. A confirmação consulta o identificador, referência, valor, estado e, nos levantamentos, método e beneficiário. Só o estado `completed` confirma. A ausência de resposta mantém a reserva. Uma divergência deve ser conferida com o prestador.

Após `0019_taxas_paysuite_adm.sql`, aplique `0020_estafetas_internos.sql` antes de publicar. A migração conserva os 6% nas tentativas de pagamento existentes. As novas tentativas guardam a taxa em vigor. Cada nova encomenda guarda a remuneração contratual e a percentagem do independente. O aceite fixa o vínculo para a viagem. Tanto a API do painel como a função `wallet_available` usam `wallet_admin_summary` para a carteira principal. O cálculo abrange as vendas anteriores e preserva os valores brutos, o extracto do prestador e as carteiras pessoais.

O [webhook já usado pela LevaGo](CLOUDFLARE.md#configurar-a-paysuite) valida a assinatura e consulta o prestador. O agendador do Worker corre a cada 15 minutos. Cada ciclo pode verificar quatro movimentos pendentes e ler uma página por recurso. No Pages, a execução depende de tráfego. A API da carteira não devolve tokens nem o segredo do webhook.

Os testes usam PostgreSQL descartável, Chromium e respostas simuladas do prestador. O envio de fundos reais depende da activação pelo super administrador e das permissões da PaySuite.
