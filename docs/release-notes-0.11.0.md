Networks you can tell apart, applications that matter more than others, a data check that asks for backups, and a
look back at what changed since a revision. NetBox 4.5 to 4.7 stay supported.

## New

- **Network colours**: give a prefix or VLAN a colour on the canvas (node panel). The node and all its "member of"
  lines take it, for example green for the home network and purple for Tailscale.
- **VPN badge**: networks tagged `overlay` show a *VPN* badge, a dashed frame and dashed lines.
- **Criticality of applications** (high, medium, low): the **SPOF ranking** weights affected applications by it and
  shows how many critical ones a failure hits; the **failure report** lists them first.
- **Data check: VPN without overlay tag**: finds Tailscale prefixes (`100.64.0.0/10`) and networks named like a VPN
  without the tag. One click sets it.
- **Data check: backups**: finds databases and storage without a connection to a backup (restic, Borg, Proxmox Backup
  Server, …). *No backup needed* tags them `no-backup` when they really need none.
- **Compare revisions** (*Analysis → Compare*): see what changed since a revision right on the canvas – new objects
  green, changed ones orange, removed ones as red dashed boxes – or compare two revisions.

## Update

Make a database backup first. There is one new migration (`0014`), `manage.py migrate` runs it and changes no data.
With netbox-docker, rebuild the image (`docker compose build --no-cache`, `docker compose up -d`).

```text
netbox-service-canvas==0.11.0
```

Full list: [CHANGELOG.md](https://github.com/Jasper-Claus/netbox-service-canvas/blob/main/CHANGELOG.md).
