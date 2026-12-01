"""
Server-side SVG thumbnail of a canvas: groups, notes and object boxes at their stored positions, and the lines between
them (connections and the derived "runs on" / "member of" / cable lines). It is drawn from the saved layout, so it is
always current and needs no browser rendering or stored image. Shown on the canvas detail page.
"""
from xml.sax.saxutils import escape

from . import graph

NODE_W = 220
NODE_H = 64
PADDING = 40

TYPE_FILLS = {
    'device': '#d0ebff',
    'virtualmachine': '#d3f9d8',
    'service': '#fff3bf',
    'application': '#eebefa',
    'prefix': '#c3fae8',
    'vlan': '#c3fae8',
    'ipaddress': '#ffe8cc',
    'circuit': '#ffe8cc',
}
FLOW_COLORS = {'active': '#2f9e44', 'planned': '#1c7ed6', 'disabled': '#868e96'}
DERIVED_COLORS = {'runs_on': '#868e96', 'part_of': '#9c27b0', 'member_of': '#0d9488', 'cables': '#7c8aa0'}


def _attr(value):
    return escape(str(value), {'"': '&quot;'})


def _text(value, limit):
    value = str(value or '')
    return escape(value if len(value) <= limit else value[: limit - 1] + '…')


# NetBox ColorChoices names used by status choices
NAMED_COLORS = {
    'green': '#2fb344', 'red': '#d63939', 'blue': '#206bc4', 'cyan': '#17a2b8', 'teal': '#0ca678',
    'orange': '#f76707', 'yellow': '#f59f00', 'purple': '#ae3ec9', 'gray': '#868e96', 'grey': '#868e96',
    'black': '#1d273b', 'white': '#ffffff', 'indigo': '#4263eb', 'pink': '#d6336c',
}


def _color(value, default):
    value = (value or '').strip().lstrip('#')
    if value.lower() in NAMED_COLORS:
        return NAMED_COLORS[value.lower()]
    return f'#{value}' if len(value) == 6 and all(c in '0123456789abcdefABCDEF' for c in value) else default


def canvas_svg(canvas, user):
    """Return the thumbnail of `canvas` as an SVG document, restricted to the objects `user` may view."""
    groups = {g.pk: g for g in canvas.groups.all()}
    boxes = {}  # key -> (x, y, w, h)
    nodes = list(canvas.nodes.select_related('object_type'))
    keys = [f'{n.object_type.app_label}.{n.object_type.model}:{n.object_id}' for n in nodes]
    descriptors = graph.describe_keys(user, graph.parse_keys(keys))

    for node, key in zip(nodes, keys):
        x, y = node.x, node.y
        group = groups.get(node.group_id)
        if group is not None:  # grouped node positions are relative to the group
            x, y = x + group.x, y + group.y
        boxes[key] = (x, y, node.width or NODE_W, node.height or NODE_H)
    notes = list(canvas.notes.all())

    rects = [(g.x, g.y, g.width, g.height) for g in groups.values()]
    rects += list(boxes.values())
    rects += [(n.x, n.y, n.width, n.height) for n in notes]
    if not rects:
        min_x, min_y, max_x, max_y = 0, 0, 400, 200
    else:
        min_x = min(r[0] for r in rects)
        min_y = min(r[1] for r in rects)
        max_x = max(r[0] + r[2] for r in rects)
        max_y = max(r[1] + r[3] for r in rects)
    vx, vy = min_x - PADDING, min_y - PADDING
    vw, vh = max_x - min_x + 2 * PADDING, max_y - min_y + 2 * PADDING

    out = [
        # width/height: an <img> of an SVG without them is drawn at 300x150 by some browsers (e.g. in wiki pages)
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{vw:.0f}" height="{vh:.0f}" '
        f'viewBox="{vx:.0f} {vy:.0f} {vw:.0f} {vh:.0f}" '
        f'font-family="Helvetica, Arial, sans-serif">',
        None,  # placeholder for the arrowhead markers, filled in once the line colours are known
        f'<rect x="{vx:.0f}" y="{vy:.0f}" width="{vw:.0f}" height="{vh:.0f}" fill="#ffffff"/>',
    ]
    for g in groups.values():
        color = _color(g.color, '#868e96')
        out.append(
            f'<rect x="{g.x:.0f}" y="{g.y:.0f}" width="{g.width:.0f}" height="{g.height:.0f}" rx="10" '
            f'fill="{color}" fill-opacity="0.06" stroke="{color}" stroke-dasharray="8 5" stroke-width="2"/>'
        )
        out.append(
            f'<text x="{g.x + 12:.0f}" y="{g.y + 24:.0f}" font-size="16" font-weight="bold" fill="{color}">'
            f'{_text(g.name, 40)}</text>'
        )

    # Lines below the boxes: out on the right side of the source, in on the left side of the target
    visible = [k for k in keys if k in descriptors]
    edges = graph.build_edges(user, visible, descriptors) if visible else {}
    styles = canvas.edge_styles or {}

    markers = {}

    def line(source, target, color, dashed=False, arrow=False, points=()):
        if source not in boxes or target not in boxes:
            return
        sx, sy, sw, sh = boxes[source]
        tx, ty, _tw, th = boxes[target]
        path = [(sx + sw, sy + sh / 2), *[(p['x'], p['y']) for p in points], (tx, ty + th / 2)]
        d = 'M ' + ' L '.join(f'{x:.0f},{y:.0f}' for x, y in path)
        extra = ' stroke-dasharray="6 4"' if dashed else ''
        if arrow:
            marker = markers.setdefault(color, f'a{len(markers)}')
            extra += f' marker-end="url(#{marker})"'
        out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="2"{extra}/>')

    for kind in ('cables', 'runs_on', 'part_of', 'member_of'):
        for edge in edges.get(kind, []):
            line(edge['source'], edge['target'], DERIVED_COLORS[kind], dashed=kind != 'cables')
    # Connections to linked canvases: one line per object → link node, labelled with the far objects
    labels = []
    portal_groups = {}
    for portal in edges.get('portals', []):
        portal_groups.setdefault((portal['source'], portal['target']), []).append(portal)
    for (source, target), group in portal_groups.items():
        status = 'active' if any(p['flow']['status'] == 'active' for p in group) else group[0]['flow']['status']
        color = FLOW_COLORS.get(status, FLOW_COLORS['active'])
        line(source, target, color, dashed=True, arrow=True)
        if source in boxes and target in boxes:
            sx, sy, sw, sh = boxes[source]
            tx, ty, _tw, th = boxes[target]
            x1, y1, x2, y2 = sx + sw, sy + sh / 2, tx, ty + th / 2
            names = sorted({p['far_name'] for p in group})
            if len(group) == 1:
                flow = group[0]['flow']
                port = f" {flow['port']}" if flow.get('port') else ''
                text = f"↗ {names[0]} · {flow.get('protocol_label') or flow['protocol']}{port}"
            else:
                text = f"↗ {', '.join(names[:3])}{' …' if len(names) > 3 else ''} ({len(group)})"
            labels.append((x1 + (x2 - x1) * 0.6, y1 + (y2 - y1) * 0.6 - 5, color, text))
    for flow in edges.get('flows', []):
        style = styles.get(str(flow['id'])) or {}
        color = _color(style.get('color'), FLOW_COLORS.get(flow['status'], FLOW_COLORS['active']))
        line(flow['source'], flow['target'], color, dashed=flow['status'] != 'active', arrow=True,
             points=style.get('points') or ())

    for x, y, color, text in labels:
        label = _text(text, 48)
        # white halo first, then the text (paint-order is not supported everywhere)
        out.append(f'<text x="{x:.0f}" y="{y:.0f}" font-size="11" text-anchor="middle" fill="#ffffff" '
                   f'stroke="#ffffff" stroke-width="4">{label}</text>')
        out.append(f'<text x="{x:.0f}" y="{y:.0f}" font-size="11" text-anchor="middle" fill="{color}">{label}</text>')

    for key, (x, y, w, h) in boxes.items():
        desc = descriptors.get(key)
        fill = TYPE_FILLS.get(desc['type'], '#f1f3f5') if desc else '#f1f3f5'
        status = (desc or {}).get('status') or {}
        stroke = _color(status.get('color'), '#495057')
        name = desc['name'] if desc else key
        sub = (desc.get('primary_ip') or desc.get('subtitle') or '') if desc else ''
        out.append(
            f'<g><title>{_attr(name)}</title>'
            f'<rect x="{x:.0f}" y="{y:.0f}" width="{w:.0f}" height="{h:.0f}" rx="8" fill="{fill}" '
            f'stroke="{stroke}" stroke-width="2"/>'
            f'<text x="{x + 12:.0f}" y="{y + 26:.0f}" font-size="15" font-weight="bold" fill="#1d273b">'
            f'{_text(name, 24)}</text>'
            f'<text x="{x + 12:.0f}" y="{y + 46:.0f}" font-size="12" fill="#495057">{_text(sub, 28)}</text></g>'
        )
    for n in notes:
        color = _color(n.color, '#fff3bf')
        first = (n.text or '').strip().splitlines()[0] if (n.text or '').strip() else ''
        out.append(
            f'<rect x="{n.x:.0f}" y="{n.y:.0f}" width="{n.width:.0f}" height="{n.height:.0f}" rx="4" fill="{color}" '
            f'stroke="#e0c97f"/>'
            f'<text x="{n.x + 10:.0f}" y="{n.y + 22:.0f}" font-size="13" fill="#5c4b00">{_text(first, 28)}</text>'
        )
    out[1] = '<defs>' + ''.join(
        f'<marker id="{marker}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" '
        f'orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="{color}"/></marker>'
        for color, marker in markers.items()
    ) + '</defs>'
    out.append('</svg>')
    return '\n'.join(out)


def scale(svg, width):
    """Set the displayed width of an SVG made by canvas_svg() (height follows, the drawing is scaled, not cropped)."""
    import re
    match = re.match(r'<svg [^>]*width="(\d+)" height="(\d+)"', svg)
    if not match:
        return svg
    old_w, old_h = int(match.group(1)), int(match.group(2))
    height = round(old_h * width / old_w) if old_w else old_h
    return svg.replace(f'width="{old_w}" height="{old_h}"', f'width="{width}" height="{height}"', 1)
