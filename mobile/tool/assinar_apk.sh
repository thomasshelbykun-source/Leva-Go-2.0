#!/usr/bin/env bash
# A compilação termina antes de carregar a chave. Nunca passar passwords em argumentos.
set -euo pipefail
umask 077
mode=${1:?Indique o tipo de assinatura}
unsigned=${2:?Falta o APK alinhado}
apk=${3:?Falta o destino}
tmp=$(mktemp -d "$RUNNER_TEMP/assinatura.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
ks="$tmp/levago.jks"
case "$mode" in
  oficial)
    expected=$(cat tool/release_cert.sha256)
    [[ "$GITHUB_REF" == refs/heads/main && "$GITHUB_EVENT_NAME" != pull_request ]]
    if [[ -n "${SIGNER_SHA256:-}" && $(tr -d '[:space:]:' <<< "$SIGNER_SHA256" | tr '[:upper:]' '[:lower:]') != "$expected" ]]; then
      echo '::error::ANDROID_CERT_SHA256 difere do certificado da versão 2.0.29.'
      exit 1
    fi
    printf '%s' "${KEYSTORE_B64:?Falta o keystore de distribuição}" | base64 --decode > "$ks"
    unset KEYSTORE_B64
    ;;
  teste)
    export ANDROID_KEY_ALIAS=teste
    ANDROID_KEYSTORE_PASSWORD=$(openssl rand -hex 24)
    export ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_PASSWORD="$ANDROID_KEYSTORE_PASSWORD"
    keytool -genkeypair -keystore "$ks" -storepass:env ANDROID_KEYSTORE_PASSWORD -keypass:env ANDROID_KEY_PASSWORD \
      -alias "$ANDROID_KEY_ALIAS" -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=LevaGo Teste"
    expected=$(keytool -exportcert -keystore "$ks" -storepass:env ANDROID_KEYSTORE_PASSWORD -alias "$ANDROID_KEY_ALIAS" | sha256sum | cut -d' ' -f1)
    ;;
  *) exit 2 ;;
esac
actual=$(keytool -exportcert -keystore "$ks" -storepass:env ANDROID_KEYSTORE_PASSWORD -alias "$ANDROID_KEY_ALIAS" | sha256sum | cut -d' ' -f1)
if [[ "$actual" != "$expected" ]]; then
  echo '::error::A chave não corresponde à assinatura da versão instalada. Publicação interrompida.'
  exit 1
fi
"$SDK_TOOLS/apksigner" sign --ks "$ks" --ks-key-alias "$ANDROID_KEY_ALIAS" \
  --ks-pass env:ANDROID_KEYSTORE_PASSWORD --key-pass env:ANDROID_KEY_PASSWORD --out "$apk" "$unsigned"
unset ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_PASSWORD ANDROID_KEY_ALIAS
"$SDK_TOOLS/apksigner" verify --verbose --print-certs "$apk" | tee "$tmp/assinatura.txt"
grep -Fx 'Number of signers: 1' "$tmp/assinatura.txt"
"$SDK_TOOLS/apksigner" verify --print-certs-pem "$apk" > "$tmp/assinatura.pem"
openssl x509 -in "$tmp/assinatura.pem" -outform DER -out "$tmp/assinatura.der"
printf '%s  %s\n' "$expected" "$tmp/assinatura.der" | sha256sum -c -
"$SDK_TOOLS/zipalign" -P 16 -c 4 "$apk"
sha256sum "$apk" >> "$GITHUB_STEP_SUMMARY"
