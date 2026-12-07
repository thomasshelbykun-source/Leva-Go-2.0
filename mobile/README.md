# Android da LevaGo

O APK abre o site de cliente, estafeta e administração. O workflow APK Android compila o projecto Flutter e verifica o certificado antes de actualizar o ficheiro de download.

No GitHub, configurar os secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` e `ANDROID_KEY_PASSWORD`. Usar a chave permanente da LevaGo, com cópia de segurança sob controlo do proprietário. Na variável `ANDROID_CERT_SHA256`, colocar a impressão SHA-256 do certificado dessa chave.

As versões de teste 2.0.8 e 2.0.9 têm certificados diferentes. Para migrar desses APKs, confirmar o acesso à conta e guardar dados locais necessários antes da reinstalação. A desinstalação remove a sessão e os rascunhos locais. Entre versões públicas, manter a chave e aumentar o número de compilação.
