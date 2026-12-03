Brings in the latest work from [sieteunoseis](https://github.com/sieteunoseis)'s fork
[NetBox Canvas](https://github.com/sieteunoseis/netbox-canvas) (0.11.1). Thank you! NetBox 4.5 to 4.7 stay
supported, and the editor stays English and German.

## New

- **DNS records** as canvas nodes, linked to the IP addresses they resolve to. Needs
  [netbox-vitalqip](https://github.com/sieteunoseis/netbox-vitalqip) 0.3.0 or later.
- **Endpoints** (badges, phones, PCs) as nodes and connection endpoints, running on the switch they are plugged
  into. Needs [netbox-endpoints](https://github.com/sieteunoseis/netbox-endpoints).
- Without those plugins nothing changes in the editor.

## Update

Make a database backup first. The update runs the migrations `0011` and `0012` (no database change). With
netbox-docker rebuild the image (`docker compose build --no-cache`, `docker compose up -d`), then reload the editor
with Ctrl+F5.

```text
netbox-service-canvas==0.7.0
```

Full list: [CHANGELOG.md](https://github.com/Jasper-Claus/netbox-service-canvas/blob/main/CHANGELOG.md).
