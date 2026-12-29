#!/usr/bin/env bash
# Assina apenas a aplicação principal LevaGo 2.0. Executar na máquina que guarda a chave.
set -euo pipefail
umask 077
src=${1:?Indique o aligned.apk gerado pelo fluxo APK Android}
key=${2:?Indique a chave PKCS12 da LevaGo 2.0}
out=${3:?Indique o novo APK de destino}
[[ -f "$src" && -f "$key" && ! -e "$out" && "$out" == *.apk ]] || {
  echo 'Confirme a origem, a chave e o nome de destino. Não substitua um APK existente.' >&2
  exit 1
}
expected=$(cat "$(dirname "$0")/nova_cert.sha256")
identity=$(aapt2 dump badging "$src")
grep -Fq "package: name='mz.levago.levago.nova' " <<< "$identity" || {
  echo 'O APK não pertence à LevaGo 2.0.' >&2
  exit 1
}
if apksigner verify "$src" >/dev/null 2>&1; then
  echo 'É necessário usar o ficheiro sem assinatura do GitHub.' >&2
  exit 1
fi
IFS= read -rs -p 'Palavra-passe da chave da LevaGo 2.0: ' LEVAGO_NOVA_PASSWORD
export LEVAGO_NOVA_PASSWORD
printf '\n' >&2
actual=$(keytool -exportcert -keystore "$key" -alias levago-nova -storepass:env LEVAGO_NOVA_PASSWORD | sha256sum | cut -d' ' -f1)
[[ "$actual" == "$expected" ]] || { echo 'O certificado da LevaGo 2.0 não coincide.' >&2; exit 1; }
tmp=$(mktemp -d "$(dirname "$out")/levago.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
apksigner sign --ks "$key" --ks-key-alias levago-nova --ks-pass env:LEVAGO_NOVA_PASSWORD \
  --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false \
  --out "$tmp/signed.apk" "$src"
unset LEVAGO_NOVA_PASSWORD
apksigner verify --verbose --print-certs "$tmp/signed.apk" | tee "$tmp/verify"
apksigner verify --print-certs-pem "$tmp/signed.apk" > "$tmp/cert.pem"
openssl x509 -in "$tmp/cert.pem" -outform DER -out "$tmp/cert.der"
echo "$expected  $tmp/cert.der" | sha256sum -c -
grep -Fxq 'Number of signers: 1' "$tmp/verify"
grep -Eq '^Verified using v2 scheme .*: true$' "$tmp/verify"
grep -Eq '^Verified using v3 scheme .*: true$' "$tmp/verify"
mv "$tmp/signed.apk" "$out"
sha256sum "$out"
