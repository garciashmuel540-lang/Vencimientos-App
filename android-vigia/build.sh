#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export JAVA_HOME="${JAVA_HOME_17_X64:-$JAVA_HOME}"
export PATH="$JAVA_HOME/bin:$PATH"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
test -n "$SDK"
mkdir -p out build/classes build/dex
"$SDK/cmdline-tools/latest/bin/sdkmanager" "platforms;android-35" "build-tools;35.0.0"
BT="$SDK/build-tools/35.0.0"
JAR="$SDK/platforms/android-35/android.jar"
"$BT/aapt2" link -I "$JAR" --manifest AndroidManifest.xml --java build --version-code "${GITHUB_RUN_NUMBER:-1}" --version-name "1.0.${GITHUB_RUN_NUMBER:-1}" -o build/base.apk
javac -source 8 -target 8 -classpath "$JAR" -d build/classes MainActivity.java
"$BT/d8" --lib "$JAR" --output build/dex $(find build/classes -name '*.class')
(cd build/dex && zip -q ../base.apk classes.dex)
"$BT/zipalign" -f 4 build/base.apk build/aligned.apk
keytool -genkeypair -keystore build/preview.jks -storepass android -keypass android -alias preview -keyalg RSA -keysize 2048 -validity 365 -dname "CN=Vigia Preview"
"$BT/apksigner" sign --ks build/preview.jks --ks-pass pass:android --key-pass pass:android --out out/Vigia.apk build/aligned.apk
"$BT/apksigner" verify out/Vigia.apk
