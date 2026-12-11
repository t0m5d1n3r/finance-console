#!/bin/sh
set -eu
umask 077

DATA_DIR="${DATA_DIR:-/data}"
TLS_DIR="$DATA_DIR/tls"

if [ ! -w "$DATA_DIR" ]; then
  echo "FEHLER: $DATA_DIR ist nicht beschreibbar (Volume muss UID 1000 gehoeren)" >&2
  exit 1
fi

# Selbstsigniertes Zertifikat beim ersten Start erzeugen
if [ "${TLS:-on}" != "off" ] && [ ! -s "$TLS_DIR/cert.pem" ]; then
  mkdir -p "$TLS_DIR"
  SAN="DNS:localhost,IP:127.0.0.1"
  for h in $(echo "${PUBLIC_HOST:-}" | tr ',' ' '); do
    if echo "$h" | grep -Eq '^[0-9]+(\.[0-9]+){3}$'; then SAN="$SAN,IP:$h"; else SAN="$SAN,DNS:$h"; fi
  done
  echo "Erzeuge selbstsigniertes TLS-Zertifikat ($SAN) ..."
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 825 \
    -subj "/CN=finance-console" -addext "subjectAltName=$SAN" \
    -addext "extendedKeyUsage=serverAuth" \
    -keyout "$TLS_DIR/key.pem" -out "$TLS_DIR/cert.pem" >/dev/null 2>&1
  openssl x509 -in "$TLS_DIR/cert.pem" -noout -fingerprint -sha256 | sed 's/^/Zertifikat /'
fi

exec "$@"
