# DienstSync – ATOSS / ASES Dienstplan PWA

Eine 100 % statische Progressive Web App (PWA) ohne Build-Step auf Basis nativer ES-Module. Konvertiert monatliche ATOSS / ASES Dienstplan-PDFs („Salden- und Lohnartenübersicht“) vollständig offline im Browser in RFC-5545-konforme `.ics`-Kalenderdateien für iOS, Android und Desktop.

## Features

- **100 % Offline & DSGVO-sicher:** PDF-Analyse und `.ics`-Erzeugung laufen ausschließlich lokal im Browser-RAM über das eingebundene Mozilla PDF.js (`./lib/pdf.min.js`). Es werden keine Dokumente hochgeladen.
- **Präziser ATOSS / ASES PDF-Parser (`src/parser.js`):**
  - Koordinatenbasierte Spaltenerkennung für A4-Querformat-Berichte (`gepl. AZ`, `Sonderdienst`, strikte Trennung von `tats. AZ` und `Lohnarten/Zuschläge` sowie Ausblendung von Summen-/Legendenseiten).
  - Unterstützung mehrzeiliger Schichtcodes (z. B. `SKIN`, `SRIN`, `METT`, `METN`, `2DN`, `NA1N`, `NA2T`, `NA2N`) sowie `*`-Übernachtmarker (`+1 Tag`).
  - Automatische Erkennung und Kategorisierung von Arbeitsschichten, Bereitschaftsdiensten (`BM`), Urlaub (`U`), Ausgleichstagen (`FA`, `SA`, `B--`) und Fehlzeiten.
  - Generischer Fallback-Parser und anonymisierte Debug-Ausgabe ohne persönliche Kopf- oder Benutzer-ID-Daten.
- **RFC-5545-Kalenderexport (`src/ics.js`):**
  - `VTIMEZONE` (`Europe/Berlin`), 75-Oktett-UTF-8-Zeilenumbruch, korrektes Text-Escaping und deterministische Tages-UIDs für saubere Plan-Updates beim Re-Import.
  - Angrenzende Bereitschaftsdienste (`Sonderdienst`) standardmäßig mit der Hauptschicht als durchgehender Termin gebündelt (optional getrennt).
  - Urlaub als ganztägiger transparenter Block (`VALUE=DATE`, `TRANSP:TRANSPARENT`) ohne Wecker; Ausgleichstage per Tap zuschaltbar.
  - Konfigurierbare Schicht-Klarnamen, Arbeitsort, Vorab-Erinnerung (`VALARM`) und Web Share API Datei-Export.
- **Moderne PWA & UI (`index.html`, `styles/main.css`, `src/app.js`):**
  - Light & Dark Mode über `color-scheme: light dark`, Safe-Area-Insets, Touch-freundliche Zielgrößen (`44px` bei `pointer: coarse`) und native `<dialog>`-Sheets.
  - KPI-Leiste, Listen- und Mini-Monatskalender-Ansicht, Inline-Bearbeitung inkl. `+1 Tag`-Optionen, Löschen mit Rückgängig-Toast.
  - Network-First Service Worker (`sw.js`) mit Update-Banner und Web Share Target (`share_target`) für direktes Teilen von PDFs unter Android.

## Architektur

Die Anwendung benötigt **keinen Bundler** und keine externen Laufzeit-CDNs. Alle Pfade sind relativ (`./...`) und somit direkt mit GitHub Pages (auch unter Subpaths) kompatibel:

```text
.
├── index.html               # App-Shell, Semantik & native <dialog>-Modals
├── styles/main.css          # Design-Tokens (Light/Dark), Bento-UI & Responsive Layout
├── src/
│   ├── app.js               # UI-Controller, Phase-1/Phase-2-Flow, SW-Update & Share-Target
│   ├── parser.js            # Reiner ES-Modul PDF- & ATOSS-Tabellenparser
│   ├── ics.js               # RFC-5545 .ics-Generator, VTIMEZONE & Datei-Export
│   └── storage.js           # LocalStorage-Persistenz & Legacy-Key-Migration
├── lib/                     # Vendored Mozilla PDF.js (v3.11.174)
├── icons/                   # PNG-App-Icons (180x180, 192x192, 512x512)
├── icon.svg                 # Vektor-App-Icon
├── manifest.json            # Web App Manifest inkl. share_target
├── sw.js                    # Service Worker (Network-First App Shell, Cache-First Libs)
├── tests/                   # Automatisierte Node.js Unit-Tests (synthetische Fixtures)
└── .github/workflows/       # Automatisches GitHub Pages Deployment
```

## Lokale Entwicklung & Tests

### Lokalen Webserver starten
```powershell
npx.cmd --yes http-server . -p 8080 -c-1
```
Alternativ mit Python:
```powershell
python -m http.server 8080
```

### Automatisierte Unit-Tests (Node.js v24+)
```powershell
node --test tests/parser.test.mjs tests/ics.test.mjs
```

## Deployment auf GitHub Pages

Das Repository enthält bereits `.github/workflows/deploy.yml`. Nach Aktivierung von **Settings → Pages → Source: GitHub Actions** wird jeder Push auf `main` automatisch unter `https://<nutzername>.github.io/<repo-name>/` bereitgestellt.
