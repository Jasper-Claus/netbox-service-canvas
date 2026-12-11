# Plan: Container- und Kubernetes-Workloads im Canvas (Issue #22)

Stand: 2026-12-11 · Status: Entwurf zur Abstimmung

## 1. Ziel

Der Canvas soll Container-Workloads zeigen (Docker und Kubernetes/OpenShift/Tanzu) und in die Impact-Analyse
einbeziehen: Wenn ein Kabel, Switch, Host, Node oder Cluster ausfällt, soll sichtbar sein, welche Workloads betroffen
sind.

Dafür gelten drei Leitplanken:

1. **Kein eigenes Datenmodell für Workloads.** Der Canvas liest die Daten dort, wo sie schon liegen: in NetBox
   selbst, in Custom Objects oder in Plugins wie netbox-docker-plugin.
2. **Eine Schnittstelle, mehrere Quellen.** Jede Quelle wird ein „Adapter“. Die Impact-Engine kennt nur die
   Schnittstelle, nicht die einzelnen Quellen.
3. **Erst dokumentieren, dann visualisieren.** Ein K8s-Setup muss sich in NetBox sauber dokumentieren lassen, auch ganz
   ohne den Canvas. Der Canvas setzt darauf auf.

**Nicht im Umfang:** Pods und einzelne Container als Canvas-Knoten, Schreibzugriff auf Docker oder K8s, ein eigener
K8s-Sync im Plugin.

## 2. Ausgangslage

### Dieses Plugin (0.9.0)

- `CanvasNode` verweist generisch auf ein beliebiges NetBox-Objekt (`object_type` + `object_id`).
- Die Impact-Analyse folgt der Kette Kabel → Switch → Host → Cluster → VM.
- VMs ohne festen Host heißen „floating“: Sie sind *degraded*, solange noch ein Host des Clusters läuft, und *down*,
  wenn alle Hosts ausgefallen sind (`graph.py: cluster_edges`, `frontend/src/graph.ts`).

**Genau dieses „floating“-Verhalten passt auf K8s-Namespaces.**

### Fork von @sieteunoseis ([sieteunoseis/netbox-canvas](https://github.com/sieteunoseis/netbox-canvas), Version 0.21.0)

- Der Fork ist stark abgewichen: Umbenennung in „Canvas“, eigenes Shape-Modell, deutsche Übersetzung entfernt.
  **Ein Merge kommt nicht in Frage, nur die Konzepte werden übernommen.**
- `netbox_service_canvas/docker.py` macht zwei Dinge:
  - **Docker-gebundene Shape:** Die Shape speichert Host (optional), Compose-Projekt (optional) und Compose-Service.
    Die passenden Container werden über die Labels `com.docker.compose.*` gesucht. Angezeigt wird ein Status
    „Running x/y“: grün, wenn alle laufen, orange bei einem Teil, rot, wenn keiner läuft.
  - **Automatisches Matching für NetBox-Services:** Ein Service wird einem Container auf seinem Host zugeordnet, wenn
    dieser einen der Ports des Service veröffentlicht. Bei Gleichstand entscheidet der Name.
  - Dazu kommt eine „runs on“-Linie zum Device bzw. zur VM des Hosts.
- **Der Fork liefert nur den Status.** Die Docker-Daten fließen nicht in die Impact-Engine ein. Das wäre der Mehrwert,
  den unsere Umsetzung bringt.
- Lizenz ist Apache-2.0. Übernommener Code bekommt einen Hinweis in `NOTICE` und im Commit.

### netbox-docker-plugin ([SaaShup](https://github.com/SaaShup/netbox-docker-plugin), Version 5.3.0, ab NetBox 4.5)

- **Modelle:** `Host` (mit Endpoint zum Agent, Status und einer optionalen 1:1-Verknüpfung zu einer
  **VirtualMachine**), `Container` (state, status, Labels, Ports, Mounts, Netzwerke), `Image`, `Network`, `Volume`,
  `Registry`.
- Das Plugin ist für die Verwaltung gedacht: NetBox → Webhook → Agent → Docker API, mit Rückmeldung an NetBox.
- **Lücke:** Ein Docker-Host kann nur mit einer VM verknüpft werden, nicht mit einem Device (Bare Metal). Der Fork
  behilft sich mit einem Abgleich über den Namen. Das ist ein Kandidat für einen Upstream-PR.

### Kubernetes in NetBox heute

- **Nativ:** Cluster mit Cluster-Typ „Kubernetes“, Nodes als Devices oder VMs mit Zuordnung zum Cluster,
  IPs/Prefixes für Pod- und Service-CIDRs, NetBox-Services für NodePort- und LoadBalancer-Ports.
- **Offizielle NetBox-Labs-Integration** ([Doku](https://netboxlabs.com/docs/integrations/kubernetes/)): synchronisiert
  einseitig per Diode/Orb Agent Pro und modelliert dabei genau so: Cluster → NetBox-Cluster, Nodes → Device/VM.
  Namespaces landen nur als Custom Field `k8s_namespace` an LoadBalancer-IPs
  ([FAQ](https://netboxlabs.com/docs/integrations/kubernetes/kubernetes-faq)).
  **Damit ist „Nodes als Devices/VMs“ der offizielle Weg. Die Kette Kabel → Node → Cluster funktioniert schon heute.**
- **Custom Objects** ([netbox-custom-objects](https://github.com/netboxlabs/netbox-custom-objects), GA, ab NetBox 4.4):
  eigene Typen wie „Namespace“ ohne Plugin-Entwicklung. So arbeitet @congto.
- **Kein ausgereiftes Community-Plugin** für Namespaces oder Workloads. `netbox-k8s-cluster-info` ist nicht geprüft
  (TODO).

## 3. Zielbild: das Workload-Modell

Ein Workload-Knoten auf dem Canvas steht für eine **Gruppe von Laufzeit-Einheiten**: Das kann ein Compose-Service
sein (n Container) oder ein Namespace (n Pods). Jeder Adapter liefert pro Knoten dieselben Felder:

| Feld        | Bedeutung                                                     | Docker                             | K8s (Custom Objects)              |
|-------------|---------------------------------------------------------------|------------------------------------|-----------------------------------|
| `runs_on`   | Hosts/Nodes als Device- oder VM-Keys                          | Docker-Host → VM oder Device       | Nodes des Clusters                |
| `cluster`   | Cluster-Key (optional)                                        | –                                  | NetBox-Cluster                    |
| `mode`      | `pinned` (fällt mit dem Host) oder `floating` (degraded, solange Nodes übrig sind) | `pinned` pro Host | `floating`               |
| `state`     | running/total und Status                                      | Container-State                    | optionales Feld oder unbekannt    |
| `members`   | Liste für das Node-Panel                                      | Container                          | Deployments (optional)            |

Damit lassen sich **beide Welten mit derselben Impact-Logik** abbilden. Diese Logik gibt es für VMs schon, pinned
wie floating.

**Speicherung:** Ein neuer Knotentyp „Workload“ mit `source` (z. B. `docker` oder `custom_objects`) und `selector`
(JSON, z. B. `{"host": "...", "project": "...", "service": "..."}`). Der Selector als JSON hat zwei Vorteile: Ein
neuer Adapter braucht keine eigene Migration, und Container können neu erzeugt werden, ohne dass der Canvas bricht.

Ein K8s-Namespace als Custom Object lässt sich zwar über `CanvasNode` direkt auf den Canvas legen. Für die
Impact-Analyse braucht er trotzdem den Adapter.

## 4. Phasen

### Phase 0: Abstimmung (jetzt, ohne Code)

- [ ] In #22 antworten: Adapter-Ansatz annehmen und um den Link zu `docker.py` sowie Test-Unterstützung bitten.
- [ ] Getrennte Issues anlegen:
  - (a) Workload-Adapter-Schnittstelle
  - (b) Docker-Adapter
  - (c) Kubernetes-Adapter und Schema
  - (d) Doku „Kubernetes in NetBox dokumentieren“
- [ ] Mit @congto das Schema klären: Fragen 1–4 aus #22 stehen noch aus.
- [ ] Entscheiden, wie die Custom-Object-Zuordnung konfiguriert wird: `PLUGINS_CONFIG` oder Einstellungsseite in der
      UI. **Empfehlung:** erst `PLUGINS_CONFIG`, eine UI später.

### Phase 1: Schnittstelle und Docker-Adapter

- [ ] Adapter-Registry im Backend: `available()`, `resolve(nodes, user)` → Felder aus Abschnitt 3. Ist die Quelle
      nicht installiert, ist der Adapter einfach aus.
- [ ] Knotentyp „Workload“ inklusive Migration, API, Editor-Dialog (Quelle wählen, Selector ausfüllen) und Node-Panel.
- [ ] Docker-Adapter: das Konzept aus dem Fork übernehmen (Label-Matching, Status x/y, runs on), angepasst an die
      Schnittstelle.
- [ ] Impact-Engine: Workloads wie VMs behandeln (`pinned` → Host, `floating` → Cluster) und den Live-Status als
      zusätzliches Signal anzeigen.
- [ ] Optional: das Service→Container-Matching aus dem Fork übernehmen (Port-Matching).
- [ ] Tests mit Fake-Modellen, damit die CI ohne netbox-docker-plugin läuft. Dazu ein Dev-Setup mit dem Plugin.
- [ ] Test im Echtbetrieb durch @sieteunoseis.

### Phase 2: Doku „Kubernetes in NetBox dokumentieren“

Diese Phase hat für dich den größten Nutzen, auch ganz ohne Canvas.

- [ ] Wiki-Seite mit Empfehlungen:
  - Cluster-Typ „Kubernetes“ bzw. „OpenShift“
  - Nodes als Devices oder VMs mit Rolle (control-plane, worker)
  - Pod- und Service-CIDR als Prefix
  - Ingress- und LoadBalancer-IPs als IP-Adressen
  - NodePort- und LB-Ports als NetBox-Services
- [ ] Vorschlag für Custom-Object-Typen, gemeinsam mit @congto erarbeiten:
  - `k8s_namespace`: Felder `cluster` → Cluster, optional `tenant`, `application`
  - optional `k8s_workload` (Deployment, StatefulSet): Felder `namespace`, `replicas`, `ports`
- [ ] Als importierbare Vorlage bereitstellen (YAML/JSON), damit alle dasselbe Schema nutzen. Zur Mapping-Konfiguration
      bleibt man trotzdem offen.
- [ ] Hinweis auf die offizielle NetBox-Labs-Integration: Sie füllt Cluster und Nodes automatisch, Namespaces
      bleiben manuell oder per Skript.

### Phase 3: Kubernetes-Adapter (Custom Objects)

- [ ] Adapter mit konfigurierbarer Zuordnung: Welcher Typ ist Namespace, welches Feld zeigt auf den Cluster, welches
      optional auf Nodes.
- [ ] Namespace = `floating` im Cluster: degraded, solange Nodes übrig sind, down, wenn der Cluster down ist.
- [ ] Gruppieren großer Namespaces über die vorhandenen collapsible groups aus 0.9.0.
- [ ] Test durch @congto (OpenShift/Tanzu) und in deinem eigenen künftigen Cluster.

### Phase 4: Optional und später

- [ ] Upstream-PR an netbox-docker-plugin: `Host` zusätzlich mit einem **Device** verknüpfbar machen, nicht nur mit
      einer VM. Vorher mit den Maintainern absprechen.
- [ ] Skript oder Custom Script, das Namespaces aus `kubectl get ns` als Custom Objects anlegt bzw. abgleicht.
- [ ] Weitere Adapter, sobald es ein echtes K8s-Plugin gibt (z. B. `netbox-k8s-cluster-info` prüfen).

## 5. Offene Entscheidungen

| # | Frage                                                         | Vorschlag                                                   |
|---|---------------------------------------------------------------|-------------------------------------------------------------|
| 1 | Neuer Knotentyp „Workload“ oder Felder an `CanvasNode`?       | Eigener Typ mit `source` und `selector` (JSON)              |
| 2 | Fork-Code übernehmen oder neu schreiben?                      | Konzept übernehmen, an die Schnittstelle anpassen, `NOTICE` |
| 3 | Mapping-Konfiguration                                         | Erst `PLUGINS_CONFIG`, UI später                            |
| 4 | Fester Custom-Object-Schemavorschlag oder nur Mapping?        | Beides: Vorlage als Empfehlung, Mapping für Abweichungen    |
| 5 | Zielversion                                                   | Phase 1 → 0.10.0, Phase 3 → 0.11.0                          |

## 6. Wer liefert was

- **@sieteunoseis:** Docker-Code, Docker-Tests
- **@congto:** K8s-Schema, Tests mit OpenShift/Tanzu
- **Du:** Schnittstelle, Impact-Logik, Doku, eigener K8s-Cluster als Testumgebung
