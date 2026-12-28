# 🗺️ NetBox Service Canvas

Ein NetBox-Plugin, das auf einer interaktiven Arbeitsfläche zeigt, welche Services wo laufen, wie sie miteinander
kommunizieren und was ausfällt, wenn ein Host ausfällt.

English version: [README.md](../README.md)

[Installation](#installation) · [So funktioniert es](#so-funktioniert-es) · [Funktionen](#funktionen) ·
[Berechtigungen](#berechtigungen) · [Wiki](https://github.com/Jasper-Claus/netbox-service-canvas/wiki)

<img src="images/demo.gif" alt="Demo: NAS auf die Canvas ziehen, Services ergänzen, Verbindung ziehen, Impact-Analyse" width="100%">

<sub>Host hineinziehen, mit <i>Fehlende ergänzen</i> seine Services holen, eine Verbindung ziehen und prüfen, was bei
einem Ausfall betroffen ist.</sub>

---

## Installation

Voraussetzungen: NetBox 4.5, 4.6 oder 4.7 und Python 3.12 oder neuer.

> [!WARNING]
> Das Plugin erklärt sich mit NetBox 4.5 bis 4.7 kompatibel. Auf einer neueren Minor-Version (zum Beispiel 4.8) startet
> NetBox insgesamt nicht, solange das Plugin aktiviert ist. Vor einem NetBox-Upgrade unter
> [Releases](https://github.com/Jasper-Claus/netbox-service-canvas/releases) nach einer passenden Plugin-Version
> sehen oder `netbox_service_canvas` vorher aus `PLUGINS` entfernen.

### netbox-docker

Alle Dateien liegen im netbox-docker-Ordner, neben `docker-compose.yml`. Wer dort noch nie ein Plugin installiert
hat, liest zuerst [Noch keine Plugins installiert?](#noch-keine-plugins-installiert).

1. `plugin_requirements.txt` öffnen (zum Beispiel mit `nano plugin_requirements.txt`) und diese Zeile ergänzen. Sie
   gehört in die Datei, nicht ins Terminal:

   ```text
   netbox-service-canvas
   ```

2. `Dockerfile-Plugins` öffnen und sicherstellen, dass die Datei mit diesen drei Zeilen endet. Sie kopieren
   JavaScript und CSS des Editors beim Bauen des Images nach NetBox. Die beiden `COPY`-Zeilen sind nötig, weil NetBox
   nur die Dateien der Plugins aus `plugins.py` einsammelt und netbox-docker diese Datei erst beim Start des
   Containers einhängt:

   ```dockerfile
   COPY configuration/configuration.py /etc/netbox/config/configuration.py
   COPY configuration/plugins.py /etc/netbox/config/plugins.py
   RUN DEBUG="true" SECRET_KEY="dummydummydummydummydummydummydummydummydummydummy" /opt/netbox/venv/bin/python /opt/netbox/netbox/manage.py collectstatic --no-input
   ```

3. `configuration/plugins.py` öffnen und `"netbox_service_canvas"` in die bestehende `PLUGINS`-Liste eintragen. Den
   Eintrag ergänzen, die Liste nicht ersetzen. Wer netbox-branching nutzt: `netbox_branching` bleibt der letzte
   Eintrag.

   ```python
   PLUGINS = [
       # ... deine anderen Plugins ...
       "netbox_service_canvas",
   ]
   ```

4. Image neu bauen und starten. Die Datenbank-Migrationen laufen beim Start des Containers automatisch:

   ```bash
   docker compose build --no-cache
   docker compose up -d
   ```

5. Prüfen: Im Menü erscheint *Plugins → Service Canvas*. Eine Canvas anlegen und den Tab *Editor* öffnen. Bleibt der
   Editor bei „Lade Canvas…“ stehen, siehe [Fehlersuche](#fehlersuche).

#### Noch keine Plugins installiert?

netbox-docker braucht drei Dateien, um Plugins zu installieren. Die offizielle Anleitung ist
[Using NetBox Plugins](https://github.com/netbox-community/netbox-docker/wiki/Using-Netbox-Plugins). Nur für dieses
Plugin sehen die Dateien so aus:

`plugin_requirements.txt`

```text
netbox-service-canvas
```

`Dockerfile-Plugins` (dasselbe Image-Tag wie in deiner `docker-compose.yml` verwenden)

```dockerfile
FROM netboxcommunity/netbox:v4.7

COPY ./plugin_requirements.txt /opt/netbox/
RUN /usr/local/bin/uv pip install -r /opt/netbox/plugin_requirements.txt

COPY configuration/configuration.py /etc/netbox/config/configuration.py
COPY configuration/plugins.py /etc/netbox/config/plugins.py
RUN DEBUG="true" SECRET_KEY="dummydummydummydummydummydummydummydummydummydummy" /opt/netbox/venv/bin/python /opt/netbox/netbox/manage.py collectstatic --no-input
```

`docker-compose.override.yml` (gibt es die Datei schon, die Zeilen `image`, `pull_policy` und `build` ergänzen und
die übrigen Einstellungen behalten, zum Beispiel `ports`)

```yaml
services:
  netbox:
    image: netbox:latest-plugins
    pull_policy: never
    build:
      context: .
      dockerfile: Dockerfile-Plugins
  netbox-worker:
    image: netbox:latest-plugins
    pull_policy: never
```

Danach mit Schritt 3 oben weitermachen.

### Klassische Installation (ohne Docker)

Die Befehle als der Benutzer ausführen, dem die NetBox-Installation gehört (meist mit `sudo`):

```bash
source /opt/netbox/venv/bin/activate
pip install netbox-service-canvas
echo netbox-service-canvas >> /opt/netbox/local_requirements.txt   # Plugin bleibt bei NetBox-Upgrades erhalten
```

`/opt/netbox/netbox/netbox/configuration.py` öffnen und `"netbox_service_canvas"` in die bestehende `PLUGINS`-Liste
eintragen. Dann:

```bash
cd /opt/netbox/netbox
python manage.py migrate
python manage.py collectstatic --no-input
sudo systemctl restart netbox netbox-rq
```

Prüfen wie in Schritt 5 oben.

### Konfiguration (optional)

Das Plugin funktioniert ohne Einstellungen. Wer etwas ändern möchte, ergänzt in `PLUGINS_CONFIG` (neben den
bestehenden Einträgen) nur das, was gebraucht wird:

```python
PLUGINS_CONFIG = {
    "netbox_service_canvas": {
        "grid_size": 10,               # Raster in Pixeln, Standard 10
        "edge_line_style": "curved",   # Standard-Linienform: "curved", "straight" oder "step"
        "top_level_menu": True,        # False: Einträge unter dem gemeinsamen NetBox-Menü „Plugins“
        "role_icons": {},              # Symbole für Device-Rollen, z. B. {"core-switch": "mdi-switch"}
        "overlay_tags": ["overlay"],   # Tag-Slugs für VPN-Overlay-Netze (Tailscale, WireGuard, …)
        "no_backup_tags": ["no-backup"],  # Tag-Slugs, die ein Objekt vom Daten-Check „kein Backup“ ausnehmen
        # Kubernetes: "kubernetes_cluster_types", "control_plane_roles", "kubernetes_custom_objects", siehe Wiki
    },
}
```

Weitere Protokolle für Verbindungen lassen sich über NetBox' `FIELD_CHOICES` ergänzen
(`netbox_service_canvas.ServiceConnection.protocol+`); sie erscheinen auch im Editor.

### Update

Vorher ein Datenbank-Backup machen. Bei netbox-docker `docker compose build --no-cache` und `docker compose up -d`
erneut ausführen; das installiert das neueste Release (oder die in `plugin_requirements.txt` festgelegte Version).
Bei der klassischen Installation `pip install --upgrade netbox-service-canvas` ausführen und `migrate`,
`collectstatic` und den Neustart wiederholen. Danach den Editor einmal mit Strg+F5 neu laden.

### Deinstallation

> [!CAUTION]
> Der erste Schritt löscht alle Canvases, Verbindungen, Hops und Applications dieses Plugins. Vorher ein
> Datenbank-Backup machen. Devices, VMs und Services in NetBox bleiben unangetastet.

1. Die Tabellen des Plugins entfernen, solange das Plugin noch installiert ist:
   `docker compose exec netbox /opt/netbox/netbox/manage.py migrate netbox_service_canvas zero`
   (klassisch: `python manage.py migrate netbox_service_canvas zero`).
2. `netbox_service_canvas` aus `PLUGINS` und `PLUGINS_CONFIG` entfernen, außerdem die Zeile aus
   `plugin_requirements.txt` bzw. `local_requirements.txt`.
3. Neu bauen und starten (netbox-docker) bzw. `pip uninstall netbox-service-canvas` und neu starten (klassisch).
4. Optional die übrig gebliebenen Static-Dateien löschen. In netbox-docker geht das nur als root:
   `docker compose exec -u root netbox rm -rf /opt/netbox/netbox/static/netbox_service_canvas`

Eine ausführliche Anleitung mit Backup und Wiederherstellung steht in
[install-netbox-docker.md](install-netbox-docker.md).

### Fehlersuche

| Symptom | Ursache und Lösung |
|---|---|
| Der Editor bleibt bei „Lade Canvas…“ stehen. Die Browser-Konsole zeigt 404 für `canvas.js` oder „MIME type ("") blocked“. | Die Static-Dateien wurden nicht gesammelt. Die beiden `COPY`-Zeilen und die `collectstatic`-Zeile in `Dockerfile-Plugins` ergänzen (Schritt 2) und neu bauen. `collectstatic` von Hand (`docker compose exec -u root netbox /opt/netbox/netbox/manage.py collectstatic --no-input`) hilft nur, bis der Container neu erstellt wird, und bricht ab, wenn Dateien wie ein Logo in den Static-Ordner gemountet sind. Danach mit Strg+F5 neu laden. |
| NetBox startet nicht: `ImproperlyConfigured … requires NetBox …` | Die NetBox-Version ist älter als 4.5 oder neuer als 4.7. Siehe Warnung oben. |
| `ModuleNotFoundError: No module named 'netbox_service_canvas'` | Das Image wurde nicht neu gebaut, oder die Paketzeile fehlt in `plugin_requirements.txt`. |
| 403 beim Speichern | Dem Benutzer fehlt eine Berechtigung. Der Editor nennt die fehlende. Siehe [Berechtigungen](#berechtigungen). |

---

## So funktioniert es

1. *Plugins → Service Canvas → Canvases → Add* öffnen und der Canvas einen Namen geben, zum Beispiel *Homelab*.
2. Den Tab *Editor* öffnen.
3. Devices und VMs aus der Seitenleiste auf die Canvas ziehen, dann **Fehlende ergänzen** klicken, um ihre Services
   zu holen.
4. Von einem der sechs Punkte eines Knotens auf einen anderen Knoten ziehen, um eine Verbindung anzulegen.
5. Einen Knoten oder eine Verbindung anklicken, um sie zu bearbeiten. Die Art einer Verbindung auf **Proxy** setzen,
   wenn das Ziel nur über die Quelle erreichbar ist, zum Beispiel ein Service hinter Traefik.
6. **Impact-Analyse** im Knoten-Panel klicken, um zu sehen, was bei einem Ausfall des Knotens kaputtgeht.
7. Mit dem Suchfeld in der Werkzeugleiste alles finden. Das Menü **Datei** exportiert die Canvas (PNG, SVG,
   A4-PDF, draw.io, Excalidraw, YAML) und importiert YAML.

Beziehungen werden als normale NetBox-Daten gespeichert, die Canvas speichert nur das Layout. Dasselbe Objekt kann auf
mehreren Canvases liegen. Wird ein Objekt in NetBox gelöscht, verschwindet es von allen Canvases.

---

## Funktionen

### Services abbilden

- **Applications**: ein neues NetBox-Objekt für Software aus einem oder mehreren Services, zum Beispiel Grafana, mit
  Status, Version, URL, **Kritikalität** (hoch, mittel, niedrig) und einem von 24 Symbolen (Datenbank, Web, DNS,
  Backup, Medien, …).
- **Verbindungen** zwischen Services, Devices, VMs und Applications, mit Richtung, Protokoll, Port, einer
  Beschreibung der Daten und Status (aktiv, geplant, …).
- **Proxy-Verbindungen**: eine Verbindung als *Proxy* markieren, wenn das Ziel nur über die Quelle erreichbar ist,
  zum Beispiel Traefik → Paperless. Proxy-Ketten wie Traefik → Authelia → Grafana funktionieren auch.
- **Hops**: Zwischenstationen einer Verbindung, etwa Router, Firewall, VLAN oder Tunnel, in fester Reihenfolge.
- **Netze, VIPs und Leitungen**: Prefixes und VLANs lassen sich auf die Canvas legen. Ihre „Mitglied von“-Linien kommen
  aus NetBox (IP-Adressen im Prefix, Interfaces im VLAN), ein Netz wirkt so wie ein gemeinsamer Bus. IP-Adressen (zum
  Beispiel eine Load-Balancer-VIP) und Circuits sind Verbindungsendpunkte wie Hosts und Services. Ein Netz bekommt pro
  Canvas eine **Farbe** (Knoten und Linien), VPNs wie Tailscale mit dem Tag `overlay` ein *VPN*-Badge; sie zählen in
  der Impact-Analyse nicht als zweiter Weg.
- **DNS-Records und Endpoints** (Badges, Telefone, PCs) als Knoten, wenn die Plugins von sieteunoseis
  [netbox-vitalqip](https://github.com/sieteunoseis/netbox-vitalqip) und
  [netbox-endpoints](https://github.com/sieteunoseis/netbox-endpoints) installiert sind.
- **Redundanzgruppen**: Verbindungen in derselben Gruppe sind Alternativen, zum Beispiel ein primärer und ein
  Backup-Server. Die Impact-Analyse markiert die Quelle erst, wenn alle ausgefallen sind.
- Protokolle umfassen SIP und MGCP, die Liste lässt sich über NetBox' `FIELD_CHOICES` erweitern.
- **„Läuft auf“ aus NetBox**: Services hängen an ihrem Device oder ihrer VM, eine VM mit fest zugeordnetem Device
  läuft auf diesem. Nichts muss doppelt eingetragen werden.
- **Cluster** (VMware, Proxmox, …) als Knoten: Hosts und VMs werden aus NetBox mit ihrem Cluster verbunden
  (`Device.cluster`, `VirtualMachine.cluster`).
- **Kubernetes und OpenShift**: Cluster mit Nodes, Control Plane und Workloads, aus NetBox-Clustern und Applications
  oder aus [Custom Objects](https://github.com/netboxlabs/netbox-custom-objects) (Cluster, Nodes, Namespaces). Siehe
  [Kubernetes](https://github.com/Jasper-Claus/netbox-service-canvas/wiki/Kubernetes) im Wiki (englisch).
- **Service-Vorlagen**: Der Dialog *Neuer Service* bietet rund 60 gängige Services an (Traefik, nginx, PostgreSQL,
  Grafana, Home Assistant, WireGuard, …). Ein Klick füllt Name, Protokoll, Ports und eine Application mit passendem
  Icon aus.
- **Smarte Verbindungen**: Eine neue Verbindung übernimmt den Port des Ziel-Services und schlägt *Proxy* vor, wenn
  die Quelle ein Reverse-Proxy oder Tunnel ist (Traefik, nginx, Caddy, HAProxy, Pangolin, …). Sie warnt, wenn es die
  Verbindung schon gibt. Der **Proxy-Assistent** stellt mehrere Applications auf einmal hinter einen Proxy, jede mit
  ihrem eigenen Port, und übernimmt auf Wunsch die Hops (zum Beispiel Tunnel und VM) einer bestehenden
  Proxy-Verbindung.

### Canvas zeichnen

- **Auto-Layout wie ein Flussdiagramm**: eine Spalte pro Typ (Netz → Host → VM → Service → Application) und ein Band
  pro Host, als *Spalten* oder *Zeilen*, mit rechtwinkligen Linien durch die Lücken, Gruppen, die sich nie
  überlappen, und möglichst wenig Kreuzungen. *Nur die Auswahl* ordnet nur die markierten Objekte an.
- **Einklappbare Gruppen**: eine Gruppe (zum Beispiel ein Cluster mit Hunderten VMs) zu einem kompakten Kasten
  einklappen, der zeigt, wie viele Objekte er verbirgt, und bei einer Impact-Analyse den schlimmsten Zustand darunter.
- **Canvas-Assistent**: Standort, Cluster oder Tag wählen, und die Canvas wird aus NetBox aufgebaut: Cluster, Hosts, VMs,
  Services und Applications in Spalten (Host → VM → Service → Application), eine Gruppe pro Standort, mit Platz für
  die Linien. Ideal für die erste Zeichnung; ergänzt nur, was noch nicht auf der Canvas liegt.
- **Editor**: Drag & Drop aus einer durchsuchbaren Seitenleiste. **Fehlende ergänzen** holt die Services sowie die
  verkabelten Switches und Router zu dem, was schon auf der Canvas liegt. Gruppen, Notizen, automatisches Layout,
  Minimap und automatisches Speichern.
- **Verbindungsliste**: alle Verbindungen der Canvas mit Suche und Filtern; Status, Protokoll, Art oder
  Redundanzgruppe für viele auf einmal ändern. Das Ende einer ausgewählten Verbindung auf ein anderes Objekt ziehen,
  um sie umzuhängen.
- **Biegbare, farbige Linien**: die Segment-Griffe einer ausgewählten Linie ziehen (wie in draw.io, ohne Treppen oder
  Mini-Stufen), um sie um andere Knoten herumzuführen,
  und pro Linie und Canvas eine Farbe wählen. Jeder Kasten hat sechs Andockpunkte; ein Klick darauf macht das
  Linienende dort fest, oder die Linie wird gleich von Punkt zu Punkt gezogen. Linien können gebogen, gerade oder rechtwinklig sein, an einer
  gewählten Seite beginnen und enden, animiert werden und als **Nachrichtenweg** nummeriert werden, den ein Punkt
  der Reihe nach abläuft.
- **Farblegende**: Die Leiste unter der Canvas zeigt die Linienfarben der Canvas pro Protokoll („HTTP · 22“ in
  Orange) und die eingefärbten Netze. Ein Klick auf einen Eintrag listet seine Linien auf oder färbt alle auf einmal
  um; *Linienfarben* zeigt jedes Protokoll. Eine neue Verbindung bekommt die Farbe, die alle anderen Linien ihres
  Protokolls haben. Auch die PDF-Legende zeigt die Linienfarben.
- **Anordnen**: Knoten in der Größe ändern, Hilfslinien beim Ziehen, Ausrichten und Verteilen einer Auswahl sowie
  **Rückgängig/Wiederholen** (Strg+Z, Strg+Umschalt+Z).
- **Canvas-Verknüpfungen**: eine Canvas auf eine andere legen. Verbindungen zu Objekten, die nur auf der verknüpften
  Canvas liegen, werden zum Verknüpfungsknoten gezeichnet. Große Karten lassen sich so aufteilen, ohne die Linien
  dazwischen zu verlieren.
- **Objekt ersetzen**, zum Beispiel nach einem Server-Upgrade: Der Knoten behält seinen Platz, Verbindungen und Hops
  können auf allen Canvases zum neuen Objekt wandern.
- **Kabel-Ebene**: die in NetBox dokumentierten Kabel werden zwischen Devices gezeichnet, mit den Port-Namen an beiden
  Enden. Wege über Patchpanels zählen als eine Verbindung oder werden am Patchpanel geteilt, wenn es auf der Canvas
  liegt. In der Werkzeugleiste ein- und ausschaltbar.
- **Kabel auf der Canvas bearbeiten**: ein Kabel anklicken, um es auf einen anderen Port zu stecken (zum Beispiel
  Switch-Port tauschen), Label, Typ, Status, Farbe und Länge zu ändern oder ein neues Kabel zwischen zwei Devices zu
  ziehen. Alles wird in NetBox gespeichert.
- **Suche** in der Werkzeugleiste: ein Objekt nach Name, Host, IP oder Port finden und hinspringen.
- **Knoten-Panel**: Details, Verbindungen und Kabel des ausgewählten Objekts, Schnell-Bearbeiten für Services und
  Applications, Links zu den NetBox-Seiten.

### „Was, wenn das ausfällt?“

- **Impact-Analyse** für jeden Knoten, farbig auf der Canvas:
  - **fällt mit aus** (rot): Services und VMs auf dem ausgefallenen Host, darauf konfigurierte IP-Adressen,
    Prefixes eines ausgefallenen VLANs,
  - **abhängig betroffen** (orange): alles, was einen davon braucht oder dessen Verbindung über einen ausgefallenen
    Hop läuft,
  - **nicht erreichbar** (gelb): alles hinter einem ausgefallenen Proxy, hinter einem Switch, an dem es als
    einziges Kabel hing, oder dessen Netze alle ausgefallen sind,
  - **eingeschränkt** (hellgelb): ein Cluster, der einen Teil seiner Hosts verloren hat, und seine VMs ohne festen
    Host (HA startet sie auf den übrigen Hosts neu), samt dem, was darauf läuft.
- **VM → Host → Cluster**: Eine VM mit festem Host fällt mit ihm aus; eine VM, die nur einen Cluster hat, fällt aus,
  sobald alle Hosts ihres Clusters auf der Canvas ausgefallen sind. Ohne Linien von Hand, auch wenn der Cluster selbst
  nicht auf der Canvas liegt.
- **Node → Kubernetes-Cluster → Namespace**: Fällt ein Worker aus, ist alles eingeschränkt; fallen alle aus, fällt es
  mit aus. Bei der Control Plane zählt die Mehrheit.
- Sie folgt Verknüpfungen zu anderen Canvases und berücksichtigt Redundanzgruppen.
- **Mehrere Ausfälle gleichzeitig**: weitere Objekte zu einer laufenden Analyse hinzufügen („Zum Ausfall
  hinzufügen“), zum Beispiel beide Knoten eines Clusters oder einen Switch samt Uplink.
- **Ausfallbericht**: Das Panel *Analyse* listet alles Betroffene nach Farbe gruppiert auf, mit den Webadressen der
  betroffenen Applications. Als Markdown kopieren oder als Markdown bzw. CSV herunterladen, etwa für eine
  Störungs- oder Wartungsmeldung.
- **Single Points of Failure**: eine Rangliste der Objekte, deren Ausfall allein die meisten anderen trifft, gewichtet
  nach der Kritikalität der betroffenen Applications.
- **Daten-Check**: Hinweise auf typische Modellierungsfehler, die meisten mit Ein-Klick-Korrektur: eine Verbindung
  zwischen einem Service und seinem eigenen Host, Duplikate, zwei Einbahn-Verbindungen statt einer, ein Proxy als
  *Nutzt* markiert, eine Verbindung zum Host statt zu seinem Service, ein fehlender Port, Applications ohne Services,
  ein VPN-Netz ohne Tag `overlay` und Datenbanken oder Storage ohne Verbindung zu einem Backup (*Kein Backup nötig*
  setzt den Tag `no-backup`).
- Alles stammt aus der Dokumentation in NetBox. Nichts wird angepingt oder gemessen, siehe
  [Was es nicht ist](#was-es-nicht-ist).

### Teilen und in NetBox bleiben

- **Export** als PNG, SVG, druckfertiges A4-PDF mit Titel, Datum und Legende, draw.io-Datei oder Excalidraw-Szene.
- **YAML-Export und -Import**: eine Canvas als Text bearbeiten, Änderungen vorher prüfen oder eine Canvas kopieren.
- **Revisionen**: nummerierte Stände einer Canvas mit Notiz speichern, herunterladen oder wiederherstellen und
  **vergleichen**, mit dem aktuellen Stand (Neues, Geändertes und Entferntes markiert) oder einer späteren Revision. Eine
  optionale **Fußzeile** (Schriftfeld) zeigt Titel, Standort, Adresse und die letzte Revision.
- **Vorschau und Kacheln**: Die Canvas-Seite zeigt die Zeichnung schreibgeschützt, die Canvas-Liste zeigt Kacheln mit
  Bild, und ein **Dashboard-Widget** bringt eine Canvas live auf die NetBox-Startseite.
- **Bild-Link zum Teilen**: ein öffentlicher, widerrufbarer SVG-Link der aktuellen Canvas, zum Einbetten in Wiki-
  oder Jira-Seiten.
- **In NetBox integriert**: Listen, Filter, CSV-Import, globale Suche, REST-API, GraphQL und Changelog für alle
  Objekte. Device-, VM-, Service- und Application-Seiten bekommen einen Tab *Connections* und einen Button *Show on
  canvas*.
- **Folgt NetBox**: Berechtigungen, helles und dunkles Theme, Deutsch oder Englisch je nach NetBox-Sprache.
- **Funktioniert offline**: keine CDNs, keine externen Anfragen. Das Frontend ist im Plugin enthalten.

Mehr Details und Screenshots stehen im [Wiki](https://github.com/Jasper-Claus/netbox-service-canvas/wiki).

| Impact-Analyse | Neuer Service mit Application |
|---|---|
| ![Impact-Analyse: truenas fällt aus](images/impact.png) | ![Service und Application in einem Dialog anlegen](images/new-service.png) |

<sub>Die Screenshots zeigen ein Demo-Homelab mit englischer Oberfläche.</sub>

### Service oder Application? (je ein Satz)

- **Service** (NetBox-Core) = *wo* etwas lauscht: ein Port auf einem Host, zum Beispiel `grafana · TCP 3000 · nas`.
- **Application** (dieses Plugin) = *was* es ist: die Software, optional aus mehreren Services und Hosts, zum Beispiel
  `Grafana`.

Für eine einfache App mit einem Port reicht ein Service. Beim Anlegen eines Service im Editor kann die Application im
selben Dialog angelegt oder verknüpft werden.

---

## Berechtigungen

| Aktion | Benötigte Berechtigung |
|---|---|
| Canvas ansehen | `view` auf *canvas* (Objekte und Verbindungen nur, soweit man sie sehen darf) |
| Knoten verschieben, hinzufügen, entfernen | `change` auf die Canvas + `add/change/delete` auf *canvas node* |
| Gruppen / Notizen | zusätzlich `add/change/delete` auf *canvas group* / *canvas note* |
| Verbindungen anlegen / bearbeiten / löschen | `add/change/delete` auf *service connection* |
| Hops | `add/change/delete` auf *connection hop* |
| Neuer Service, „Läuft auf“, Schnell bearbeiten | `add` / `change` auf *ipam › service* |
| Applications | `add` / `change` auf *application* |
| Revisionen | `add` / `delete` auf *canvas revision* + `change` auf die Canvas |
| Bild-Link zum Teilen | `change` auf die Canvas |

Benutzer ohne Änderungsrecht sehen die Canvas im Modus „Nur Ansicht“.

---

## Mehr

- [Wiki](https://github.com/Jasper-Claus/netbox-service-canvas/wiki) (Englisch): Einstieg, Editor, Impact-Analyse,
  Export, FAQ
- REST-API unter `/api/plugins/service-canvas/` und GraphQL: siehe
  [API im Wiki](https://github.com/Jasper-Claus/netbox-service-canvas/wiki/API)
- Fehler melden, Entwicklungsumgebung und Tests: [CONTRIBUTING.md](../CONTRIBUTING.md)
- Änderungen je Version: [CHANGELOG.md](../CHANGELOG.md)

## Warum es das gibt

NetBox dokumentiert mein Homelab bis zu jedem Kabel und jeder IP, zeigt aber nicht, welcher Service auf welchem Host
läuft und wer mit wem spricht. Dieses Plugin ergänzt diese Service-Ebene.

## Was es nicht ist

- **Kein Monitoring.** Nichts wird angepingt, abgefragt oder gemessen. Die Canvas zeigt, was in NetBox dokumentiert
  ist, und die Impact-Analyse beantwortet „Was, wenn das ausfällt?“ aus dieser Dokumentation. Der Live-Zustand gehört
  ins Monitoring (Uptime Kuma, Zabbix, Prometheus, …).
- **Keine Discovery.** Das Plugin scannt nicht das Netz und importiert nichts automatisch. Dafür gibt es eigene
  Werkzeuge (Diode, Orb, NAPALM, …), die NetBox befüllen.
- **Kein weiteres Netzwerkdiagramm.** Topologie-Plugins zeichnen Kabel und Geräte. Dieses Plugin ergänzt darüber die
  Service-Ebene: welcher Service wo läuft, wer mit wem spricht, über welchen Proxy, und was kaputtgeht. Die Kabel
  sind nur eine optionale Ebene für die Impact-Analyse.

## Mit KI gebaut

Code, Tests und Dokumentation dieses Plugins hat eine KI geschrieben ([Claude](https://claude.ai) über Claude Code).
Von mir kamen Idee und Anforderungen, Tests im Homelab und Feedback. Issues und Pull Requests sind willkommen.

So bleibt es wartbar: Jede Änderung durchläuft in der CI die Django-Tests gegen NetBox 4.5, 4.6 und 4.7 und die
Frontend-Tests, Abhängigkeiten werden über Dependabot aktualisiert, Sicherheitsmeldungen laufen über
[SECURITY.md](../SECURITY.md), und jede Version steht im Changelog. Das Plugin nutzt nur NetBox' eigene Modelle,
Berechtigungen und den Changelog und greift nicht in den NetBox-Core ein.

## Danke

Viele der Funktionen oben, von Linienformen, Netzen, VIPs und Circuits bis zu Revisionen, YAML-, draw.io- und
Excalidraw-Export, Rückgängig/Wiederholen und dem Dashboard-Widget, hat **[sieteunoseis](https://github.com/sieteunoseis)**
im Fork [NetBox Canvas](https://github.com/sieteunoseis/netbox-canvas) gebaut. Mit den Versionen 0.6.0, 0.7.0 und 0.8.0 sind sie in dieses
Plugin zurückgeflossen (siehe [#14](https://github.com/Jasper-Claus/netbox-service-canvas/issues/14)). Vielen Dank
fürs Bauen und Teilen!

## Lizenz

[Apache-2.0](../LICENSE). Nicht mit NetBox Labs verbunden. NetBox ist eine Marke von NetBox Labs, Inc.
