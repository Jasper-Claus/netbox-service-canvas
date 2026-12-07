import { isObjectNode } from '../graph';
import {
  BAND_GAP, byName, covers, type Graph, type Item, mean, ROW_GAP, STACK_GAP, STACK_MAX, STACK_STEP,
} from './model';

/**
 * Placement across the flow (y in the frame), like a flowchart or a tidy tree:
 *
 * 1. Tree: every host is the root of a band; its VMs are its children, their services theirs. A subtree takes a
 *    contiguous range of rows and every box sits centred on its subtree.
 * 2. Groups are clusters (compound nodes, as in ELK or dagre): the members of a group form one contiguous block in
 *    the list of siblings, and the block reserves the padding of the group box. A group that does not fit into the
 *    tree (its members hang under different parents, or a non-member would end up inside its box) is "detached":
 *    its members form a block of their own at the top level. This decision is made before anything is placed, so
 *    groups never overlap each other or non-members – by construction, without pushing boxes around afterwards.
 * 3. Everything outside the tree (network devices, networks, applications, circuits, links) is placed at the
 *    barycentre of its neighbours, in the nearest free slot of its column that stays out of foreign group boxes.
 */

export interface RowOptions {
  /** Groups around an object, outermost first. */
  chainOf: (id: string) => string[];
  /** Sort key per item (barycentre of its neighbours from the previous sweep); empty: by name. */
  rank: ReadonlyMap<string, number>;
  /** Rows layout: leaves of one parent one behind the other (wrapping after STACK_MAX) instead of side by side. */
  stack: boolean;
  /** Group padding across the flow (before / after the members). */
  pad: { y0: number; y1: number };
  /** Extra room around group boxes (snapping to the grid may move boxes a little later). */
  margin: number;
  /** Explicit order of sibling blocks (item or group id), overriding the rank (used to try swaps). */
  order?: ReadonlyMap<string, number>;
}

export interface RowResult {
  frames: Map<string, GroupFrame>;
  /** Every list of siblings (block ids in their order): the places where swapping two neighbours makes sense. */
  siblings: string[][];
}

/** Where a group box goes: its column range and the inner range across the flow (without padding). */
export interface GroupFrame { lo: number; hi: number; y0: number; y1: number }

interface Block {
  item?: Item;
  gid?: string;
  kids?: Block[];
  /** all items in the block, subtrees included */
  items: Item[];
  layer: number;
  key: number;
  name: string;
}

export function placeRows(g: Graph, opt: RowOptions): RowResult {
  const { pad, margin } = opt;
  const padSum = pad.y0 + pad.y1;
  const items = [...g.items.values()];
  for (const item of items) {
    item.placed = false;
    item.col = item.baseCol;
    delete item.stackParent;
    delete item.stackIndex;
    delete item.stackCol;
  }
  const chains = new Map(items.map((i) => [i.id, opt.chainOf(i.id)]));
  const chainOf = (id: string) => chains.get(id) ?? [];
  const rankOf = (i: Item) => opt.rank.get(i.id) ?? 0;

  // ----- tree (host -> VM -> service)
  const parentOf = (item: Item): Item | null => {
    const host = g.hostOf.get(item.id);
    const p = host ? g.items.get(host) : undefined;
    return p && p.layer < item.layer ? p : null;
  };
  const hasKids = new Set<string>();
  for (const i of items) {
    const p = parentOf(i);
    if (p) hasKids.add(p.id);
  }
  const tree = new Set(items.filter((i) => (i.layer >= 3 && i.layer <= 5) || parentOf(i) || hasKids.has(i.id)).map((i) => i.id));
  const isTree = (i: Item) => tree.has(i.id);

  // ----- groups
  const members = new Map<string, Item[]>();
  for (const i of items) for (const gid of chainOf(i.id)) {
    if (!members.has(gid)) members.set(gid, []);
    members.get(gid)!.push(i);
  }
  const memberIds = new Map([...members].map(([gid, ms]) => [gid, new Set(ms.map((m) => m.id))]));
  const colRange = new Map([...members].map(([gid, ms]) => [gid, {
    lo: Math.min(...ms.map((m) => m.baseCol)), hi: Math.max(...ms.map((m) => m.baseCol)),
  }]));

  // Which groups fit into the tree; the others are detached (see above). Each round detaches at least one group.
  const detached = new Set<string>();
  const linkOf = (i: Item): Item | null => {
    const p = parentOf(i);
    if (!p) return null;
    for (const gid of chainOf(i.id)) if (detached.has(gid) && !memberIds.get(gid)!.has(p.id)) return null;
    for (const gid of chainOf(p.id)) {
      if (detached.has(gid) && !memberIds.get(gid)!.has(i.id) && i.baseCol <= colRange.get(gid)!.hi + 0.0099) return null;
    }
    return p;
  };
  let links = new Map<string, Item | null>();
  for (;;) {
    links = new Map(items.filter(isTree).map((i) => [i.id, linkOf(i)]));
    const before = detached.size;
    for (const [gid, ms] of members) {
      if (detached.has(gid)) continue;
      const ids = memberIds.get(gid)!;
      const inTree = ms.filter(isTree);
      if (!inTree.length) continue;
      // (1) one block: all members that hang under a non-member hang under the same one (or are roots)
      const outside = new Set<string>();
      for (const m of inTree) {
        const p = links.get(m.id);
        if (!p || !ids.has(p.id)) outside.add(p?.id ?? '');
      }
      let ok = outside.size <= 1;
      // (2) members outside the tree (networks, network devices, applications) only next to a top-level block
      if (ok && inTree.length < ms.length && [...outside][0] !== '') ok = false;
      // (3) no non-member below a member inside the columns of the box
      if (ok) {
        const { hi } = colRange.get(gid)!;
        for (const [child, p] of links) {
          if (p && ids.has(p.id) && !ids.has(child) && g.items.get(child)!.baseCol <= hi + 0.0099) {
            ok = false;
            break;
          }
        }
      }
      if (!ok) detached.add(gid);
    }
    if (detached.size === before) break;
  }

  const kidsOf = new Map<string, Item[]>();
  const roots: Item[] = [];
  for (const i of items) {
    if (!isTree(i)) continue;
    const p = links.get(i.id);
    if (!p) roots.push(i);
    else if (kidsOf.has(p.id)) kidsOf.get(p.id)!.push(i);
    else kidsOf.set(p.id, [i]);
  }

  // ----- blocks: siblings, members of one group together (nested groups nested)
  const subtreeMemo = new Map<string, Item[]>();
  const subtreeItems = (i: Item): Item[] => {
    let list = subtreeMemo.get(i.id);
    if (!list) {
      list = [i, ...(kidsOf.get(i.id) ?? []).flatMap(subtreeItems)];
      subtreeMemo.set(i.id, list);
    }
    return list;
  };
  const blockId = (b: Block) => b.item?.id ?? b.gid!;
  const ordered = (a: string, b: string) => {
    const oa = opt.order?.get(a);
    const ob = opt.order?.get(b);
    return oa !== undefined && ob !== undefined ? oa - ob : 0;
  };
  const sortBlocks = (a: Block, b: Block) => a.layer - b.layer || ordered(blockId(a), blockId(b)) || a.key - b.key
    || byName(a.name, b.name);
  const siblings: string[][] = [];
  const build = (list: Item[], open: ReadonlySet<string>): Block[] => {
    const out: Block[] = [];
    const byGroup = new Map<string, Item[]>();
    for (const i of list) {
      const next = chainOf(i.id).find((gid) => !open.has(gid));
      if (next) byGroup.set(next, [...(byGroup.get(next) ?? []), i]);
      else {
        const all = subtreeItems(i);
        out.push({ item: i, items: all, layer: i.layer, key: mean(all.map(rankOf)), name: i.name });
      }
    }
    for (const [gid, list2] of byGroup) {
      const kids = build(list2, new Set([...open, gid]));
      const all = kids.flatMap((k) => k.items);
      out.push({ gid, kids, items: all, layer: Math.min(...kids.map((k) => k.layer)), key: mean(all.map(rankOf)), name: gid });
    }
    out.sort(sortBlocks);
    if (out.length > 1) siblings.push(out.map(blockId));
    return out;
  };
  const kidBlocksMemo = new Map<string, Block[]>();
  const kidBlocks = (i: Item) => {
    let b = kidBlocksMemo.get(i.id);
    if (!b) {
      b = build(kidsOf.get(i.id) ?? [], new Set(chainOf(i.id)));
      kidBlocksMemo.set(i.id, b);
    }
    return b;
  };

  // ----- stacks (rows layout): leaves of one type one behind the other, wrapping into further stacks
  const stackKids = (i: Item): Item[] | null => {
    const kids = kidsOf.get(i.id) ?? [];
    if (!opt.stack || kids.length < 2) return null;
    const c0 = chainOf(kids[0].id).join('|');
    if (!kids.every((k) => !kidsOf.has(k.id) && k.layer === kids[0].layer && chainOf(k.id).join('|') === c0)) return null;
    // same order as side by side
    return [...kids].sort((a, b) => ordered(a.id, b.id) || rankOf(a) - rankOf(b) || byName(a.name, b.name));
  };
  const stackShape = (n: number) => {
    const cols = Math.ceil(n / STACK_MAX);
    return { cols, rows: Math.ceil(n / cols) };
  };
  const stackColumns = (kids: Item[]) => {
    const { cols, rows } = stackShape(kids.length);
    return Array.from({ length: cols }, (_, j) => kids.slice(j * rows, (j + 1) * rows));
  };
  /** Groups a stack opens (its leaves are members, the parent is not). */
  const opened = (parent: Item, kids: Item[]) => chainOf(kids[0].id).filter((gid) => !chainOf(parent.id).includes(gid));
  const stackHeight = (parent: Item, kids: Item[]) => {
    const cols = stackColumns(kids);
    return cols.reduce((s, c) => s + Math.max(...c.map((k) => k.h)), 0) + STACK_GAP * (cols.length - 1)
      + opened(parent, kids).length * padSum;
  };

  // ----- sizes
  /** Room for the members of a group that are not in the tree (they are placed later, inside the group). */
  const reserve = (gid: string): number => {
    const ms = members.get(gid)!;
    const free = ms.filter((m) => !isTree(m));
    if (!free.length) return 0;
    const need = new Map<number, number>();
    const nested = new Map<number, Set<string>>();
    for (const m of free) {
      need.set(m.col, (need.get(m.col) ?? -ROW_GAP) + m.h + ROW_GAP);
      const inner = chainOf(m.id).slice(chainOf(m.id).indexOf(gid) + 1)[0];
      if (inner) nested.set(m.col, new Set([...(nested.get(m.col) ?? []), inner]));
    }
    let max = 0;
    let shared = 0;
    for (const [col, h] of need) {
      const total = h + (nested.get(col)?.size ?? 0) * (padSum + ROW_GAP + margin);
      if (ms.some((m) => isTree(m) && m.col === col)) shared += total + ROW_GAP;
      else max = Math.max(max, total);
    }
    return max + shared;
  };
  const gapBetween = (a: Block, b: Block, gap: number) => gap + (a.gid || b.gid ? margin : 0);
  const heightMemo = new Map<string, number>();
  const subtree = (i: Item): number => {
    const memo = heightMemo.get(i.id);
    if (memo !== undefined) return memo;
    const stacked = stackKids(i);
    let h = i.h;
    if (stacked) h = Math.max(i.h, stackHeight(i, stacked));
    else if (kidsOf.has(i.id)) h = Math.max(i.h, listHeight(kidBlocks(i), ROW_GAP));
    heightMemo.set(i.id, h);
    return h;
  };
  const blockHeight = (b: Block, gap: number): number => (b.item
    ? subtree(b.item)
    : padSum + Math.max(listHeight(b.kids!, gap), reserve(b.gid!)));
  function listHeight(blocks: Block[], gap: number): number {
    return blocks.reduce((s, b, i) => s + blockHeight(b, gap) + (i ? gapBetween(blocks[i - 1], b, gap) : 0), 0);
  }

  // ----- placement of the tree
  const frames = new Map<string, GroupFrame>();
  const frameOf = (gid: string, y0: number, y1: number) => frames.set(gid, { ...colRange.get(gid)!, y0, y1 });
  const placeList = (blocks: Block[], top: number, height: number, gap: number) => {
    let y = top + (height - listHeight(blocks, gap)) / 2;
    blocks.forEach((b, i) => {
      if (i) y += gapBetween(blocks[i - 1], b, gap);
      const h = blockHeight(b, gap);
      if (b.item) {
        b.item.y = y + (h - b.item.h) / 2;
        b.item.placed = true;
        placeKids(b.item, y, h);
      } else {
        frameOf(b.gid!, y + pad.y0, y + h - pad.y1);
        placeList(b.kids!, y + pad.y0, h - padSum, gap);
      }
      y += h;
    });
  };
  const placeKids = (item: Item, top: number, height: number) => {
    const stacked = stackKids(item);
    if (!stacked) {
      placeList(kidBlocks(item), top, height, ROW_GAP);
      return;
    }
    siblings.push(stacked.map((k) => k.id));
    const groups = opened(item, stacked);
    let y = top + (height - stackHeight(item, stacked)) / 2 + groups.length * pad.y0;
    const first = y;
    let index = 0;
    stackColumns(stacked).forEach((column, j) => {
      const h = Math.max(...column.map((k) => k.h));
      column.forEach((k, r) => {
        k.y = y + (h - k.h) / 2;
        k.placed = true;
        k.col = k.baseCol + r * STACK_STEP;
        k.stackParent = item.id;
        k.stackIndex = index++;
        k.stackCol = j;
      });
      y += h + STACK_GAP;
    });
    const last = y - STACK_GAP;
    groups.forEach((gid, i) => {
      const outer = groups.length - 1 - i;
      frameOf(gid, first - outer * pad.y0, last + outer * pad.y1);
    });
  };
  const rootBlocks = build(roots, new Set());
  placeList(rootBlocks, 0, listHeight(rootBlocks, BAND_GAP), BAND_GAP);

  // ----- everything outside the tree, at the barycentre of its neighbours
  const center = (i: Item) => i.y + i.h / 2;
  const allCols = [...new Set(items.map((i) => i.col))];
  // Placed boxes per column (kept up to date while placing)
  const inColumn = new Map<number, Item[]>();
  const colKey = (col: number) => Math.round(col * 1e5);
  const markPlaced = (i: Item) => {
    i.placed = true;
    const k = colKey(i.col);
    if (inColumn.has(k)) inColumn.get(k)!.push(i);
    else inColumn.set(k, [i]);
  };
  for (const i of items) if (i.placed) markPlaced(i);
  const fits = (col: number, y0: number, y1: number, memberOf: ReadonlySet<string>) => {
    for (const o of inColumn.get(colKey(col)) ?? []) if (y0 < o.y + o.h + ROW_GAP && o.y < y1 + ROW_GAP) return false;
    for (const [gid, f] of frames) {
      if (memberOf.has(gid) || !covers(f.lo, f.hi, col)) continue;
      if (y0 < f.y1 + pad.y1 + margin && f.y0 - pad.y0 - margin < y1) return false;
    }
    return true;
  };
  /** Top of the free slot nearest to `desired` for a box of height h in all `cols`, inside `allowed` if possible. */
  const nearestFit = (cols: number[], h: number, desired: number, memberOf: ReadonlySet<string>, allowed?: GroupFrame) => {
    const candidates = new Set([desired]);
    for (const col of cols) {
      for (const o of inColumn.get(colKey(col)) ?? []) {
        candidates.add(o.y - ROW_GAP - h);
        candidates.add(o.y + o.h + ROW_GAP);
      }
      for (const [gid, f] of frames) {
        if (memberOf.has(gid) || !covers(f.lo, f.hi, col)) continue;
        candidates.add(f.y0 - pad.y0 - margin - h);
        candidates.add(f.y1 + pad.y1 + margin);
      }
    }
    if (allowed) {
      candidates.add(allowed.y0);
      candidates.add(allowed.y1 - h);
    }
    // Nearest first; the first that fits wins (inside `allowed` when possible)
    const sorted = [...candidates].sort((a, b) => Math.abs(a - desired) - Math.abs(b - desired) || a - b);
    const ok = (y: number) => cols.every((c) => fits(c, y, y + h, memberOf));
    const isInside = (y: number) => !!allowed && y >= allowed.y0 - 0.5 && y + h <= allowed.y1 + 0.5;
    if (allowed) {
      const inside = sorted.find((y) => isInside(y) && ok(y));
      if (inside !== undefined) return inside;
    }
    return sorted.find(ok) ?? Math.max(...candidates);
  };
  /** Innermost group around `chain` that already has its place. */
  const enclosing = (chain: string[]) => [...chain].reverse().map((gid) => frames.get(gid)).find(Boolean);

  const targetOf = (i: Item): number | null => {
    const near = (ids: Iterable<string>) => [...ids].map((p) => g.items.get(p)).filter((p): p is Item => !!p?.placed);
    if (i.layer === 6) {
      const services = near(g.servicesOf.get(i.id) ?? []);
      if (services.length) return mean(services.map(center));
    }
    const peers = near(g.peers.get(i.id) ?? []);
    return peers.length ? mean(peers.map(center)) : null;
  };
  const bottomOf = (cols: number[]) => {
    const below = cols.flatMap((c) => inColumn.get(colKey(c)) ?? []);
    return below.length ? Math.max(...below.map((o) => o.y + o.h)) + ROW_GAP : 0;
  };

  // Groups with members outside the tree only (e.g. a group of network devices) are placed as one block
  const freeOnly = (gid: string) => !frames.has(gid) && members.get(gid)!.every((m) => !isTree(m));
  const freeRoot = (i: Item) => chainOf(i.id).find(freeOnly);
  const direct = (gid: string) => members.get(gid)!.filter((m) => chainOf(m.id)[chainOf(m.id).length - 1] === gid);
  const subGroups = (gid: string) => [...new Set(members.get(gid)!.map((m) => {
    const c = chainOf(m.id);
    return c[c.indexOf(gid) + 1];
  }).filter(Boolean))].sort(byName);
  const columnStacks = (list: Item[]) => {
    const byCol = new Map<number, Item[]>();
    for (const m of list) byCol.set(m.col, [...(byCol.get(m.col) ?? []), m]);
    return byCol;
  };
  const innerHeight = (gid: string): number => {
    let h = 0;
    for (const list of columnStacks(direct(gid)).values()) {
      h = Math.max(h, list.reduce((s, m) => s + m.h, 0) + ROW_GAP * (list.length - 1));
    }
    for (const s of subGroups(gid)) h += (h ? ROW_GAP + margin : 0) + padSum + innerHeight(s);
    return h;
  };
  const assignFree = (gid: string, y0: number, targets: ReadonlyMap<string, number>) => {
    const h = innerHeight(gid);
    frameOf(gid, y0, y0 + h);
    let bottom = y0;
    for (const list of columnStacks(direct(gid)).values()) {
      list.sort((a, b) => (targets.get(a.id) ?? 0) - (targets.get(b.id) ?? 0) || byName(a.name, b.name));
      let y = y0;
      for (const m of list) {
        m.y = y;
        markPlaced(m);
        y += m.h + ROW_GAP;
      }
      bottom = Math.max(bottom, y - ROW_GAP);
    }
    let y = bottom;
    for (const s of subGroups(gid)) {
      if (y > y0) y += ROW_GAP + margin;
      assignFree(s, y + pad.y0, targets);
      y += padSum + innerHeight(s);
    }
  };
  const placeFreeGroup = (gid: string) => {
    const ms = members.get(gid)!;
    const targets = new Map<string, number>();
    for (const m of ms) {
      const t = targetOf(m);
      if (t !== null) targets.set(m.id, t);
    }
    const { lo, hi } = colRange.get(gid)!;
    const cols = allCols.filter((c) => covers(lo, hi, c));
    const h = innerHeight(gid) + padSum;
    const chain = chainOf(ms[0].id);
    const around = chain.slice(0, chain.indexOf(gid) + 1);
    const desired = targets.size ? mean([...targets.values()]) - h / 2 : bottomOf(cols);
    const top = nearestFit(cols, h, desired, new Set(around), enclosing(around.slice(0, -1)));
    assignFree(gid, top + pad.y0, targets);
  };
  const placeOne = (i: Item, target: number | null) => {
    const root = freeRoot(i);
    if (root) {
      placeFreeGroup(root);
      return;
    }
    const chain = chainOf(i.id);
    const desired = target === null ? bottomOf([i.col]) : target - i.h / 2;
    i.y = nearestFit([i.col], i.h, desired, new Set(chain), enclosing(chain));
    markPlaced(i);
  };

  const isPrefix = (i: Item) => isObjectNode(i.node) && i.node.data.desc?.type === 'prefix';
  const netCols = [...new Set(items.filter((i) => i.layer === 1).map((i) => i.col))].sort((a, b) => b - a);
  const stages: Array<(i: Item) => boolean> = [
    (i) => i.layer === 6,
    (i) => i.layer === 2 && isPrefix(i),
    (i) => i.layer === 2,
    ...netCols.map((col) => (i: Item) => i.layer === 1 && i.col === col),
    (i) => i.layer === 0,
    (i) => i.layer === 7,
    () => true,
  ];
  for (const stage of stages) {
    const entries = items.filter((i) => !i.placed && stage(i))
      .map((item) => ({ item, target: targetOf(item) }))
      .filter((e): e is { item: Item; target: number } => e.target !== null)
      .sort((a, b) => a.target - b.target || byName(a.item.name, b.item.name));
    for (const { item, target } of entries) if (!item.placed) placeOne(item, target);
  }
  // No placed neighbours at all: below their column
  for (const i of items.filter((x) => !x.placed).sort((a, b) => a.col - b.col || byName(a.name, b.name))) {
    if (!i.placed) placeOne(i, null);
  }
  return { frames, siblings };
}
