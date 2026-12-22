# Editor Guide

Open a canvas and click its **Editor** tab. The editor has three areas: the **sidebar** on the left, the **toolbar**
at the top and the **canvas** in the middle. Clicking a node or a connection opens a **panel** on the right.

![The editor](https://raw.githubusercontent.com/Jasper-Claus/netbox-service-canvas/main/docs/images/editor.png)

## Sidebar

- Tabs for **Devices**, **VMs**, **Services**, **Apps**, **Prefixes**, **VLANs**, **VIPs** (IP addresses with the VIP
  role) and **Circuits**, each with a search field.
- Drag an entry onto the canvas, or click **+** next to it. Objects already on the canvas are marked.
- **Create new** at the bottom:
  - **Device** and **VM** open the NetBox form in a new tab, because NetBox needs site, role and type. When you come
    back, the list reloads; search for the new object and drag it in.
  - **Service** creates a NetBox service on a host, optionally with an application (see
    [[Service vs Application]]). *Templates* at the top fill name, protocol, ports and an application icon for about
    60 common services.
  - **Application** creates an application from existing services.
  - **Note** adds a sticky note.

## Toolbar

| Button | What it does |
|---|---|
| Sidebar icon | Show or hide the sidebar |
| **Edit** / **View only** | Switch between edit mode and view mode (see below) |
| **Group** | Add a group frame. Selected nodes go into it. |
| **Auto layout** | Arrange everything from left to right. Groups stay together. |
| **Assistant** | Canvas assistant: pick a site, cluster or tag; hosts, VMs, services and applications are placed in columns (host → VM → service → application) with one group per site. Only objects not on the canvas yet are added. An empty canvas offers the same as **Build from NetBox…**. |
| **Add missing** | Add related objects that are not on the canvas yet: services of hosts, hosts of services, VMs of devices, connection peers, devices cabled to devices on the canvas (switches, routers), members of prefixes and VLANs on the canvas |
| Grid / map / link / cable icons | Snap to grid, minimap, show or hide the "runs on" and "member of" lines, show or hide the cables and WLAN links (physical layer) |
| Fit / reload icons | Show the whole canvas, reload from NetBox |
| **PNG**, **SVG**, **PDF (A4)** | Export, see [[Export]] |
| **Analysis** | Failure report, single points of failure, data check and revision compare, see [[Impact Analysis]] |
| Search field | Find an object on this canvas by name, host, IP or port. Enter or a click jumps to it and opens its panel; arrow keys move through the hits, Esc clears. |
| **Autosave** | Save layout changes automatically. When it is off, a **Save** button appears. |

## Edit mode and view mode

The button at the top left switches between **Edit** and **View only**. View mode hides all editing controls:
the connection dots, the **Remove** buttons and the create buttons. Your browser remembers the choice for each canvas.

Users without change permission on the canvas always see a grey **View only** badge and cannot switch.

## Nodes

A node is a NetBox object on the canvas: a device, VM, service or application. It shows icon, name and primary IP
or protocol and ports (applications: version and URL). The colour shows the status of the host; services take the
status of their host, because NetBox services have no status of their own.

**Prefixes and VLANs** are networks. They have no connection dots: their lines ("member of") come from NetBox.
A device or VM is linked to a prefix when one of its interfaces has an IP address in it (only the most specific prefix
on the canvas, and in the same VRF; a global container prefix matches every VRF), and to a VLAN when one of its
interfaces carries it, untagged or tagged. A prefix assigned to a VLAN is linked to that VLAN. Put the networks on one
side and the hosts on the other to get a bus-like picture. To model traffic *through* a network, add it as a hop of the
connection instead.

**Network colours:** select a prefix or VLAN and pick a colour under *Network colour on this canvas*. The node and
all its "member of" lines take it, for example green for the home network and purple for Tailscale. The colour is
saved with the layout of this canvas. Networks tagged `overlay` (VPN) show a *VPN* badge and dashed lines.

**Colour legend:** the bar below the canvas shows the line colours in use, per protocol, with the number of lines
(for example *HTTP 22* in orange), and the coloured networks.

- Click a line entry to open its box: **Show** opens the connection list filtered to these lines, so you can go
  through them one by one; a colour swatch recolours **all** of them at once (HTTP orange → blue); *Status colour*
  takes the colour away again.
- **Line colours** opens the same box for every protocol, also those still in the status colour, so you can give
  a protocol its first colour.
- Click a network entry to jump to the network on the canvas.
- A new connection gets the colour that every other line of its protocol on this canvas has.

The colours are the normal per-line colours of the canvas: they are saved with the layout, show in PNG, SVG,
draw.io, Excalidraw and the YAML export, and the PDF legend lists them.

**IP addresses and circuits** are connection endpoints like hosts and services. An IP address runs on the device or
VM whose interface it is configured on (a "runs on" line when both are on the canvas, and it fails with it in the
impact analysis), and is linked to the most specific prefix on the canvas. For a load balancer, draw a **Proxy**
connection from the VIP to each backend: if the VIP or its load balancer fails, the backends become unreachable.
Circuits have no automatic lines; draw connections to them, or add them as a hop of a connection.

**Linking canvases:** drag another canvas from the sidebar's **Canvases** tab onto this one. It becomes a link node;
double-click it to open that canvas. A connection from an object on this canvas to an object that is only on the
linked canvas is drawn to the link node, dashed, labelled with the far object's name and the protocol.

**Replacing an object** (for example after an upgrade, when the new VM is a new NetBox object): select the node and
click **Replace…** in the node panel, pick the new device, VM or other object. The node keeps its position, group and
size. With **Everywhere** (default) the object is swapped on every canvas you can change, and its connections and hops
move to the new object, so the lines stay. Services that ran on the old host are separate NetBox objects and are not
moved.

**Lining up:** while you drag a node it snaps to the edges and centres of the other nodes and an orange guide line
shows where (turn it off with the ruler icon next to the grid icon). Select several nodes (Ctrl/Shift-click or drag a
box) to get the **align** buttons in the toolbar: left, centre, right, top, middle, bottom, and with three or more
**space evenly** left to right or top to bottom. Grouped nodes stay in their group.

In edit mode, drag the corners of a selected node to **resize** it; the size is saved with the layout. **Reset size**
above the node goes back to the default size.

Click a node to open the **node panel**:

- details and the node's connections on this canvas; for devices also their **cables** (own interface → other
  device and port; click to jump to the other device, the icon opens the cable in NetBox),
- **Quick edit** for services and applications (applications: also the **icon**; services with several protocols,
  possible from NetBox 4.7, can only be renamed here, their ports are edited in NetBox),
- **Open in NetBox** and **Edit all fields** (the NetBox form; afterwards you return to the editor),
- **Impact analysis** (see [[Impact Analysis]]),
- **Remove from this canvas**.

## Connections

Lines between nodes come in three kinds:

| Line | Meaning | Stored as |
|---|---|---|
| Solid green | Active connection | Service connection |
| Dashed cyan | Planned connection | Service connection |
| Dotted grey | Disabled connection | Service connection |
| Grey dashed, thin | Runs on: service on its host, VM on its device | The service's host / the VM's *Device* field |
| Dotted purple | Service belongs to application | The application's services |
| Thick grey, interface names as label | Cable between two devices (physical layer, dashed if not connected yet) | The cables in NetBox |
| Dotted blue, interface names as label | WLAN between two devices (wider dots if not connected yet) | The wireless links in NetBox |

Arrows show the direction; the label shows protocol, port and data. Proxy connections are drawn a bit thicker.

**Drawing a line:** hover a node to see its six dots, then drag from one of them onto another node. Drop the line on
a dot (it snaps when you are close) and it stays attached there; drop it anywhere else on the node and that end
follows the side facing the other object. To change an end later, click the line and then one of the dots; click the
same dot again to let the end follow the other object. A dialog asks what you mean:

- **Cable** and **WLAN** (only between two devices) create a NetBox cable or wireless link between an interface at each
  end. NetBox takes cables only on wired interfaces and WLAN only on interfaces of a wireless type (IEEE 802.11 …), so
  each option lists the interfaces that fit.
- **Data flow** creates a service connection. The port is taken from the target service (for an application: from
  its services; several ports are offered as buttons). If the source looks like a reverse proxy or tunnel
  (Traefik, nginx, Caddy, HAProxy, Pangolin, …), the kind *Proxy* is preselected. A warning appears if the two
  objects are already connected.
- **Runs on** (only between a service and a device or VM) moves the service to that host. The dialog warns if the
  service currently runs elsewhere.

**Proxy assistant:** select a reverse proxy service (or one that already has proxy connections) and click
**Proxy assistant…** in its panel. Tick the applications or services that sit behind it; each gets a *Proxy*
connection with its own port. Under *Copy hops from*, pick an existing proxy connection to give all new connections
the same hops, for example the tunnel and the VM of a Pangolin setup.

**Click a connection** to edit protocol, port, data, status and direction, to delete it in NetBox, or to add
**hops**: intermediate stations such as a reverse proxy, VLAN, VRF, tunnel, prefix, IP address or interface. Drag
hops to change their order. In the same panel you set the **kind** for the impact analysis (*Uses* or *Proxy*, see
[[Impact Analysis]]).

**Bending and colouring a line** (edit mode): click the line. Small dots appear in the middle of each segment; drag
one to add a bend point. Drag a point to move it, double-click it to remove it. Pick a colour under *Line on this
canvas*; *Auto* uses the status colour again, *Reset shape* removes all bend points. Next to the colours, pick the
line shape: *Default* (the `edge_line_style` setting, curved unless configured), curved, straight or step (right
angles). Bend points work with every shape. Shape and colour belong to this canvas only. *Auto layout* removes the
bend points but keeps colours and line shapes.

## Groups

A group is a coloured frame with a name, for example a rack, a cluster or a VLAN. Double-click the name to rename it,
drag the corners to resize it. Drag a node into the frame to add it. If nodes are selected when you click **Group**,
the frame is drawn around them. Groups exist only on this canvas.

## Notes

Sticky notes for maintenance windows, to-dos or explanations. Double-click to write, change colour and size as you
like. Notes are saved with the layout and exist only on this canvas.

## Saving

Positions, groups and notes are saved automatically when **Autosave** is on. Only what changed is written, so moving
nodes does not flood the NetBox change log. Positions are rounded to the grid (10 px unless configured otherwise).

Everything else, such as services, applications and connections, is written to NetBox right away when you confirm a
dialog.

## Remove vs. delete

| Action | Effect |
|---|---|
| **Remove** (button above a selected node), the **Del** key, or **Remove from this canvas** in the panel | Removes the node from **this canvas only**. The object stays in NetBox. |
| **Edit all fields** → **Delete** in NetBox | Deletes the object in NetBox. It disappears from every canvas, and its connections are deleted too. |
