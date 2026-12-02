#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

mkdir -p out
case "${1:-preview}" in
  release)
    : "${VIGIA_KEYSTORE_FILE:?Falta la ruta del almacén de firma}"
    : "${VIGIA_KEYSTORE_PASSWORD:?Falta la contraseña de firma}"
    ./gradlew --no-daemon :app:assembleRelease
    cp app/build/outputs/apk/release/app-release.apk out/Vigia.apk
    ;;
  preview)
    ./gradlew --no-daemon :app:assembleDebug
    cp app/build/outputs/apk/debug/app-debug.apk out/Vigia-preview.apk
    ;;
  *)
    echo "Uso: $0 [release|preview]" >&2
    exit 2
    ;;
esac
