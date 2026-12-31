# LevaGo 2.0 para Android

A **LevaGo 2.0** é a aplicação principal para clientes, estafetas e administradores. O APK e o pacote da Google Play usam `mz.levago.levago.nova` e dão acesso à [plataforma de produção](https://levago.pages.dev). Mesmo uma cópia de validação pode aceder a dados e pagamentos reais.

A [2.0.39](https://github.com/thomasshelbykun-source/Leva-Go-2.0/releases/tag/apk-nova-39) serve de referência para as actualizações. Preserva o identificador e o [certificado de distribuição](tool/nova_cert.sha256). A antiga 2.0.29 e a LevaGo Teste têm outros identificadores. Quem usa uma dessas aplicações terá de instalar a LevaGo 2.0 em separado e entrar na sua conta. Os rascunhos locais ficam na aplicação de origem.

Nas novas compilações, o nome apresentado no telemóvel é **LevaGo**. O número da versão continua nos detalhes da aplicação. A edição de teste conserva o nome **LevaGo Teste**. A mudança de nome mantém o identificador, a assinatura exigida e a configuração do Firebase.

## Preparar o APK

1. Configura os [avisos do Firebase](../docs/AVISOS.md) apenas para a LevaGo 2.0. O ficheiro de cliente vai na variável de Actions `GOOGLE_SERVICES_JSON`. A conta de serviço fica só no servidor.
2. Em **Actions → APK Android → Run workflow**, escolhe `main` e deixa as opções em branco. O emulador Android 15 usa uma cópia com assinatura descartável. A opção **validar_apenas** faz o teste sem exportar o APK. Se faltar a configuração Android do Firebase, a execução limita-se à validação.
3. Confirma que o número da compilação é superior aos códigos já distribuídos, incluindo os da Google Play. Em **Artifacts**, extrai `aligned.apk` do pacote `LevaGo-2.0.N-sem-assinatura`, disponível durante sete dias. Este ficheiro ainda precisa de assinatura.

## Assinar a LevaGo 2.0

Usa a máquina privada com a chave da 2.0.39, JDK, OpenSSL, `sha256sum`, `aapt2` e `apksigner` no PATH. Na raiz do repositório, substitui N pelo número da compilação e indica o caminho da chave.

```sh
bash mobile/tool/assinar_nova.sh aligned.apk /caminho/LevaGo-nova.p12 LevaGo-2.0.N.apk
```

A palavra-passe é pedida no terminal. O script confere o identificador, o alias `levago-nova`, o certificado e as assinaturas Android v2 e v3. Conserva uma cópia de segurança cifrada da chave e guarda a palavra-passe num gestor de palavras-passe. Mantém ambas fora de mensagens e do repositório.

## Verificar e distribuir

1. Coloca o APK assinado `LevaGo-2.0.N.apk` na pré-versão `apk-nova-N` do GitHub. Em **APK Android → Run workflow**, preenche **verificar_nova** com N. O fluxo confirma o certificado, a versão e o alinhamento. Para as actualizações posteriores à 2.0.39, também verifica os recursos Firebase. O emulador instala a 2.0.39 e abre a aplicação actualizada sem desinstalar a anterior.
2. Confere os [avisos num aparelho real](../docs/AVISOS.md) antes da distribuição. A abertura no emulador por si só não comprova o envio de notificações.
3. Quando a distribuição estiver autorizada, executa o fluxo em `main` com **verificar_nova** igual a N e marca **publicar**. O fluxo repete as verificações e compara o ficheiro com o que foi testado. Só com a plataforma pronta publica a versão `apk-N`, actualiza `apk-latest` e indica o novo número em `app.android_release_build` para o botão de download do site.

A compilação e a verificação por si só mantêm o endereço público em vigor. A Google Play tem um [fluxo próprio](../docs/google-play/README.md) para o mesmo identificador Android.
