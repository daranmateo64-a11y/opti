#!/usr/bin/env bash
# Arma el APK de Optimizá sin Gradle: aapt2 + javac + d8 + apksigner.
# Uso: ANDROID_HOME=... KEYSTORE=ruta.jks KEYSTORE_PASS=... ./build.sh
# El keystore NO va en el repositorio: con él se firman las actualizaciones.
set -euo pipefail
cd "$(dirname "$0")"
BT="$ANDROID_HOME/build-tools/35.0.0"
JAR="$ANDROID_HOME/platforms/android-35/android.jar"
OUT=build
rm -rf "$OUT" && mkdir -p "$OUT/res" "$OUT/gen" "$OUT/classes" "$OUT/dex"

# Íconos a partir del ícono de la app web.
for d in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
  mkdir -p "$OUT/res-src/mipmap-${d%%:*}"
  python3 -c "from PIL import Image; Image.open('../icons/icon-512.png').resize((${d##*:},${d##*:}), Image.LANCZOS).save('$OUT/res-src/mipmap-${d%%:*}/ic_launcher.png')"
done

"$BT/aapt2" compile --dir "$OUT/res-src" -o "$OUT/res/res.zip"
"$BT/aapt2" link -o "$OUT/base.apk" -I "$JAR" --manifest AndroidManifest.xml --java "$OUT/gen" "$OUT/res/res.zip"
javac -source 11 -target 11 -encoding UTF-8 -classpath "$JAR" -d "$OUT/classes" $(find src "$OUT/gen" -name '*.java') 2>&1 | grep -v "warning: \[options\]" || true
"$BT/d8" --release --min-api 24 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
cp "$OUT/base.apk" "$OUT/unsigned.apk"
(cd "$OUT/dex" && zip -q ../unsigned.apk classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass "pass:$KEYSTORE_PASS" --out "$OUT/optimiza.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify "$OUT/optimiza.apk"
echo "$OUT/optimiza.apk"
