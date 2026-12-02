#!/bin/sh
# SessionStart: RTK (Token-Sparer fuer Terminalausgaben) installieren. Darf eine Sitzung NIE blockieren: jeder Fehler endet mit exit 0.
# Quelle: github.com/rtk-ai/rtk (Apache-2.0). Version fest, Pruefsummen fest im Skript (aus checksums.txt von v0.49.0); bei neuer Version beide mit anpassen. Live getestet (x86_64) mit v0.49.0.
RTK_VERSION="${RTK_VERSION:-v0.49.0}"
BIN="$HOME/.local/bin"
export RTK_TELEMETRY_DISABLED=1
[ -x "$BIN/rtk" ] && exit 0
command -v rtk >/dev/null 2>&1 && exit 0
(
  # set -e wirkt in dieser && Kette nicht: jeder Schritt bricht selbst ab.
  [ "$(uname -s)" = Linux ] || exit 1
  case "$(uname -m)" in x86_64|amd64) T=x86_64-unknown-linux-musl; want=7278231dfd7e6a730a4ab7f847b195bcf02289c2d57622b0dab75a6411100c8f ;; aarch64|arm64) T=aarch64-unknown-linux-gnu; want=c8ea4b6560841e73157c134fd4a3293914c6ede42e786ee985cf491fde691ba7 ;; *) exit 1 ;; esac
  A="rtk-$T.tar.gz"; U="https://github.com/rtk-ai/rtk/releases/download/$RTK_VERSION"
  D=$(mktemp -d); trap 'rm -rf "$D"' EXIT
  curl -fsSL --max-time 60 "$U/$A" -o "$D/a.tgz" || exit 1
  [ "$(sha256sum "$D/a.tgz" | awk '{print $1}')" = "$want" ] || exit 1
  tar -tzf "$D/a.tgz" | grep -qE '^/|(^|/)\.\.(/|$)' && exit 1
  tar -xzf "$D/a.tgz" -C "$D" rtk || exit 1
  mkdir -p "$BIN" && mv "$D/rtk" "$BIN/rtk" && chmod +x "$BIN/rtk" || exit 1
  "$BIN/rtk" --version >/dev/null || { rm -f "$BIN/rtk"; exit 1; }
) >/dev/null 2>&1 && echo "RTK installiert" || echo "RTK nicht installiert (kein Fehler, Sitzung laeuft normal)"
exit 0
