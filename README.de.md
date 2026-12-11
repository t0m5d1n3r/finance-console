<div align="center">

<img src="app/public/icon.svg" width="72" alt="">

# Finance Console

**Selbst gehostete Web-App für deine comdirect-Konten und dein Depot – verschlüsselt, mehrbenutzerfähig, ohne Abhängigkeiten.**

[![CI](https://github.com/t0m5d1n3r/finance-console/actions/workflows/ci.yml/badge.svg)](https://github.com/t0m5d1n3r/finance-console/actions/workflows/ci.yml)
[![Docker-Image](https://github.com/t0m5d1n3r/finance-console/actions/workflows/docker.yml/badge.svg)](https://github.com/t0m5d1n3r/finance-console/pkgs/container/finance-console)
[![Lizenz: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 22](https://img.shields.io/badge/node-22-339933?logo=node.js&logoColor=white)
![Plattformen](https://img.shields.io/badge/platform-amd64%20%7C%20arm64-informational)

[🇬🇧 English](README.md) · 🇩🇪 Deutsch

<img src="docs/images/dashboard.png" alt="Übersicht" width="900">

</div>

Die Finance Console läuft als einzelner, gehärteter Docker-Container in deinem Heimnetz. Sie nutzt die offizielle **comdirect REST API**, verwahrt deine Zugangsdaten in einem verschlüsselten Tresor und macht aus deinen Bankdaten Budgets, Prognosen, Abo-Warnungen, Steuerübersichten und Monatsberichte – ohne Cloud-Dienst, Tracker oder externe Bibliotheken.

> [!IMPORTANT]
> Unabhängiges Community-Projekt. **Keine Verbindung zur comdirect bank AG**, weder unterstützt noch geprüft von ihr. „comdirect“ ist eine Marke ihres Inhabers. Nutzung auf eigene Verantwortung.

## Inhalt

- [Funktionen](#funktionen) · [Screenshots](#screenshots) · [Voraussetzungen](#voraussetzungen)
- [Schnellstart](#schnellstart) · [Demo](#demo-ausprobieren) · [Ersteinrichtung](#ersteinrichtung)
- [Einstellungen](#einstellungen) · [Update, Backup, Entfernen](#update-backup-und-entfernen)
- [Sicherheit](#sicherheit) · [FAQ](#faq) · [Entwicklung](#entwicklung) · [Lizenz](#lizenz)

## Funktionen

| Bereich | Inhalt |
|---|---|
| **Übersicht** | Gesamtvermögen, Cash, Depotwert, Gewinn/Verlust gesamt und zum Vortag, Vermögensverlauf, Aufteilung, größte Tagesbewegungen |
| **Konten** | Salden; Umsätze für beliebige Zeiträume (alle Seiten), Suche, Filter, Notizen und `#Tags` je Umsatz, Export als CSV (Excel/international) und JSON |
| **Analyse** | Einnahmen/Ausgaben pro Monat, Kontostandsverlauf, Sparquote, Ausgaben nach Kategorie (Regeln editierbar), größte Empfänger, wiederkehrende Zahlungen mit Fixkosten |
| **Planung** | Kontostand-Prognose bis Monatsende, **Abo- und Vertrags-Radar** (Preiserhöhung, neue/ausgebliebene Lastschrift, Doppelabbuchung – ein Klick springt zu den Buchungen), Budgets mit Ampel, Sparziele, Tag-Auswertung |
| **Depot** | Positionen, Depotumsätze, Dividendenkalender, Freistellungsauftrag, Vorabpauschale (Schätzung), Kosten, Aufteilung nach Region/Art/Branche mit Hinweisen zum Umschichten |
| **Orders & Handel** | Orderbuch, Orders löschen; Handel mit Kostenausweis, Validierung und TAN – **standardmäßig aus** |
| **Postbox** | Dokumente auflisten, ansehen, herunterladen |
| **Steuern** | Jahresübersicht in 21 Steuergruppen mit passender Anlage, **Beleg-Checkliste** je Jahr, **Steuer-Paket** (PDF, Excel-CSV, Postbox-Dokumente als ZIP) |
| **Automatik** | Nach jeder Anmeldung: neue Postbox-PDFs an **Paperless-ngx**, **Monatsbericht** als PDF per Mail und/oder an Paperless |
| **Export-Center** | Beliebiger Zeitraum, CSV/JSON, Konten, Depot, Orders, Verlauf, HTML-Bericht und Postbox-PDFs in einem ZIP |
| **Mehrbenutzer** | Rollen Besitzer, Mitglied, Nur lesen; Einladungs-Codes, eigene Passphrase je Person; Übersicht aller Anmeldungen und Sitzungen |
| **Design** | 19 Farbthemes (hell/dunkel/automatisch) und 10 Stile (z. B. Corporate, Glas, Neumorph, Cyberpunk, Terminal, Hoher Kontrast) |
| **API-Explorer** | Lesender Zugriff auf alle unterstützten comdirect-Endpunkte als JSON |

## Screenshots

| | |
|---|---|
| <img src="docs/images/planung.png" alt="Planung"><br>**Planung:** Prognose, Abo-Radar, Budgets | <img src="docs/images/radar-jump.png" alt="Radar-Sprung"><br>**Radar-Klick** springt zu den passenden Buchungen |
| <img src="docs/images/analyse.png" alt="Analyse"><br>**Analyse** | <img src="docs/images/depot.png" alt="Depot"><br>**Depot** |
| <img src="docs/images/steuern.png" alt="Steuern"><br>**Steuern** mit Beleg-Checkliste | <img src="docs/images/sicherheit.png" alt="Sicherheit"><br>**Sicherheit:** Benutzer und Sitzungen |
| <img src="docs/images/design-picker.png" alt="Design-Auswahl"><br>**Design-Auswahl** | <img src="docs/images/theme-cyberpunk.png" alt="Cyberpunk"><br>Stil Cyberpunk |
| <img src="docs/images/theme-glas.png" alt="Glas"><br>Stil Glas | <img src="docs/images/dashboard-dark.png" alt="Dunkel"><br>Dunkelmodus |

Alle Bilder zeigen den eingebauten Demo-Modus mit erfundenen Daten.

## Voraussetzungen

| | |
|---|---|
| **Host** | Linux/Windows/macOS mit **Docker 20.10+** und **Docker Compose v2** (auch Portainer, Unraid, Synology, TrueNAS, Proxmox …) |
| **CPU** | `linux/amd64` oder `linux/arm64` (Raspberry Pi 4/5 geht) |
| **Ressourcen** | ca. 100 MB RAM (Limit 512 MB), < 100 MB Speicher |
| **Bank** | comdirect-Konto mit **REST-API-Zugang** (Client-ID und Client-Secret, siehe [FAQ](#faq)) und aktivierter **Push-TAN- oder photoTAN-App** |
| **Browser** | Jeder aktuelle Browser, Desktop oder Handy |
| **Optional** | Paperless-ngx, SMTP-Konto, Reverse-Proxy |

Auf dem Host wird nichts außer Docker benötigt.

## Schnellstart

```bash
mkdir finance-console && cd finance-console
curl -fsSLO https://raw.githubusercontent.com/t0m5d1n3r/finance-console/main/compose.yml
docker compose up -d
docker logs finance-console     # zeigt Einrichtungs-Code und Zertifikats-Fingerabdruck
```

Dann **`https://<docker-host>:8443`** öffnen, das selbstsignierte Zertifikat bestätigen (Fingerabdruck mit dem Log vergleichen) und die [Ersteinrichtung](#ersteinrichtung) durchlaufen.

<details>
<summary>Ohne Compose (<code>docker run</code>)</summary>

```bash
docker run -d --name finance-console --restart unless-stopped \
  -p 8443:8443 -v finance-console-data:/data \
  --read-only --tmpfs /tmp:size=16m --cap-drop ALL --security-opt no-new-privileges:true \
  ghcr.io/t0m5d1n3r/finance-console:latest
```
</details>

<details>
<summary>Image selbst bauen</summary>

```bash
git clone https://github.com/t0m5d1n3r/finance-console.git && cd finance-console
docker compose -f compose.yml -f compose.build.yml up -d --build
```
</details>

## Demo ausprobieren

Mit erfundenen Konten, Umsätzen und Depot, ganz ohne Bankzugang:

```bash
docker run --rm -p 8443:8443 -e DEMO_MODE=true ghcr.io/t0m5d1n3r/finance-console:latest
```

`https://localhost:8443` öffnen, den Einrichtungs-Code aus der Ausgabe eingeben, Passphrase wählen, auf **Verbinden** klicken – die Push-TAN wird simuliert.

## Ersteinrichtung

1. App öffnen. Die Einrichtung fragt nach dem **Einrichtungs-Code** (`docker logs finance-console` oder Datei `setup-token` im Volume). Er schützt eine frische Installation vor Fremden im Netz.
2. comdirect-**Client-ID, Client-Secret, Zugangsnummer und PIN** eingeben und eine **Master-Passphrase** (mind. 12 Zeichen) festlegen. Alles wird sofort damit verschlüsselt.
3. Mit der Passphrase anmelden, **Verbinden** klicken und die Push-TAN in der comdirect-App freigeben.
4. Optional: unter **Sicherheit → Benutzer** weitere Personen einladen, unter **Automatik** Paperless/Mail einrichten, unter **🎨 Design** das Aussehen wählen.

> [!WARNING]
> Die Master-Passphrase lässt sich **nicht wiederherstellen**. Ohne sie bleibt nur: Volume löschen und neu einrichten. Die Bankdaten liegen weiter bei der Bank, verloren gehen nur lokale Einstellungen (Budgets, Notizen, Berichte).

## Einstellungen

Alles ist optional. Eine `.env` neben die `compose.yml` legen ([Vorlage](.env.example)) und `docker compose up -d` erneut ausführen.

| Variable | Standard | Bedeutung |
|---|---|---|
| `HTTPS_PORT` | `8443` | Port auf dem Docker-Host |
| `BIND_ADDRESS` | `0.0.0.0` | Host-Adresse (`127.0.0.1` = nur lokal, z. B. hinter einem Proxy auf demselben Host) |
| `PUBLIC_HOST` | – | Hostnamen/IPs für das selbstsignierte Zertifikat, kommagetrennt |
| `ALLOWED_NETWORKS` | private Netze | Erlaubte Client-Netze (CIDR), Standard `10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.0/8` |
| `AUTO_LOCK_MINUTES` | `15` | Auto-Sperre nach Inaktivität |
| `TRADING_ENABLED` | `false` | Handel freischalten (**echtes Geld**) |
| `DEMO_MODE` | `false` | Erfundene Daten statt echter Bankverbindung |
| `TLS` | `on` | `off` nur hinter einem HTTPS-Reverse-Proxy |
| `TRUST_PROXY` | `false` | `X-Forwarded-For` auswerten (nur hinter vertrauenswürdigem Proxy) |
| `TZ` | `Europe/Berlin` | Zeitzone |
| `CONTAINER_NAME` | `finance-console` | Containername |
| `RESTART_POLICY` | `unless-stopped` | Neustart-Verhalten |
| `MEM_LIMIT` | `512m` | Speicherlimit |
| `DATA_VOLUME` | `finance-console-data` | Name des Docker-Volumes |
| `IMAGE` | `ghcr.io/t0m5d1n3r/finance-console:latest` | Image |

In die `.env` gehören **keine** Zugangsdaten.

Mehr: [Reverse-Proxy und eigene Zertifikate](docs/reverse-proxy.md) · [Sicherheitskonzept](docs/security.md)

## Update, Backup und Entfernen

```bash
docker compose pull && docker compose up -d     # Update
docker compose down                             # stoppen (Daten bleiben im Volume)
docker compose down -v                          # inklusive aller Daten entfernen
```

**Backup:** Das Volume `finance-console-data` enthält alles (verschlüsselter Tresor, verschlüsselte Einstellungen und Berichte, Protokoll, Zertifikat):

```bash
docker run --rm -v finance-console-data:/data -v "$PWD":/backup alpine tar czf /backup/finance-console-backup.tgz -C /data .
```

Ohne Passphrase ist das Backup wertlos – beides sicher aufbewahren.

## Sicherheit

- Zugangsdaten nur **verschlüsselt** (AES-256-GCM, Schlüssel per scrypt aus der Passphrase), nie in Umgebungsvariablen, Compose-Dateien oder `docker inspect`.
- Bank-Tokens nur **im Arbeitsspeicher**, die Auto-Sperre widerruft sie.
- Nur HTTPS, strikte Content-Security-Policy, CSRF-Schutz, Sperre nach Fehlversuchen, IP-Filter (standardmäßig private Netze).
- Höchstens 3 Bank-Logins pro 30 Minuten, damit das Online-Banking nicht gesperrt wird.
- Container als Nicht-root, schreibgeschütztes Dateisystem, keine Capabilities, Ressourcenlimits.
- **Handel ist aus**; wenn aktiviert: Kostenausweis, ausdrückliche Bestätigung und TAN für jede Order.

Details: [docs/security.md](docs/security.md) · Sicherheitslücken melden: [SECURITY.md](SECURITY.md)

> [!CAUTION]
> Die App nicht direkt ins Internet stellen. Im Heimnetz oder per VPN (WireGuard, Tailscale …) nutzen.

## FAQ

<details>
<summary><b>Woher bekomme ich Client-ID und Client-Secret?</b></summary>

comdirect bietet Privatkunden kostenlos Zugang zur REST API. Du beantragst ihn im Online-Banking (Suche nach „REST API“ bzw. „API-Zugang“) und erhältst danach Client-ID und Client-Secret. Die API-Dokumentation veröffentlicht comdirect auf seiner Entwickler-Seite. Der genaue Menüpfad kann sich ändern – im Zweifel den comdirect-Support fragen.
</details>

<details>
<summary><b>Warum warnt der Browser vor dem Zertifikat?</b></summary>

Beim ersten Start erzeugt der Container ein selbstsigniertes Zertifikat. Fingerabdruck mit `docker logs finance-console` vergleichen und bestätigen, ein eigenes Zertifikat ins Volume legen oder einen Reverse-Proxy nutzen – siehe [docs/reverse-proxy.md](docs/reverse-proxy.md).
</details>

<details>
<summary><b>„Zugriff aus diesem Netz nicht erlaubt“ (403)</b></summary>

Deine IP liegt nicht in `ALLOWED_NETWORKS`. Netz ergänzen (z. B. `100.64.0.0/10` für Tailscale) oder hinter einem Reverse-Proxy `TRUST_PROXY=true` setzen.
</details>

<details>
<summary><b>Wo finde ich den Einrichtungs-Code wieder?</b></summary>

`docker logs finance-console` oder `docker exec finance-console cat /data/setup-token`. Nach der Einrichtung verschwindet er.
</details>

<details>
<summary><b>Ich habe meine Passphrase vergessen.</b></summary>

Besitzer: absichtlich keine Wiederherstellung – Volume löschen (`docker compose down -v`) und neu einrichten. Andere Benutzer: Der Besitzer erzeugt unter *Sicherheit → Benutzer* einen neuen Einladungs-Code.
</details>

<details>
<summary><b>Muss ich jedes Mal eine Push-TAN freigeben?</b></summary>

Ja, comdirect verlangt für jede neue API-Sitzung eine TAN. Die App hält die Sitzung während der Nutzung offen und beendet sie bei der Auto-Sperre.
</details>

<details>
<summary><b>Schickt die App Daten irgendwohin?</b></summary>

Nein. Sie spricht nur mit der comdirect-API und – falls eingerichtet – mit deinem Paperless-ngx und deinem Mailserver. Keine Telemetrie, keine externen Schriften oder Skripte.
</details>

<details>
<summary><b>Welche anderen Banken werden unterstützt?</b></summary>

Derzeit nur comdirect. Weitere Banken werden geprüft – gern ein Issue anlegen.
</details>

<details>
<summary><b>Ist das Steuerberatung?</b></summary>

Nein. Steuerübersicht, Checkliste und Schätzungen sind Hilfen zum Sammeln von Belegen, ohne Gewähr.
</details>

## Entwicklung

Kein Build-Schritt, keine npm-Abhängigkeiten – nur **Node.js 22+**:

```bash
git clone https://github.com/t0m5d1n3r/finance-console.git && cd finance-console
DEMO_MODE=true TLS=off DATA_DIR=./data node app/server.mjs     # http://localhost:8443
node --test "test/*.test.mjs"                                              # alle Tests
node scripts/screenshots.mjs                                   # Screenshots neu erzeugen (Chrome/Edge nötig)
```

Beiträge sind willkommen – siehe [CONTRIBUTING.md](CONTRIBUTING.md).

## Lizenz

[MIT](LICENSE) – ohne Gewähr. Für alle Aktionen mit deinem Bankkonto bist du selbst verantwortlich.
