import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Panel,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  getViewportForBounds,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  type Connection,
  type OnBeforeDelete,
  type OnConnectEnd,
  type NodeChange,
  type OnNodeDrag,
} from '@xyflow/react';
import { alignRects, snapToGuides, type AlignMode, type Rect } from './align';
import { toPng, toSvg } from 'html-to-image';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Api, ApiError } from './api';
import { NewApplicationModal } from './components/ApplicationModal';
import { AnalysisPanel, type AnalysisTab } from './components/AnalysisPanel';
import { ConnectDialog } from './components/ConnectDialog';
import { dropTarget, endsForLine, sideOfHandle, type DrawnEnds } from './connect';
import { EdgePanel } from './components/EdgePanel';
import { Footer } from './components/Footer';
import { includePoints, withFooter } from './footer';
import { FlowEdge } from './components/FlowEdge';
import { GroupNode } from './components/GroupNode';
import { NewServiceModal } from './components/NewServiceModal';
import { NodePanel } from './components/NodePanel';
import { ProxyWizard } from './components/ProxyWizard';
import { DataCheck, openIssueCount } from './components/DataCheck';
import { CanvasWizard, type ScaffoldResult } from './components/CanvasWizard';
import { scaffoldLayout } from './scaffold';
import { checkData } from './datacheck';
import { looksLikeProxy } from './templates';
import { ReplaceModal } from './components/ReplaceModal';
import { PreviewCard } from './components/PreviewCard';
import { ImportModal } from './components/ImportModal';
import { NoteNode } from './components/NoteNode';
import { GhostNode } from './components/GhostNode';
import { RevisionCompare } from './components/RevisionCompare';
import { ObjectNode } from './components/ObjectNode';
import { DRAG_MIME, Sidebar } from './components/Sidebar';
import { Toolbar, type SaveState } from './components/Toolbar';
import { EditorContext, type EditorContextValue, type GroupUpdate, type NoteUpdate } from './context';
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  NOTE_HEIGHT,
  NOTE_WIDTH,
  absolutePosition,
  applySaveResult,
  buildEdges,
  buildNodes,
  computeImpact,
  diffLayout,
  findGroupAt,
  groupNodeId,
  impactRole,
  collapseGroups,
  isGroupNode,
  isNoteNode,
  isObjectNode,
  newGroupKey,
  newNoteKey,
  noteNodeId,
  nodeSize,
  parseKey,
  placeNew,
  reparent,
  snap,
  snapshotFromNodes,
  sortParentsFirst,
  type CanvasEdge,
  type CanvasNode,
  type GroupNode as GroupNodeType,
  type NoteNode as NoteNodeType,
  type ObjectNode as ObjectNodeType,
} from './graph';
import { applyRoutes, autoLayout, type LayoutDirection } from './layout';
import { reconnectPatch, type ConnectionEnd } from './connections';
import { ConnectionList } from './components/ConnectionList';
import { LineLegend, type LegendNetwork } from './components/LineLegend';
import { inheritedColor, lineColor, lineGroups } from './lineColors';
import type { FlowFilter } from './connections';
import { CablePanel } from './components/CablePanel';
import { WirelessPanel } from './components/WirelessPanel';
import { LinkEdge } from './components/LinkEdge';
import { undoKey, useUndoHistory } from './history';
import { LINE_SHAPES, PROTOCOLS } from './choices';
import type {
  CanvasFooter, EdgeStyle, EdgeStyles, EditorConfig, GraphResponse, LayoutPayload, LineShape, ObjectDescriptor, RevisionDiff,
  Snapshot,
} from './types';
import { NO_CONNECTION_TYPES } from './types';
import { downloadDataUrl, inlineSvgPaint, safeHref, slugify } from './util';
import { toDrawio } from './drawio';
import { sceneFromCanvas, toExcalidraw } from './excalidraw';
import { locale, t } from './i18n';

const nodeTypes = { object: ObjectNode, group: GroupNode, note: NoteNode, ghost: GhostNode };
const edgeTypes = { flow: FlowEdge, portal: FlowEdge, cable: FlowEdge, link: LinkEdge };
const EMPTY_PAYLOAD: LayoutPayload = {
  groups: [], nodes: [], notes: [], deleted_nodes: [], deleted_groups: [], deleted_notes: [],
};
const AUTOSAVE_DELAY = 800;

interface Toast {
  id: number;
  message: string;
  kind: 'success' | 'danger' | 'info';
}

function useStoredFlag(key: string, initial: boolean): [boolean, () => void] {
  const [value, setValue] = useState<boolean>(() => {
    try {
      const raw = window.localStorage.getItem(key);
      return raw === null ? initial : raw === '1';
    } catch {
      return initial;
    }
  });
  const toggle = useCallback(() => {
    setValue((v) => {
      try {
        window.localStorage.setItem(key, v ? '0' : '1');
      } catch {
        /* storage unavailable */
      }
      return !v;
    });
  }, [key]);
  return [value, toggle];
}

function useColorMode(): 'light' | 'dark' {
  const read = () => (document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'dark' : 'light');
  const [mode, setMode] = useState<'light' | 'dark'>(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setMode(read()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-bs-theme'] });
    return () => observer.disconnect();
  }, []);
  return mode;
}

function newObjectNode(key: string, position: { x: number; y: number }, desc: ObjectDescriptor | null): ObjectNodeType {
  return { id: key, type: 'object', position, data: { kind: 'object', key, dbId: null, desc } };
}

function Editor({ config }: { config: EditorConfig }) {
  const api = useMemo(() => new Api(config), [config]);
  const perms = config.perms;
  const grid = config.grid_size || 10;
  const protocols = useMemo(
    () => (config.protocols?.length ? config.protocols : PROTOCOLS),
    [config.protocols],
  );
  const defaultLine: LineShape = LINE_SHAPES.some(([value]) => value === config.edge_line_style)
    ? (config.edge_line_style as LineShape)
    : 'curved';
  const canEditLayout = perms.edit_layout;
  const canEdit = canEditLayout || perms.add_connection || perms.change_connection || perms.change_service
    || perms.add_service || perms.add_application || perms.change_application || perms.edit_notes;
  // Notes are stored together with the layout
  const canSaveLayout = canEditLayout || perms.edit_notes;
  const storagePrefix = `nsc:${config.canvas.id}:`;
  const netboxBase = config.urls.api.replace(/api\/?$/, '') || '/';

  const { screenToFlowPosition, fitView, getNodesBounds, getIntersectingNodes } = useReactFlow<CanvasNode, CanvasEdge>();
  const colorMode = useColorMode();
  const wrapperRef = useRef<HTMLDivElement>(null);

  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>([]);
  const nodesRef = useRef<CanvasNode[]>(nodes);
  nodesRef.current = nodes;

  const [graphEdges, setGraphEdges] = useState<GraphResponse['edges']>({ runs_on: [], part_of: [], flows: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [readOnlyPref, toggleReadOnly] = useStoredFlag(`${storagePrefix}readonly`, false);
  const preview = !!config.preview;
  const readOnly = preview || !canEdit || readOnlyPref;
  const layoutEditable = !readOnly && canEditLayout;
  const notesEditable = !readOnly && perms.edit_notes;
  const [autosave, toggleAutosave] = useStoredFlag('nsc:autosave', true);
  const [snapToGrid, toggleSnap] = useStoredFlag('nsc:snap', true);
  const [showGuides, toggleGuides] = useStoredFlag('nsc:guides', true);
  const [replaceTarget, setReplaceTarget] = useState<ObjectDescriptor | null>(null);
  const [importing, setImporting] = useState(false);
  const [guides, setGuides] = useState<{ vertical: number | null; horizontal: number | null }>({
    vertical: null, horizontal: null,
  });
  const [minimap, toggleMinimap] = useStoredFlag('nsc:minimap', true);
  const [showRunsOn, toggleRunsOn] = useStoredFlag('nsc:runs-on', true);
  const [showCables, toggleCables] = useStoredFlag('nsc:cables', true);
  const [sidebar, toggleSidebar] = useStoredFlag('nsc:sidebar', true);

  const savedRef = useRef<Snapshot>({ nodes: {}, groups: {}, notes: {} });
  const savingRef = useRef(false);
  const pendingSaveRef = useRef(false);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [edgeStyles, setEdgeStyles] = useState<EdgeStyles>({});
  const [playing, setPlaying] = useState(() => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const stepCount = useMemo(() => Math.max(0, ...Object.values(edgeStyles).map((s) => s.step ?? 0)), [edgeStyles]);
  // Bounds of the drawing, for the title block below it (only computed when the canvas shows one)
  const [footer, setFooter] = useState<CanvasFooter | null>(config.canvas.footer ?? null);
  const footerRef = useRef(footer);
  footerRef.current = footer;
  const drawingBounds = useMemo(
    () => (footer && nodes.length
      ? includePoints(getNodesBounds(nodes), Object.values(edgeStyles).flatMap((st) => st.points ?? []))
      : null),
    [footer, edgeStyles, getNodesBounds, nodes],
  );
  const edgeStylesRef = useRef<EdgeStyles>({});
  edgeStylesRef.current = edgeStyles;
  const savedStylesRef = useRef('{}');

  const [selectedFlowId, setSelectedFlowId] = useState<number | null>(null);
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(null);
  const [impactRoots, setImpactRoots] = useState<string[]>([]);
  const [analysis, setAnalysis] = useState<AnalysisTab | null>(null);
  /** Revision comparison shown on the canvas (Analysis → Compare). */
  const [revisionDiff, setRevisionDiff] = useState<RevisionDiff | null>(null);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  // Filter the connection list opens with (from the line colour legend); the number remounts the list to apply it
  const [listFilter, setListFilter] = useState<{ filter: FlowFilter; n: number }>({ filter: {}, n: 0 });
  const [selectedCableId, setSelectedCableId] = useState<string | null>(null);
  /** Selected "runs on", "part of" or "member of" line: shows its segment handles. */
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);
  const [proxyWizard, setProxyWizard] = useState<ObjectDescriptor | null>(null);
  const [canvasWizard, setCanvasWizard] = useState(false);
  const [newApplication, setNewApplication] = useState<{ services: Array<{ id: number; display: string }> } | null>(null);
  const [pendingConnect, setPendingConnect] = useState<{ source: ObjectDescriptor; target: ObjectDescriptor; ends: DrawnEnds } | null>(null);
  /** A line is being drawn: every box shows its connect dots. */
  const [connecting, setConnecting] = useState(false);
  const [newService, setNewService] = useState<{ parent: { label: string; id: number; name?: string } | null } | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const notify = useCallback((message: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, message, kind }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'danger' ? 8000 : 3500);
  }, []);

  // -------------------------------------------------------------------------------------------------------------------
  // Loading
  // -------------------------------------------------------------------------------------------------------------------

  const applyDescriptors = useCallback((objects: Record<string, ObjectDescriptor>) => {
    setNodes((ns) => ns.map((n) => {
      if (!isObjectNode(n)) return n;
      const desc = objects[n.data.key];
      return desc && desc !== n.data.desc ? { ...n, data: { ...n.data, desc } } : n;
    }));
  }, [setNodes]);

  /** Reload descriptors and edges for the nodes currently on the canvas (including unsaved ones). */
  const refreshGraph = useCallback(async (extraKeys: string[] = []) => {
    const unsaved = nodesRef.current
      .filter((n): n is ObjectNodeType => isObjectNode(n) && n.data.dbId === null)
      .map((n) => n.data.key);
    try {
      const g = await api.graph([...new Set([...unsaved, ...extraKeys])]);
      setGraphEdges(g.edges);
      applyDescriptors(g.objects);
      return g;
    } catch (e) {
      notify(t('Loading failed: {error}', { error: (e as Error).message }), 'danger');
      return null;
    }
  }, [api, applyDescriptors, notify]);

  const initialLoad = useCallback(async () => {
    setLoading(true);
    try {
      const g = await api.graph();
      const built = sortParentsFirst(buildNodes(g, grid));
      const focus = config.focus && built.some((n) => n.id === config.focus) ? config.focus : null;
      const withFocus = built.map((n) => (n.id === focus && isObjectNode(n)
        ? { ...n, selected: true, data: { ...n.data, focused: true } }
        : n));
      setNodes(withFocus);
      savedRef.current = snapshotFromNodes(withFocus, grid);
      setEdgeStyles(g.edge_styles ?? {});
      savedStylesRef.current = JSON.stringify(g.edge_styles ?? {});
      setGraphEdges(g.edges);
      setSaveState('saved');
      setLoadError(null);
      pendingFitRef.current = { focus };
    } catch (e) {
      setLoadError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [api, config.focus, grid, setNodes]);

  // Fit the view once React Flow has measured the freshly loaded nodes
  const nodesInitialized = useNodesInitialized();
  const pendingFitRef = useRef<{ focus: string | null } | null>(null);
  useEffect(() => {
    const pending = pendingFitRef.current;
    if (!pending || loading || (nodes.length && !nodesInitialized)) return;
    pendingFitRef.current = null;
    if (pending.focus) void fitView({ nodes: [{ id: pending.focus }], maxZoom: 1.2, duration: 400 });
    else void fitView({ maxZoom: 1.2, padding: 0.15 });
  }, [nodesInitialized, loading, nodes.length, fitView]);

  useEffect(() => {
    void initialLoad();
  }, [initialLoad]);

  // -------------------------------------------------------------------------------------------------------------------
  // Saving (diff-only, debounced autosave)
  // -------------------------------------------------------------------------------------------------------------------

  const save = useCallback(async () => {
    if (!canSaveLayout) return;
    if (savingRef.current) {
      pendingSaveRef.current = true;
      return;
    }
    const current = snapshotFromNodes(nodesRef.current, grid);
    const styles = edgeStylesRef.current;
    const stylesJson = JSON.stringify(styles);
    let payload = diffLayout(savedRef.current, current);
    if (stylesJson !== savedStylesRef.current) payload = { ...(payload ?? EMPTY_PAYLOAD), edge_styles: styles };
    if (!payload) {
      setSaveState('saved');
      return;
    }
    savingRef.current = true;
    setSaveState('saving');
    try {
      const result = await api.saveLayout(payload);
      savedRef.current = applySaveResult(current, result.created_groups, result.created_nodes, result.created_notes ?? {});
      if (payload.edge_styles) savedStylesRef.current = stylesJson;
      // Store the new database IDs on the nodes
      setNodes((ns) => ns.map((n) => {
        if (isObjectNode(n) && n.data.dbId === null && result.created_nodes[n.data.key]) {
          return { ...n, data: { ...n.data, dbId: result.created_nodes[n.data.key] } };
        }
        if (isGroupNode(n) && n.data.dbId === null && result.created_groups[n.data.clientKey]) {
          return { ...n, data: { ...n.data, dbId: result.created_groups[n.data.clientKey] } };
        }
        if (isNoteNode(n) && n.data.dbId === null && result.created_notes?.[n.data.clientKey]) {
          return { ...n, data: { ...n.data, dbId: result.created_notes[n.data.clientKey] } };
        }
        return n;
      }));
      setSaveState('saved');
    } catch (e) {
      setSaveState('error');
      notify(t('Layout not saved: {error}', { error: e instanceof ApiError ? e.message : String(e) }), 'danger');
    } finally {
      savingRef.current = false;
      if (pendingSaveRef.current) {
        pendingSaveRef.current = false;
        window.setTimeout(() => void save(), 0);
      }
    }
  }, [api, canSaveLayout, grid, notify, setNodes]);

  // Detect changes and autosave
  useEffect(() => {
    if (loading || !canSaveLayout) return;
    if (nodes.some((n) => n.dragging || n.resizing)) return;
    const payload = diffLayout(savedRef.current, snapshotFromNodes(nodes, grid));
    const stylesChanged = JSON.stringify(edgeStyles) !== savedStylesRef.current;
    if (!payload && !stylesChanged) {
      if (!savingRef.current) setSaveState((s) => (s === 'error' ? s : 'saved'));
      return;
    }
    setSaveState((s) => (s === 'saving' ? s : 'dirty'));
    if (!autosave || readOnly) return;
    const timer = window.setTimeout(() => void save(), AUTOSAVE_DELAY);
    return () => window.clearTimeout(timer);
  }, [nodes, edgeStyles, autosave, readOnly, loading, canSaveLayout, grid, save]);

  const setEdgeStyle = useCallback((flowId: number | string, update: Partial<EdgeStyle>) => {
    setEdgeStyles((styles) => {
      const key = String(flowId);
      const next: EdgeStyle = { ...styles[key], ...update, points: update.points ?? styles[key]?.points ?? [] };
      const copy = { ...styles };
      if (!next.line) delete next.line;
      if (!next.animate) delete next.animate;
      if (!next.from) delete next.from;
      if (!next.to) delete next.to;
      if (!next.step) delete next.step;
      if (next.points.length || next.color || next.line || next.animate || next.from || next.to || next.step) copy[key] = next;
      else delete copy[key];
      return copy;
    });
  }, []);

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (saveState === 'dirty' || saveState === 'saving' || saveState === 'error') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [saveState]);

  // -------------------------------------------------------------------------------------------------------------------
  // Nodes & groups
  // -------------------------------------------------------------------------------------------------------------------

  const placedKeys = useMemo(
    () => new Set(nodes.filter(isObjectNode).map((n) => n.data.key)),
    [nodes],
  );

  const impact = useMemo(
    () => (impactRoots.length ? computeImpact(impactRoots, graphEdges) : null),
    [impactRoots, graphEdges],
  );

  const networkColors = useMemo(() => {
    const colors = new Map<string, string>();
    for (const n of nodes) if (isObjectNode(n) && n.data.color) colors.set(n.data.key, n.data.color);
    return colors;
  }, [nodes]);

  const edges = useMemo(() => {
    const list = buildEdges(graphEdges, placedKeys, { showRunsOn, showCables }, edgeStyles, networkColors);
    const failed = impact ? new Set([...impact.roots, ...impact.direct]) : null;
    return list.map((e) => {
      let edge = e;
      if ((e.data?.kind === 'flow' || e.data?.kind === 'portal') && e.data.flow.id === selectedFlowId) {
        edge = { ...edge, selected: true, className: `${edge.className} nsc-edge-selected` };
      } else if (e.id === selectedCableId || e.id === selectedLinkId) {
        edge = { ...edge, selected: true, className: `${edge.className ?? ''} nsc-edge-selected` };
      }
      if (impact && failed) {
        const down = (k: string) => failed.has(k) || impact.unreachable.has(k);
        const hit = e.data?.kind === 'flow'
          ? impact.flows.has(e.data.flow.id)
          : e.data?.kind === 'portal'
            ? impact.flows.has(e.data.portal.flow.id)
          : e.data?.kind === 'cable'
            ? down(e.source) && down(e.target)
            : failed.has(e.source) && failed.has(e.target);
        edge = {
          ...edge,
          className: `${edge.className ?? ''} ${hit ? 'nsc-edge-impact' : 'nsc-edge-dim'}`,
          data: hit || !edge.data ? edge.data : { ...edge.data, faded: true },
        };
      }
      return edge;
    });
  }, [graphEdges, placedKeys, showRunsOn, showCables, selectedFlowId, selectedCableId, selectedLinkId, impact, edgeStyles, networkColors]);

  /**
   * Hover highlight: resting the mouse on an object shows its lines strongly and fades the others, so it is clear what
   * belongs to what in a dense drawing. A short delay keeps it calm while the mouse just passes over boxes; the impact
   * view has its own highlight and wins.
   */
  const [hoverNode, setHoverNode] = useState<string | null>(null);
  const hoverTimer = useRef<number | undefined>(undefined);
  const hoverEnter = useCallback((_: unknown, node: CanvasNode) => {
    window.clearTimeout(hoverTimer.current);
    if (!isObjectNode(node)) return;
    hoverTimer.current = window.setTimeout(() => setHoverNode(node.id), 250);
  }, []);
  const hoverLeave = useCallback(() => {
    window.clearTimeout(hoverTimer.current);
    setHoverNode(null);
  }, []);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  /** Comparison with the canvas as it is now: what to highlight (keys and connections). */
  const liveDiff = useMemo(() => {
    if (!revisionDiff || revisionDiff.to !== null) return null;
    const nodes = new Map<string, 'added' | 'changed'>();
    for (const n of revisionDiff.nodes) if (n.key && n.status !== 'removed') nodes.set(n.key, n.status as 'added' | 'changed');
    const flows = new Map<string, 'added' | 'changed'>();
    for (const c of revisionDiff.connections) {
      if (c.status === 'removed' || !c.source.key || !c.target.key) continue;
      flows.set(`${c.source.key}|${c.target.key}|${c.protocol}|${c.port ?? ''}`, c.status as 'added' | 'changed');
    }
    return { nodes, flows };
  }, [revisionDiff]);

  const diffEdges = useMemo(() => {
    if (!liveDiff) return edges;
    return edges.map((e) => {
      if (e.data?.kind !== 'flow') return e;
      const f = e.data.flow;
      const status = liveDiff.flows.get(`${f.source}|${f.target}|${f.protocol}|${f.port ?? ''}`);
      return status ? { ...e, className: `${e.className ?? ''} nsc-edge-diff-${status}` } : e;
    });
  }, [edges, liveDiff]);

  const shownEdges = useMemo(() => {
    const edges = diffEdges;
    if (!hoverNode || impact) return edges;
    if (!edges.some((e) => e.source === hoverNode || e.target === hoverNode)) return edges;
    return edges.map((e) => {
      const focus = e.source === hoverNode || e.target === hoverNode;
      return {
        ...e,
        className: `${e.className ?? ''} ${focus ? 'nsc-edge-focus' : 'nsc-edge-faded'}`,
        // Port names at cable ends are drawn outside the edge's SVG group and fade separately
        data: focus || !e.data ? e.data : { ...e.data, faded: true },
      };
    });
  }, [diffEdges, hoverNode, impact]);

  /** Nodes as rendered: impact highlight and per-type draggability are derived, not stored. */
  const displayNodes = useMemo(() => {
    const roleOf = impact ? (key: string) => impactRole(impact, key) : undefined;
    if (!impact && !liveDiff && layoutEditable === notesEditable) return collapseGroups(nodes);
    const shown = collapseGroups(nodes, roleOf).map((n) => {
      let next = n;
      if (isNoteNode(n)) {
        if (!notesEditable) next = { ...n, draggable: false };
      } else if (!layoutEditable) {
        next = { ...n, draggable: false };
      }
      if (impact && isObjectNode(next)) {
        next = { ...next, data: { ...next.data, impact: impactRole(impact, next.data.key) } };
      }
      if (liveDiff && isObjectNode(next)) {
        const diff = liveDiff.nodes.get(next.data.key);
        if (diff) next = { ...next, data: { ...next.data, diff } };
      }
      return next;
    });
    if (!revisionDiff || revisionDiff.to !== null) return shown;
    // Objects removed since the revision: grey boxes at their old place (display only, never saved)
    const placed = new Set(shown.filter(isObjectNode).map((n) => n.data.key));
    const ghosts = revisionDiff.nodes
      .filter((n) => n.status === 'removed' && !(n.key && placed.has(n.key)) && n.x != null && n.y != null)
      .map((n) => ({
        id: `ghost:${n.kind}:${n.name}`,
        type: 'ghost',
        position: { x: n.x!, y: n.y! },
        draggable: false,
        selectable: false,
        connectable: false,
        data: { kind: 'ghost', name: n.name, type: n.kind },
      }) as unknown as CanvasNode);
    return [...shown, ...ghosts];
  }, [nodes, impact, liveDiff, revisionDiff, layoutEditable, notesEditable]);

  const viewportCenter = useCallback(() => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  }, [screenToFlowPosition]);

  const addNodes = useCallback((positions: Record<string, { x: number; y: number }>,
    descriptors: Record<string, ObjectDescriptor> = {}) => {
    const keys = Object.keys(positions).filter((k) => !nodesRef.current.some((n) => n.id === k));
    if (!keys.length) return;
    setNodes((ns) => {
      let result: CanvasNode[] = [...ns];
      for (const key of keys) {
        const pos = { x: snap(positions[key].x, grid), y: snap(positions[key].y, grid) };
        result.push(newObjectNode(key, pos, descriptors[key] ?? null));
        const group = findGroupAt(result, { ...pos, width: NODE_WIDTH, height: NODE_HEIGHT });
        if (group) result = reparent(result, key, group.id);
      }
      return sortParentsFirst(result);
    });
    void refreshGraph(keys);
  }, [grid, refreshGraph, setNodes]);

  const addAtCenter = useCallback((key: string) => {
    const c = viewportCenter();
    const offset = (nodesRef.current.length % 5) * grid * 2;
    addNodes({ [key]: { x: c.x - NODE_WIDTH / 2 + offset, y: c.y - NODE_HEIGHT / 2 + offset } });
  }, [addNodes, grid, viewportCenter]);

  const updateGroup = useCallback((nodeId: string, update: GroupUpdate) => {
    setNodes((ns) => ns.map((n) => {
      if (n.id !== nodeId || !isGroupNode(n)) return n;
      const next: GroupNodeType = { ...n, data: { ...n.data } };
      if (update.name !== undefined) next.data.name = update.name;
      if (update.color !== undefined) next.data.color = update.color;
      if (update.collapsed !== undefined) next.data.collapsed = update.collapsed;
      if (update.width !== undefined || update.height !== undefined) {
        const width = update.width ?? nodeSize(n).width;
        const height = update.height ?? nodeSize(n).height;
        next.width = width;
        next.height = height;
        next.style = { ...n.style, width, height };
      }
      return next;
    }));
  }, [setNodes]);

  const deleteGroup = useCallback((nodeId: string) => {
    setNodes((ns) => {
      let result = ns;
      for (const child of ns.filter((n) => n.parentId === nodeId)) result = reparent(result, child.id, null);
      return result.filter((n) => n.id !== nodeId);
    });
  }, [setNodes]);

  const updateNote = useCallback((nodeId: string, update: NoteUpdate) => {
    setNodes((ns) => ns.map((n) => {
      if (n.id !== nodeId || !isNoteNode(n)) return n;
      const next: NoteNodeType = { ...n, data: { ...n.data } };
      if (update.text !== undefined) next.data.text = update.text;
      if (update.color !== undefined) next.data.color = update.color;
      if (update.width !== undefined || update.height !== undefined) {
        const width = update.width ?? nodeSize(n).width;
        const height = update.height ?? nodeSize(n).height;
        next.width = width;
        next.height = height;
        next.style = { ...n.style, width, height };
      }
      return next;
    }));
  }, [setNodes]);

  const deleteNote = useCallback((nodeId: string) => {
    setNodes((ns) => ns.filter((n) => n.id !== nodeId));
  }, [setNodes]);

  const addNote = useCallback(() => {
    const c = viewportCenter();
    const clientKey = newNoteKey();
    const note: NoteNodeType = {
      id: noteNodeId(clientKey),
      type: 'note',
      position: { x: snap(c.x - NOTE_WIDTH / 2, grid), y: snap(c.y - NOTE_HEIGHT / 2, grid) },
      width: NOTE_WIDTH,
      height: NOTE_HEIGHT,
      style: { width: NOTE_WIDTH, height: NOTE_HEIGHT },
      selected: true,
      data: { kind: 'note', clientKey, dbId: null, text: '', color: 'ffe082' },
    };
    setNodes((ns) => sortParentsFirst([...ns.map((n) => ({ ...n, selected: false })), note]));
  }, [grid, setNodes, viewportCenter]);

  const addGroup = useCallback(() => {
    const selected = nodesRef.current.filter((n) => n.selected && isObjectNode(n));
    const clientKey = newGroupKey();
    const id = groupNodeId(clientKey);
    let rect = { x: 0, y: 0, width: 400, height: 260 };
    if (selected.length) {
      const byId = new Map(nodesRef.current.map((n) => [n.id, n]));
      const xs: number[] = [];
      const ys: number[] = [];
      for (const n of selected) {
        const p = absolutePosition(n, byId);
        const s = nodeSize(n);
        xs.push(p.x, p.x + s.width);
        ys.push(p.y, p.y + s.height);
      }
      rect = {
        x: Math.min(...xs) - 30,
        y: Math.min(...ys) - 50,
        width: Math.max(...xs) - Math.min(...xs) + 60,
        height: Math.max(...ys) - Math.min(...ys) + 80,
      };
    } else {
      const c = viewportCenter();
      rect = { ...rect, x: c.x - 200, y: c.y - 130 };
    }
    const r = {
      x: snap(rect.x, grid), y: snap(rect.y, grid),
      width: snap(rect.width, grid), height: snap(rect.height, grid),
    };
    const group: GroupNodeType = {
      id,
      type: 'group',
      position: { x: r.x, y: r.y },
      width: r.width,
      height: r.height,
      style: { width: r.width, height: r.height },
      zIndex: -1,
      selected: !selected.length,
      data: { kind: 'group', clientKey, dbId: null, name: t('New group'), color: '607d8b' },
    };
    setNodes((ns) => {
      let result: CanvasNode[] = sortParentsFirst([...ns.map((n) => ({ ...n, selected: false })), group]);
      for (const n of selected) result = reparent(result, n.id, id);
      return result;
    });
  }, [grid, setNodes, viewportCenter]);

  const onNodeDragStop: OnNodeDrag<CanvasNode> = useCallback((_event, _node, dragged) => {
    setNodes((ns) => {
      let result = ns;
      for (const d of dragged) {
        if (!isObjectNode(d)) continue;
        const byId = new Map(result.map((n) => [n.id, n]));
        const current = byId.get(d.id);
        if (!current) continue;
        const pos = absolutePosition(current, byId);
        const size = nodeSize(current);
        const group = findGroupAt(result, { ...pos, ...size });
        const target = group?.id ?? null;
        if ((current.parentId ?? null) !== target) result = reparent(result, d.id, target);
      }
      return result;
    });
  }, [setNodes]);

  const onBeforeDelete: OnBeforeDelete<CanvasNode, CanvasEdge> = useCallback(async ({ nodes: toDelete }) => {
    if (!layoutEditable && !notesEditable) return false;
    // Groups: keep their members (React Flow would delete children together with the parent)
    if (layoutEditable && perms.edit_groups) {
      for (const g of toDelete.filter(isGroupNode)) deleteGroup(g.id);
    }
    const objects = layoutEditable ? toDelete.filter((n) => isObjectNode(n)) : [];
    const notes = notesEditable ? toDelete.filter((n) => isNoteNode(n)) : [];
    // Connections are never deleted with the keyboard; use the edge panel for that
    return { nodes: [...objects, ...notes], edges: [] };
  }, [deleteGroup, layoutEditable, notesEditable, perms.edit_groups]);

  // -------------------------------------------------------------------------------------------------------------------
  // Drag & drop from the sidebar
  // -------------------------------------------------------------------------------------------------------------------

  const onDragOver = useCallback((event: DragEvent) => {
    if (!layoutEditable || !event.dataTransfer.types.includes(DRAG_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, [layoutEditable]);

  const onDrop = useCallback((event: DragEvent) => {
    const key = event.dataTransfer.getData(DRAG_MIME);
    if (!key || !layoutEditable) return;
    event.preventDefault();
    const p = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    addNodes({ [key]: { x: p.x - NODE_WIDTH / 2, y: p.y - NODE_HEIGHT / 2 } });
  }, [addNodes, layoutEditable, screenToFlowPosition]);

  // -------------------------------------------------------------------------------------------------------------------
  // Edges
  // -------------------------------------------------------------------------------------------------------------------

  const descriptorFor = useCallback((key: string): ObjectDescriptor | null => {
    const node = nodesRef.current.find((n) => n.id === key);
    return node && isObjectNode(node) ? node.data.desc : null;
  }, []);

  const isValidConnection = useCallback((c: { source: string; target: string }) => {
    const source = descriptorFor(c.source);
    const target = descriptorFor(c.target);
    return c.source !== c.target && !!source && !!target
      && !NO_CONNECTION_TYPES.has(source.type) && !NO_CONNECTION_TYPES.has(target.type);
  }, [descriptorFor]);

  /** Ask what a drawn line means; `ends` are the dots it was drawn between. */
  const askConnect = useCallback((from: string, to: string, ends: DrawnEnds) => {
    if (!isValidConnection({ source: from, target: to })) return;
    setPendingConnect({ source: descriptorFor(from)!, target: descriptorFor(to)!, ends });
  }, [descriptorFor, isValidConnection]);

  // Clicking one dot, then another (dragging ends in onConnectEnd)
  const onConnect = useCallback((c: Connection) => {
    askConnect(c.source, c.target, { from: sideOfHandle(c.sourceHandle), to: sideOfHandle(c.targetHandle) });
  }, [askConnect]);

  /** The object drawn at a point of the canvas, if any. */
  const objectAt = useCallback((at: { x: number; y: number }) => getIntersectingNodes(
    { x: at.x - 1, y: at.y - 1, width: 2, height: 2 }, true,
  ).filter((n) => isObjectNode(n as CanvasNode)).pop() as ObjectNodeType | undefined, [getIntersectingNodes]);

  /** A drawn line was released: on a dot, near one or anywhere on a box. */
  const onConnectEnd = useCallback<OnConnectEnd>((event, state) => {
    setConnecting(false);
    if (!state.fromHandle) return;
    const pointer = 'changedTouches' in event ? event.changedTouches[0] : event;
    const under = objectAt(screenToFlowPosition({ x: pointer.clientX, y: pointer.clientY }));
    const drop = dropTarget(under?.id ?? null, state.isValid ? state.toHandle : null);
    if (!drop) return;
    askConnect(state.fromHandle.nodeId, drop.key, { from: sideOfHandle(state.fromHandle.id), to: drop.to });
  }, [askConnect, objectAt, screenToFlowPosition]);

  const selectedCable = useMemo(
    () => (graphEdges.cables ?? []).find((c) => c.id === selectedCableId) ?? null,
    [graphEdges.cables, selectedCableId],
  );

  /** Connections with both ends on the canvas (what the connection list shows). */
  const canvasFlows = useMemo(
    () => graphEdges.flows.filter((f) => placedKeys.has(f.source) && placedKeys.has(f.target)),
    [graphEdges.flows, placedKeys],
  );

  const selectedFlow = useMemo(
    () => graphEdges.flows.find((f) => f.id === selectedFlowId)
      ?? (graphEdges.portals ?? []).find((p) => p.flow.id === selectedFlowId)?.flow
      ?? null,
    [graphEdges, selectedFlowId],
  );

  // -------------------------------------------------------------------------------------------------------------------
  // Toolbar actions
  // -------------------------------------------------------------------------------------------------------------------

  /**
   * Auto layout of the whole canvas or of the selected objects only. Lines between laid-out objects get right-angled
   * routes; lines touching a moved object lose their old bend points (colours and line shapes are kept).
   */
  const runAutoLayout = useCallback(async (mode: { direction?: LayoutDirection; selection?: boolean } = {}) => {
    const only = mode.selection
      ? new Set(nodesRef.current.filter((n) => n.selected && !isNoteNode(n)).map((n) => n.id))
      : undefined;
    if (only && !only.size) {
      notify(t('Select the objects to arrange first.'), 'info');
      return;
    }
    setBusy(true);
    try {
      const result = await autoLayout(nodesRef.current, edges, grid, { direction: mode.direction, only });
      setNodes(result.nodes);
      setEdgeStyles((styles) => applyRoutes(styles, edges, result, !only));
      if (!only) window.setTimeout(() => fitView({ duration: 400, maxZoom: 1.2 }), 50);
    } catch (e) {
      notify(t('Auto layout failed: {error}', { error: (e as Error).message }), 'danger');
    } finally {
      setBusy(false);
    }
  }, [edges, fitView, grid, notify, setNodes]);

  /**
   * Moves one end of a connection to the object under `at` (canvas coordinates): checked first, then written to
   * NetBox. Bend points and fixed sides of the line no longer fit and are dropped; hops, colour and shape stay.
   */
  const reconnectFlow = useCallback(async (flowId: number, end: ConnectionEnd, at: { x: number; y: number }) => {
    const flow = graphEdges.flows.find((f) => f.id === flowId);
    if (!flow || !perms.change_connection) return;
    const hit = objectAt(at);
    const check = reconnectPatch(flow, end, hit?.data.desc ?? null);
    if ('error' in check) {
      // Dropped back on its own object: nothing to do, no message
      if (hit?.data.desc?.key !== (end === 'source' ? flow.source : flow.target)) notify(t(check.error), 'info');
      return;
    }
    setBusy(true);
    try {
      await api.updateConnection(flowId, check.data);
      setEdgeStyle(flowId, { points: [], from: undefined, to: undefined });
      const name = hit!.data.desc!.name;
      notify(end === 'source'
        ? t('The connection now starts at {name}.', { name })
        : t('The connection now ends at {name}.', { name }), 'success');
      await refreshGraph();
    } catch (e) {
      notify(e instanceof ApiError ? e.message : String(e), 'danger');
    } finally {
      setBusy(false);
    }
  }, [api, objectAt, graphEdges.flows, notify, perms.change_connection, refreshGraph, setEdgeStyle]);

  const addMissing = useCallback(async () => {
    setBusy(true);
    try {
      const unsaved = nodesRef.current
        .filter((n): n is ObjectNodeType => isObjectNode(n) && n.data.dbId === null)
        .map((n) => n.data.key);
      const { objects } = await api.missing(unsaved);
      const keys = Object.keys(objects).filter((k) => !nodesRef.current.some((n) => n.id === k));
      if (!keys.length) {
        notify(t('Nothing to add: all related objects are already on the canvas.'), 'info');
        return;
      }
      if (keys.length > 40 && !window.confirm(t('Add {count} objects?', { count: keys.length }))) return;
      addNodes(placeNew(nodesRef.current, keys, objects, grid), objects);
      notify(t('{count} object(s) added.', { count: keys.length }), 'success');
    } catch (e) {
      notify((e as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }, [addNodes, api, grid, notify]);

  /** Canvas assistant: one group per site, objects in columns, right of what is already on the canvas. */
  const applyScaffold = useCallback((result: ScaffoldResult) => {
    const present = new Set(nodesRef.current.filter(isObjectNode).map((n) => n.data.key));
    let origin = { x: 0, y: 0 };
    if (nodesRef.current.length) {
      const b = getNodesBounds(nodesRef.current);
      origin = { x: b.x + b.width + 200, y: b.y };
    }
    const layout = scaffoldLayout(result.objects, result.bands, origin, grid, present, t('Other'));
    const colors = ['607d8b', '2196f3', '4caf50', 'ff9800', '9c27b0', '009688', 'e91e63', '795548'];
    const groups: GroupNodeType[] = layout.bands.map((band, i) => {
      const clientKey = newGroupKey();
      return {
        id: groupNodeId(clientKey),
        type: 'group',
        position: { x: band.x, y: band.y },
        width: band.width,
        height: band.height,
        style: { width: band.width, height: band.height },
        zIndex: -1,
        data: { kind: 'group', clientKey, dbId: null, name: band.name, color: colors[i % colors.length] },
      };
    });
    if (groups.length && perms.edit_groups) {
      setNodes((ns) => sortParentsFirst([...ns.map((n) => ({ ...n, selected: false })), ...groups]));
    }
    addNodes(layout.positions, result.objects);
    notify(t('{count} object(s) added.', { count: Object.keys(layout.positions).length }), 'success');
    window.setTimeout(() => void fitView({ duration: 400 }), 150);
  }, [addNodes, fitView, getNodesBounds, grid, notify, perms.edit_groups, setNodes]);

  const exportImage = useCallback(async (format: 'png' | 'svg') => {
    const element = wrapperRef.current?.querySelector<HTMLElement>('.react-flow__viewport');
    const editor = wrapperRef.current?.closest<HTMLElement>('.nsc-editor');
    if (!element || !nodesRef.current.length) return;
    setBusy(true);
    // Exports always use the light theme (like the PDF), so files look the same for everyone
    editor?.classList.add('nsc-print-light');
    try {
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
      const bounds = withFooter(
        includePoints(getNodesBounds(nodesRef.current), Object.values(edgeStylesRef.current).flatMap((st) => st.points ?? [])),
        footerRef.current,
      );
      const padding = 40;
      const width = Math.min(8000, Math.ceil(bounds.width + padding * 2));
      const height = Math.min(8000, Math.ceil(bounds.height + padding * 2));
      // padding as "px": a plain number would be read as a ratio of the image size
      const vp = getViewportForBounds(bounds, width, height, 0.1, 2, `${padding}px`);
      const background = '#ffffff';
      const options = {
        backgroundColor: background,
        width,
        height,
        style: { width: `${width}px`, height: `${height}px`, transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` },
        filter: (node: HTMLElement) => !node.classList?.contains('react-flow__resize-control'),
      };
      const restore = inlineSvgPaint(element);
      let dataUrl: string;
      try {
        dataUrl = format === 'png' ? await toPng(element, { ...options, pixelRatio: 2 }) : await toSvg(element, options);
      } finally {
        restore();
      }
      downloadDataUrl(dataUrl, `${slugify(config.canvas.name)}.${format}`);
    } catch (e) {
      notify(t('Export failed: {error}', { error: (e as Error).message }), 'danger');
    } finally {
      editor?.classList.remove('nsc-print-light');
      setBusy(false);
    }
  }, [config.canvas.name, getNodesBounds, notify]);

  const toggleFooter = useCallback(async () => {
    try {
      setFooter(await api.setShowFooter(!footerRef.current));
    } catch (e) {
      notify((e as Error).message, 'danger');
    }
  }, [api, notify]);

  /** Save the layout first (a revision is taken from what is stored), then the revision. */
  const saveRevision = useCallback(async () => {
    const note = window.prompt(t('Save revision: what changed? (optional)'), '');
    if (note === null) return;
    setBusy(true);
    try {
      await save();
      const result = await api.saveRevision(note);
      if (result.footer) setFooter(result.footer);
      notify(t('Saved revision {number}.', { number: result.number }), 'success');
    } catch (e) {
      notify((e as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }, [api, notify, save]);

  /** Download the canvas as an Excalidraw scene, for whiteboarding a copy of it. */
  const exportExcalidraw = useCallback(() => {
    if (!nodesRef.current.length) return;
    const { boxes, lines } = sceneFromCanvas(nodesRef.current, edges, window.location.origin);
    const scene = toExcalidraw(boxes, lines);
    const blob = new Blob([JSON.stringify(scene, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    downloadDataUrl(url, `${slugify(config.canvas.name)}.excalidraw`);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [config.canvas.name, edges]);

  /** Download the canvas as a diagrams.net / draw.io file. */
  const exportDrawio = useCallback(() => {
    if (!nodesRef.current.length) return;
    const { boxes, lines } = sceneFromCanvas(nodesRef.current, edges, window.location.origin);
    const blob = new Blob([toDrawio(boxes, lines, config.canvas.name)], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    downloadDataUrl(url, `${slugify(config.canvas.name)}.drawio`);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [config.canvas.name, edges]);

  const openNewService = useCallback((hostKey: string | null) => {
    const node = hostKey ? nodesRef.current.find((n) => n.id === hostKey) : undefined;
    const parsed = hostKey ? parseKey(hostKey) : null;
    const name = node && isObjectNode(node) ? node.data.desc?.name : undefined;
    setNewService({ parent: parsed ? { ...parsed, name } : null });
  }, []);

  const onNewService = useCallback(() => {
    const selectedHosts = nodesRef.current.filter(
      (n): n is ObjectNodeType => n.selected === true && isObjectNode(n) && !!n.data.desc
        && (n.data.desc.type === 'device' || n.data.desc.type === 'virtualmachine'),
    );
    openNewService(selectedHosts.length === 1 ? selectedHosts[0].data.key : null);
  }, [openNewService]);

  const onNewApplication = useCallback(() => {
    const services = nodesRef.current
      .filter((n): n is ObjectNodeType => n.selected === true && isObjectNode(n) && n.data.desc?.type === 'service')
      .map((n) => ({ id: n.data.desc!.id, display: n.data.desc!.name }));
    setNewApplication({ services });
  }, []);

  const onApplicationCreated = useCallback((appKey: string, serviceKeys: string[]) => {
    setNewApplication(null);
    notify(t('Application created.'), 'success');
    const byId = new Map(nodesRef.current.map((n) => [n.id, n]));
    const placed = serviceKeys.map((k) => byId.get(k)).filter((n): n is CanvasNode => !!n);
    if (!layoutEditable) {
      void refreshGraph();
      return;
    }
    if (placed.length) {
      const positions = placed.map((n) => absolutePosition(n, byId));
      const x = Math.max(...positions.map((p) => p.x)) + NODE_WIDTH + 80;
      let y = positions.reduce((sum, p) => sum + p.y, 0) / positions.length;
      // Do not land on top of an existing node
      const occupied = nodesRef.current
        .filter((n) => !isGroupNode(n))
        .map((n) => ({ ...absolutePosition(n, byId), ...nodeSize(n) }));
      while (occupied.some((r) => x < r.x + r.width && x + NODE_WIDTH > r.x && y < r.y + r.height && y + NODE_HEIGHT > r.y)) {
        y += NODE_HEIGHT + 30;
      }
      addNodes({ [appKey]: { x, y } });
    } else {
      addAtCenter(appKey);
    }
  }, [addAtCenter, addNodes, layoutEditable, notify, refreshGraph]);

  const onServiceCreated = useCallback((serviceKey: string, parentKey: string, appKey: string | null) => {
    setNewService(null);
    notify(appKey ? t('Service and application saved.') : t('Service created.'), 'success');
    const byId = new Map(nodesRef.current.map((n) => [n.id, n]));
    const parent = byId.get(parentKey);
    let pos: { x: number; y: number };
    if (parent) {
      const p = absolutePosition(parent, byId);
      const siblings = nodesRef.current.filter(
        (n) => isObjectNode(n) && n.data.desc?.service?.parent_key === parentKey,
      ).length;
      pos = { x: p.x + siblings * (NODE_WIDTH + 20), y: p.y + NODE_HEIGHT + 60 };
    } else {
      const c = viewportCenter();
      pos = { x: c.x - NODE_WIDTH / 2, y: c.y - NODE_HEIGHT / 2 };
    }
    const positions: Record<string, { x: number; y: number }> = { [serviceKey]: pos };
    // A new or newly linked application goes right below its service (unless it is on the canvas already)
    if (appKey && !byId.has(appKey)) positions[appKey] = { x: pos.x, y: pos.y + NODE_HEIGHT + 60 };
    addNodes(positions);
  }, [addNodes, notify, viewportCenter]);

  const exportPdf = useCallback(async () => {
    const element = wrapperRef.current?.querySelector<HTMLElement>('.react-flow__viewport');
    const editor = wrapperRef.current?.closest<HTMLElement>('.nsc-editor');
    if (!element || !nodesRef.current.length) return;
    setBusy(true);
    // Always print in the light theme
    editor?.classList.add('nsc-print-light');
    try {
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve(null)));
      const { jsPDF } = await import('jspdf');
      const bounds = withFooter(
        includePoints(getNodesBounds(nodesRef.current), Object.values(edgeStylesRef.current).flatMap((st) => st.points ?? [])),
        footerRef.current,
      );
      const padding = 30;
      const imgW = Math.min(6000, Math.ceil(bounds.width + padding * 2));
      const imgH = Math.min(6000, Math.ceil(bounds.height + padding * 2));
      const vp = getViewportForBounds(bounds, imgW, imgH, 0.1, 2, `${padding}px`);
      const restorePaint = inlineSvgPaint(element);
      let dataUrl: string;
      try {
        dataUrl = await toPng(element, {
          backgroundColor: '#ffffff',
          width: imgW,
          height: imgH,
          // small diagrams are scaled up to the page width, so render them sharper
          pixelRatio: Math.max(2, Math.min(4, 3000 / imgW)),
          style: { width: `${imgW}px`, height: `${imgH}px`, transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` },
          filter: (node: HTMLElement) => !node.classList?.contains('react-flow__resize-control'),
        });
      } finally {
        restorePaint();
      }

      const landscape = imgW >= imgH;
      const pdf = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 12;
      const headerH = 16;
      const legendH = 10;
      const availW = pageW - margin * 2;
      const availH = pageH - margin * 2 - headerH - legendH;
      const scale = Math.min(availW / imgW, availH / imgH);
      const w = imgW * scale;
      const h = imgH * scale;

      // Header
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(15);
      pdf.setTextColor(29, 39, 59);
      pdf.text(config.canvas.name, margin, margin + 6);
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9);
      pdf.setTextColor(102, 115, 130);
      pdf.text(t('As of {date}', { date: new Date().toLocaleString(locale()) }), margin, margin + 11.5);
      pdf.text('NetBox Service Canvas', pageW - margin, margin + 6, { align: 'right' });
      pdf.setDrawColor(220, 225, 231);
      pdf.line(margin, margin + headerH - 2, pageW - margin, margin + headerH - 2);

      // Diagram, centred in the available area
      pdf.addImage(dataUrl, 'PNG', margin + (availW - w) / 2, margin + headerH + (availH - h) / 2, w, h);

      // Legend
      const ly = pageH - margin - 3;
      let lx = margin;
      const legend: Array<{ label: string; color: [number, number, number]; dash?: number[] }> = [
        { label: t('active'), color: [47, 179, 68] },
        { label: t('planned'), color: [23, 162, 184], dash: [1.5, 1] },
        { label: t('disabled'), color: [154, 160, 172], dash: [0.5, 1] },
        { label: t('runs on'), color: [102, 115, 130], dash: [1, 1] },
        { label: t('belongs to (application)'), color: [156, 39, 176], dash: [0.3, 1.2] },
        ...(showCables && graphEdges.cables?.some((c) => !c.wireless)
          ? [{ label: t('cable'), color: [124, 138, 160] as [number, number, number] }]
          : []),
        ...(showCables && graphEdges.cables?.some((c) => c.wireless)
          ? [{ label: t('WLAN'), color: [14, 165, 233] as [number, number, number], dash: [0.3, 1.2] }]
          : []),
        // Line colours of this canvas ("HTTP (22)" in orange)
        ...lineGroups(canvasFlows, edgeStylesRef.current).filter((g) => g.color).map((g) => ({
          label: `${g.label} (${g.flowIds.length})`,
          color: [0, 2, 4].map((i) => parseInt(g.color.slice(i, i + 2), 16)) as [number, number, number],
        })),
      ];
      pdf.setFontSize(8);
      for (const item of legend) {
        // One line: what does not fit is left out
        if (lx + 9 + pdf.getTextWidth(item.label) > pageW - margin) break;
        pdf.setDrawColor(...item.color);
        pdf.setLineWidth(0.6);
        pdf.setLineDashPattern(item.dash ?? [], 0);
        pdf.line(lx, ly - 1, lx + 7, ly - 1);
        pdf.setLineDashPattern([], 0);
        pdf.setTextColor(102, 115, 130);
        pdf.text(item.label, lx + 9, ly);
        lx += 9 + pdf.getTextWidth(item.label) + 7;
      }
      pdf.save(`${slugify(config.canvas.name)}.pdf`);
    } catch (e) {
      notify(t('PDF export failed: {error}', { error: (e as Error).message }), 'danger');
    } finally {
      editor?.classList.remove('nsc-print-light');
      setBusy(false);
    }
  }, [config.canvas.name, getNodesBounds, notify, canvasFlows, showCables, graphEdges.cables]);

  /** Rectangles of nodes in canvas coordinates (groups excluded: they are frames, not things to line up). */
  const rectsOf = useCallback((list: CanvasNode[], byId: Map<string, CanvasNode>): Rect[] => list
    .filter((n) => !isGroupNode(n))
    .map((n) => ({ id: n.id, ...absolutePosition(n, byId), ...nodeSize(n) })), []);

  /** While a single node is dragged: snap it to the edges/centres of the others and show guide lines. */
  const handleNodesChange = useCallback((changes: NodeChange<CanvasNode>[]) => {
    const moves = changes.filter((c) => c.type === 'position');
    const drag = moves.length === 1 && moves[0].type === 'position' ? moves[0] : null;
    if (showGuides && drag?.dragging && drag.position) {
      const all = nodesRef.current;
      const byId = new Map(all.map((n) => [n.id, n]));
      const node = byId.get(drag.id);
      if (node && !isGroupNode(node)) {
        const parent = node.parentId ? byId.get(node.parentId) : undefined;
        const offset = parent ? absolutePosition(parent, byId) : { x: 0, y: 0 };
        const others = rectsOf(all.filter((n) => n.id !== node.id), byId);
        const snapped = snapToGuides(
          { id: node.id, x: drag.position.x + offset.x, y: drag.position.y + offset.y, ...nodeSize(node) }, others,
        );
        setGuides({ vertical: snapped.vertical, horizontal: snapped.horizontal });
        changes = changes.map((c) => (c === drag
          ? { ...drag, position: { x: snapped.x - offset.x, y: snapped.y - offset.y } }
          : c));
      }
    } else if (moves.some((c) => c.type === 'position' && !c.dragging)) {
      setGuides({ vertical: null, horizontal: null });
    }
    onNodesChange(changes);
  }, [onNodesChange, rectsOf, showGuides]);

  const selectionCount = useMemo(() => nodes.filter((n) => n.selected && !isGroupNode(n)).length, [nodes]);

  /** Align or distribute the selected nodes (in canvas coordinates, grouped nodes keep their group). */
  const alignSelection = useCallback((mode: AlignMode) => {
    setNodes((ns) => {
      const byId = new Map(ns.map((n) => [n.id, n]));
      const moved = alignRects(rectsOf(ns.filter((n) => n.selected), byId), mode);
      if (!moved.size) return ns;
      return ns.map((n) => {
        const target = moved.get(n.id);
        if (!target) return n;
        const parent = n.parentId ? byId.get(n.parentId) : undefined;
        const offset = parent ? absolutePosition(parent, byId) : { x: 0, y: 0 };
        return { ...n, position: { x: target.x - offset.x, y: target.y - offset.y } };
      });
    });
  }, [rectsOf, setNodes]);

  const resetNodeSize = useCallback((key: string) => {
    setNodes((ns) => ns.map((n) => {
      if (n.id !== key || !isObjectNode(n)) return n;
      const { width: _w, height: _h, style: _s, ...rest } = n;
      return rest as CanvasNode;
    }));
  }, [setNodes]);

  const setNodeColor = useCallback((key: string, color: string) => {
    setNodes((ns) => ns.map((n) => (n.id === key && isObjectNode(n) ? { ...n, data: { ...n.data, color } } : n)));
  }, [setNodes]);

  const applyHistory = useCallback((ns: CanvasNode[], styles: EdgeStyles) => {
    setNodes(ns);
    setEdgeStyles(styles);
    setSelectedNodeKey(null);
    setSelectedFlowId(null);
  }, [setNodes]);
  const history = useUndoHistory({
    nodes, styles: edgeStyles, grid, enabled: !loading && layoutEditable, savedRef, apply: applyHistory,
  });
  useEffect(() => {
    if (!layoutEditable) return;
    const onKey = (e: KeyboardEvent) => {
      const action = undoKey(e);
      if (!action) return;
      e.preventDefault();
      if (action === 'undo') history.undo();
      else history.redo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [layoutEditable, history]);

  // Escape closes the topmost side panel: the selection (connection, cable, object), then the connection list. Not
  // while typing or while a dialog is open (dialogs close themselves on Escape).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('.nsc-modal-backdrop')) return;
      if (selectedFlowId !== null || selectedCableId !== null || selectedLinkId !== null || selectedNodeKey !== null) {
        setSelectedFlowId(null);
        setSelectedCableId(null);
        setSelectedLinkId(null);
        setSelectedNodeKey(null);
      } else if (connectionsOpen) {
        setConnectionsOpen(false);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedFlowId, selectedCableId, selectedLinkId, selectedNodeKey, connectionsOpen]);

  const removeFromCanvas = useCallback((key: string) => {
    setNodes((ns) => ns.filter((n) => n.id !== key));
    setSelectedNodeKey(null);
    setImpactRoots((r) => (r.includes(key) ? r.filter((k) => k !== key) : r));
  }, [setNodes]);

  const selectedNodeDesc = useMemo(() => {
    if (!selectedNodeKey || selectedFlowId !== null) return null;
    const node = nodes.find((n) => n.id === selectedNodeKey);
    return node && isObjectNode(node) ? node.data.desc : null;
  }, [nodes, selectedNodeKey, selectedFlowId]);

  // Toolbar search: objects on this canvas, jump to the picked one
  const searchable = useMemo(
    () => nodes.flatMap((n) => (isObjectNode(n) && n.data.desc ? [n.data.desc] : [])),
    [nodes],
  );
  const focusObject = useCallback((key: string) => {
    setSelectedFlowId(null);
    setSelectedNodeKey(key);
    setNodes((ns) => ns.map((n) => {
      const hit = n.id === key;
      if (isObjectNode(n)) {
        if (n.selected === hit && !!n.data.focused === hit) return n;
        return { ...n, selected: hit, data: { ...n.data, focused: hit } };
      }
      return n.selected ? { ...n, selected: false } : n;
    }));
    void fitView({ nodes: [{ id: key }], maxZoom: 1.2, minZoom: 0.8, duration: 400 });
  }, [fitView, setNodes]);

  const legendNetworks = useMemo<LegendNetwork[]>(() => [...networkColors].flatMap(([key, color]) => {
    const desc = descriptorFor(key);
    return desc?.network ? [{ key, color, name: desc.name, overlay: !!desc.network.overlay }] : [];
  }), [networkColors, descriptorFor]);

  const impactName = impactRoots.length
    ? impactRoots.map((k) => descriptorFor(k)?.name ?? k).join(', ')
    : null;
  const objectKeys = useMemo(() => [...placedKeys], [placedKeys]);
  const issues = useMemo(() => (analysis ? checkData(searchable, graphEdges) : []), [analysis, searchable, graphEdges]);

  const contextValue: EditorContextValue = useMemo(() => ({
    api, perms, readOnly, grid, netboxBase, updateGroup, deleteGroup, updateNote, deleteNote, removeNode: removeFromCanvas,
    resetNodeSize, notify, edgesEditable: layoutEditable && canSaveLayout, setEdgeStyle, defaultLine, protocols,
    stepCount, playing,
    reconnect: !readOnly && perms.change_connection
      ? (flowId: number, end: ConnectionEnd, at: { x: number; y: number }) => void reconnectFlow(flowId, end, at)
      : undefined,
  }), [reconnectFlow, stepCount, playing, api, perms, readOnly, grid, netboxBase, updateGroup, deleteGroup, updateNote, deleteNote, removeFromCanvas, resetNodeSize, notify,
    layoutEditable, canSaveLayout, setEdgeStyle, defaultLine, protocols]);

  if (loadError) {
    return (
      <div className="alert alert-danger m-3">
        {t('Could not load the canvas: {error}', { error: loadError })}
        <button type="button" className="btn btn-sm btn-outline-danger ms-3" onClick={() => void initialLoad()}>
          {t('Try again')}
        </button>
      </div>
    );
  }

  return (
    <EditorContext.Provider value={contextValue}>
      <div className={`nsc-editor${readOnly ? ' nsc-readonly' : ''}${preview ? ' nsc-preview' : ''}`} data-color-mode={colorMode}>
        {!preview && <Toolbar
          readOnly={readOnly}
          canEdit={canEdit}
          canEditLayout={canEditLayout}
          canEditGroups={perms.edit_groups}
          onToggleReadOnly={toggleReadOnly}
          saveState={saveState}
          autosave={autosave}
          onToggleAutosave={toggleAutosave}
          onSave={() => void save()}
          canUndo={history.canUndo}
          canRedo={history.canRedo}
          onUndo={history.undo}
          onRedo={history.redo}
          snap={snapToGrid}
          onToggleSnap={toggleSnap}
          guides={showGuides}
          onToggleGuides={toggleGuides}
          selectionCount={selectionCount}
          onAlign={alignSelection}
          minimap={minimap}
          onToggleMinimap={toggleMinimap}
          showRunsOn={showRunsOn}
          onToggleRunsOn={toggleRunsOn}
          showCables={showCables}
          onToggleCables={toggleCables}
          sidebar={sidebar}
          onToggleSidebar={toggleSidebar}
          onAddGroup={addGroup}
          onAutoLayout={(mode) => void runAutoLayout(mode)}
          connectionsOpen={connectionsOpen}
          onToggleConnections={() => setConnectionsOpen((o) => !o)}
          onAddMissing={() => void addMissing()}
          onCanvasWizard={() => setCanvasWizard(true)}
          onFitView={() => fitView({ duration: 300, maxZoom: 1.2 })}
          onExport={(f) => void exportImage(f)}
          onExportPdf={() => void exportPdf()}
          onExportExcalidraw={exportExcalidraw}
          onExportDrawio={exportDrawio}
          exportYamlUrl={api.exportUrl()}
          onImportYaml={() => void save().then(() => setImporting(true))}
          footerOn={!!footer}
          onToggleFooter={perms.change_canvas ? () => void toggleFooter() : undefined}
          onSaveRevision={perms.add_revision ? () => void saveRevision() : undefined}
          impactName={impactName}
          onClearImpact={() => setImpactRoots([])}
          analysisOpen={analysis !== null}
          onToggleAnalysis={() => setAnalysis((a) => (a ? null : 'impact'))}
          onOpenImpact={() => {
            setSelectedNodeKey(null);
            setSelectedFlowId(null);
            setAnalysis('impact');
          }}
          onReload={() => {
            if (saveState !== 'saved' && !window.confirm(t('Discard unsaved layout changes?'))) return;
            setSelectedFlowId(null);
            setSelectedNodeKey(null);
            setImpactRoots([]);
            void initialLoad();
          }}
          busy={busy || loading}
          searchObjects={searchable}
          onSearchPick={focusObject}
        />}
        <div className="nsc-body">
          {!preview && sidebar && (
            <Sidebar
              placed={placedKeys}
              onAdd={addAtCenter}
              onNewService={onNewService}
              onNewApplication={onNewApplication}
              onAddNote={addNote}
              canEdit={layoutEditable}
            />
          )}
          <div className={`nsc-flow${connecting ? ' nsc-connecting' : ''}`} ref={wrapperRef} onDragOver={onDragOver} onDrop={onDrop}>
            {loading && <div className="nsc-overlay text-muted">{t('Loading canvas…')}</div>}
            {!loading && nodes.length === 0 && (
              <div className="nsc-overlay nsc-empty text-muted">
                <div>
                  {layoutEditable
                    ? t('The canvas is empty. Drag devices, VMs, services or applications here from the sidebar.')
                    : t('The canvas is empty.')}
                  {layoutEditable && (
                    <div className="mt-3">
                      <button type="button" className="btn btn-primary nsc-empty-action" onClick={() => setCanvasWizard(true)}>
                        <i className="mdi mdi-auto-fix" /> {t('Build from NetBox…')}
                      </button>
                      <div className="small mt-1">{t('Site, cluster or tag – placed in columns host → VM → service → application.')}</div>
                    </div>
                  )}
                </div>
              </div>
            )}
            <ReactFlow<CanvasNode, CanvasEdge>
              nodes={displayNodes}
              edges={shownEdges}
              onNodeMouseEnter={hoverEnter}
              onNodeMouseLeave={hoverLeave}
              onNodeDragStart={hoverLeave}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={handleNodesChange}
              onNodeDragStop={onNodeDragStop}
              onBeforeDelete={onBeforeDelete}
              onConnect={onConnect}
              onConnectStart={() => setConnecting(true)}
              onConnectEnd={onConnectEnd}
              connectionRadius={30}
              isValidConnection={isValidConnection}
              connectionMode={ConnectionMode.Loose}
              onEdgeClick={(_, edge) => {
                if (edge.data?.kind === 'flow' || edge.data?.kind === 'portal') {
                  setSelectedFlowId(edge.data.flow.id);
                  setSelectedNodeKey(null);
                  setSelectedCableId(null);
                  setSelectedLinkId(null);
                } else if (edge.data?.kind === 'cable') {
                  setSelectedCableId(edge.id);
                  setSelectedFlowId(null);
                  setSelectedNodeKey(null);
                  setSelectedLinkId(null);
                } else if (edge.data) {
                  setSelectedLinkId(edge.id);
                  setSelectedCableId(null);
                  setSelectedFlowId(null);
                  setSelectedNodeKey(null);
                }
              }}
              onNodeDoubleClick={(_, node) => {
                // A link to another canvas opens it; in the preview any object opens its NetBox page
                if (!isObjectNode(node) || !node.data.desc) return;
                if (node.data.desc.type === 'canvas' || preview) window.location.href = node.data.desc.url;
              }}
              onNodeClick={(_, node) => {
                if (isObjectNode(node)) {
                  setSelectedNodeKey(node.id);
                  setSelectedFlowId(null);
                  setSelectedCableId(null);
                  setSelectedLinkId(null);
                }
              }}
              onPaneClick={() => {
                setSelectedFlowId(null);
                setSelectedNodeKey(null);
                setSelectedCableId(null);
                setSelectedLinkId(null);
              }}
              nodesDraggable={layoutEditable || notesEditable}
              nodesConnectable={!readOnly && (perms.add_connection || perms.change_service)}
              elementsSelectable
              deleteKeyCode={layoutEditable || notesEditable ? ['Delete', 'Backspace'] : null}
              multiSelectionKeyCode={['Meta', 'Control', 'Shift']}
              snapToGrid={snapToGrid}
              snapGrid={[grid, grid]}
              colorMode={colorMode}
              minZoom={0.1}
              maxZoom={2.5}
              onlyRenderVisibleElements={nodes.length > 300}
              // In the preview the mouse wheel scrolls the NetBox page, not the canvas
              zoomOnScroll={!preview}
              preventScrolling={!preview}
            >
              <Background variant={BackgroundVariant.Dots} gap={grid * 2} size={1} />
              {(guides.vertical !== null || guides.horizontal !== null) && (
                <ViewportPortal>
                  {guides.vertical !== null && (
                    <div className="nsc-guide nsc-guide-v" style={{ transform: `translateX(${guides.vertical}px)` }} />
                  )}
                  {guides.horizontal !== null && (
                    <div className="nsc-guide nsc-guide-h" style={{ transform: `translateY(${guides.horizontal}px)` }} />
                  )}
                </ViewportPortal>
              )}
              {footer && drawingBounds && <Footer footer={footer} bounds={drawingBounds} />}
              <Controls showInteractive={false} />
              {stepCount > 0 && (
                <Panel position="bottom-center">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary nsc-play-button"
                    title={playing ? t('Pause the message path') : t('Play the message path')}
                    onClick={() => setPlaying((p) => !p)}
                  >
                    <i className={`mdi ${playing ? 'mdi-pause' : 'mdi-play'}`} />
                    {' '}{t('Message path ({count} steps)', { count: stepCount })}
                  </button>
                </Panel>
              )}
              {minimap && !preview && <MiniMap pannable zoomable nodeStrokeWidth={2} />}
            </ReactFlow>
          </div>
          {!preview && connectionsOpen && (
            <ConnectionList
              key={listFilter.n}
              initialFilter={listFilter.filter}
              colorOf={(id) => lineColor(edgeStyles, id)}
              flows={canvasFlows}
              describe={descriptorFor}
              selectedFlowId={selectedFlowId}
              onSelect={(f) => {
                setSelectedNodeKey(null);
                setSelectedFlowId(f.id);
                void fitView({ nodes: [{ id: f.source }, { id: f.target }], maxZoom: 1.2, duration: 400 });
              }}
              onClose={() => setConnectionsOpen(false)}
              onChanged={() => void refreshGraph()}
              hidden={!!(selectedFlow || selectedCable || selectedNodeDesc)}
            />
          )}
          {!preview && selectedCable?.wireless && !selectedFlow && (
            <WirelessPanel
              key={selectedCable.id}
              link={selectedCable}
              describe={descriptorFor}
              onClose={() => setSelectedCableId(null)}
              onChanged={() => void refreshGraph()}
            />
          )}
          {!preview && selectedCable && !selectedCable.wireless && !selectedFlow && (
            <CablePanel
              key={selectedCable.id + selectedCable.cable_ids.join(',')}
              cable={selectedCable}
              describe={descriptorFor}
              onClose={() => setSelectedCableId(null)}
              onChanged={() => void refreshGraph()}
            />
          )}
          {!preview && selectedFlow && (
            <EdgePanel
              key={selectedFlow.id}
              flow={selectedFlow}
              edgeStyle={edgeStyles[String(selectedFlow.id)]}
              onEdgeStyle={(update) => setEdgeStyle(selectedFlow.id, update)}
              source={descriptorFor(selectedFlow.source)}
              target={descriptorFor(selectedFlow.target)}
              onClose={() => setSelectedFlowId(null)}
              onChanged={() => void refreshGraph()}
              groupSuggestions={[...new Set([...graphEdges.flows, ...(graphEdges.portals ?? []).map((p) => p.flow)]
                .filter((f) => (selectedFlow.kind === 'proxy' ? f.target === selectedFlow.target : f.source === selectedFlow.source))
                .map((f) => f.redundancy_group ?? '')
                .filter(Boolean))]}
            />
          )}
          {preview && selectedNodeDesc && (
            <PreviewCard
              desc={selectedNodeDesc}
              editorUrl={config.urls.editor ?? `${config.urls.canvas}editor/`}
              onClose={() => setSelectedNodeKey(null)}
            />
          )}
          {!preview && !selectedFlow && selectedNodeDesc && (
            <NodePanel
              key={selectedNodeDesc.key}
              desc={selectedNodeDesc}
              flows={graphEdges.flows}
              portals={graphEdges.portals ?? []}
              cables={graphEdges.cables ?? []}
              describe={descriptorFor}
              layoutEditable={layoutEditable}
              networkColor={networkColors.get(selectedNodeDesc.key) ?? ''}
              onNetworkColor={(color) => setNodeColor(selectedNodeDesc.key, color)}
              impactActive={impactRoots.includes(selectedNodeDesc.key)}
              scenarioSize={impactRoots.length}
              onProxyWizard={!readOnly && perms.add_connection
                && (selectedNodeDesc.type === 'service' || selectedNodeDesc.type === 'application')
                && (looksLikeProxy(selectedNodeDesc.name, selectedNodeDesc.service?.parent_name)
                  || graphEdges.flows.some((f) => f.source === selectedNodeDesc.key && f.kind === 'proxy'))
                ? () => setProxyWizard(selectedNodeDesc)
                : undefined}
              onAddToImpact={() => {
                setImpactRoots((r) => (r.includes(selectedNodeDesc.key) ? r : [...r, selectedNodeDesc.key]));
                setAnalysis('impact');
              }}
              onClose={() => setSelectedNodeKey(null)}
              onChanged={() => void refreshGraph()}
              onRemove={() => removeFromCanvas(selectedNodeDesc.key)}
              onSelectFlow={(id) => {
                setSelectedFlowId(id);
                setSelectedNodeKey(null);
              }}
              onSelectObject={focusObject}
              onToggleImpact={() => {
                const key = selectedNodeDesc.key;
                if (impactRoots.includes(key)) {
                  setImpactRoots((r) => r.filter((k) => k !== key));
                } else {
                  setImpactRoots([key]);
                  setAnalysis('impact');
                }
              }}
              onNewService={() => openNewService(selectedNodeDesc.key)}
              onReplace={() => {
                // Save first: the canvas is reloaded from NetBox after the replacement
                void save().then(() => setReplaceTarget(selectedNodeDesc));
              }}
            />
          )}
          {!preview && !selectedFlow && !selectedNodeDesc && analysis && (
            <AnalysisPanel
              tab={analysis}
              onTab={setAnalysis}
              impact={impact}
              roots={impactRoots}
              onSetRoots={setImpactRoots}
              describe={descriptorFor}
              objectKeys={objectKeys}
              edges={graphEdges}
              canvasName={config.canvas.name}
              onSelectObject={focusObject}
              onClose={() => setAnalysis(null)}
              checkCount={openIssueCount(issues)}
              compareContent={(
                <RevisionCompare diff={revisionDiff} onDiff={setRevisionDiff} onSelectObject={focusObject} />
              )}
              checkContent={(
                <DataCheck
                  issues={issues}
                  onSelectObject={focusObject}
                  onSelectFlow={(id) => {
                    setSelectedFlowId(id);
                    setSelectedNodeKey(null);
                  }}
                  onFixed={() => void refreshGraph()}
                />
              )}
            />
          )}
        </div>
        <div className="nsc-legend small text-muted">
          <span><span className="nsc-legend-line active" /> {t('active')}</span>
          <span><span className="nsc-legend-line planned" /> {t('planned')}</span>
          <span><span className="nsc-legend-line disabled" /> {t('disabled')}</span>
          <span><span className="nsc-legend-line runs-on" /> {t('runs on')}</span>
          <span><span className="nsc-legend-line part-of" /> {t('belongs to')}</span>
          {!!graphEdges.in_cluster?.length && (
            <span><span className="nsc-legend-line in-cluster" /> {t('in cluster')}</span>
          )}
          {showCables && graphEdges.cables?.some((c) => !c.wireless) && (
            <span><span className="nsc-legend-line cable" /> {t('cable')}</span>
          )}
          {showCables && graphEdges.cables?.some((c) => c.wireless) && (
            <span><span className="nsc-legend-line wireless" /> {t('WLAN')}</span>
          )}
          <LineLegend
            flows={canvasFlows}
            styles={edgeStyles}
            networks={legendNetworks}
            editable={!preview && layoutEditable && canSaveLayout}
            onRecolor={(ids, color) => { for (const id of ids) setEdgeStyle(id, { color }); }}
            onShow={(group) => {
              setSelectedFlowId(null);
              setSelectedNodeKey(null);
              setListFilter((f) => ({ filter: { protocol: group.protocol || undefined, color: group.color }, n: f.n + 1 }));
              setConnectionsOpen(true);
            }}
            onSelectNetwork={focusObject}
          />
          {impact && (
            <>
              <span><span className="nsc-legend-dot" style={{ background: '#d63939' }} /> {t('fails with it')}</span>
              <span><span className="nsc-legend-dot" style={{ background: '#f76707' }} /> {t('affected (depends on it)')}</span>
              <span><span className="nsc-legend-dot" style={{ background: '#f59f00' }} /> {t('unreachable (behind a failed proxy or switch)')}</span>
              {impact.degraded.size > 0 && (
                <span><span className="nsc-legend-dot" style={{ background: '#fab005' }} /> {t('degraded (cluster lost some hosts)')}</span>
              )}
            </>
          )}
          {preview ? (
            <a className="ms-auto btn btn-sm btn-primary" href={safeHref(config.urls.editor ?? `${config.urls.canvas}editor/`)}>
              <i className="mdi mdi-pencil-ruler" /> {t('Open editor')}
            </a>
          ) : (
            <span className="ms-auto">{t('Tip: click a node or connection to edit it')}</span>
          )}
        </div>
        {pendingConnect && (
          <ConnectDialog
            source={pendingConnect.source}
            target={pendingConnect.target}
            onClose={() => setPendingConnect(null)}
            describe={descriptorFor}
            flows={graphEdges.flows}
            onDone={async ({ connectionId, message }) => {
              const { source, target, ends } = pendingConnect;
              const derived = (e: GraphResponse['edges']) => [...(e.cables ?? []), ...e.runs_on];
              const lineId = (e: { id: string; source: string; target: string }) => `${e.id}|${e.source}|${e.target}`;
              const before = new Set(derived(graphEdges).map(lineId));
              setPendingConnect(null);
              notify(message, 'success');
              const g = await refreshGraph();
              const canStyle = layoutEditable && canSaveLayout;
              // A new cable or "runs on" line keeps the dots it was drawn between, like a connection below
              if (!connectionId && g && canStyle && (ends.from || ends.to)) {
                const line = derived(g.edges).find((e) => !before.has(lineId(e))
                  && [e.source, e.target].includes(source.key) && [e.source, e.target].includes(target.key));
                if (line) setEdgeStyle(line.id, endsForLine(source.key, line, ends));
              }
              if (connectionId) {
                setSelectedFlowId(connectionId);
                // Same colour as the other lines of its protocol, when they all share one
                const created = g?.edges.flows.find((f) => f.id === connectionId);
                const color = g && created && !edgeStylesRef.current[String(connectionId)]?.color
                  ? inheritedColor(g.edges.flows, edgeStylesRef.current, created) : '';
                if (canStyle && (color || ends.from || ends.to)) {
                  setEdgeStyle(connectionId, { ...ends, ...(color ? { color } : {}) });
                }
              }
            }}
          />
        )}
        {canvasWizard && (
          <CanvasWizard
            initial={{ site_id: config.canvas.site_id, cluster_id: config.canvas.cluster_id }}
            present={placedKeys}
            onClose={() => setCanvasWizard(false)}
            onApply={(result) => {
              setCanvasWizard(false);
              applyScaffold(result);
            }}
          />
        )}
        {proxyWizard && (
          <ProxyWizard
            proxy={proxyWizard}
            candidates={searchable}
            flows={graphEdges.flows}
            describe={descriptorFor}
            onClose={() => setProxyWizard(null)}
            onDone={(count) => {
              setProxyWizard(null);
              notify(t('{count} proxy connection(s) created.', { count }), 'success');
              void refreshGraph();
            }}
          />
        )}
        {newService && (
          <NewServiceModal
            initialParent={newService.parent}
            onClose={() => setNewService(null)}
            onCreated={onServiceCreated}
          />
        )}
        {importing && (
          <ImportModal
            onClose={() => setImporting(false)}
            onImported={(summary) => {
              setImporting(false);
              setSelectedNodeKey(null);
              setSelectedFlowId(null);
              setImpactRoots([]);
              notify(t('Imported: {nodes} node(s) added, {removed} removed, {connections} connection(s) added.', {
                nodes: summary.nodes.added, removed: summary.nodes.removed, connections: summary.connections.added,
              }), 'success');
              void initialLoad();
            }}
          />
        )}
        {replaceTarget && (
          <ReplaceModal
            desc={replaceTarget}
            onClose={() => setReplaceTarget(null)}
            onReplaced={(result) => {
              setReplaceTarget(null);
              setSelectedNodeKey(null);
              setImpactRoots((r) => r.filter((k) => k !== replaceTarget.key));
              notify(t('Replaced on {canvases} canvas(es); {connections} connection(s) and {hops} hop(s) moved.', {
                canvases: result.canvases, connections: result.connections, hops: result.hops,
              }), 'success');
              void initialLoad();
            }}
          />
        )}
        {newApplication && (
          <NewApplicationModal
            initialServices={newApplication.services}
            onClose={() => setNewApplication(null)}
            onCreated={onApplicationCreated}
          />
        )}
        <div className="nsc-toasts">
          {toasts.map((toast) => (
            <div key={toast.id} className={`alert alert-${toast.kind} py-2 px-3 mb-2 shadow-sm`}>{toast.message}</div>
          ))}
        </div>
      </div>
    </EditorContext.Provider>
  );
}

export function App({ config }: { config: EditorConfig }) {
  return (
    <ReactFlowProvider>
      <Editor config={config} />
    </ReactFlowProvider>
  );
}
