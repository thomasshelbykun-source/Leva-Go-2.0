#!/usr/bin/env bash
set -euo pipefail
apk=${1:?Indique o APK}
package=${2:?Indique o identificador do pacote}
previous=${3:?Indique o APK 2.0.29}
build=${4:-$GITHUB_RUN_NUMBER}
adb install "$previous"
adb shell dumpsys package mz.levago.levago | grep -F 'versionName=2.0.29'
adb install -r "$apk"
adb shell dumpsys package "$package" | grep -F "versionName=2.0.$build"
if [[ "$package" != mz.levago.levago ]]; then
  adb shell dumpsys package mz.levago.levago | grep -F 'versionName=2.0.29'
fi
component=$(adb shell cmd package resolve-activity --brief "$package" | tr -d '\r' | tail -1)
[[ "$component" == "$package/"* ]]
adb shell am start -W -n "$component" | tee "$RUNNER_TEMP/levago-start.log"
grep -q 'Status: ok' "$RUNNER_TEMP/levago-start.log"
for attempt in {1..30}; do
  adb shell pidof "$package" >/dev/null
  if adb shell uiautomator dump /sdcard/levago-test.xml >/dev/null 2>&1 &&
     adb shell cat /sdcard/levago-test.xml | grep 'android.webkit.WebView' >/dev/null; then
    exit 0
  fi
  sleep 2
done
echo "A aplicação não mostrou a WebView." >&2
exit 1
