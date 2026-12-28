# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions follow [SemVer](https://semver.org/).

## [Unreleased]

## [0.13.0] – 2026-12-28

Clusters and Kubernetes: which namespaces and applications are affected when a node or a whole cluster fails (#22).

**Upgrade:** one new migration (`0015`: `Application.cluster`); `manage.py migrate` runs it, no data is changed. Three
new optional settings. **Changed behaviour:** in clusters whose type is a Kubernetes flavour (`kubernetes`, `k8s`,
`openshift`, `rke2`, …), VMs now count as nodes and no longer as guests; `kubernetes_cluster_types: []` turns that off.

### Added
- **Kubernetes clusters from NetBox**: the devices and VMs of a cluster with a Kubernetes type are its nodes, those with
  a control plane role get a *CP* badge.
- **Applications run in a cluster**: new field *Cluster* on applications (form, table, filters, bulk edit and import,
  REST API, GraphQL, node panel), for Kubernetes workloads and anything else without a fixed host.
- **Kubernetes from custom objects** (optional, with the
  [netbox-custom-objects](https://github.com/netboxlabs/netbox-custom-objects) plugin): clusters, nodes and namespaces
  or other workloads kept as custom objects can be placed on the canvas. Types are recognised by their name and
  relations; no fixed schema is needed.
- **Impact analysis for Kubernetes**: a lost worker degrades the namespaces and applications of its cluster, losing all
  workers or the cluster takes them down. The control plane is judged by its majority (one of three may fail).
- The node panel of a Kubernetes cluster lists its control plane, workers and workloads.
- *Add missing* brings in the nodes and workloads of a Kubernetes cluster. The canvas assistant groups namespaces per
  cluster; large groups start collapsed. *Auto layout* (rows) stacks them below
  their cluster.
- Data check: a Kubernetes cluster without nodes on the canvas, and a namespace without a cluster.
- YAML export and import, *Replace*, thumbnails and the Excalidraw export know the new objects.
- Settings `kubernetes_cluster_types`, `control_plane_roles` and `kubernetes_custom_objects`.

## [0.12.1] – 2026-12-17

Drawing lines is easier.

**Upgrade:** no migration, no new settings.

### Changed
- **Six connect dots per object**, one at each attachment point, instead of two on the left and right. They are larger
  and show on every object while a line is drawn.
- **A line keeps the dots it was drawn between**: connections, new cables and "runs on" lines stay attached there.
- A line drawn from the left dot of an object starts at that object; it was created the other way round before.

### Fixed
- A line dropped on an object, but not on one of its dots, was discarded. It now connects; its end follows the side
  facing the other object. Within 30 px a line snaps to the nearest dot.

## [0.12.0] – 2026-12-14

A legend for the colours on the canvas.

**Upgrade:** no migration, no new settings.

### Added
- **Colour legend** in the bar below the canvas: line colours per protocol with the number of lines ("HTTP 22" in
  orange) and the coloured networks. An entry shows its lines (connection list filtered to them) or recolours all of
  them at once; *Line colours* covers every protocol, also those still in the status colour. Network entries jump to
  the network.
- New connections take the colour every other line of their protocol on the canvas shares.
- The connection list can filter by line colour; the PDF legend lists the line colours.

## [0.11.0] – 2026-12-14

Networks you can tell apart, applications that matter more than others, a data check that asks for backups, and a
look back at what changed since a revision.

**Upgrade:** one new migration (`0014`: `Application.criticality`, `CanvasNode.color`); `manage.py migrate` runs it,
no data is changed.

### Added
- **Network colours**: a prefix or VLAN gets a colour per canvas (node panel, *Network colour on this canvas*). The
  node and all its "member of" lines take it. Saved with the layout (`color` on canvas nodes), in the YAML export and
  in revisions.
- **Overlay networks on the canvas**: networks tagged `overlay` show a *VPN* badge, a dashed frame and dashed
  "member of" lines.
- **Criticality of applications** (high, medium, low): new field in the form, table, filters, bulk edit and import,
  REST API and GraphQL, and in the node panel's quick edit. The **SPOF ranking** weights affected applications by it
  (high 5, medium 2, otherwise 1) and shows how many critical applications a failure hits; the **failure report**
  lists critical applications first and has a `criticality` column in the CSV.
- **Data check: VPN without overlay tag**: a prefix in `100.64.0.0/10` (Tailscale) or a network named like a VPN
  (Tailscale, WireGuard, ZeroTier, Headscale, NetBird, …) without the `overlay` tag. *Mark as VPN* sets the tag.
- **Data check: backup coverage**: databases and storage (by service name, or applications with the database or
  storage icon) without a connection to a backup (restic, Borg, Kopia, Proxmox Backup Server, Veeam, …). *No backup
  needed* puts the tag `no-backup` on it (new plugin setting `no_backup_tags`); the tag on its host or application
  works too.
- **Compare revisions** (*Analysis → Compare*): a revision against the canvas as it is now – new objects framed green,
  changed ones orange, removed ones as red dashed boxes at their old place, new or changed connections glowing – or
  against a later revision as a list.
- REST API: `POST canvases/<id>/mark-object/` (set the overlay or no-backup tag) and
  `GET canvas-revisions/<id>/compare/[?to=<id>]`.

## [0.10.0] – 2026-12-14

No new migration; update and restart NetBox.

### Added
- **Overlay networks (VPN) in the impact analysis:** tag a prefix or VLAN with `overlay` (plugin setting
  `overlay_tags`) to mark it as a VPN such as Tailscale, WireGuard or ZeroTier. An overlay runs over the other networks
  of a device and no longer counts as a redundant path: if the home network fails, a server in both the home network
  and the tailnet is unreachable. If the overlay fails, only members in nothing but the overlay and connections through
  it are affected. The node panel shows overlay networks.

## [0.9.0] – 2026-12-07

A tidier auto layout, connections and cables edited right on the canvas, and virtualization clusters (VM → host →
cluster, [#20](https://github.com/Jasper-Claus/netbox-service-canvas/issues/20)). NetBox 4.5 to 4.7 stay supported.

**Upgrade:** one new migration (`0013`: clusters as canvas nodes, `CanvasGroup.collapsed`); `manage.py migrate` runs
it, no data is changed. Existing canvases keep their layout until you run *Auto layout* again.

### Added
- **Clusters (VMware, Proxmox, …) on the canvas** ([#20](https://github.com/Jasper-Claus/netbox-service-canvas/issues/20)):
  a virtualization cluster is a node type of its own (sidebar *Clusters*). Its hosts (`Device.cluster`) and VMs
  (`VirtualMachine.cluster`) are linked by derived "in cluster" lines; a VM pinned to a host on the canvas is linked to
  that host only. The canvas assistant adds the clusters of the VMs it places.
- **Impact analysis follows VM → host → cluster** without drawing anything by hand:
  a VM pinned to a host fails with that host (as before); a VM that only has a cluster keeps running while one host of
  its cluster on the canvas is left and is shown as **degraded** (new colour, with the services and applications on
  it), and fails once all hosts are down (unreachable when the rest is only unreachable). A failed cluster takes all
  its VMs down, not its hosts. Works also when the cluster itself is not on the canvas.
- **Collapsible groups**: the arrow in a group's title collapses it into a compact box showing how many objects it
  hides and – during an impact analysis – the worst impact among them, so a cluster with hundreds of VMs stays
  readable. Stored per group (`collapsed`, layout API, REST API and YAML); size, positions and members are kept, so
  expanding restores the drawing. Viewers can collapse and expand too (not saved for them).
- **Auto layout like a flowchart**: one column per object type – network devices (router/switch icon or cabled to
  two or more devices; the switch next to the hosts, the router further out), prefixes and VLANs, hosts, VMs,
  services, applications – and one band of rows per host: its VMs right of it, the services of each VM right of that
  VM, the application right of its first service. Networks and network devices sit at the height of what they
  connect. Groups stay boxes around their members. Toolbar *Auto layout* is now a menu: *Columns*, *Rows*, *Only the
  selection*. Replaces the ELK layout (elkjs is no longer bundled: about 1.4 MB less to load).
- **Right-angled routing**: every line (connections, cables, "runs on", "part of", "member of") is routed through
  the gaps between the columns; lines out of one box share a lane, lines between objects of the same column loop
  beside it. The routes are kept: connections become step lines with those bend points, derived lines follow their
  stored route (without one they are drawn from the sides facing each other, cables as step lines).
- **Rows layout stays narrow**: laid out downwards, the services of one VM (or host) are stacked under it instead of
  side by side – the "leaves stacked" policy of tree layouts in yEd and draw.io – and hang on a bus line. More than
  six wrap into further stacks side by side (8 services: 2 × 4, 20 services: 4 × 5), so long lists do not stretch the
  drawing.
- **Groups never overlap** after an auto layout, neither each other nor objects that are not members: groups are
  laid out as blocks (like clusters in ELK or dagre). A group that fits the host → VM → service bands (a rack of
  hosts, a host with its VMs, the services of one VM) stays inside its band; a group that does not (services of
  different hosts) becomes a block of its own. Decided before anything is placed, so nothing is pushed around
  afterwards.
- **Fewer crossings**: several orderings are tried (barycentre sweeps, then swapping neighbours as in Graphviz
  `dot`) and the one with the fewest crossing lines wins – deterministic, the same result on every run.
- **Hover highlight**: rest the mouse on an object and its lines are drawn stronger, all others fade (not during the
  impact view, which has its own highlight).
- **Groups drawn around objects keep them**: a group without members that lies around objects (drawn over them, but
  they were never moved into it) takes them in on a full auto layout, instead of ending up as an empty box below the
  drawing.
- **Edit every line like in draw.io**: right-angled lines (step connections, cables, "runs on", "part of", "member
  of") show a handle on each segment when selected. A horizontal segment moves only up or down, a vertical one only
  left or right; the neighbouring segments grow or shrink, nothing else changes, so dragging never adds stairs.
  Segments at a box keep a short stub, corners that are no longer corners disappear, and pieces closer than 10 px snap
  onto one level (an end slides along the side of its box if needed), so no tiny jogs remain – also not after an auto
  layout. Double-click a handle to let the line route itself again. "Runs on", "part of" and "member of" lines can now
  be selected and are drawn with right angles like all other lines.
- **Escape** closes the open side panel (selection first, then the connection list).
- **Edit cables on the canvas**: click a cable for the cable panel – every port pair with a select to plug the cable
  into another port of the same device (ports with another cable are disabled), and label, type, status, colour and
  length of each cable, saved to NetBox. Bend points and sides are dragged like on a connection line. The cable colour
  from NetBox colours the line.
- **Port names at the cable ends** (`ge-0/0/5` at the switch, `eno1` at the server) instead of one label in the middle.
- **Draw a cable**: connecting two devices offers *Cable*: choose an interface at each end (free ones only), type,
  status, colour, label and length; the cable is created in NetBox.
- **Patch panels**: a link through a patch panel is one line between the end devices; put the patch panel on the
  canvas and the path is split there (server – patch panel – switch), each cable editable on its own.
- **YAML export/import** keeps the routes of cables and the other derived lines (`routes`, objects by name).
- **Lay out only the selection**: the selected objects (a selected group stands for its members) are arranged where
  they were, or at the nearest free spot; everything else keeps its place.
- **Reconnect**: drag the grip at either end of a selected connection onto another object to move that end. The
  change is checked first (no networks, no loop, no "same object") and written to NetBox; hops, colour and line shape
  stay, bend points are reset.
- **Connection list** (toolbar *Connections*): every connection of the canvas with search and filters for protocol,
  status and kind; click to show one on the canvas. Tick several to change status, protocol, kind or redundancy group
  at once (one request per connection, failures are listed), to set the line colour or to delete them.

### Fixed
- Auto layout: groups could overlap each other or objects that are not their members, and notes could end up under
  boxes (0.8.0, ELK layout). Both no longer happen with the new layout (covered by property tests on 60 random
  canvases).
- Auto layout dropped all hand-drawn bends; bends of lines whose ends did not move are now kept.

### Changed
- One side panel at a time: selecting a connection, cable or object while the connection list is open covers the
  list (filters and ticks are kept); closing the panel shows the list again, so the canvas keeps its room.
- Connection list: the filters wrap to two per row instead of being cut off ("All prot…").
- Cable panel and *Draw a cable*: an empty cable type reads "Type: not set" instead of "—".
- Dev scripts (`dev/demo_data.py`, `dev/test_scenario.py`) also run on NetBox 4.7 (services use `port_mappings`).
- `Canvas.edge_styles` also accepts the ids of derived edges (`cable:…`, `runs_on:…`, `part_of:…`, `member_of:…`,
  `resolves_to:…`) to store their routes.
- Graph API: cables carry `ports` (port ids, port type and the cable at each end) and `color`; the editor config
  carries the permissions `add_cable` and `change_cable`.

## [0.8.0] – 2026-12-04

Brings in [NetBox Canvas](https://github.com/sieteunoseis/netbox-canvas) 0.12.0 by
[sieteunoseis](https://github.com/sieteunoseis) and adds tools that make modelling and analysing faster.
NetBox 4.5 to 4.7 stay supported. No new migrations.

### Added
- **Canvas assistant**: build a canvas from a NetBox site, cluster or tag. Hosts, VMs, services and applications are
  placed in columns (host → VM → service → application) with one group per site. Toolbar button *Assistant* and a
  button on an empty canvas. New API action `GET …/canvases/<id>/scaffold/`.
- **Service templates** in the *New service* dialog: about 60 common services with name, protocol, ports and an
  application with a matching icon.
- **Smart connections**: the port is taken from the target service (or the services of a target application),
  *Proxy* is suggested when the source is a reverse proxy or tunnel, and an existing connection between the same
  objects is pointed out.
- **Proxy assistant** (node panel of a proxy): put several applications behind one proxy at once, each with its own
  port, optionally copying the hops of an existing proxy connection.
- **Several failures at once** in the impact analysis (*Add to failure* in the node panel).
- **Analysis panel** (toolbar *Analysis*):
  - **failure report** with everything affected and the web addresses of affected applications, as Markdown (copy or
    download) or CSV,
  - **single points of failure**: ranking of the objects whose failure on its own affects the most others,
  - **data check**: hints on typical modelling mistakes, most with a one-click fix.
- From NetBox Canvas 0.12.0: six attachment points per box (click one to fix a line end there), editable lines to
  linked canvases, and a bundle URL that changes with every release, so browsers load the new editor without Ctrl+F5.

## [0.7.0] – 2026-12-03

Brings in [NetBox Canvas](https://github.com/sieteunoseis/netbox-canvas) 0.11.1 by
[sieteunoseis](https://github.com/sieteunoseis). Thanks again! NetBox 4.5 to 4.7 stay supported.
Migrations `0011` and `0012` run on update (no database change).

### Added
- **DNS records** as canvas nodes, together with the plugin
  [netbox-vitalqip](https://github.com/sieteunoseis/netbox-vitalqip) 0.3.0 or later: a record is linked to the IP
  addresses it resolves to and only becomes unreachable when all of them are down. **Add missing** adds the IPs of a
  record and the records of an IP. Without that plugin the type is not offered.
- **Endpoints** (badges, phones, PCs) as canvas nodes and connection endpoints, together with the plugin
  [netbox-endpoints](https://github.com/sieteunoseis/netbox-endpoints): a wired endpoint runs on the switch it is
  plugged into. Without that plugin the type is not offered.
- Sidebar tabs for node types of other installed plugins.

## [0.6.0] – 2026-12-02

This release brings back everything from [NetBox Canvas](https://github.com/sieteunoseis/netbox-canvas), the fork
by [sieteunoseis](https://github.com/sieteunoseis), up to its version 0.10.0
([#14](https://github.com/Jasper-Claus/netbox-service-canvas/issues/14)). Thank you for building it! NetBox 4.5 to
4.7 stay supported, and the editor stays English and German. Migrations `0004` to `0010` run automatically on update.

### Added
- **Line shapes**: curved (default), straight or steps with right angles, per line or as the default with the new
  setting `edge_line_style`. Lines can also start and end at a chosen side, be **animated**, and be numbered as a
  **message path** that a dot plays through in order.
- **Networks on the canvas**: prefixes and VLANs as nodes. "Member of" lines come from NetBox (IP addresses in the
  prefix, VRF-aware; interfaces in the VLAN, tagged or untagged; a prefix's VLAN). In the impact analysis a prefix
  fails with its VLAN, and a host whose networks have all failed becomes unreachable. **Add missing** suggests the
  members of a network.
- **IP addresses (VIPs) and circuits** as nodes and connection endpoints; circuits also as hops. An IP address runs on
  the device or VM it is configured on.
- **Redundancy groups** for connections: alternatives such as primary and backup only break the source when all of
  them are broken.
- **Canvas links**: place a canvas on another; connections to objects that are only on the linked canvas are drawn
  to the link node and count in the impact analysis.
- **Replace an object** behind a node (for example after an upgrade), on one or every canvas, moving its connections
  and hops.
- **Arranging**: resizable nodes, alignment guides, align and distribute, **undo/redo** (Ctrl+Z, Ctrl+Shift+Z).
- **File menu** with export to PNG, SVG, PDF, **draw.io**, **Excalidraw** and **YAML**, and **YAML import** with a
  dry run. API: `canvases/<id>/export/`, `canvases/<id>/import/`.
- **Revisions**: save numbered versions of a canvas with a note, download, restore or delete them (REST API
  `canvas-revisions/`, GraphQL). An optional **footer** (title block) shows title, site, address and the latest
  revision.
- **Canvas preview** on the canvas page, **tiles** with pictures in the canvas list, a **dashboard widget** and a
  public, revocable **share image link** (SVG) for wiki or Jira pages.
- Icons for device roles and VM platforms (new setting `role_icons`), more application icons.
- Protocols **SIP** and **MGCP**; the protocol list can be extended with NetBox's `FIELD_CHOICES`.
- Setting `top_level_menu`: `False` lists the plugin's items under NetBox's shared *Plugins* menu.

### Changed
- Lines attach to the side of a box that faces the other box, and are drawn in front of the boxes.
- PNG, SVG and PDF exports always use the light theme.

### Fixed
- Exports lost CSS-coloured lines and drew labels as black boxes. `html-to-image` is pinned to 1.11.11.
- Nodes that were never resized grew with long text.
- Exports cut off bend points outside the boxes.

### Notes for users of NetBox Canvas
The Python module, URLs and database tables are the same, so an installation of `netbox-canvas` can switch back to
`netbox-service-canvas` 0.6.0 and keep its data. Migration `0006` is empty here: this plugin also supports NetBox 4.5
and 4.6, so the NetBox 4.7 state of the `owner` field is not recorded.

## [0.5.1] – 2026-11-28

### Fixed
- The plugin reported version 0.4.0 in NetBox (*Admin → Plugins*) although 0.5.0 was installed. CI now checks that
  `__init__.py` and `pyproject.toml` agree.
- Installation docs for netbox-docker: `Dockerfile-Plugins` must copy `configuration.py` and `plugins.py` before
  `collectstatic`. Without them the editor's files are not collected and the editor stays at "Loading canvas…".
  README, German README, install guide and FAQ are corrected.
- Docs: hops in the impact analysis mark the source as affected (orange), not unreachable; SECURITY.md lists which
  versions get fixes more clearly; wiki pages no longer say "NetBox 4.5 only"; the issue form no longer links to the
  disabled Discussions.

## [0.5.0] – 2026-11-27

### Added
- **NetBox 4.6 and 4.7 support** ([#10](https://github.com/Jasper-Claus/netbox-service-canvas/issues/10),
  [#11](https://github.com/Jasper-Claus/netbox-service-canvas/issues/11)). The plugin now runs on NetBox 4.5, 4.6
  and 4.7.
- Services with several protocols (NetBox 4.7 `port_mappings`, e.g. `tcp/53` and `udp/53`) show all their ports on
  the canvas, in the node panel and in the sidebar.

### Changed
- `max_version` is `4.7.99`. CI runs the Django tests against NetBox v4.5.7 and the newest 4.5, 4.6 and 4.7 release.
- The graph API returns `ports_label` and `multi_protocol` for services.
- Quick edit in the node panel only renames a service with several protocols; its ports are edited in NetBox.
- Dependabot no longer opens pull requests for major versions of frontend packages (security updates still arrive).
- README: complete feature list, German README with *What this is not*.

### Fixed
- On NetBox 4.7 every canvas containing a service failed to load (`get_protocol_display` no longer exists on
  services).

## [0.4.0] – 2026-11-27

Shaped by the feedback on the 0.3.0 announcement: the plugin stays a documentation tool (impact assessment, design,
security review) and does not become a monitoring tool. New features use data that is already in NetBox where
possible, and the test suite is fully green again.

### Added
- **Bendable connection lines**: select a line in edit mode and drag the small dots to add bend points. Double-click a
  point to remove it, *Reset shape* straightens the line again. The shape is saved per canvas.
- **Line colours**: pick a colour for a connection on this canvas in the connection panel (default: status colour).
- **Proxy connections** (new field *Kind* on service connections): *Proxy* means the target is reached through the
  source, for example a reverse proxy in front of an app. The impact analysis marks everything behind a failed proxy
  in yellow as *unreachable*, including proxy chains and the applications of those services.
- **Hops count in the impact analysis**: if a hop of a connection fails, the connection breaks.
- **Physical layer**: cables documented in NetBox are shown between devices on the canvas (interface names as label,
  several links between the same devices merged, paths through patch panels count as one link). Toggle it in the
  toolbar. *Add missing* also adds cabled devices such as switches. In the impact analysis, a device whose cables all
  lead to failed devices becomes unreachable, together with everything running on it. The panel of a device lists its
  cables (own interface → other device and port).
- **Search on the canvas**: a small search field in the toolbar finds objects by name, host, IP or port and jumps
  to them.
- **Application icons**: choose one of 24 icons (database, web, DNS, backup, media, …) for an application. It is shown
  on the canvas, in the sidebar and in the node panel.

### Changed
- Migration `0003` adds `Application.icon`, `ServiceConnection.kind` (default *uses*, so existing connections behave
  as before) and `Canvas.edge_styles`.
- `PUT …/canvases/<id>/layout/` accepts and returns `edge_styles`; the graph API returns `kind` and `hop_keys` for
  each connection and `cables` for the physical layer.
- The Django tests are now required in CI (no longer `continue-on-error`).
- README: new section *What this is not* (no monitoring, no discovery).

### Fixed
- Creating several hops in one bulk API request without an explicit order failed with a duplicate order error.
- `POST …/connections/<id>/reorder-hops/` required the *add* permission on connections; it now needs *view* on the
  connection and *change* on its hops, as documented.
- The 6 failing Django tests (hop bulk create, GraphQL, reorder, layout permission) pass.

### Project
- `SECURITY.md` with a private reporting channel, Dependabot for frontend dependencies, GitHub Actions and Python
  packaging.
- `dev/test_scenario.py`: a ready-made test lab (reverse proxy chain, hops, switch with cables, app icons).

## [0.3.0] – 2026-11-25

### Added
- **English user interface.** The editor follows the NetBox language setting: German when NetBox is set to German,
  English otherwise. New languages only need one dictionary file (`frontend/src/i18n.<lang>.ts`).
- **Install from PyPI**: `pip install netbox-service-canvas`. Releases are published automatically from GitHub
  (Trusted Publishing, no stored token).
- **VMs run on their device**: a VM pinned to a device (NetBox field *Device*) gets a "runs on" edge to it. The
  impact analysis now cascades from a hypervisor to its VMs, their services and applications. *Add missing* adds the
  VMs of a device and the device of a VM.

### Changed
- **Documentation**: installation guide rewritten (`collectstatic` in `Dockerfile-Plugins`, warning before NetBox
  upgrades, setup for netbox-docker without plugins, plain install, update, uninstall, troubleshooting). README
  restructured; API details, editor guide and impact analysis moved to the wiki.
- The wheel no longer contains the test suite.
- CI also runs the Django tests against NetBox v4.5.7 and the newest 4.5 release (non-blocking for now, see
  CONTRIBUTING.md).

## [0.2.0] – 2026-11-25

### Added
- **Applications** (e.g. Grafana, Paperless): status, version, URL and member services. Full NetBox UI, REST API,
  GraphQL, search, CSV import; *Applications* panel on service, device and VM pages; usable as connection endpoints
  and canvas nodes.
- **Dependency table**: *Connections* tab for applications; `application_id` filter on service connections.
- **Sticky notes** on the canvas (`CanvasNote`), saved with the layout.
- **Node panel** in the editor: details, connections, quick edit for services and applications, link to the NetBox
  form with return to the editor, remove from canvas.
- **Impact analysis**: highlights what fails with a node and what depends on it.
- **PDF export (DIN A4)** with header, date and legend, always in the light theme.
- *Remove* button above selected nodes; *Device* / *VM* buttons that open the NetBox form in a new tab; the sidebar
  reloads when you return.
- *New service* dialog can create a new application or add the service to an existing one.
- GitHub repository setup: CI, issue/PR templates, English README (German version in `docs/README.de.md`).

### Changed
- Redesigned *New service* / *New application* dialogs, object picker and sidebar.

### Fixed
- Change log and journal tabs failed with `TemplateDoesNotExist`.
- PNG/SVG/PDF export was zoomed out to a tiny diagram.

## [0.1.0] – 2026-11-24

### Added
- Initial release: `ServiceConnection`, `ConnectionHop`, canvases with groups and nodes, interactive editor (drag &
  drop, edge drawing, auto layout, autosave, PNG/SVG export), REST API, GraphQL and NetBox UI integration.

[Unreleased]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.12.1...HEAD
[0.12.1]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Jasper-Claus/netbox-service-canvas/releases/tag/v0.1.0
