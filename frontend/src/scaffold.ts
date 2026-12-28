import { NODE_HEIGHT, NODE_WIDTH, snap } from './graph';
import type { ObjectDescriptor } from './types';

export interface ScaffoldBand {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Starts as a compact box (many namespaces). */
  collapsed?: boolean;
}

export interface Scaffold {
  bands: ScaffoldBand[];
  /** Absolute positions of the objects. */
  positions: Record<string, { x: number; y: number }>;
}

/** More workloads (namespaces, …) of one cluster than this start in a collapsed group. */
export const COLLAPSE_FROM = 13;
const COLS = 4; // host, VM, service, application
const COL_GAP = 120; // room for lines between the columns
const ROW_GAP = 30;
const BAND_PAD = 40;
const BAND_HEAD = 50;
const BAND_GAP = 80;

/**
 * Grid layout for the canvas assistant: one band per site (or cluster), columns host → VM → service → application,
 * services next to the host they run on, applications next to their first service. Keys in `skip` (already on the
 * canvas) are left out. Kubernetes nodes and workloads kept as custom objects get a band per type and cluster; large ones
 * start collapsed. Everything is placed below/right of `origin`.
 */
export function scaffoldLayout(
  objects: Record<string, ObjectDescriptor>,
  bandOf: Record<string, string>,
  origin: { x: number; y: number },
  grid: number,
  skip: Set<string> = new Set(),
  noBandName = 'Other',
): Scaffold {
  const all = Object.values(objects).filter((o) => !skip.has(o.key));
  const byName = (a: ObjectDescriptor, b: ObjectDescriptor) => a.name.localeCompare(b.name);
  const devices = all.filter((o) => o.type === 'device').sort(byName);
  const vms = all.filter((o) => o.type === 'virtualmachine').sort(byName);
  const services = all.filter((o) => o.type === 'service').sort(byName);
  const apps = all.filter((o) => o.type === 'application').sort(byName);
  const clusters = all.filter((o) => o.type === 'cluster').sort(byName);

  const servicesOf = new Map<string, ObjectDescriptor[]>();
  for (const s of services) {
    const parent = s.service?.parent_key ?? '';
    if (!servicesOf.has(parent)) servicesOf.set(parent, []);
    servicesOf.get(parent)!.push(s);
  }
  const vmsOf = new Map<string, ObjectDescriptor[]>();
  const deviceKeys = new Set(devices.map((d) => d.key));
  for (const vm of vms) {
    const host = vm.host_key && deviceKeys.has(vm.host_key) ? vm.host_key : '';
    if (!vmsOf.has(host)) vmsOf.set(host, []);
    vmsOf.get(host)!.push(vm);
  }
  const appOfService = new Map<string, ObjectDescriptor>();
  for (const app of apps) {
    for (const key of app.application?.service_keys ?? []) if (!appOfService.has(key)) appOfService.set(key, app);
  }

  // Band of every host; a VM pinned to a device follows the device
  const band = (o: ObjectDescriptor) => bandOf[o.key] || noBandName;
  const bandNames: string[] = [];
  const addBand = (name: string) => { if (!bandNames.includes(name)) bandNames.push(name); };
  devices.forEach((d) => addBand(band(d)));
  (vmsOf.get('') ?? []).forEach((v) => addBand(band(v)));
  // Services/applications without a host in scope get their own band at the end
  bandNames.sort((a, b) => (a === noBandName ? 1 : b === noBandName ? -1 : a.localeCompare(b)));

  const colX = (c: number) => BAND_PAD + c * (NODE_WIDTH + COL_GAP);
  const rowY = (r: number) => BAND_HEAD + r * (NODE_HEIGHT + ROW_GAP);
  const positions: Record<string, { x: number; y: number }> = {};
  const bands: ScaffoldBand[] = [];
  const placedApps = new Set<string>();
  let y = origin.y;
  // Clusters in a row above the bands (their hosts and VMs are linked by "in cluster" lines)
  if (clusters.length) {
    clusters.forEach((c, i) => {
      positions[c.key] = { x: snap(origin.x + colX(i), grid), y: snap(y, grid) };
    });
    y += NODE_HEIGHT + BAND_GAP;
  }

  const layoutBand = (name: string, hosts: ObjectDescriptor[], looseVms: ObjectDescriptor[], looseServices: ObjectDescriptor[]) => {
    const local: Record<string, { col: number; row: number }> = {};
    const appRows = new Set<number>();
    let row = 0;
    const placeServices = (list: ObjectDescriptor[]) => {
      for (const s of list) {
        local[s.key] = { col: 2, row };
        const app = appOfService.get(s.key);
        if (app && !placedApps.has(app.key)) {
          let r = row;
          while (appRows.has(r)) r += 1;
          local[app.key] = { col: 3, row: r };
          appRows.add(r);
          placedApps.add(app.key);
        }
        row += 1;
      }
    };
    const placeVm = (vm: ObjectDescriptor) => {
      local[vm.key] = { col: 1, row };
      const own = servicesOf.get(vm.key) ?? [];
      if (own.length) placeServices(own);
      else row += 1;
    };
    for (const host of hosts) {
      const start = row;
      local[host.key] = { col: 0, row };
      const own = servicesOf.get(host.key) ?? [];
      // Services of the device itself sit next to it, its VMs below them
      placeServices(own);
      const guests = vmsOf.get(host.key) ?? [];
      guests.forEach(placeVm);
      if (row === start) row += 1;
    }
    looseVms.forEach(placeVm);
    placeServices(looseServices);
    const rows = Math.max(row, ...[...appRows].map((r) => r + 1), 1);
    const width = colX(COLS - 1) + NODE_WIDTH + BAND_PAD;
    const height = rowY(rows - 1) + NODE_HEIGHT + BAND_PAD;
    const bx = snap(origin.x, grid);
    const by = snap(y, grid);
    bands.push({ name, x: bx, y: by, width: snap(width, grid), height: snap(height, grid) });
    for (const [key, { col, row: r }] of Object.entries(local)) {
      positions[key] = { x: snap(bx + colX(col), grid), y: snap(by + rowY(r), grid) };
    }
    y = by + height + BAND_GAP;
  };

  // Custom objects of Kubernetes: a grid per type and cluster ("Namespace · prod")
  const grids = new Map<string, ObjectDescriptor[]>();
  for (const o of all.filter((x) => x.type === 'k8snode' || x.type === 'workload').sort((a, b) => a.type.localeCompare(b.type) || byName(a, b))) {
    const cluster = (o.cluster_key && objects[o.cluster_key]?.name) || '';
    const name = [o.type_label, cluster].filter(Boolean).join(' · ') || noBandName;
    grids.set(name, [...(grids.get(name) ?? []), o]);
  }
  for (const [name, list] of grids) {
    const bx = snap(origin.x, grid);
    const by = snap(y, grid);
    const height = rowY(Math.ceil(list.length / COLS) - 1) + NODE_HEIGHT + BAND_PAD;
    const width = 2 * BAND_PAD + COLS * NODE_WIDTH + (COLS - 1) * ROW_GAP;
    bands.push({
      name, x: bx, y: by, width: snap(width, grid), height: snap(height, grid),
      collapsed: list[0].type === 'workload' && list.length >= COLLAPSE_FROM,
    });
    list.forEach((o, i) => {
      positions[o.key] = {
        x: snap(bx + BAND_PAD + (i % COLS) * (NODE_WIDTH + ROW_GAP), grid), y: snap(by + rowY(Math.floor(i / COLS)), grid),
      };
    });
    y = by + height + BAND_GAP;
  }

  const hostedServiceKeys = new Set<string>();
  for (const [parent, list] of servicesOf) {
    if (deviceKeys.has(parent) || vms.some((v) => v.key === parent)) list.forEach((s) => hostedServiceKeys.add(s.key));
  }
  for (const name of bandNames) {
    layoutBand(
      name,
      devices.filter((d) => band(d) === name),
      (vmsOf.get('') ?? []).filter((v) => band(v) === name),
      [],
    );
  }
  const loose = services.filter((s) => !hostedServiceKeys.has(s.key));
  const looseApps = apps.filter((a) => !placedApps.has(a.key));
  if (loose.length || looseApps.length) {
    layoutBand(noBandName, [], [], loose);
    // Applications whose services are not in scope: a column of their own in the last band
    const last = bands[bands.length - 1];
    const appX = snap(last.x + colX(3), grid);
    const taken = Object.values(positions).filter((p) => p.x === appX && p.y >= last.y);
    let r = taken.length ? Math.max(...taken.map((p) => Math.round((p.y - last.y - BAND_HEAD) / (NODE_HEIGHT + ROW_GAP)))) + 1 : 0;
    for (const app of apps.filter((a) => !placedApps.has(a.key))) {
      positions[app.key] = { x: appX, y: snap(last.y + rowY(r), grid) };
      r += 1;
      last.height = Math.max(last.height, snap(rowY(r - 1) + NODE_HEIGHT + BAND_PAD, grid));
      placedApps.add(app.key);
    }
  }
  return { bands, positions };
}
