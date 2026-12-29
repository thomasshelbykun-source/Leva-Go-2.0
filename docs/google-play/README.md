# LevaGo 2.0 na Google Play

A referência é a [versão 2.0.39](https://github.com/thomasshelbykun-source/Leva-Go-2.0/releases/tag/apk-nova-39), publicada em 23 de dezembro. O objetivo do primeiro teste interno é atualizar esta edição sem desinstalar e conservar a sessão e as encomendas da conta de teste.

| Verificação | Referência |
| --- | --- |
| Identificador | `mz.levago.levago.nova` |
| Último APK desta edição conferido | 2.0.39, código 39 |
| Assinatura de distribuição | [Impressão digital do certificado](../../mobile/tool/nova_cert.sha256) |
| Android | API mínima 24, alvo 36 |
| Arquiteturas | arm64-v8a, armeabi-v7a e x86_64 |
| Localização | Aproximada e precisa durante a utilização |
| Alinhamento do APK 2.0.39 | ZIP compatível com 16 KB. As bibliotecas de 64 bits têm segmentos alinhados a 64 KB. Repetir a verificação nos APKs gerados pela Play. |

A edição antiga 2.0.29 usa outro identificador. Pode coexistir com a 2.0.39, mas os dados locais e as sessões ficam separados.

## Preparar o pacote

1. Configurar o [Firebase da LevaGo 2.0](../AVISOS.md) para a exportação. Rever o [fluxo da Play](../../.github/workflows/play-bundle.yml) e executar `python3 -B scripts/google-play/test_check_bundle.py`. O ensaio de pull request usa o número 45 apenas para validar a compilação. A versão de lançamento ainda está por escolher.
2. Depois da integração, conferir o maior código já utilizado na Play e nas distribuições dessa edição. Em **Actions → LevaGo 2.0 · Google Play → Run workflow**, selecionar `main` e indicar um código superior. A referência fixa protege contra a reutilização do 39. Os códigos posteriores devem ser verificados antes de cada execução.
3. Conferir o resultado de `bundletool validate`, o manifesto e a soma SHA-256 no registo da execução. Só uma execução manual em `main` exporta o AAB sem assinatura. O artefacto expira em três dias. O repositório é público. Nunca incluir chaves, contas de teste ou documentos no artefacto.
4. Validar o ficheiro em privado, assinar o AAB com a chave de carregamento e verificar a assinatura com `jarsigner`. Na primeira configuração do [Play App Signing](https://developer.android.com/studio/publish/app-signing), preservar a chave de distribuição da 2.0.39 para que a loja possa atualizar a app instalada. Conferir a impressão digital do **certificado de assinatura da aplicação** na consola antes de distribuir.
5. Usar a faixa de testes internos com um aparelho que já tenha a 2.0.39. Confirmar instalação por cima, arranque, sessão, atualização e reinstalação limpa. Voltar a testar a 2.0.29 separadamente.

## Confirmar antes de pedir revisão

- [ ] Validar a organização na Play Console. Preparar a ficha em português, o ícone, a imagem promocional e capturas reais de cliente e estafeta sem dados pessoais.
- [ ] Rever a [política de privacidade](https://levago.pages.dev/privacidade) e os prazos de conservação. Conferir a identificação do responsável, o canal de apoio e a correspondência com a declaração de Segurança dos dados.
- [ ] Confirmar um caminho visível de eliminação de conta para cliente e estafeta e um endereço público para fazer o pedido fora da app. A API aceita os dois perfis. A opção **Eliminar conta** foi localizada no perfil do cliente. Verificar o tratamento de encomendas e saldos pendentes.
- [ ] Preparar contas de demonstração, instruções para o revisor e dados fictícios. A WebView aponta para o serviço em produção. Evitar encomendas, transferências e cobranças reais nos testes.
- [ ] Conferir localização aproximada e precisa, recusa da permissão, envio de fotografias e documentos, notificações, perda de rede e retoma. Descrever a recolha de dados de contacto e destinatário, percursos, encomendas, pagamentos e fornecedores conforme o serviço efetivo.
- [ ] Rever as declarações de funcionalidades financeiras da carteira e a classificação etária. Validar os pagamentos de serviços físicos de entrega e os fluxos de reembolso.
