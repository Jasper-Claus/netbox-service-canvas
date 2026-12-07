A tidier auto layout, connections and cables edited right on the canvas, and virtualization clusters in the impact
analysis ([#20](https://github.com/Jasper-Claus/netbox-service-canvas/issues/20), thanks
[congto](https://github.com/congto) for the idea). NetBox 4.5 to 4.7 stay supported.

## New

- **Clusters (VMware, Proxmox, …)** as nodes. Hosts and VMs are linked to their cluster straight from NetBox, and the
  canvas assistant adds the clusters of the VMs it places.
- **Impact analysis follows VM → host → cluster**: a VM pinned to a host fails with it. A VM that only has a cluster
  keeps running while one host of its cluster is left, shown as **degraded** (new colour), and fails once all hosts
  are down. No lines have to be drawn by hand.
- **Collapsible groups**: a cluster with hundreds of VMs collapses into one compact box that shows how many objects it
  hides and the worst impact among them.
- **Auto layout like a flowchart**: one column per type and one band per host, as columns or rows, right-angled lines,
  groups that never overlap, fewer crossings, *Only the selection*.
- **Edit lines like in draw.io**: drag single segments of a right-angled line, without stairs or tiny jogs.
- **Connection list** with filters and bulk changes, and **reconnect** by dragging a line end onto another object.
- **Cables on the canvas**: port names at both ends, swap a port, edit label/type/status/colour/length, draw a new
  cable, split paths at patch panels.

## Fixed

- After an auto layout, groups could overlap each other or other objects, and notes could end up under boxes.

## Update

Make a database backup first. There is one new migration (`0013`), `manage.py migrate` runs it and changes no data.
With netbox-docker, rebuild the image (`docker compose build --no-cache`, `docker compose up -d`).

```text
netbox-service-canvas==0.9.0
```

Full list: [CHANGELOG.md](https://github.com/Jasper-Claus/netbox-service-canvas/blob/main/CHANGELOG.md).
