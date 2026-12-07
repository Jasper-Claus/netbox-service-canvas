# Übergabe: Auto-Layout, Verbindungs- und Kabelmanagement (geplant für 0.9.0)

Für Claude Code: Bitte diesen Stand prüfen, den offenen Fehler (P1) beheben und danach optimieren.
Gearbeitet wird **nur auf dem Branch `feature/layout-connections`** (nicht auf `main`, kein Release, kein Versionssprung).

## 1. Ziel

Jasper (Repo-Owner) will, dass Canvases ordentlich aussehen und Verbindungen/Kabel leicht zu pflegen sind:

1. **Auto-Layout ordentlich wie ein Flowchart/Mermaid-Diagramm**
   - feste Reihenfolge: **Netz → Host → VM → Service → Application** (Router/Switch, dann Prefix/VLAN, dann Hosts …)
   - Host, VM und Services „hintereinander“: jeder Host hat ein Band, seine VMs daneben, deren Services daneben
   - zwei Richtungen: *Spalten* (links → rechts) und *Zeilen* (Netz oben, Dienste darunter). **Jasper bevorzugt
     „Zeilen“**, aber es darf nicht so in die Breite oder Länge gezogen werden: man soll sehen, was wozu gehört
   - **Gruppen dürfen sich nach einem Auto-Layout nie überlappen** (auch nicht mit Nicht-Mitgliedern)
   - nur rechtwinklige Linien; nur die Auswahl layouten können (Rest bleibt stehen)
2. **Verbindungsmanagement**: Linienende auf anderes Objekt ziehen (Reconnect), Verbindungsliste mit Filter und
   Bulk-Änderungen
3. **Kabel bearbeiten**: Farbe, Position (Knicke) und Felder direkt am Canvas, vor allem **Switch-Port tauschen**;
   Kabel neu anlegen; Port-Namen an den Kabelenden; Patchpanels
4. Release 0.9.0 erst, wenn Jasper alles im Testlabor geprüft hat

## 2. Stand auf dem Branch

| Commit | Inhalt |
|---|---|
| `cbcd0ce` | ELK-Layout mit Partitionen/orthogonalem Routing, Reconnect, Verbindungsliste + Bulk, `edge_styles` für abgeleitete Kanten |
| `2a4bc26` | ELK ersetzt durch eigenes Spalten-/Band-Layout (`layout.ts`), elkjs entfernt; Backend: Port-Details je Kabel, Patchpanel-Split |
| `6b6bd45` | Kabel-Panel (Port-Tausch, Felder, Farbe), Kabel anlegen, Port-Labels, gestapelte Services im Zeilen-Layout, Gruppen-Separierung, YAML-Routen |
| `3a9d6a5` | ruff-Fix |

CHANGELOG: Abschnitt `[Unreleased]` beschreibt alles für Nutzer.

## 3. Was wo umgesetzt ist

### Frontend (`frontend/src`)

- **Auto-Layout** (keine externe Bibliothek), aufgeteilt:
  - `layout.ts`: öffentliche API (`autoLayout`, `layoutAll`, `layoutSelection`, `applyRoutes`), `finish()` (Spalten-x,
    Snapping, Routing, Bewertung) und `columnLayout()` (Sweeps + Transpose, s. u.).
  - `layout/model.ts`: Konstanten, `layerOf()` (Spalte je Typ: 0 Circuit, 1 Netzgerät, 2 Prefix/VLAN, 3 Host/Endpoint,
    4 VM, 5 Service/IP/DNS, 6 Application, 7 Canvas-Link; Netzgeräte mit Unterspalten nach Kabel-Abstand),
    `buildGraph()`, `Item`. Rechnung im „Frame“: Fluss immer links → rechts, `DOWN` wird am Ende transponiert.
  - `layout/rows.ts` `placeRows()`: Platzierung quer zum Fluss in drei Schritten (Kommentar am Dateianfang):
    1. **Baum** Host → VM → Service (`hostOf`); jeder Teilbaum ein zusammenhängender Bereich, Box mittig.
    2. **Gruppen als Blöcke** (Cluster wie in ELK/dagre): Mitglieder einer Gruppe sind ein Block in der
       Geschwisterliste, der Block reserviert das Padding. Vorab wird je Gruppe entschieden, ob sie in den Baum passt
       (alle „äußeren“ Mitglieder unter demselben Elternteil; kein Nicht-Mitglied unter einem Mitglied innerhalb der
       Spalten der Box; Mitglieder außerhalb des Baums nur bei Blöcken auf oberster Ebene). Sonst „detached“: eigener
       Block auf oberster Ebene. Damit sind Überlappungen **konstruktiv ausgeschlossen**, `separateGroups()` ist weg.
    3. **Freie Objekte** (Netzgeräte, Netze, Apps, Circuits, Links) per Baryzentrum in den nächsten freien Platz der
       Spalte, außerhalb fremder Gruppenboxen (`nearestFit`); Gruppen nur aus freien Objekten als Block.
    - Gestapelte Blätter (nur `DOWN`) brechen nach `STACK_MAX` = 6 in weitere Stapel um (`stackCol`), je Stapel eine
      Bus-Linie.
  - `layout/route.ts`: orthogonales Routing (`planLanes`, `routeAll`, Gassensuche über verschmolzene Intervalle),
    `countCrossings()` (Sweep-Line + Fenwick-Baum, O(n log n)).
  - **Kreuzungsminimierung** in `columnLayout()`: 6 Baryzentrum-Sweeps, dann Transpose wie in Graphviz `dot`
    (Nachbarn in Geschwisterlisten tauschen, behalten wenn weniger Kreuzungen). Feste Versuchszahl je Größe
    (`TRANSPOSE_WORK`), kein Zeitlimit → deterministisch. 360 Knoten / 500 Linien ≈ 0,4 s.
  - `layoutSelection()`: nur Auswahl, als Block an alter Stelle oder nächster freier Stelle.
  - `applyRoutes()`: schreibt Routen in `Canvas.edge_styles` (Verbindungen: `line: 'step'`; Kabel/abgeleitete Linien
    unter ihrer Edge-ID), entfernt Knicke an bewegten Linien.
- **`layout.random.test.ts`** – Property-Test: 60 zufällige Canvases × 2 Richtungen mit allen Gruppenformen (Host +
  VMs, Rack, verstreute Services, verschachtelt, nur Netz, gemischt): keine Überlappung, Mitglieder innen, Gruppen
  getrennt, Ausdehnung begrenzt. Der alte Code fiel bei 13 von 60 Seeds durch.
- **`layout.quality.test.ts`** – Testlabor-Fixture (Router, Switch, VLAN/Prefix, 3 Hosts, 5 VMs, 14 Services, 1 App,
  Gruppe „rack“, Notiz) mit eigener, unabhängiger Geometrie: keine Überlappungen, eine Spalte je Typ, Host-Bänder,
  Zentrierung, rechte Winkel, Kreuzungs-Obergrenzen (Spalten 40, Zeilen 48), P1-Regression (Gruppe Host + VMs), Idempotenz, Auswahl-Layout, Gruppen nie überlappend
  (beide Richtungen, auch verstreute Gruppen), gestapelte Services im Zeilen-Layout.
- `connections.ts` (+ Test): Filter, Sortierung, Bulk-Payloads, `runBulk`, `reconnectPatch`.
- `cables.ts` (+ Test): Port-Optionen, `swapPort` (PATCH der Termination auf der richtigen Seite), `newCablePayload`,
  `endLabel`, Kabeltypen/Status/Einheiten.
- Komponenten: `ConnectionList.tsx`, `CablePanel.tsx`, `NewCableFields.tsx` (in `ConnectDialog`, Modus „Kabel“),
  `LinkEdge.tsx` (runs_on/part_of/member_of entlang gespeicherter Route), `FlowEdge.tsx` (jetzt auch für Kabel:
  Knicke, Seiten, Port-Namen an den Enden, Reconnect-Griffe bei Verbindungen), `Toolbar.tsx` (Auto-Layout-Menü,
  Button „Verbindungen“).
- **Linien bearbeiten wie in draw.io** (`ortho.ts` + Test, `components/OrthoHandles.tsx`): gespeicherte Punkte einer
  rechtwinkligen Linie sind ihre Ecken. `moveSegment()` verschiebt ein Segment nur quer zu seiner Richtung (Stummel
  von 20 px an Boxen), `snapSteps()` schließt Stücke < `SNAP` = 10 px (notfalls rutscht ein Ende entlang seiner
  Boxseite), `orthoCorners()` passt die Enden an bewegte Boxen an, ohne Stufen. `FlowEdge` (Step-Verbindungen,
  Kabel) und `LinkEdge` (runs_on/part_of/member_of, jetzt immer rechtwinklig und auswählbar) zeigen die
  Segment-Griffe; Doppelklick setzt die Linie zurück. Auswahl abgeleiteter Linien: `selectedLinkId` in `App.tsx`.
- `App.tsx`: `runAutoLayout({direction, selection})`, `reconnectFlow`, Kabel-Auswahl → `CablePanel`.
- `i18n.de.ts`: alle neuen Texte (der i18n-Test prüft nur literale `t('…')`-Aufrufe).

### Backend (`netbox_service_canvas`)

- `graph.py` `cable_links()`: neu geschrieben. Pro Link `ports` (je Ende Typ, ID, Name, Gerät, gestecktes Kabel)
  und `color` (gemeinsame Kabelfarbe). Liegt ein Patchpanel auf dem Canvas, wird der Pfad dort geteilt.
- `api/serializers.py`: `edge_styles` akzeptiert neben Verbindungs-IDs auch `cable:…`, `runs_on:…`, `part_of:…`,
  `member_of:…`, `resolves_to:…`.
- `views.py`: Editor-Rechte `add_cable`, `change_cable`.
- `canvas_yaml.py`: Abschnitt `routes` (Routen abgeleiteter Linien mit Objektnamen; Kabel-Route wird umgedreht,
  wenn die Geräte-Reihenfolge nach Import anders ist).
- Tests in `tests/test_api.py`: Kabel-Ports/Farbe, Patchpanel (mit/ohne Panel auf dem Canvas), die exakten
  API-Payloads des Editors gegen die NetBox-API (Port-Tausch, Kabel anlegen/ändern), `edge_styles`-Keys, YAML-Routen.

## 4. Behobene Fehler

### P1 – Layout explodiert in die Höhe (behoben)

Reproduziert mit einer Gruppe „Host + seine VMs“ (typischer Fall): Höhe 193 582 px. Ursache: Die Gruppe galt als
„verstreut“ (Mitglieder mit verschiedenen Eltern: Host ohne, VMs unter dem Host), die VMs wurden Band-Wurzeln weit
unter dem Host, die Gruppenbox spannte über alles, und `separateGroups()` schob 200 Runden lang alles nach unten.
Jetzt: Elternteile **innerhalb** der Gruppe zählen nicht, Gruppen sind Blöcke, keine Schiebe-Schleife mehr. Höhe
1 622 px. Regressionstest in `layout.quality.test.ts`, Property-Test in `layout.random.test.ts`.

### P2 – Kreuzungen (verbessert)

Fixture: Spalten 52 → 37, Zeilen 52 → 44 (ELK v0.8.0: 44). Rest sind überwiegend Schleifen zwischen Services
derselben Spalte (fest durch „eine Spalte je Typ“). Hover-Hervorhebung als UX-Hilfe eingebaut.

## 5. Im Browser geprüft (NetBox 4.7.6 lokal, Playwright, `dev/test_scenario.py`)

- Auto-Layout Spalten/Zeilen im Editor, leere Gruppe „Internet-Zugang“ übernimmt ihre Objekte.
- Hover-Hervorhebung, Esc, Verbindungsliste (Filter, Bulk-Status → in NetBox gespeichert), Reconnect-Griffe sichtbar.
- Kabel-Panel: Port-Tausch pve2 eth0 ↔ switch port3 → port5, in NetBox gespeichert, Hinweis angezeigt.
- Segment ziehen bei Verbindung, Kabel, „läuft auf“, „gehört zu“: keine Diagonalen, keine Mini-Stufen, gespeichert
  (Autosave). Nach Auto-Layout (Spalten): 48 Linien, 0 Diagonalen, 0 Stücke < 10 px.
- Nicht geklickt: Kabel neu anlegen über den Verbinden-Dialog, Reconnect per Ziehen bis zum Speichern, Kabel-Knicke
  speichern.

## 6. Offen / Ideen

- Seltene Gruppen (z. B. VM + Apps, Host außerhalb) werden „detached“; deren Nicht-Mitglieds-Services liegen dann
  als Wurzeln nebeneinander statt gestapelt.
- Port-Labels an Kabelenden (eigener DOM-Layer) blenden bei der Hover-Hervorhebung nicht mit aus.

## 7. Prüfen

```bash
git checkout feature/layout-connections
cd frontend && npm ci
npx tsc --noEmit && npx vitest run      # 150 Tests
npm run build                           # schreibt netbox_service_canvas/static/... (mit committen)
cd .. && ruff check netbox_service_canvas --select E,F
```

Django-Tests lokal (ohne Docker; so wurde hier getestet, NetBox 4.7.6, Python 3.13):

```bash
git clone --depth 1 --branch v4.7.6 https://github.com/netbox-community/netbox.git nbtest/netbox
python3 -m venv nbtest/venv
sed 's/^psycopg\[c,pool\]/psycopg[binary,pool]/' nbtest/netbox/requirements.txt > nbtest/req.txt
nbtest/venv/bin/pip install -r nbtest/req.txt && nbtest/venv/bin/pip install -e .
# PostgreSQL (User/Passwort netbox, DB netbox) und Redis lokal starten
cp nbtest/netbox/netbox/netbox/configuration_testing.py nbtest/netbox/netbox/netbox/configuration.py
echo "PLUGINS = ['netbox_service_canvas']" >> nbtest/netbox/netbox/netbox/configuration.py
cd nbtest/netbox/netbox && ../../venv/bin/python manage.py test netbox_service_canvas --noinput   # 431 Tests
```

Testlabor (Jasper, netbox-docker auf `rick`): `plugin_requirements.txt` enthält
`netbox-service-canvas @ https://github.com/Jasper-Claus/netbox-service-canvas/archive/refs/heads/feature/layout-connections.tar.gz`
(kein `git` im Image), dann `docker compose build --no-cache netbox && docker compose up -d`.

## 8. Regeln

- Nur auf `feature/layout-connections` committen und pushen; kein Merge nach `main`, kein Tag/Release, Version bleibt
  0.8.0 (Release 0.9.0 macht Jasper nach dem Testlabor).
- Gebaute Assets (`netbox_service_canvas/static/netbox_service_canvas/dist/`) nach jeder Frontend-Änderung neu bauen
  und mit committen.
- Neue UI-Texte englisch in `t()` + deutsche Übersetzung in `i18n.de.ts`.
- Die Quality-Tests nicht aufweichen, um sie grün zu bekommen; Grenzwerte nur mit Begründung im Kommentar ändern.
