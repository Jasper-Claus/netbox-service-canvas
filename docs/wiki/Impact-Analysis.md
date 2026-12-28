# Impact Analysis

*What breaks if this host goes down?*

![Impact analysis](https://raw.githubusercontent.com/Jasper-Claus/netbox-service-canvas/main/docs/images/impact.png)

## How to start it

1. Click a node: a device, VM, service or application.
2. In the panel on the right, click **Impact analysis**.
3. Everything that is not affected fades out. The toolbar shows *Impact: failure of …*. Click × there to end the
   analysis.

**Several failures at once.** While an analysis runs, click another node and choose **Add to failure**. All chosen
objects fail together, for example both nodes of a cluster, or a switch and the firewall behind it.

## Analysis panel

The toolbar button **Analysis** (or a click on the names in the impact chip) opens a panel with four tabs:

- **Failure**: the failed objects, the number of objects per colour, and lists of everything affected. Applications
  with a URL appear under *Affected web addresses*, which is handy for a status page or a maintenance note.
  **Markdown** copies the report, **.md** and **CSV** download it. Critical applications come first in each colour
  and carry their criticality.
- **SPOF**: single points of failure. Every object on the canvas fails on its own; the ranking shows which failure
  affects the most other objects (red, orange and yellow parts of the bar). Click a name to see that failure.
  Applications count by their **criticality** (field of the application: high counts 5, medium 2, low or none 1), so
  a failure that takes down a critical application ranks higher; the number of critical applications it hits is shown
  next to the bar.
- **Data check**: hints on modelling mistakes that make the analysis wrong, most with a one-click fix:

  | Hint | Fix |
  |---|---|
  | A connection between a service and the host it runs on | Delete it, "runs on" exists already |
  | The same connection twice | Delete the duplicate |
  | Two one-way connections in opposite directions | Merge into one bidirectional connection |
  | A connection from a reverse proxy marked *Uses* | Set the kind to *Proxy* |
  | A connection to a host although one of its services listens on that port | Connect to the service |
  | A connection without port, the target service has exactly one | Use that port |
  | A proxy connection to a whole device or VM | (hint only) create the service and connect to it |
  | A Kubernetes cluster without nodes on the canvas, a namespace without a cluster | (hint only) |
  | An application without services or cluster, a service without application and connections | (hint only) |
  | A prefix in `100.64.0.0/10` (Tailscale) or a network named like a VPN without the `overlay` tag | Mark as VPN (sets the tag) |
  | A database or storage without a connection to a backup | *No backup needed* (sets the tag `no-backup`) |

  **Ignore** hides a hint in this browser.

  *Backups*: a service counts as data when its name is a database or storage (PostgreSQL, MariaDB, MySQL, MongoDB,
  InfluxDB, MinIO, NFS, SMB, …), an application when it has the database or storage icon. A backup is a service,
  application or host named like backup software (restic, Borg, Kopia, Duplicati, Proxmox Backup Server, Veeam,
  rclone, …) or an application with the backup icon. A connection in either direction between the data (or its host
  or application) and the backup (or its host or application) is enough. The tag `no-backup` on the service, its
  host or its application silences the hint (plugin setting `no_backup_tags`).
- **Compare**: pick a saved revision and compare it with the canvas as it is now: new objects get a green frame,
  changed ones (moved, resized, other group or colour) an orange one, removed ones appear as red dashed boxes at their
  old place, and new or changed connections glow. Choose a later revision under *To* to compare two revisions; the
  differences are then listed only. Click a name in the list to jump to the object.

## What the colours mean

| Colour | Meaning |
|---|---|
| Red | **Fails with it.** The object itself and everything that cannot run without it. |
| Orange | **Affected.** Objects that still run, but depend on something that failed. |
| Yellow, dashed | **Unreachable.** Objects that still run, but sit behind a failed proxy (see below). |
| Light yellow | **Degraded.** Still running with less redundancy: a cluster that lost some of its hosts, its VMs without a fixed host, and what runs on them. Not counted as affected. |
| Grey | Not affected. |

## How it is computed

The analysis only uses relations that are documented in NetBox and drawn on the canvas.

**Red** follows the "runs on" and "belongs to" lines:

- a failed device takes down the VMs whose *Device* field points to it,
- a failed device or VM takes down the services running on it,
- a failed service takes down every application it belongs to.

**Orange** follows the connections, against their direction: if A sends data to B and B has failed, A is affected.
This continues step by step: if A → B → C and C fails, both B and A are marked. Bidirectional connections count in
both directions. Disabled connections are ignored; planned ones count.

**Hops** count too: if a connection runs through a hop (for example a router, a firewall or a tunnel) and the hop
fails, the connection breaks. For a normal connection the source is marked as affected; for a proxy connection the
target is marked as unreachable.

**Yellow** follows connections of kind **Proxy** in their direction. Set the kind when drawing a line or later in the
connection panel:

- *Uses* (default): the source needs the target. Paperless → Postgres.
- *Proxy*: the target is reached through the source. Traefik → Paperless.

If the proxy fails, every target behind it is marked as unreachable, and so are the applications of those services.
Proxy chains are followed: Traefik → Authelia → Grafana marks both Authelia and Grafana if Traefik fails. Users of an
unreachable service are not marked, because the service itself still runs.

**Cables** (physical layer, see [[Editor Guide]]) are followed too. A device whose cables on the canvas all lead to
failed or unreachable devices is marked as unreachable, and so is everything running on it. Example: the switch fails,
the server that is only cabled to that switch is unreachable, and so are its VMs, services and applications. A server
with a second cable to another switch stays reachable. A failing server never makes its switch unreachable as long as
the switch has other cables.

**Networks** (prefixes and VLANs on the canvas) work the same way. A device or VM whose networks on the canvas have all
failed is marked as unreachable, and so is everything running on it. A prefix fails together with its VLAN. A failing
member never affects the network. Connections that have the network as a hop break as described above.

**Overlay networks (VPN).** Tailscale, WireGuard, ZeroTier and similar VPNs run *over* another network: if a server's
home network fails, its tailnet address is gone too. Give the VPN's prefix (e.g. `100.64.0.0/10`) or VLAN the NetBox
tag `overlay` (slug; more slugs via the plugin setting `overlay_tags`). An overlay then does not count as a second path:

- A server in the home network and the tailnet is unreachable once the home network fails.
- The network node shows a *VPN* badge and a dashed frame, its "member of" lines are dashed. The data check finds
  prefixes in `100.64.0.0/10` without the tag and sets it with one click.
- If the overlay itself fails, that server stays reachable through the home network; members that are *only* in the
  overlay (a laptop on the road) are unreachable, and connections with the overlay as a hop break.

**Redundancy groups.** Give connections from the same source the same *Redundancy group* (connection panel), for
example a voice gateway's lines to its primary and backup call agents. The source is then only affected when every
connection of the group is broken; a disabled connection counts as broken. For *Proxy* connections the group works
per target: a server behind two VIPs of one group stays reachable while one VIP works.

**Clusters (VM → host → cluster).** A VM whose **Device** field points to a host fails with that host. A VM that only
has a **Cluster** runs on whichever host of the cluster is left: the hosts of its cluster on the canvas are its
redundancy group. While some of them are left, the VM (and the cluster, if it is on the canvas) is *degraded*, together
with the services and applications on it; once all of them have failed, it fails too (unreachable when the remaining
hosts are only unreachable). Hosts count as cluster hosts through their own **Cluster** field, or because a VM of the
cluster is pinned to them. Analysing the cluster itself takes all its VMs down, but not its hosts. The cluster does not
have to be on the canvas for this. Applications with a **Cluster** count like VMs without a host.

**Kubernetes.** Workers are the redundancy group of the namespaces and applications, the control plane is judged by its
majority. See [[Kubernetes]].

**Linked canvases.** Connections drawn to a link node (a connection whose far end is only on the linked canvas) take
part too. Run the analysis on a link node to see what breaks here if everything on that canvas that connects here
fails; a link node turns orange when something on the far side is affected by a failure here.

## Limits

- Only objects and lines on the **current canvas** are analysed. Click **Add missing** first for a complete picture.
- A VM that only belongs to a cluster is never shown as failed while one host of its cluster on the canvas is left;
  NetBox does not know which host it runs on right now, nor whether the remaining hosts have enough capacity.
- Redundancy is only modelled where you set a redundancy group; without one, every connection counts on its own.
- Cables count only between devices on the canvas, and only complete paths from interface to interface. Power is
  not considered.
- Nothing here is measured. The analysis answers "what if?" from what is documented in NetBox; it does not watch
  your network. Use a monitoring tool for live state.
