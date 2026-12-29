"""Ajusta o projeto Android gerado por «flutter create»: nome, permissões e endereço do site."""
import re
from pathlib import Path

manifest = Path('android/app/src/main/AndroidManifest.xml')
xml = manifest.read_text(encoding='utf-8')
perms = [
    'android.permission.INTERNET',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_COARSE_LOCATION',
]
lines = ''.join(f'    <uses-permission android:name="{p}"/>\n' for p in perms if p not in xml)
xml = re.sub(r'(<manifest[^>]*>\n)', r'\1' + lines, xml, count=1)
xml = re.sub(r'android:label="[^"]*"', 'android:label="LevaGo"', xml, count=1)
# Abrir telefone e WhatsApp a partir da app (Android 11+ exige declarar).
if '<queries>' in xml and 'android.intent.action.DIAL' not in xml:
    xml = xml.replace('<queries>', '<queries>\n        <intent><action android:name="android.intent.action.DIAL"/></intent>\n        <intent><action android:name="android.intent.action.VIEW"/><data android:scheme="https"/></intent>', 1)
if 'AlertMessaging' not in xml:
    xml = xml.replace('</application>', """    <service android:name="mz.levago.levago.AlertMessaging" android:exported="false">
            <intent-filter><action android:name="com.google.firebase.MESSAGING_EVENT"/></intent-filter>
        </service>
    </application>""")
manifest.write_text(xml, encoding='utf-8')
print(xml)

# A actividade da LevaGo mantém a largura do formulário durante gestos de pinça.
activity = Path('android/app/src/main/kotlin/mz/levago/levago/MainActivity.kt')
if not activity.is_file():
    raise SystemExit(f'Actividade Android em falta: {activity}')
activity.write_text(Path('tool/MainActivity.kt').read_text(encoding='utf-8'), encoding='utf-8')

activity.with_name('OrderAlerts.kt').write_bytes(Path('tool/OrderAlerts.kt').read_bytes())
icon = Path('android/app/src/main/res/drawable/ic_pedido.xml')
icon.parent.mkdir(parents=True, exist_ok=True)
icon.write_bytes(Path('tool/ic_pedido.xml').read_bytes())
gradle = Path('android/app/build.gradle.kts')
if 'firebase-messaging' not in gradle.read_text():
    with gradle.open('a') as f:
        f.write("""
dependencies {
    implementation("com.google.firebase:firebase-messaging:24.1.2")
    implementation("androidx.work:work-runtime-ktx:2.10.1")
}
""")

# Room abre a base do WorkManager por reflexão. No modo completo do R8,
# conservar só o nome da classe não protege o construtor sem argumentos.
rules = gradle.with_name('levago-alerts.pro')
rules.write_text("""-keep class androidx.work.impl.WorkDatabase { *; }
-keep class androidx.work.impl.WorkDatabase_Impl { *; }
-keep class mz.levago.levago.AlertWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}
""")
if rules.name not in gradle.read_text():
    with gradle.open('a') as f:
        f.write("""
android {
    buildTypes {
        getByName("release") {
            proguardFiles("levago-alerts.pro")
        }
    }
}
""")
