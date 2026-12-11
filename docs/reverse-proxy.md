# Certificates and reverse proxy

By default the container serves HTTPS on port 8443 with a **self-signed certificate** that it creates on first start (`/data/tls/cert.pem`, `/data/tls/key.pem`). You have three options.

## 1. Keep the self-signed certificate

Compare the fingerprint from `docker logs finance-console` with the one your browser shows and accept it. If you open the app by hostname or LAN IP, add it to `PUBLIC_HOST` **before the first start** so it is part of the certificate:

```env
PUBLIC_HOST=finance.home.lan,192.168.1.20
```

To regenerate the certificate later, delete it and restart:

```bash
docker exec finance-console rm /data/tls/cert.pem /data/tls/key.pem && docker restart finance-console
```

## 2. Use your own certificate

Copy a certificate (full chain) and its private key into the volume, then restart:

```bash
docker cp fullchain.pem finance-console:/data/tls/cert.pem
docker cp privkey.pem   finance-console:/data/tls/key.pem
docker restart finance-console
```

Works with certificates from your own CA, from Let's Encrypt (DNS challenge) or from your NAS.

## 3. Behind a reverse proxy

Let the proxy terminate TLS and talk plain HTTP to the container:

```env
TLS=off
TRUST_PROXY=true
BIND_ADDRESS=127.0.0.1          # only if the proxy runs on the same host
```

Important:

- The proxy must pass the original **`Host` header** (all common proxies do). The app compares it with the browser's `Origin` header to block cross-site requests.
- With `TRUST_PROXY=true` the first address in `X-Forwarded-For` is treated as the client IP and checked against `ALLOWED_NETWORKS`. Only enable it if the container is reachable **exclusively** through the proxy.
- Keep the app inside your LAN/VPN. Do not publish it on the internet.

### Caddy

```caddyfile
finance.home.lan {
    tls internal
    reverse_proxy finance-console:8443
}
```

### Traefik (labels)

```yaml
services:
  finance-console:
    labels:
      - traefik.enable=true
      - traefik.http.routers.finance.rule=Host(`finance.home.lan`)
      - traefik.http.routers.finance.entrypoints=websecure
      - traefik.http.routers.finance.tls=true
      - traefik.http.services.finance.loadbalancer.server.port=8443
```

### Nginx / Nginx Proxy Manager

```nginx
location / {
    proxy_pass http://finance-console:8443;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 5m;
}
```

In Nginx Proxy Manager: scheme `http`, forward port `8443`, enable "Block common exploits", add an access list for your LAN.

If the proxy runs in another compose project, put both containers into the same Docker network or point the proxy to `<docker-host-ip>:8443`.
