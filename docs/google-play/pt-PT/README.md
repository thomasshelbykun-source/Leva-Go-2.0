# LevaGo – Entregas em Quelimane

Envia encomendas, pede recolhas e acompanha cada entrega em Quelimane.

![Imagem promocional com um estafeta da LevaGo em primeiro plano e o título Entregas em Quelimane](images/featureGraphic.png)

## Ficha em português

O texto dirige-se a quem envia e recebe encomendas em Quelimane e apresenta a área de estafeta. Usar a localização **Português (Portugal)** na Play Console para este conjunto em português de Moçambique. A edição Android é `mz.levago.levago.nova`.

| Campo na Play Console | Ficheiro | Dimensão |
| --- | --- | --- |
| Nome da app | [Título](title.txt) | 30 de 30 caracteres |
| Descrição breve | [Resumo](short_description.txt) | 70 de 80 caracteres |
| Descrição completa | [Texto integral](full_description.txt) | 1 748 de 4 000 caracteres |
| Ícone | [PNG do projecto Android](images/icon.png) | 512 × 512 |
| Imagem promocional | [PNG](images/featureGraphic.png) · [Fonte HTML](promocao.html) | 1024 × 500 |

## Capturas para telemóvel

| 1 · Boas-vindas | 2 · Área do cliente | 3 · Bairros |
| --- | --- | --- |
| [![Ecrã de boas-vindas com as opções de criar conta e entrar](images/phoneScreenshots/01-quelimane.png)](images/phoneScreenshots/01-quelimane.png) | [![Viagens disponíveis e atalhos para envio, recolha e acompanhamento](images/phoneScreenshots/02-entregas.png)](images/phoneScreenshots/02-entregas.png) | [![Escolha de Icídua para recolha e Coalane para entrega](images/phoneScreenshots/03-bairros.png)](images/phoneScreenshots/03-bairros.png) |

| 4 · Serviço | 5 · Recolha | 6 · Área do estafeta |
| --- | --- | --- |
| [![Escolha da hora e comparação das opções Normal e Expressa](images/phoneScreenshots/04-servico.png)](images/phoneScreenshots/04-servico.png) | [![Pedido de recolha de um artigo já pago ou reservado num restaurante](images/phoneScreenshots/05-recolha.png)](images/phoneScreenshots/05-recolha.png) | [![Entrada e candidatura na área do estafeta](images/phoneScreenshots/06-estafeta.png)](images/phoneScreenshots/06-estafeta.png) |

São capturas directas da interface web carregada pela aplicação, com `?app=android`, Chromium em modo móvel e base de dados local. Foram usadas contas fictícias, com e sem pacote, e uma activação simulada. Os ficheiros estão em PNG RGB, 1080 × 1920, sem molduras nem sobreposição de publicidade. O grafismo usa o recurso [hero-cliente.webp](../../../web/public/img/hero-cliente.webp) e o símbolo da aplicação. O ícone é uma cópia de [mobile/assets/icon.png](../../../mobile/assets/icon.png).

## Validação antes de submeter

- Comparar as capturas com o AAB instalado na faixa interna. Confirmar horários, validade dos pacotes, opções, estimativas e direitos de utilização das imagens. Renovar as capturas se houver diferenças.
- Confirmar o email de apoio que ficará público e escolher a categoria na Play Console. A sugestão inicial é **Negócios** pelo serviço de logística local. A ficha não contém credenciais, dados pessoais dos titulares nem contactos privados.
- Verificar a [política de privacidade](https://levago.pages.dev/privacidade) e a [página de eliminação](https://levago.pages.dev/eliminar-conta) fora da app após publicar a correcção. Garantir que as duas páginas abrem o conteúdo certo sem sessão, sem redireccionar para o início.
- Rever a declaração de Segurança dos dados com base na versão final e nos serviços ligados. Conferir identificação, contactos, endereços e localização, documentos, fotografias, mensagens, encomendas, carteira e pagamentos. Conferir as permissões de localização do manifesto gerado, a partilha com prestadores e os prazos de retenção. A descrição da loja não substitui essa declaração.
- Configurar o acesso dos revisores em ambiente controlado, com instruções para as áreas de cliente e de estafeta. Manter as credenciais exclusivamente no canal privado da Play Console e evitar entregas e movimentos reais.
- Confirmar a verificação da organização, assinatura do AAB, classificação etária, público-alvo, publicidade e declarações aplicáveis às funções financeiras. A submissão e a publicação dependem da Play Console.

Para repetir os controlos de tamanho e formato, executar `node docs/google-play/pt-PT/verificar.mjs` na raiz do repositório.

[Orientações da Google sobre recursos de pré-visualização](https://support.google.com/googleplay/android-developer/answer/9866151) · [Criar e configurar a app](https://support.google.com/googleplay/android-developer/answer/9859152)
