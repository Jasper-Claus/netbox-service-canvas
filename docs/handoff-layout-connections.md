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

- **`layout.ts`** – komplettes Auto-Layout, keine externe Bibliothek mehr.
  - `layerOf()`: Spalte je Typ (0 Circuit, 1 Netzgerät, 2 Prefix/VLAN, 3 Host/Endpoint, 4 VM, 5 Service/IP/DNS,
    6 Application, 7 Canvas-Link). Netzgerät = Router/Switch-Icon oder Kabel zu ≥ 2 Geräten. Netzgeräte bekommen
    Unterspalten nach Kabel-Abstand zu den Hosts (Switch näher an den Hosts, Router weiter außen).
  - Rechnung in einem „Frame“: Fluss immer links → rechts; `DOWN` wird am Ende transponiert (`frameSize`,
    `toCanvas`, `side()`).
  - `placeRows()`: Bänder je Wurzel (Netzgeräte mit Services, Hosts, VMs ohne Host, Services ohne Host); Kinder
    über `hostOf` (runs_on-Kanten + `desc.service.parent_key`/`desc.host_key`). Kinder mittig zu ihrem Teilbaum.
    Applications auf Höhe ihres ersten Service. Netze/Netzgeräte/Circuits/Canvas-Links per Baryzentrum.
    Drei Sweeps sortieren Geschwister nach dem Mittel ihrer Flow-Nachbarn.
  - **Gestapelte Blätter** (nur `DOWN`): sind alle Kinder Blätter gleichen Typs, liegen sie hintereinander in
    Unterspalten (`stackParent`, `stackIndex`); Anbindung über eine „Bus“-Linie (`routeAll`, Seite `top` im Frame).
  - **Gruppen**: Mitglieder zusammenhalten (Sortierung nach Gruppe); Gruppen, deren Mitglieder unter verschiedenen
    Eltern hängen, werden „detached“ (Mitglieder werden Band-Wurzeln). Danach `separateGroups()`: schiebt
    Störer bzw. Gruppen quer zum Fluss, bis nichts überlappt (max. 200 Runden).
  - `routeAll()` / `planLanes()`: eigenes orthogonales Routing durch die Gassen zwischen den Spalten; Linien aus
    derselben Box teilen eine Lane; Linien innerhalb einer Spalte als Schleife rechts daneben; lange Linien über
    eine freie Zeilenlücke („track“).
  - `layoutSelection()`: nur Auswahl, als Block an alter Stelle oder nächster freier Stelle.
  - `applyRoutes()`: schreibt Routen in `Canvas.edge_styles` (Verbindungen: `line: 'step'`; Kabel/abgeleitete Linien
    unter ihrer Edge-ID), entfernt Knicke an bewegten Linien.
- **`layout.quality.test.ts`** – Testlabor-Fixture (Router, Switch, VLAN/Prefix, 3 Hosts, 5 VMs, 14 Services, 1 App,
  Gruppe „rack“, Notiz) mit eigener, unabhängiger Geometrie: keine Überlappungen, eine Spalte je Typ, Host-Bänder,
  Zentrierung, rechte Winkel, Kreuzungs-Obergrenze (50), Idempotenz, Auswahl-Layout, Gruppen nie überlappend
  (beide Richtungen, auch verstreute Gruppen), gestapelte Services im Zeilen-Layout.
- `connections.ts` (+ Test): Filter, Sortierung, Bulk-Payloads, `runBulk`, `reconnectPatch`.
- `cables.ts` (+ Test): Port-Optionen, `swapPort` (PATCH der Termination auf der richtigen Seite), `newCablePayload`,
  `endLabel`, Kabeltypen/Status/Einheiten.
- Komponenten: `ConnectionList.tsx`, `CablePanel.tsx`, `NewCableFields.tsx` (in `ConnectDialog`, Modus „Kabel“),
  `LinkEdge.tsx` (runs_on/part_of/member_of entlang gespeicherter Route), `FlowEdge.tsx` (jetzt auch für Kabel:
  Knicke, Seiten, Port-Namen an den Enden, Reconnect-Griffe bei Verbindungen), `Toolbar.tsx` (Auto-Layout-Menü,
  Button „Verbindungen“).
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

## 4. Offene Fehler

### P1 – Layout explodiert in die Höhe (von Jasper im Testlabor gemeldet, NICHT reproduziert)

Nach Auto-Layout auf Jaspers echtem Canvas: extrem hohe Zeichnung, ein Gruppen-Hintergrund über die ganze Höhe,
nur noch dünne senkrechte Linien sichtbar (Screenshot im Chat). Die Fixture-Tests sind grün, der Fehler hängt also
an Daten, die die Fixture nicht abdeckt.

Vermutung (ungeprüft): `separateGroups()` oszilliert. Bei einem Störer oberhalb der Gruppenmitglieder wird
`push(b.members, …)` aufgerufen; `push()` verschiebt **alles ab der kleinsten Mitglieds-y in diesen Spalten**,
also auch andere Gruppen/Störer. Zwei Gruppen in denselben Spalten oder eine Gruppe mit Mitgliedern in mehreren
Spalten können sich so gegenseitig in 200 Runden immer weiter nach unten schieben. Weitere Kandidaten:
verschachtelte Gruppen (`extra`-Padding), Gruppen mit Mitgliedern aus mehreren Spalten (Box über Spalten ohne
Mitglieder), detached Gruppen mit gemischten Typen.

Vorgehen:
1. Jasper um den YAML-Export des betroffenen Canvas bitten (Editor → Datei → YAML) oder `GET
   /api/plugins/service-canvas/canvases/<id>/graph/` als JSON; daraus eine zweite Fixture bauen
   (`src/fixtures/…` + Test), Fehler reproduzieren.
2. Test ergänzen: Ausdehnung des Layouts begrenzt (z. B. Höhe ≤ Summe der Box-Höhen + Abstände) und
   `separateGroups` terminiert ohne Rundenlimit.
3. Besser deterministisch statt Schiebe-Schleife: Gruppen als Blöcke behandeln (Mitglieder einer Gruppe in jeder
   Spalte lückenlos, Padding beim Bandaufbau reservieren) und `separateGroups` nur noch als Absicherung mit
   Assertion im Test.

### P2 – Kreuzungen

Kreuzungen auf der Fixture: Spalten-Layout 50 (vorher ELK 44), Zeilen-Layout ähnlich. Ursache: Verbindungen zwischen
Services derselben Spalte laufen als Schleifen. Ideen: Reihenfolge der Services innerhalb eines Bands per
Kreuzungsminimierung (Barycenter/Median über mehrere Sweeps inkl. Schleifen); Schleifen abwechselnd links/rechts nur
wo die Nachbargasse frei ist (ein einfacher Versuch hat es verschlechtert); Hover-Hervorhebung (Linien eines
Objekts kräftig, Rest blass) als UX-Lösung.

## 5. Optimierungs-Wünsche (nach P1)

- Zeilen-Layout kompakt halten (Jasper: „nicht so weit in die Länge gezogen, man soll sehen, was wozu gehört“):
  Breite/Höhe mit Seitenverhältnis-Ziel, Stapel umbrechen (z. B. max. 6 Services pro Stapel, dann zweiter Stapel).
- Hover-Hervorhebung (siehe P2).
- Nicht im Browser geklickt: Reconnect-Griffe, Kabel-Panel, Verbindungsliste, Kabel anlegen. Bitte prüfen (z. B.
  mit `dev/`-Testdaten und Playwright), insbesondere: Kabel-Knicke speichern, Port-Tausch, Bulk-Änderungen.
- `layout.ts` ist groß (~1000 Zeilen): ggf. in `layout/columns.ts`, `layout/route.ts`, `layout/groups.ts` teilen.

## 6. Prüfen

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

## 7. Regeln

- Nur auf `feature/layout-connections` committen und pushen; kein Merge nach `main`, kein Tag/Release, Version bleibt
  0.8.0 (Release 0.9.0 macht Jasper nach dem Testlabor).
- Gebaute Assets (`netbox_service_canvas/static/netbox_service_canvas/dist/`) nach jeder Frontend-Änderung neu bauen
  und mit committen.
- Neue UI-Texte englisch in `t()` + deutsche Übersetzung in `i18n.de.ts`.
- Die Quality-Tests nicht aufweichen, um sie grün zu bekommen; Grenzwerte nur mit Begründung im Kommentar ändern.
