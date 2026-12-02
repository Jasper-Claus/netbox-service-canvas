The biggest release so far. It brings back everything that
[sieteunoseis](https://github.com/sieteunoseis) built in the fork
[NetBox Canvas](https://github.com/sieteunoseis/netbox-canvas) (up to its 0.10.0). Thank you for building and sharing
it! NetBox 4.5 to 4.7 stay supported, and the editor stays English and German.

## Highlights

- **Line shapes:** curved, straight or steps, line ends on a chosen side, animated lines and a message path.
- **Networks, VIPs and circuits:** prefixes and VLANs as nodes with "member of" lines from NetBox, IP addresses and
  circuits as connection endpoints, all part of the impact analysis.
- **Redundancy groups** and **canvas links** in the impact analysis.
- **Undo/redo**, resizable nodes, alignment guides, align and distribute, replace an object after an upgrade.
- **File menu:** export to PNG, SVG, PDF, draw.io, Excalidraw and YAML, and YAML import.
- **Revisions** with an optional footer (title block).
- **Preview, tiles, dashboard widget** and a public **share image link**.
- New settings `edge_line_style`, `top_level_menu` and `role_icons`; protocols SIP and MGCP.

## Update

Make a database backup first. The update runs the migrations `0004` to `0010`. With netbox-docker rebuild the image
(`docker compose build --no-cache`, `docker compose up -d`), then reload the editor with Ctrl+F5.

```text
netbox-service-canvas==0.6.0
```

Coming from `netbox-canvas`: the module and database tables are the same, so you can switch the package and keep
your data.

Full list: [CHANGELOG.md](https://github.com/Jasper-Claus/netbox-service-canvas/blob/main/CHANGELOG.md).
