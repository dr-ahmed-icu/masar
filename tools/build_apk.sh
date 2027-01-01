#!/bin/bash
# Build the Masar APK without Gradle: aapt2 -> javac -> d8 -> zipalign -> apksigner
set -e

SDK=/tmp/android-sdk
BT=$SDK/build-tools/34.0.0
PLATFORM=$SDK/platforms/android-34/android.jar
export JAVA_HOME=/tmp/jdk-17.0.21.1+2
export PATH=$JAVA_HOME/bin:$PATH

ROOT=/workspace/masar
APP=$ROOT/android
WEB=$ROOT/web
OUT=$ROOT/build
VERCODE=${1:-1}
VERNAME=${2:-1.0.0}
KEYSTORE=${KEYSTORE:-$ROOT/keys/masar-release.jks}
KS_PASS=${KS_PASS:-}

rm -rf "$OUT"
mkdir -p "$OUT/compiled" "$OUT/classes" "$OUT/dex"

# assets = the web build
rm -rf "$APP/assets"
mkdir -p "$APP/assets"
cp -r "$WEB/." "$APP/assets/"
# the service worker is only for the https web version
rm -f "$APP/assets/sw.js"

echo "== aapt2 compile"
"$BT/aapt2" compile --dir "$APP/res" -o "$OUT/compiled/res.zip"

echo "== aapt2 link"
"$BT/aapt2" link \
  -o "$OUT/base.apk" \
  -I "$PLATFORM" \
  --manifest "$APP/AndroidManifest.xml" \
  -R "$OUT/compiled/res.zip" \
  -A "$APP/assets" \
  --java "$OUT/gen" \
  --min-sdk-version 24 \
  --target-sdk-version 34 \
  --version-code "$VERCODE" \
  --version-name "$VERNAME" \
  --auto-add-overlay

echo "== javac"
find "$APP/java" -name '*.java' > "$OUT/sources.txt"
javac -nowarn -source 11 -target 11 -classpath "$PLATFORM" -d "$OUT/classes" @"$OUT/sources.txt" 2>&1 | grep -v 'bootstrap class path' || true

echo "== d8"
find "$OUT/classes" -name '*.class' > "$OUT/classlist.txt"
"$BT/d8" --min-api 24 --lib "$PLATFORM" --output "$OUT/dex" @"$OUT/classlist.txt"

echo "== package dex"
cd "$OUT/dex" && zip -q -u "$OUT/base.apk" classes.dex && cd "$ROOT"

echo "== zipalign"
"$BT/zipalign" -p -f 4 "$OUT/base.apk" "$OUT/aligned.apk"

echo "== sign"
if [ ! -f "$KEYSTORE" ]; then
  mkdir -p "$(dirname "$KEYSTORE")"
  keytool -genkeypair -v -keystore "$KEYSTORE" -alias masar -keyalg RSA -keysize 2048 \
    -validity 12000 -storetype PKCS12 -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -dname "CN=Masar, O=Dr Ahmed, C=EG" >/dev/null 2>&1
  echo "created keystore $KEYSTORE"
fi
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass "pass:$KS_PASS" --key-pass "pass:$KS_PASS" \
  --min-sdk-version 24 --out "$OUT/masar-$VERNAME.apk" "$OUT/aligned.apk"

"$BT/apksigner" verify --print-certs "$OUT/masar-$VERNAME.apk" | head -6
ls -la "$OUT/masar-$VERNAME.apk"
echo "OK"
