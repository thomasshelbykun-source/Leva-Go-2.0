"""Regression tests for the Play release gate, without an Android SDK."""
import io
import unittest
import zipfile

from check_bundle import check

MANIFEST = """<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="mz.levago.levago.nova" android:versionName="2.0.45" android:versionCode="45">
    <uses-sdk android:targetSdkVersion="36"/>
    <uses-permission android:name="android.permission.INTERNET"/>
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE"/>
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION"/>
    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION"/>
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS"/>
    <uses-permission android:name="android.permission.WAKE_LOCK"/>
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE"/>
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED"/>
    <uses-permission android:name="com.google.android.c2dm.permission.RECEIVE"/>
    <application/>
</manifest>"""


def fixture(signed=False, omit=None):
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w") as bundle:
        for abi in ("arm64-v8a", "armeabi-v7a", "x86_64"):
            if abi != omit:
                for lib in ("libapp.so", "libflutter.so"):
                    bundle.writestr(f"base/lib/{abi}/{lib}", b"")
        if signed:
            bundle.writestr("META-INF/CERT.SF", b"")
    return archive


class BundleTests(unittest.TestCase):
    def test_accepts_expected_edition(self):
        check(fixture(), io.StringIO(MANIFEST), 45)

    def test_rejects_other_editions(self):
        for suffix in ("", ".teste"):
            with self.subTest(suffix=suffix), self.assertRaisesRegex(ValueError, "Identificador"):
                check(fixture(), io.StringIO(MANIFEST.replace(".nova", suffix)), 45)

    def test_rejects_reused_or_inconsistent_versions(self):
        for code in (39, 44, 2100000001):
            with self.subTest(code=code), self.assertRaises(ValueError):
                check(fixture(), io.StringIO(MANIFEST), code)
        with self.assertRaisesRegex(ValueError, "Versão"):
            check(fixture(), io.StringIO(MANIFEST.replace("2.0.45", "2.0.46")), 45)

    def test_rejects_background_location(self):
        extra = '<uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION"/>'
        with self.assertRaisesRegex(ValueError, "novas permissões"):
            check(fixture(), io.StringIO(MANIFEST.replace("<application/>", extra + "<application/>")), 45)

    def test_rejects_debug_and_older_target(self):
        for old, new in (("<application/>", '<application android:debuggable="true"/>'), ("36", "35")):
            with self.subTest(new=new), self.assertRaises(ValueError):
                check(fixture(), io.StringIO(MANIFEST.replace(old, new)), 45)

    def test_rejects_signed_bundle(self):
        with self.assertRaisesRegex(ValueError, "assinado"):
            check(fixture(signed=True), io.StringIO(MANIFEST), 45)

    def test_requires_all_architectures(self):
        with self.assertRaisesRegex(ValueError, "arm64-v8a"):
            check(fixture(omit="arm64-v8a"), io.StringIO(MANIFEST), 45)


if __name__ == "__main__":
    unittest.main()
