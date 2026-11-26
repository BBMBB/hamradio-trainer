# Betrieb

## Start und Konfiguration

```sh
docker compose up -d --build --wait
docker compose ps
docker compose logs -f trainer
```

Der Dienst bindet Port 3080 am Loopback-Interface des Hosts. Für einen abweichenden Host-Port in `.env` beispielsweise `TRAINER_PORT=3180` setzen. Der interne HTTP-Port bleibt bei 3080. Der Healthcheck ruft `/healthz` auf und prüft, ob die Datenbank lesbar und ein Katalog aktiv ist. Nach dem Start muss der Container den Status `healthy` erreichen.

Das benannte Volume `trainer-data` enthält die SQLite-Datei und ihre WAL-Dateien unter `/var/lib/hamradio`. Ein neuer Container erhält dasselbe Volume, solange Compose-Projekt und Volumename gleich bleiben. `docker compose down -v` löscht das Volume samt Lernstand.

Beim ersten Aufruf legt die Person mit Zugriff das gemeinsame Prüfungsziel fest. Bei einem Update einer bestehenden Instanz erscheint die Einrichtung einmalig, sobald noch kein Ziel gespeichert ist. Vorhandene Fortschrittsdaten bleiben bei der Einrichtung erhalten. Das Prüfungsziel liegt in derselben SQLite-Datei wie der Lernstand und ist Teil der Datensicherung.

| Variable im Container | Standardwert | Zweck |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | HTTP-Bind-Adresse |
| `PORT` | `3080` | Interner HTTP-Port |
| `DATABASE_PATH` | `/var/lib/hamradio/trainer.sqlite` | SQLite-Datenbank |
| `CATALOG_DIR` | `/app/data/bnetza` | Katalog für die automatische Erstinitialisierung |

Bei Änderung von `HOST` oder `PORT` müssen Portabbildung und Healthcheck zum internen Listener passen. Der Container läuft als Benutzer `node`, UID 1000. Bei einem eigenen Host-Verzeichnis für SQLite muss dieser Benutzer darin schreiben können. Für den Betrieb einen Anwendungscontainer pro Datenbank verwenden.

### Prüfungshilfsmittel

Die Anwendung verlinkt auf das offizielle Hilfsmittel-PDF der Bundesnetzagentur. Für den Abruf benötigt der Browser einen Internetzugang. [Originaldatei der Bundesnetzagentur](https://www.bundesnetzagentur.de/SharedDocs/Downloads/DE/Sachgebiete/Telekommunikation/Unternehmen_Institutionen/Frequenzen/Amateurfunk/AntraegeFormulare/Hilfsmittel_12062024.pdf?__blob=publicationFile&v=3)

## Datensicherung

Das Sicherungsskript verwendet die SQLite-Backup-API und kann mit laufender Anwendung arbeiten. In den folgenden Befehlen einen neuen Dateinamen pro Sicherung verwenden.

```sh
mkdir -p backups
docker compose exec -T trainer node scripts/backup.js /tmp/hamradio-2026-11-26.sqlite
docker compose cp trainer:/tmp/hamradio-2026-11-26.sqlite ./backups/
docker compose exec -T trainer rm /tmp/hamradio-2026-11-26.sqlite
```

Die Datenbank enthält die importierten Katalogfassungen und Abbildungen sowie sämtliche Fortschrittsdaten. Die lokale Compose-Konfiguration zusammen mit den Sicherungen aufbewahren.

## Wiederherstellung

Vor der Wiederherstellung den aktuellen Stand sichern und alle Zugriffe auf dasselbe Volume beenden. Die Befehle im selben Compose-Projekt ausführen.

```sh
docker compose stop trainer
docker compose run --rm --no-deps -T \
  -v "$PWD/backups:/backup:ro" trainer \
  node scripts/restore.js /backup/hamradio-2026-11-26.sqlite
docker compose up -d --wait
```

Das Skript prüft Schemaversion, Integrität und Fremdschlüssel der Sicherung. Es erstellt die wiederhergestellte Datei neben der Zieldatei und ersetzt die Datenbank anschließend atomar. Nach dem Start den Lernstand und die aktive Katalogfassung in der Oberfläche kontrollieren.

## Katalog aktualisieren

1. Einen neuen maschinenlesbaren Katalog von der Bundesnetzagentur herunterladen und in ein separates Verzeichnis entpacken. Es muss die Katalog-JSON mit Metadaten und den Ordner `svgs/` enthalten. Der offizielle Bestand im Repository bleibt als Ausgangsbestand und Testgrundlage erhalten. [Bundesnetzagentur](https://www.bundesnetzagentur.de/amateurfunk)
2. Lizenz, Auflage und Gültigkeitsdatum prüfen. Den neuen Katalog zum gewünschten Zeitpunkt aktivieren.
3. Den aktuellen Datenbestand sichern. Den Ordner mit der neuen Ausgabe beim Import lesend einbinden:

```sh
docker compose run --rm --no-deps -T \
  -v "$PWD/katalog-neu:/catalog:ro" trainer node scripts/import.js /catalog
```

Enthält der Ordner mehrere Dateien, den JSON-Dateinamen zusätzlich angeben. Der Import akzeptiert das offizielle JSON-Schema und einen vollständigen Bestand für alle fünf Prüfungsteile. Er prüft Abbildungsreferenzen und eindeutige Fragen-IDs. Katalogdatei und verwendete SVGs bestimmen zusammen mit der Importformatversion den SHA-256-Fingerabdruck. Gleiches Material erzeugt dieselbe Version, und die Aktivierung erfolgt innerhalb einer SQLite-Transaktion.

Fragenfortschritt und Favoriten sind über die offiziellen IDs mit der aktiven Fassung verknüpft. Entfallene IDs erscheinen nicht mehr in neuen Einheiten. Sitzungen und ältere Auswertungen behalten die Inhalte ihrer ursprünglichen Katalogfassung. Zum Zurückwechseln die vorherige Ausgabe erneut importieren. Ein Neustart ist nach dem Import nicht erforderlich. **Quellen und Lizenz** zeigt die aktive Ausgabe und ihren Fingerabdruck.

Die Lernkarten für Landeskenner, Q-Gruppen und Abkürzungen nennen die zugrunde liegenden Fragen-IDs. Bei einer neuen Ausgabe sollten diese Karten anhand der neuen Antworten geprüft werden. Der Stapel zu Frequenzbereichen und Funkbetrieb übernimmt die ausgewählten Fragen direkt aus dem aktiven Katalog. Karten haben eigene stabile IDs und behalten ihren Wiederholungsstand.

## Lokale Entwicklung

Node.js 24 stellt HTTP und das SQLite-Modul bereit. Die Oberfläche besteht aus HTML, CSS und JavaScript-Modulen. KaTeX rendert Formeln serverseitig mit MathML für assistive Technik. `ts-fsrs` berechnet die Wiedervorlage der Lernkarten. Der Build installiert ausschließlich die im Lockfile festgeschriebenen Pakete im Container.

```sh
docker build --target test -t hamradio-trainer-test .
docker run --rm hamradio-trainer-test npm test
docker compose up -d --build --wait
```

Für Live-Änderungen an JavaScript und CSS können die Quellverzeichnisse lesend in einen separaten Entwicklungscontainer eingebunden werden. Der HTTP-Dienst wird bei Änderungen an importierten Servermodulen neu gestartet. Statische Dateien werden pro Anfrage gelesen. Der Container legt den Entwicklungslernstand in seinem temporären Dateisystem ab.

```sh
docker build -t hamradio-trainer-dev .
docker run --rm -p 127.0.0.1:3081:3080 \
  -v "$PWD/src:/app/src:ro" -v "$PWD/public:/app/public:ro" \
  hamradio-trainer-dev node --watch src/server.js
```

Die Tests greifen auf Kopien beziehungsweise unveränderte Lesezugriffe auf den offiziellen Katalog zu. Sie verwenden eine eigene Datenbank. Die produktive Datenbank wird vom Testcontainer nicht eingebunden.
