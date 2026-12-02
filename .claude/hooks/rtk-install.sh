#!/bin/sh
# SessionStart: RTK (Token-Sparer fuer Terminalausgaben) installieren. Darf eine Sitzung NIE blockieren: jeder Fehler endet mit exit 0.
# Quelle: github.com/rtk-ai/rtk (Apache-2.0). Version fest, Pruefsumme aus checksums.txt des Releases. Live getestet (x86_64) mit v0.49.0.
RTK_VERSION="${RTK_VERSION:-v0.49.0}"
BIN="$HOME/.local/bin"
export RTK_TELEMETRY_DISABLED=1
[ -x "$BIN/rtk" ] && exit 0
command -v rtk >/dev/null 2>&1 && exit 0
(
  set -e
  [ "$(uname -s)" = Linux ] || exit 1
  case "$(uname -m)" in x86_64|amd64) T=x86_64-unknown-linux-musl ;; aarch64|arm64) T=aarch64-unknown-linux-gnu ;; *) exit 1 ;; esac
  A="rtk-$T.tar.gz"; U="https://github.com/rtk-ai/rtk/releases/download/$RTK_VERSION"
  D=$(mktemp -d); trap 'rm -rf "$D"' EXIT
  curl -fsSL --max-time 30 "$U/checksums.txt" -o "$D/c.txt"
  curl -fsSL --max-time 60 "$U/$A" -o "$D/a.tgz"
  want=$(grep "[[:space:]]$A\$" "$D/c.txt" | awk '{print $1}'); [ -n "$want" ]
  [ "$(sha256sum "$D/a.tgz" | awk '{print $1}')" = "$want" ]
  tar -tzf "$D/a.tgz" | grep -qE '^/|(^|/)\.\.(/|$)' && exit 1
  tar -xzf "$D/a.tgz" -C "$D" rtk
  mkdir -p "$BIN"; mv "$D/rtk" "$BIN/rtk"; chmod +x "$BIN/rtk"
  "$BIN/rtk" --version >/dev/null
) >/dev/null 2>&1 && echo "RTK installiert" || echo "RTK nicht installiert (kein Fehler, Sitzung laeuft normal)"
exit 0
