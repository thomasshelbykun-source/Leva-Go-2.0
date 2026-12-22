# Android da LevaGo

A aplicação abre [a plataforma oficial](https://levago.pages.dev) para clientes, estafetas e administradores. Mesmo a versão de teste acede aos dados e pagamentos reais.

## Como gerar um APK

Em **Actions → APK Android → Run workflow**, escolhe o ramo `main`. A opção **validar_apenas** gera exclusivamente a versão de teste. Os outros ramos também produzem apenas versões de teste.

| Versão | Identificador Android | Instalação |
| --- | --- | --- |
| LevaGo | `mz.levago.levago` | Actualiza a aplicação oficial com a mesma assinatura. |
| LevaGo Teste | `mz.levago.levago.teste` | Instala em separado, com sessão própria e chave temporária por compilação. |

Se faltar o Secret `ANDROID_KEYSTORE_BASE64`, o GitHub gera automaticamente **LevaGo Teste** e mantém os endereços oficiais. A chave de teste é descartada depois da assinatura. Para mudar entre testes com chaves distintas, poderá ser necessário remover apenas a aplicação **LevaGo Teste**, perdendo a sessão e os rascunhos locais dessa versão. Preserva a instalação da LevaGo oficial.

O ficheiro fica em **Artifacts** no final da execução. O emulador Android 15 instala a versão 2.0.29, confirma a actualização ou a instalação separada e abre a nova aplicação. A publicação oficial continua sujeita às verificações do site, incluindo o tarifário activo.

## Configurar a assinatura oficial

O Android exige a chave privada que assinou a 2.0.29. O ficheiro [release_cert.sha256](tool/release_cert.sha256) contém apenas a impressão digital pública do certificado. Não é possível recuperar a chave privada a partir de um APK. Guarda uma cópia de segurança da chave e das respectivas palavras-passe num local seguro, fora do repositório.

No computador onde guardas a chave original, usa Python 3, o `keytool` do JDK 17 ou superior e o GitHub CLI com uma conta autorizada a gerir os Secrets da LevaGo. Executa os comandos na raiz do repositório. Substitui o caminho e o alias pelos da tua chave.

```sh
gh auth login
python3 mobile/tool/configurar_assinatura.py "/caminho/levago.jks" ALIAS --verificar
python3 mobile/tool/configurar_assinatura.py "/caminho/levago.jks" ALIAS
```

O primeiro comando Python confirma a assinatura localmente. O segundo pede confirmação antes de configurar [os Secrets de Actions](https://github.com/thomasshelbykun-source/Leva-Go-2.0/settings/secrets/actions). O utilitário cria uma cópia temporária PKCS12 que contém só a chave seleccionada e uma nova palavra-passe aleatória. O GitHub CLI cifra os valores antes de os enviar. Se a configuração for interrompida, repete o comando completo antes de compilar.

- `ANDROID_KEYSTORE_BASE64` contém a cópia da chave em Base64.
- `ANDROID_KEY_ALIAS` identifica a chave da cópia.
- `ANDROID_KEYSTORE_PASSWORD` e `ANDROID_KEY_PASSWORD` dão acesso à cópia.

A variável `ANDROID_CERT_SHA256` é opcional. Se estiver definida, tem de coincidir com a impressão da 2.0.29. Se o certificado for diferente ou faltarem as palavras-passe de uma chave configurada, a execução pára antes da distribuição.

Depois, executa **APK Android** no ramo `main` com **validar_apenas** desmarcado. Mantém a chave e as palavras-passe fora de conversas, commits, pedidos de integração e ficheiros de distribuição.
