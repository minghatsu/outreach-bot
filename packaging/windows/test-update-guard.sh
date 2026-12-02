#!/bin/sh
# Prüft die Update-Rückkehr mit kaputten Versionen. Braucht Mono (apt install mono-mcs mono-runtime).
set -e
cd "$(dirname "$0")"
out=$(mktemp -d)
mcs -nologo -out:"$out/test.exe" UpdateGuard.cs UpdateGuardTest.cs
mono "$out/test.exe"
rm -rf "$out"
