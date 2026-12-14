Overlay networks (VPN) in the impact analysis: Tailscale, WireGuard or ZeroTier no longer count as a second path
when the network they run over fails. NetBox 4.5 to 4.7 stay supported.

## New

- **Overlay networks**: give a prefix or VLAN the NetBox tag `overlay` (more slugs via the plugin setting
  `overlay_tags`) to mark it as a VPN that runs over the other networks of its members.
  - If the home network fails, a server in both the home network and the tailnet is **unreachable**. Before, the
    tailnet kept it reachable.
  - If the overlay itself fails, that server stays reachable through the home network. Members that are *only* in the
    overlay (a laptop on the road) are unreachable, and connections with the overlay as a hop break.
- The node panel shows overlay networks.

## Update

No new migration. With netbox-docker, rebuild the image (`docker compose build --no-cache`, `docker compose up -d`).

```text
netbox-service-canvas==0.10.0
```

Full list: [CHANGELOG.md](https://github.com/Jasper-Claus/netbox-service-canvas/blob/main/CHANGELOG.md).
