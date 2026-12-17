Drawing lines between objects is easier, and a line stays at the points you draw it between. NetBox 4.5 to 4.7 stay
supported.

## Improved

- **Drop a line anywhere on an object**: you no longer have to hit its small dot. Near a dot, the line snaps to it.
- **Six dots per object**: lines can start and end at every attachment point (two at the top, two at the bottom, left
  and right), not only left and right. The dots are larger, and all objects show them while you draw.
- **Lines keep the points you pick**: draw from dot to dot and the line stays attached there. This works for
  connections, new cables and "runs on" lines. Dropped on the object itself, the end still follows the nearest side.

## Changed

- A line drawn from the left dot of an object now starts at that object. Before, it was created the other way round.

## Update

No migration, no new settings. With netbox-docker, rebuild the image (`docker compose build --no-cache`,
`docker compose up -d`).

```text
netbox-service-canvas==0.12.1
```

Full list: [CHANGELOG.md](https://github.com/Jasper-Claus/netbox-service-canvas/blob/main/CHANGELOG.md).
