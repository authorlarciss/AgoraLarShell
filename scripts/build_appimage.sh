#!/usr/bin/env bash
# Собрать AppImage приложения AgoraLar: Electron-оболочка + middleware (ADR-0031).
#
#   scripts/build_appimage.sh <agoralar-X.Y.Z-linux.tar.zst> [OUT]
#
# Middleware берётся из уже собранного и проверенного архива (`build_bundle.sh`
# продукта): один источник правды, без повторной установки из PyPI.
#
# В конце — самопроверка без дисплея: AppImage распаковывается, внутренний
# `agoralar --help` и `electron --version` должны ответить. Окно проверяет
# человек: headless-раннер GUI не поднимет.
set -euo pipefail

BUNDLE="${1:?нужен middleware-архив agoralar-X.Y.Z-linux.tar.zst}"
OUT="${OUT:-dist}"
VERSION="$(node -p "require('./package.json').version")"
APP_VERSION="$(basename "$BUNDLE" | sed -E 's/^agoralar-([0-9.]+)-linux\.tar\.zst$/\1/')"
[ "$APP_VERSION" != "$(basename "$BUNDLE")" ] || {
  echo "appimage: не удалось прочитать версию из имени $BUNDLE" >&2
  exit 2
}
NAME="agoralar-app-$VERSION-x86_64.AppImage"
APPIMAGETOOL="${APPIMAGETOOL:-}"

work="$(mktemp -d)"
check_dir="$(mktemp -d)"
trap 'rm -rf "$work" "$check_dir"' EXIT

if [ -z "$APPIMAGETOOL" ]; then
  cache="${XDG_CACHE_HOME:-$HOME/.cache}/agoralar"
  mkdir -p "$cache"
  APPIMAGETOOL="$cache/appimagetool-x86_64.AppImage"
  if [ ! -x "$APPIMAGETOOL" ]; then
    curl -fsSL --retry 3 -o "$APPIMAGETOOL.tmp" \
      https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage
    chmod 755 "$APPIMAGETOOL.tmp"
    mv "$APPIMAGETOOL.tmp" "$APPIMAGETOOL"
  fi
fi

appdir="$work/AppDir"
shell_dir="$appdir/usr/lib/agoralar-shell"
mkdir -p "$shell_dir" "$appdir/usr/share" "$appdir/usr/bin" \
  "$appdir/usr/share/icons/hicolor/256x256/apps" \
  "$appdir/usr/share/icons/hicolor/scalable/apps"

echo "appimage: $NAME (middleware $APP_VERSION)"
tar --zstd -xf "$BUNDLE" -C "$appdir/usr/share"
[ -x "$appdir/usr/share/agoralar-$APP_VERSION/bin/agoralar" ] || {
  echo "appimage: в архиве нет usr/share/agoralar-$APP_VERSION/bin/agoralar" >&2
  exit 2
}

# Electron целиком: dist + наше приложение рядом, чтобы app path не зависел от cwd.
cp -a node_modules/electron/dist "$shell_dir/electron"
mkdir -p "$shell_dir/app"
cp electron-main.js package.json "$shell_dir/app/"
cp -a lib "$shell_dir/app/lib"

cat > "$appdir/AppRun" <<'APPRUN'
#!/bin/sh
set -e
if [ -n "${APPDIR:-}" ]; then
  here="$APPDIR"
else
  here="$(CDPATH= cd -- "$(dirname -- "$(readlink -f -- "$0")")" && pwd)"
fi
export AGORALAR_BIN="$here/usr/share/agoralar-__APP_VERSION__/bin/agoralar"
exec "$here/usr/lib/agoralar-shell/electron/electron" \
  "$here/usr/lib/agoralar-shell/app" --no-sandbox "$@"
APPRUN
sed -i "s/__APP_VERSION__/$APP_VERSION/" "$appdir/AppRun"
chmod 755 "$appdir/AppRun"

ln -sfn "../share/agoralar-$APP_VERSION/bin/agoralar" "$appdir/usr/bin/agoralar"
cp assets/agoralar.desktop "$appdir/" 2>/dev/null || cat > "$appdir/agoralar-app.desktop" <<'DESK'
[Desktop Entry]
Type=Application
Name=AgoraLar
Comment=Среда работы с архивом по осям
Exec=agoralar-app
Icon=agoralar
Terminal=false
Categories=Utility;FileTools;
DESK
cp assets/agoralar.png "$appdir/agoralar.png"
cp assets/agoralar.png "$appdir/usr/share/icons/hicolor/256x256/apps/agoralar.png"
cp assets/agoralar.svg "$appdir/usr/share/icons/hicolor/scalable/apps/agoralar.svg"
chmod 644 "$appdir/agoralar.png" "$appdir/usr/share/icons/hicolor/256x256/apps/agoralar.png" "$appdir/usr/share/icons/hicolor/scalable/apps/agoralar.svg"

mkdir -p "$OUT"
rm -f "$OUT/$NAME"
ARCH=x86_64 "$APPIMAGETOOL" --appimage-extract-and-run --no-appstream "$appdir" "$OUT/$NAME" >/dev/null

case "$OUT" in
  /*) image="$OUT/$NAME" ;;
  *) image="$(pwd)/$OUT/$NAME" ;;
esac
[ -x "$image" ] || { echo "appimage: $NAME не исполняемый" >&2; exit 1; }
(cd "$check_dir" && "$image" --appimage-extract >/dev/null)
root="$check_dir/squashfs-root"
help_text="$("$root/usr/share/agoralar-$APP_VERSION/bin/agoralar" --help)"
case "$help_text" in
  *"usage: agoralar"*) ;;
  *) echo "appimage: внутренний agoralar не отвечает" >&2; exit 1 ;;
esac
electron_dir="$root/usr/lib/agoralar-shell/electron"
[ -x "$electron_dir/electron" ] || {
  echo "appimage: в AppDir нет electron" >&2
  exit 1
}
# `electron --version` грузит GTK и падает на голом раннере без библиотек,
# поэтому обязательная проверка — бинарь и файл версии из пакета; запуск
# проверяем, если он вообще возможен в этом окружении (GUI проверяет человек).
pinned="$(cat "$electron_dir/version" 2>/dev/null || true)"
case "$pinned" in
  [0-9]*) ;;
  *) echo "appimage: нет electron/version в AppDir" >&2; exit 1 ;;
esac
running="$("$electron_dir/electron" --version 2>/dev/null || true)"
size="$(stat -c %s "$image")"
echo "готово: $OUT/$NAME ($size Б; electron $pinned${running:+, запуск $running}; проверено: agoralar --help)"
