# HamRadio Trainer

HamRadio Trainer bereitet auf die schriftliche deutsche Amateurfunkprüfung der Klassen N, E und A vor. Er verwendet den offiziellen Fragenkatalog mit 1.750 Fragen und speichert Lernstand, Favoriten, Prüfungssitzungen und Lernkarten lokal in SQLite.

## Installation

Vorausgesetzt wird Docker mit dem Compose-Plugin. Der folgende Befehl startet die Anwendung aus dem Repository.

```sh
docker compose up -d --build --wait
```

Die Anwendung ist unter [http://127.0.0.1:3080](http://127.0.0.1:3080) erreichbar. Beim erstmaligen Start importiert sie den mitgelieferten Fragenkatalog. Der Container-Build prüft den Import, die Formeldarstellung und die automatisierten Tests. Zur Laufzeit werden keine Pakete nachgeladen.

Die Instanz speichert **einen gemeinsamen Lernstand**. Jeder mit Zugriff kann Fragen beantworten und Sitzungen fortsetzen. Für getrennte Lernstände sind getrennte Compose-Projekte mit eigenen Volumes und Ports erforderlich.

## Bedienung

- Beim ersten Öffnen die Erstprüfung für Klasse N, E oder A oder einen Aufstieg von N nach E, N nach A oder E nach A festlegen. Das Ziel gilt für die gesamte Instanz. Lernmodus und Prüfungssimulation zeigen nur die dafür erforderlichen Teile.
- Unter **Lernen** nach Prüfungsteil, Themengebiet, Bearbeitungsstand oder Fragen-ID filtern. Der Filter für Fehlertraining enthält Fragen, deren letzter Versuch falsch war. Gemischte Einheiten nehmen erst offene Fehler, dann neue und zuletzt bereits richtig beantwortete Fragen auf. Die Reihenfolge innerhalb dieser Gruppen und die Position der richtigen Antwort sind zufällig.
- Unter **Prüfung** alle erforderlichen Teile oder einen einzelnen Prüfungsteil simulieren. Jede Runde hat 25 Fragen. Es gelten 45 Minuten pro Teil und 60 Minuten für Technik A. Ein Teil ist ab 19 Punkten bestanden. Offen gelassene Antworten ergeben null Punkte. Die Zeit läuft bei einem Neuladen und nach Schließen des Browsers weiter. Die Zeit des nächsten Teils beginnt mit dessen Start.
- Während einer Lerneinheit oder nach Abgabe eines Prüfungsteils lassen sich Fragen merken. In der Fragenansicht wählen die Tasten 1 bis 4 eine Antwort. Die Pfeiltasten wechseln die Frage.
- Unter **Lernkarten** einen Stapel wählen, die Lösung aufdecken und den Abruf bewerten. FSRS 6 plant den nächsten Termin mit einer angestrebten Behaltensrate von 90 %. Fällige Wiederholungen haben Vorrang vor neuen Karten.
- Unter **Lernstand** stehen Abdeckung, letzte Antworten, Fehler, Simulationsergebnisse und eine einfache Einschätzung der Prüfungsreife. Die Einschätzung verwendet je Teil mindestens 80 % bearbeitete Fragen und zwei zuletzt bestandene Simulationen als Richtwerte.
- **Lernstand zurücksetzen** löscht nach Bestätigung sämtliche Antworten, Sitzungen, Favoriten und Lernkarten-Wiederholungen. Das festgelegte Prüfungsziel bleibt bestehen.
- Die **Hilfsmittel** öffnen das offizielle PDF direkt bei der Bundesnetzagentur in einem neuen Tab.

Die Simulation zieht zufällige Fragen aus den Katalogteilen. Offizielle Prüfungsbögen können davon abweichen. Die Anwendung zeigt den Hinweis zur möglichen mündlichen Nachprüfung, wenn in einer vollständigen Erst- oder Zusatzsimulation genau ein Teil mit 17 oder 18 Punkten offenbleibt. [Prüfungsordnung der Bundesnetzagentur, Vfg. 29/2024](https://www.bundesnetzagentur.de/SharedDocs/Downloads/DE/Sachgebiete/Telekommunikation/Unternehmen_Institutionen/Frequenzen/Amateurfunk/AmtsblattverfuegungenAFu/Vfg_29_2024_Pruefungsordnung.pdf?__blob=publicationFile&v=9)

## Betrieb und Entwicklung

Die [Betriebsdokumentation](docs/betrieb.md) beschreibt Konfiguration, Backup, Restore, Katalogaktualisierung und den Entwicklungsablauf in Docker.

## Quellen und Lizenz

**Prüfungsfragen zum Erwerb von Amateurfunkprüfungsbescheinigungen**, Bundesnetzagentur, 3. Auflage, März 2024. Die Anwendung bereitet die Daten für die Webdarstellung auf. Sie rendert die Formeln, mischt Antwortoptionen, ersetzt einzelne LaTeX-Befehle im Fließtext durch lesbare Zeichen und leitet Lernkarten aus Kataloginhalten ab. Der Quellbestand im Repository entspricht dem veröffentlichten Archiv. [Bundesnetzagentur](https://www.bundesnetzagentur.de/amateurfunk) · [Datenlizenz Deutschland – Namensnennung – Version 2.0](https://www.govdata.de/dl-de/by-2-0)

Das Buchstabieralphabet folgt dem internationalen Alphabet in der Schreibweise der NATO. Prüfungshilfsmittel sind eine separat veröffentlichte Unterlage der Bundesnetzagentur. [Internationales Buchstabieralphabet](https://www.nato.int/en/about-us/nato-history/history-by-theme/symbols-of-nato/nato-phonetic-alphabet) · [Prüfungshilfsmittel (PDF)](https://www.bundesnetzagentur.de/SharedDocs/Downloads/DE/Sachgebiete/Telekommunikation/Unternehmen_Institutionen/Frequenzen/Amateurfunk/AntraegeFormulare/Hilfsmittel_12062024.pdf?__blob=publicationFile&v=3)

Der Anwendungscode steht unter der [MIT-Lizenz](LICENSE).
