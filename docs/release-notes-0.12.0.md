A legend for the colours on the canvas: which protocol has which line colour, how many lines there are, and one click
to recolour all of them.

## New

- **Colour legend** below the canvas: line colours per protocol with their count, for example *HTTP 22* in orange,
  and the coloured networks (VPNs dashed).
- **Show**: lists the lines of an entry in the connection list, so you can go through them one by one.
- **Recolour all at once**: pick another colour for an entry and every line of it changes (HTTP orange → blue).
  *Line colours* covers every protocol, also those still in the status colour.
- **New lines** take the colour every other line of their protocol on the canvas shares.
- The **PDF legend** lists the line colours; the connection list can filter by colour.

## Update

No migration, no new settings. With netbox-docker, rebuild the image (`docker compose build --no-cache`,
`docker compose up -d`).

```text
netbox-service-canvas==0.12.0
```

Full list: [CHANGELOG.md](https://github.com/Jasper-Claus/netbox-service-canvas/blob/main/CHANGELOG.md).
