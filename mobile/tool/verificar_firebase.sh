#!/usr/bin/env bash
# Verificar o resultado da optimização Android sem mostrar os valores das chaves.
set -euo pipefail
sdk=${1:?Faltam as ferramentas Android}
apk=${2:?Falta o APK da LevaGo 2.0}
resources=$(mktemp)
trap 'rm -f "$resources"' EXIT
"$sdk/aapt2" dump resources "$apk" > "$resources"
for name in google_app_id google_api_key gcm_defaultSenderId project_id; do
  grep -Fq "string/$name" "$resources" || { echo "Falta o recurso Firebase $name." >&2; exit 1; }
done
grep -Fq '"leva-go-12345"' "$resources" || { echo 'Projecto Firebase incorrecto.' >&2; exit 1; }
