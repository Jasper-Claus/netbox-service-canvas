Brings in [NetBox Canvas](https://github.com/sieteunoseis/netbox-canvas) 0.12.0 by
[sieteunoseis](https://github.com/sieteunoseis), thank you! On top, this release adds tools that make the plugin
quicker to use. NetBox 4.5 to 4.7 stay supported.

## New

- **Canvas assistant**: pick a site, cluster or tag and the canvas is built from NetBox. Hosts, VMs, services and
  applications are placed in columns, with one group per site.
- **Service templates**: about 60 common services (Traefik, PostgreSQL, Grafana, Home Assistant, …) in the
  *New service* dialog.
- **Smart connections**: the port comes from the target, and *Proxy* is suggested for reverse proxies and tunnels.
  Duplicate connections are pointed out.
- **Proxy assistant**: put several applications behind one proxy at once, and copy the hops to all of them.
- **Several failures at once** in the impact analysis.
- **Analysis panel**:
  - a failure report as Markdown or CSV, including the affected web addresses,
  - a ranking of single points of failure,
  - a data check with one-click fixes for typical modelling mistakes.
- From NetBox Canvas 0.12.0:
  - six attachment points per box,
  - editable lines to linked canvases,
  - a bundle URL that changes with every release, so browsers load the new editor without Ctrl+F5.

## Update

Make a database backup first. There are no new migrations. With netbox-docker, rebuild the image
(`docker compose build --no-cache`, `docker compose up -d`).

```text
netbox-service-canvas==0.8.0
```

Full list: [CHANGELOG.md](https://github.com/Jasper-Claus/netbox-service-canvas/blob/main/CHANGELOG.md).
