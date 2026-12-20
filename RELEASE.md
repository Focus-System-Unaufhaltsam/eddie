# UNAUFHALTSAM v4.0 – Abnahme und Veröffentlichung

**Produkt:** PURPURZUNGE – UNAUFHALTSAM, Fokustest mit Einzeltest und 1-gegen-1-Duell.
**Version:** `unaufhaltsam-v4.0-duel`. Die Abnahmekriterien stehen in [`backlog.json`](backlog.json).

Bis zur Freigabe ist nichts live: kein Merge, kein Deployment der Firestore-Regeln und keine Änderung an Daten in `mg-challenge`.

## 1. Was neu ist

| Bereich | Umsetzung |
| --- | --- |
| Symbol | `purpurzunge.png` (6,6 KB) ist aus dem vorhandenen `eddie_tongue.png` (2 MB) zugeschnitten und ersetzt Eddies Kopf auf allen Boxen und im Kopfbereich. Die Purpurzunge ist ein grafisches Markenzeichen. Eddies echte Zunge ist rosa, und das UI behauptet nichts anderes. |
| Einzeltest | Mechanik und Schwierigkeitskurve sind unverändert, als Unit-Test gegen die Formeln aus v3.2 belegt. Rangliste `leaderboard_eddie-v1`, Schema und Bestwert-Schlüssel sind unverändert. |
| THE WALL | Ab Level 30 erscheint die Markierung „THE WALL“. Der Test läuft danach weiter, ohne Zeitlimit. |
| 1 gegen 1 | Neue Firestore-Sammlung `duels_v1`. Beide Spieler bekommen einen gemeinsamen Seed und damit pro Level dieselbe Zielbox und dieselbe Vertauschungsfolge. Gestartet wird über einen gemeinsamen Serverstart mit 3-s-Countdown. Den Level des Gegners sieht man live. |
| Sieger | Es gewinnt der höhere Level. Bei gleichem Level gewinnt die kürzere kumulierte Entscheidungszeit, gemessen von der Freigabe der Auswahl bis zum Tippen. Merk- und Vertauschungszeit zählen nicht. Bei exakt gleichen Werten ist es unentschieden. Ein abgebrochener Lauf verliert einen Gleichstand im Level. |
| Einladung | Der Link hat die Form `…/eddie/?duel=<20 Zeichen>` und wird über die Teilen-Funktion, die Zwischenablage oder ein markierbares Feld weitergegeben. Ein voller oder unbekannter Link führt zum Einzeltest. |
| Auswertung | Angezeigt werden nur Messwerte: Level, Entscheidungen, Summe, Mittelwert, Median, schnellste und langsamste Entscheidung, Streuung, Verlauf pro Level und der Vergleich mit den eigenen letzten Läufen (lokal, maximal 50). Dazu kommt der Hinweis, dass dies keine Diagnose und keine wissenschaftliche Bewertung ist. |
| International | Die Sprache folgt dem Browser (`de*` ergibt Deutsch, sonst Englisch). Mit `?lang=de` oder `?lang=en` lässt sie sich festlegen. Der Markenname bleibt UNAUFHALTSAM. |
| White-Label | `config.js` wird jetzt tatsächlich geladen. Darüber lassen sich Marke, Untertitel, Symbol, Akzentfarbe, Texte pro Sprache und das Abschalten der Duelle steuern. |
| Geräte | Die Boxgröße passt sich der Breite an. Bis Level 30 sind die Boxen auf einem 320-px-Telefon mindestens 34 px groß, und es entsteht kein horizontales Scrollen. |
| Datenschutz | `datenschutz.html` beschreibt jetzt Duelldaten und lokale Messwerte. Rechtlich final prüfen lassen. |

Neue Dateien: `app.js` (die Seite, vorher inline), `focus-core.js` (Regeln, als reine Funktionen getestet), `duel.js` (Firestore-Adapter), `i18n.js`, `purpurzunge.png`, `favicon-64.png`, `backlog.json` und die Tests unter `tests/`.

## 2. Tests

```bash
npm ci
export BROWSER_EXECUTABLE_PATH=/pfad/zu/chromium   # optional, sonst: npx playwright install chromium
npm test                 # Kernlogik + Browser-Tests (Firebase simuliert, keine Netzwerkzugriffe)
npm run test:emulator    # Firestore-Regeln + echtes 1-gegen-1 mit zwei Browsern im lokalen Emulator
```

`test:emulator` braucht Java 11 oder neuer und nutzt nur das lokale Demo-Projekt `demo-unaufhaltsam`. Alle Anfragen nach außen werden in den Tests blockiert.

| Suite | Inhalt |
| --- | --- |
| `tests/core.test.cjs` | Schwierigkeitskurve wie in v3.2, identische Duell-Runden, Siegerregeln, Statistik, Layout bis Level 60, Wall |
| `tests/results.test.cjs` | die 12 bestehenden Tests. Geändert wurden nur Text, Version und Sprache (de-DE), die Verhaltensprüfungen sind unverändert. |
| `tests/app.test.cjs` | Symbol, Messung der Entscheidungszeit (±0,03 s), Wall bei 320 px, Handy/Tablet/Desktop, DE/EN, White-Label, Duell-Eingaben |
| `tests/rules.test.cjs` | 80 Regeltests: bestehende Sammlungen als Regression plus `duels_v1` |
| `tests/duel.e2e.test.cjs` | zwei Browser, echtes Firebase-SDK, Emulator: gleiche Zielboxen, Gegner-Level live, Sieg nach Level, Sieg nach Entscheidungszeit, Abbruch, 60-s-Verbindungsabbruch, dritter Spieler abgewiesen |

Screenshots als Nachweis liegen nach dem Testlauf in `test-results/`.

Die Emulator-Tests nutzen das Firebase-SDK 12 (Compat) aus `node_modules`, die Seite lädt live 9.22 vom CDN. Die Compat-API ist bei beiden gleich, eine Prüfung mit 9.22 gegen das Live-Projekt folgt in Schritt 3.

## 3. Veröffentlichung (erst nach Freigabe durch KeSch)

1. Pull Request mergen. GitHub Pages veröffentlicht `main` automatisch.
2. **Firestore-Regeln deployen**. Ohne diesen Schritt scheitert das Duell live, der Einzeltest funktioniert weiter. Entweder:
   - Firebase Console → `mg-challenge` → Firestore → Regeln → Inhalt von `firestore.rules` einfügen → Veröffentlichen, oder
   - `npx firebase-tools deploy --only firestore:rules --project mg-challenge`.
   Die bestehenden Abschnitte (Rangliste, Archiv, Amazon-Klicks) sind unverändert, neu ist nur Abschnitt 6 `duels_v1`.
3. Live-Prüfung mit zwei Geräten: Herausforderung erstellen, Link auf dem zweiten Gerät öffnen, Duell spielen und Ergebnis auf beiden Geräten vergleichen. Danach einen Einzeltest spielen und prüfen, ob ein Ranglisteneintrag weiterhin funktioniert.
4. Optional und kostenlos: In der Firebase Console eine TTL-Richtlinie für `duels_v1` auf `createdAt` setzen, um alte Duelle automatisch zu löschen. Danach die Datenschutzerklärung anpassen.

## 4. Bekannte Grenzen

- **Nicht cheat-sicher.** Wie bei der bisherigen Rangliste werten die Clients selbst aus. Die Regeln verhindern einfache Manipulationen: nur das eigene Dokument, Level höchstens +1 pro Schreibvorgang, nichts sinkt, ein beendeter Lauf ist unveränderlich, höchstens zwei Teilnehmer. Ein manipulierter Client kann trotzdem eine Entscheidungszeit von 0 ms melden. Dagegen hilft nur eine serverseitige Prüfung (Cloud Function, möglicherweise kostenpflichtig, nicht umgesetzt).
- **Start-Synchronität.** Beide Geräte starten beim Eintreffen des gemeinsamen Serverstarts. Der Versatz entspricht der Netzwerklatenz, typisch unter 1 s. Auf das Ergebnis hat das keinen Einfluss, weil weder Gesamtzeit noch Startzeitpunkt gewertet werden.
- **Verbindungsabbruch.** Kommt 60 s lang kein Lebenszeichen, wertet der Gegner vorläufig den erreichten Stand. Meldet sich der Spieler zurück, gilt sein tatsächliches Ergebnis. Lädt ein Spieler die Seite während des Duells neu, gilt der Lauf als abgebrochen.
- **Kosten (ANNAHME).** Pro Duell fallen etwa 2 × (Level + Herzschläge alle 15 s) Schreibvorgänge an, also wenige Dutzend. Das Gratiskontingent von Firestore liegt bei 20.000 Schreib- und 50.000 Lesevorgängen pro Tag. Den Tarif von `mg-challenge` konnten wir nicht einsehen.

## Firestore-Regeln veröffentlichen (ab 20.12.2026)

Workflow `.github/workflows/firestore-rules.yml`, Zugang über Workload Identity Federation (kein gespeicherter Schlüssel, Dienstkonto nur mit „Firebase Rules Admin“). Einmalige Einrichtung: `scripts/setup-github-deploy.sh` in der Google Cloud Shell von `mg-challenge`.

| Auslöser | Was passiert |
| --- | --- |
| Push/PR mit Änderung an Regeln oder Tests | nur Emulator-Tests |
| Tag `rules-check-*` | zusätzlich Live-Regeln sichern (Branch `firestore-backups`) und abgleichen, nichts veröffentlichen |
| Tag `rules-deploy-*` oder manueller Start auf `main` | sichern, abgleichen, **nur** `firestore.rules` veröffentlichen, danach `tests/live-smoke.cjs` gegen die Live-Seite |

Der Abgleich bricht ab, wenn die Live-Regeln einen Pfad schützen, den `firestore.rules` nicht mehr enthält. Der Live-Test legt ein Testduell (Spieler `SMOKETEST_*`) in `duels_v1` an. Die Rangliste wird nur gelesen.
