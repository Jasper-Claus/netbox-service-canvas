# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions follow [SemVer](https://semver.org/).

## [Unreleased]

## [0.12.0] – 2026-12-03

### Added
- Six attachment points per box: two on the top and bottom edge (a quarter and three quarters of the width), one on
  the left and right edge. Lines without a chosen point use the nearest one. On a selected line, click a dot on either
  box to attach that end there, regardless of the line's direction; click it again to go back to the nearest point.
  The line panel offers the same six points. Older "top"/"bottom" values (middle of the edge) still work.
- The editor's script and stylesheet URLs carry a version/file-time query, so browsers load a new bundle after an
  upgrade instead of a cached one.
- Lines to a linked canvas (portal lines) can be selected and edited like connection lines: bend points, sides,
  shape and color (stored in the canvas line styles under the connection id; also used by the SVG/share image).
- The panel of a canvas link box lists the connections drawn to it; an object's panel also lists its connections to
  objects on linked canvases.

### Fixed
- Lines to a linked canvas (portal lines) now start and end on the facing sides of the two boxes, like connection
  lines. They used to always leave the right side and enter the left side, crossing through the boxes.
- Bend-point handles of a selected line sit above all other lines and boxes, so a crossing line or its label no
  longer takes the click.

## [0.11.1] – 2026-12-03

### Fixed
- Release of 0.11.0 failed: `__version__` was double-quoted, which the CI/release version check does not read. 0.11.0 was never published; 0.11.1 contains the same changes.

## [0.11.0] – 2026-12-02

### Added
- **DNS records** (with [netbox-vitalqip](https://github.com/sieteunoseis/netbox-vitalqip) 0.3.0 or later, which syncs them from VitalQIP): a "DNS records" sidebar tab places a record (e.g. a CNAME) as its own box. It is linked to the IP addresses (VIPs) it resolves to, and impact analysis marks it unreachable only once all of them are down (GSLB: one VIP per site). **Add missing** adds the IPs of a record and the records of an IP. Shown in exports, the share image and YAML (`dnsrecord:`, `@TYPE` when a name has several records). Without netbox-vitalqip the type is not offered; record boxes already on a canvas show as "not available".
- **Endpoints** (with [netbox-endpoints](https://github.com/sieteunoseis/netbox-endpoints)): an "Endpoints" sidebar tab places badges, phones or PCs as boxes, and they can be the source or target of a connection. A wired endpoint gets a "runs on" line to the switch it is plugged into and fails with it in impact analysis. **Add missing** adds the switch of an endpoint and the wired endpoints of a switch. YAML kind `endpoint:` (name, or MAC address for unnamed ones). Without netbox-endpoints the type is not offered and new connections to endpoints are refused. Migration 0012 (state only).

## [0.10.0] – 2026-12-02

### Added
- **Revisions.** **Save revision** (editor toolbar, or the new Revisions panel on the canvas page) stores the canvas as its next numbered revision, with your name, the date and an optional note. The panel lists all revisions, with **Download** (YAML), **Restore** (puts that layout back, like a YAML import) and **Delete**. REST API `canvas-revisions/` (POST `{"canvas": id, "note": "..."}`, plus `export/` and `restore/` actions) and GraphQL. Permissions: `add_canvasrevision` plus `change` on the canvas.
- **Footer (title block)** below the drawing: title, site, site address, and number, date and author of the latest revision. Turn it on per canvas with **Footer** in the editor toolbar or **Show footer** in the canvas form (also bulk edit, CSV import, REST API, YAML). Shown in the editor, the preview, PNG/SVG/PDF exports, tiles, the share image and the dashboard widget. Empty fields are left out.
- **Export to draw.io** (diagrams.net; File menu): a `.drawio` file with the boxes (linked to their NetBox objects), groups, notes and connection lines with their bends, arrows, colours and labels.
- Migration 0010: `Canvas.show_footer` (with a database default, so older plugin versions on a shared database can still create canvases) and the `CanvasRevision` model.

### Changed
- Editor toolbar: PNG, SVG, PDF, Excalidraw, YAML export, Import and the footer toggle moved into one **File** menu, so the toolbar fits on one row again.

### Removed
- German translation of the editor and the German docs (`docs/README.de.md`, `docs/install-netbox-docker.md`). The editor is English only. `dev/` is now in English and targets NetBox 4.7.6 (netbox-docker 5.1.2).

### Fixed
- Exports and the server-drawn picture now include line bend points that lie outside the boxes, so those lines are no longer cut off.

## [0.9.0] – 2026-12-02

### Added
- **Dashboard widget** "Canvas": pick a canvas and the NetBox home page shows its live picture (follows light/dark, animated lines and message path play); click opens the editor. Respects view permission.

## [0.8.0] – 2026-12-02

### Added
- **Undo / redo** in the editor: toolbar buttons and Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y). Covers moves, resizes, removed boxes, groups, notes and line styles (up to 100 steps); a removed box comes back on the next save.
- Animated lines: per-connection "Animate line" switch in the line panel. Dashes move from source to target; two-way lines pulse; disabled connections stay still; honours reduced-motion. Stored in the canvas line styles (no migration), kept in YAML export/import (`line: {animate: true}`) and animated in the tile picture and share image.
- **Message path**: number lines 1, 2, … ("Step in the message path" in the line panel) and a dot travels them in order, looping; lines with the same number run together. Play/pause button on the canvas; also plays in the tile picture and share image. Labels show the step number.
- Line ends: choose the side a line starts and ends at ("Starts at" / "Ends at"), stored per connection on the canvas and in YAML (`from`, `to`, `step`).

### Changed
- Lines attach to the side of each box that faces the other box (or the nearest bend point) instead of always right → left, in the editor, the Excalidraw export and the server picture. Several lines between the same two boxes are drawn side by side with their labels spread out. Connect dots show only on hover or selection.
- Connection lines (and lines to linked canvases) are drawn in front of the boxes, so arrowheads are never hidden behind a node.

## [0.7.0] – 2026-12-01

### Added
- **Canvas tiles**: the canvas list shows tiles (picture of the canvas, name, description, site, node count, last update,
  *Open editor* / *Details*), with a *Table* toggle for NetBox's regular table (bulk edit, export). The pictures come
  from `canvases/<id>/thumbnail.svg` (same drawing as the share image, behind login, view permission) and follow
  the NetBox light/dark theme (`?theme=dark`).
- **Share image link**: the canvas page has a *Share image* panel that creates a public link to an SVG of the canvas
  (`/plugins/service-canvas/share/<token>.svg`, no login) to embed in wiki or Jira pages; it is drawn from the saved
  layout on every request, so it is always current. Only the SHA-256 of the token is stored (migration `0009`), the
  link is shown once in the panel with a *Copy* button; *Regenerate* replaces it, *Revoke* switches it off. Needs
  change permission on the canvas. `?width=900` sets the displayed size; links to other canvases are drawn with
  their connections ("↗ far object · protocol").
  The image is drawn in the editor's light style (status edge, icons, type tags, details, line labels), with a
  placeholder image for revoked links.
- **Redundancy groups** for connections: connections from the same source with the same group (e.g. a gateway's
  primary and backup MGCP call agents) are alternatives, so impact analysis marks the source only when all of them are
  broken; proxies to the same target with one group keep it reachable while one works. Disabled alternatives count as
  unavailable. Field in the connection panel (with suggestions), forms, bulk edit/import, API and YAML export.
  Migration `0008` adds the column.
- **Canvas links in impact analysis**: connections through a link to another canvas count, with the far object
  behind the link node. Analysing a link node means "what if everything on that canvas that connects here fails";
  a link node is marked when something on the far side is affected.
- **Device and VM icons**: device nodes show an icon for their role (router, switch, firewall, load balancer, voice
  gateway, access point, wireless controller, hypervisor, …; UC application roles such as "UCCE Router" stay servers)
  and the manufacturer in their subtitle; VMs show their platform (Windows, Ubuntu, Red Hat, Linux, …). New plugin
  setting `role_icons` ({role slug: "mdi-…"}) sets the icon for any role. NetBox's icon set has no vendor logos.
- More application icons: router, switch, firewall, load balancer, access point, voice/VoIP, phone, server, cloud
  service, Windows, Linux, Kubernetes, Microsoft Teams, AWS, Azure.

### Changed
- PNG and SVG exports always use the light theme (like the PDF); in dark mode they came out with mismatched colours.

### Fixed
- Nodes that were never resized grew with long text in the editor (every node counted as resized, because the
  measured size was taken for a stored one), so the editor, exports and the share image disagreed. Nodes are 220 px
  again unless resized, and a resize is saved.

## [0.6.0] – 2026-12-01

First release of **NetBox Canvas** (`netbox-canvas` on PyPI), a fork of
[NetBox Service Canvas](https://github.com/Jasper-Claus/netbox-service-canvas) 0.5.1 by Jasper Claus. The Python
module (`netbox_service_canvas`), the URLs and the database tables are unchanged, so an existing installation can
switch packages and run `migrate`.

### Added
- **Canvas preview** on the canvas detail page: the drawing is shown read-only (zoom with the buttons, pan by
  dragging; the mouse wheel keeps scrolling the page) with an *Open editor* button, so a canvas can be looked at
  without opening the editor.
- **Preview clicks**: on the canvas detail page, clicking an object shows a card with *View in NetBox* and *Show in
  editor* (opens the editor focused on it), or *Open canvas* / *Canvas details* for a link to another canvas;
  double-click opens the object (or the linked canvas) directly. Long names and descriptions wrap (up to three lines) inside the card.
- **YAML export and import**: *YAML* in the toolbar downloads the canvas as text (groups, nodes, notes, its
  connections with hops and line routing), objects named instead of numbered (`vm: ucce15pg1a`,
  `service: grafana@nas`, "name@qualifier" where a name is not unique), positions absolute. *Import* replaces the
  canvas layout with an edited file and creates or updates its connections (others are kept); *Check* runs it as a dry
  run first and shows what would change. Import into a new empty canvas to copy one. API:
  `GET canvases/<id>/export/`, `POST canvases/<id>/import/` (`yaml`, `dry_run`).
- **Canvas links**: place another canvas on a canvas (sidebar tab *Canvases*); double-click it to open that canvas.
  Connections from objects here to objects that are only on the linked canvas are drawn to the link node, dashed and
  labelled "↗ far object · protocol port", so e.g. Side A → Side B traffic shows on both sides without duplicating
  objects. Migration `0007` only widens the allowed node types.
- **Replace an object** (node panel → *Replace…*), e.g. after a server or VM upgrade: the node keeps its position,
  group and size and points at the new object. *Everywhere* (default) does this on every canvas you may change and
  moves the old object's connections and hops to the new one, so the lines and their routing stay; otherwise only the
  current canvas changes. API: `POST canvases/<id>/replace-object/` with `old`, `new` and `everywhere`.
- **Lining nodes up**: *alignment guides* snap a dragged node to the edges and centres of the other nodes and show a
  guide line (toggle in the toolbar, next to *Snap to grid*), and with two or more nodes selected the toolbar offers
  *align* left/centre/right/top/middle/bottom and, from three, *space evenly* across or down.
- **Resizable nodes**: in edit mode, drag the corners of a selected object to make it wider or taller (for long names
  or to line boxes up); the size is saved with the layout. *Reset size* in the node's toolbar goes back to the default.
- Connection protocols **SIP** and **MGCP** (the editor suggests them for ports 5060/5061 and 2427/2727). The protocol
  list is extensible with NetBox's `FIELD_CHOICES` (`netbox_service_canvas.ServiceConnection.protocol+`), and the
  editor now takes the list from the server, so added protocols appear there too.
- Plugin setting `top_level_menu` (default `True`): `False` lists the canvas, application and connection items under
  NetBox's shared *Plugins* menu instead of an own sidebar menu.

### Changed
- Package renamed to `netbox-canvas`; repository `sieteunoseis/netbox-canvas`.
- Supports NetBox 4.7 only (`min_version` 4.7.6). Migration `0006` records NetBox 4.7's `related_name='+'` on the
  inherited owner fields (state only, no database change).

### Added
- **Line shapes** ([#14](https://github.com/Jasper-Claus/netbox-service-canvas/issues/14)): connection lines can be
  drawn curved (as before), straight or as steps with right angles. The default comes from the new plugin setting
  `edge_line_style` (`curved`, `straight` or `step`; default `curved`); a single line can choose its own shape in the
  connection panel next to the colour. The shape is stored with the line's bend points and colour in
  `Canvas.edge_styles` (`"line": "step"`), so no migration is needed. Bend points work with every shape.
- **IP addresses and circuits** as canvas nodes, connection endpoints and (circuits) hops. The sidebar gets *VIPs* (IP
  addresses with the VIP role) and *Circuits* tabs. An IP address "runs on" the device/VM it is configured on and is
  linked to the most specific prefix on the canvas, so a VIP fails with its load balancer and a Proxy connection from
  it makes its backends unreachable. "Show on canvas" appears on the pages of every object type a canvas can hold.
  Migration `0005` only widens the allowed object types of nodes, connection endpoints and hops.
- **Networks on the canvas** ([#14](https://github.com/Jasper-Claus/netbox-service-canvas/issues/14)): prefixes and VLANs can be placed like other objects. "Member of" lines to them are
  derived from NetBox: devices/VMs with an IP address in the prefix (most specific prefix on the canvas only, VRF-aware
  like NetBox), devices/VMs with an interface in the VLAN (untagged or tagged), and a prefix's VLAN. They are shown
  with the "runs on" lines, take part in the impact analysis (members whose networks all failed become unreachable, a
  prefix fails with its VLAN) and **Add missing** suggests the members of a network. Networks cannot be connection
  endpoints. Migration `0004` only widens the allowed object types of canvas nodes.
- **Excalidraw export**: the toolbar's *Excalidraw* button downloads the canvas as a `.excalidraw` scene to open at
  excalidraw.com (or any Excalidraw whiteboard): objects become boxes with name, type, IP and status colour, groups
  dashed frames, notes sticky boxes, and connections arrows bound to the boxes, with their label, bend points and
  colour. Each object links back to its NetBox page. It is a copy; changes on the whiteboard do not go back to NetBox.

### Fixed
- PNG, SVG and PDF exports lost the lines coloured by CSS (runs on, part of, cables) and drew line labels as black
  boxes. The computed stroke/fill of every SVG shape is now copied inline for the export, and `html-to-image` is
  pinned to 1.11.11 (later versions drop React Flow edges, see React Flow's "download image" example).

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

[Unreleased]: https://github.com/sieteunoseis/netbox-canvas/compare/v0.12.0...HEAD
[0.12.0]: https://github.com/sieteunoseis/netbox-canvas/compare/v0.11.1...v0.12.0
[0.11.1]: https://github.com/sieteunoseis/netbox-canvas/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/sieteunoseis/netbox-canvas/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/sieteunoseis/netbox-canvas/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/sieteunoseis/netbox-canvas/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/sieteunoseis/netbox-canvas/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/sieteunoseis/netbox-canvas/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/sieteunoseis/netbox-canvas/releases/tag/v0.6.0
[0.5.1]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Jasper-Claus/netbox-service-canvas/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Jasper-Claus/netbox-service-canvas/releases/tag/v0.1.0
