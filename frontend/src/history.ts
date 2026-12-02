import { useCallback, useEffect, useRef, useState } from 'react';
import { isGroupNode, isNoteNode, isObjectNode, snapshotFromNodes, type CanvasNode } from './graph';
import type { EdgeStyles, Snapshot } from './types';

/** How many steps the editor can go back. */
export const HISTORY_LIMIT = 100;

export interface HistoryEntry {
  nodes: CanvasNode[];
  styles: EdgeStyles;
  sig: string;
}

/**
 * What the layout looks like, without database IDs and selection: two states with the same signature need no undo
 * step (a save that only fills in IDs, a click that only selects).
 */
export function layoutSignature(nodes: CanvasNode[], styles: EdgeStyles, grid: number): string {
  const snapshot = snapshotFromNodes(nodes, grid);
  return JSON.stringify([snapshot, styles], (key, value) => (key === 'dbId' ? undefined : value));
}

/**
 * Nodes of an earlier state, made fit to save again: a node, group or note keeps the database ID it has in the last
 * saved layout, and gets none (= is created again) when it was deleted since. Nothing stays selected.
 */
export function reconcile(nodes: CanvasNode[], saved: Snapshot): CanvasNode[] {
  return nodes.map((n) => {
    let dbId: number | null = null;
    if (isObjectNode(n)) dbId = saved.nodes[n.data.key]?.dbId ?? null;
    else if (isGroupNode(n)) dbId = saved.groups[n.data.clientKey]?.dbId ?? null;
    else if (isNoteNode(n)) dbId = saved.notes?.[n.data.clientKey]?.dbId ?? null;
    return { ...n, selected: false, data: { ...n.data, dbId } } as CanvasNode;
  });
}

interface Options {
  nodes: CanvasNode[];
  styles: EdgeStyles;
  grid: number;
  /** Record changes only while the layout is loaded and editable. */
  enabled: boolean;
  savedRef: { current: Snapshot };
  apply: (nodes: CanvasNode[], styles: EdgeStyles) => void;
}

/**
 * Undo/redo of the canvas layout (positions, sizes, groups, notes, removed boxes, line styles). A step is recorded
 * whenever the layout settles in a new shape (not during a drag or resize).
 */
export function useUndoHistory({ nodes, styles, grid, enabled, savedRef, apply }: Options) {
  const past = useRef<HistoryEntry[]>([]);
  const future = useRef<HistoryEntry[]>([]);
  const current = useRef<HistoryEntry | null>(null);
  const restoring = useRef(false);
  const [counts, setCounts] = useState({ undo: 0, redo: 0 });
  const update = () => setCounts({ undo: past.current.length, redo: future.current.length });

  useEffect(() => {
    if (!enabled) {
      current.current = null;
      return;
    }
    if (nodes.some((n) => n.dragging || n.resizing)) return;
    const sig = layoutSignature(nodes, styles, grid);
    const entry = { nodes, styles, sig };
    if (restoring.current || !current.current) {
      restoring.current = false;
      current.current = entry;
      return;
    }
    if (sig === current.current.sig) {
      current.current = entry; // keep the latest node objects (IDs from a save)
      return;
    }
    past.current = [...past.current, current.current].slice(-HISTORY_LIMIT);
    future.current = [];
    current.current = entry;
    update();
  }, [nodes, styles, grid, enabled]);

  const step = useCallback((from: { current: HistoryEntry[] }, to: { current: HistoryEntry[] }) => {
    const target = from.current[from.current.length - 1];
    if (!target || !current.current) return;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, current.current];
    restoring.current = true;
    current.current = target;
    apply(reconcile(target.nodes, savedRef.current), target.styles);
    update();
  }, [apply, savedRef]);

  const undo = useCallback(() => step(past, future), [step]);
  const redo = useCallback(() => step(future, past), [step]);
  return { undo, redo, canUndo: counts.undo > 0, canRedo: counts.redo > 0 };
}

/** Ctrl/Cmd+Z = undo, Ctrl/Cmd+Shift+Z or Ctrl+Y = redo; ignored while typing in a field. */
export function undoKey(e: KeyboardEvent): 'undo' | 'redo' | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const el = e.target as HTMLElement | null;
  if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return null;
  const key = e.key.toLowerCase();
  if (key === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !e.shiftKey) return 'redo';
  return null;
}
