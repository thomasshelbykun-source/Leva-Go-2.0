#!/usr/bin/env bash
set -euo pipefail
apk=${1:?Indique o APK}
package=${2:?Indique o identificador do pacote}
previous=${3:?Indique o APK anterior}
build=${4:-$GITHUB_RUN_NUMBER}
# O APK assinado deve actualizar a 2.0.39. A cópia do emulador usa outra
# chave e só pode testar uma instalação limpa ao lado da aplicação antiga.
if [[ -n "${4:-}" ]]; then
  previous_package=mz.levago.levago.nova
  previous_version=2.0.39
else
  previous_package=mz.levago.levago
  previous_version=2.0.29
fi
# Esperar que a instalação termine antes de carregar as bibliotecas nativas.
diagnosticar_falha() {
  adb logcat -d -b crash -t 100 || true
  adb logcat -d -t 250 AndroidRuntime:E flutter:E ActivityManager:W '*:S' || true
}
trap diagnosticar_falha ERR
adb install --no-incremental "$previous"
adb shell dumpsys package "$previous_package" | grep -F "versionName=$previous_version"
adb install --no-incremental -r "$apk"
adb shell dumpsys package "$package" | grep -F "versionName=2.0.$build"
if [[ "$package" != "$previous_package" ]]; then
  adb shell dumpsys package "$previous_package" | grep -F "versionName=$previous_version"
fi
component=$(adb shell cmd package resolve-activity --brief "$package" | tr -d '\r' | tail -1)
[[ "$component" == "$package/"* ]]
timeout 60 adb shell am start -W -n "$component" | tee "$RUNNER_TEMP/levago-start.log"
grep -q 'Status: ok' "$RUNNER_TEMP/levago-start.log"
for attempt in {1..30}; do
  adb shell pidof "$package" >/dev/null
  if adb shell uiautomator dump /sdcard/levago-test.xml >/dev/null 2>&1 &&
     adb shell cat /sdcard/levago-test.xml | grep 'android.webkit.WebView' >/dev/null; then
    exit 0
  fi
  sleep 2
done
diagnosticar_falha
echo "A aplicação não mostrou a WebView." >&2
exit 1
