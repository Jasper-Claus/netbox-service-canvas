"""
Server-drawn SVG of a canvas for the share image link: groups, notes, object cards and lines in the editor's light
style (status-coloured edge, icon, name, type tag, details; connection colours and labels). It is drawn from the saved
layout on every request, so it is always current, and stays small (no fonts or styles embedded, icons as paths).
"""

import re
from xml.sax.saxutils import escape

from . import graph
from .mdi_paths import PATHS

NODE_W = 220
NODE_MIN_H = 56
PADDING = 40
FONT = "Inter, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"
MONO = "'JetBrains Mono', Menlo, Consolas, monospace"

# Colours of NetBox's light and dark theme (Tabler), as used by the editor
PALETTES = {
    "light": {
        "bg": "#ffffff",
        "fg": "#1d273b",
        "muted": "#667382",
        "border": "#dce1e7",
        "card": "#ffffff",
        "card_alt": "#f6f8fb",
        "app": "#faf3fb",
        "net": "#f0f9f8",
        "label_bg": "#ffffff",
        "group_opacity": "0.08",
    },
    "dark": {
        "bg": "#151f2c",
        "fg": "#e6e7e9",
        "muted": "#9aa0ac",
        "border": "#2c3c56",
        "card": "#1b2434",
        "card_alt": "#202b3d",
        "app": "#2a2438",
        "net": "#16302f",
        "label_bg": "#151f2c",
        "group_opacity": "0.14",
    },
}
STATUS_COLORS = {"active": "#2fb344", "planned": "#17a2b8", "disabled": "#9aa0ac"}
DERIVED = {
    "runs_on": {"color": "#9aa0ac", "width": 1.5, "dash": "4 4"},
    "part_of": {"color": "#9c27b0", "width": 2.5, "dash": "1 5"},
    "member_of": {"color": "#0d9488", "width": 1.5, "dash": None},
    "in_cluster": {"color": "#4263eb", "width": 1.5, "dash": "6 3"},
    "cables": {"color": "#7c8aa0", "width": 3, "dash": None},
    "wireless": {"color": "#0ea5e9", "width": 3, "dash": "1 7"},
}
TYPE_LABELS = {
    "device": "Device",
    "virtualmachine": "VM",
    "service": "Service",
    "application": "App",
    "prefix": "Prefix",
    "vlan": "VLAN",
    "ipaddress": "IP",
    "circuit": "Circuit",
    "cluster": "Cluster",
    "canvas": "Canvas",
    "dnsrecord": "DNS",
    "endpoint": "Endpoint",
}
TYPE_ICONS = {
    "device": "mdi-server",
    "virtualmachine": "mdi-monitor",
    "service": "mdi-cog-outline",
    "application": "mdi-apps",
    "prefix": "mdi-ip-network-outline",
    "vlan": "mdi-lan",
    "ipaddress": "mdi-ip-outline",
    "circuit": "mdi-transit-connection-variant",
    "cluster": "mdi-server-network",
    "canvas": "mdi-open-in-app",
    "dnsrecord": "mdi-dns",
    "endpoint": "mdi-cellphone-link",
}
# NetBox ColorChoices names used by status choices (Tabler palette)
# Title block below the drawing (Canvas.show_footer); same layout as the editor's footer
FOOTER_GAP = 24
FOOTER_H = 48
FOOTER_MIN_W = 560
# (field, label, share of the width); empty fields other than the title are left out
FOOTER_CELLS = (
    ("title", "Title", 3),
    ("site", "Site", 2),
    ("address", "Address", 3),
    ("author", "Author", 2),
    ("revision", "Revision", 1),
    ("date", "Date", 1.4),
)
NAMED_COLORS = {
    "green": "#2fb344",
    "red": "#d63939",
    "blue": "#206bc4",
    "cyan": "#17a2b8",
    "teal": "#0ca678",
    "orange": "#f76707",
    "yellow": "#f59f00",
    "purple": "#ae3ec9",
    "gray": "#9aa0ac",
    "grey": "#9aa0ac",
    "black": "#1d273b",
    "white": "#ffffff",
    "indigo": "#4263eb",
    "pink": "#d6336c",
}


def _attr(value):
    return escape(str(value), {'"': "&quot;"})


def _text(value, limit):
    value = str(value or "")
    return escape(value if len(value) <= limit else value[: limit - 1] + "…")


def _color(value, default):
    value = (value or "").strip().lstrip("#")
    if value.lower() in NAMED_COLORS:
        return NAMED_COLORS[value.lower()]
    return (
        f"#{value}"
        if len(value) == 6 and all(c in "0123456789abcdefABCDEF" for c in value)
        else default
    )


def _wrap(text, width):
    """Split a line of text into lines of at most `width` characters, at spaces where possible."""
    words, lines, current = text.split(" "), [], ""
    for word in words:
        while len(word) > width:  # very long words are cut
            if current:
                lines.append(current)
                current = ""
            lines.append(word[:width])
            word = word[width:]
        candidate = f"{current} {word}" if current else word
        if len(candidate) <= width:
            current = candidate
        else:
            lines.append(current)
            current = word
    lines.append(current)
    return lines


def _icon(name, x, y, size, color):
    d = PATHS.get(name) or PATHS["mdi-shape-outline"]
    k = size / 24
    return f'<path transform="translate({x:.1f},{y:.1f}) scale({k:.3f})" d="{d}" fill="{color}"/>'


def _node_style(desc, pal):
    """(fill, status colour, corner radius, accent on top instead of the left edge, icon colour)"""
    status = _color(
        ((desc or {}).get("status") or {}).get("color"), STATUS_COLORS["disabled"]
    )
    kind = (desc or {}).get("type")
    if kind == "service":
        return pal["card_alt"], status, 14, False, status
    if kind == "application":
        return pal["app"], status, 10, True, "#9c27b0"
    if kind in ("prefix", "vlan"):
        return pal["net"], "#0d9488", 6, True, "#0d9488"
    if kind == "dnsrecord":
        return pal["card"], "#e8590c", 6, True, "#e8590c"
    if kind in ("ipaddress", "circuit"):
        return pal["card"], status, 14 if kind == "circuit" else 6, False, "#e8590c"
    return pal["card"], status, 6, False, status


def _details(desc):
    """Lines under the name, like the editor: ports, version, IP, subtitle."""
    if not desc:
        return [("deleted or no permission", False)]
    lines = []
    service = desc.get("service") or {}
    if service.get("ports"):
        ports = ", ".join(str(p) for p in service["ports"])
        lines.append(
            (
                service.get("ports_label")
                or f"{service.get('protocol_label', '')} {ports}",
                False,
            )
        )
    app = desc.get("application") or {}
    if app.get("version"):
        lines.append((f"v{app['version']}", False))
    if desc.get("primary_ip"):
        lines.append((desc["primary_ip"], True))
    if desc.get("subtitle") and not app:
        lines.append((desc["subtitle"], False))
    return lines[:3]


def _node_icon(desc):
    if not desc:
        return "mdi-help-circle-outline"
    if (desc.get("ip") or {}).get("role") == "vip":
        return "mdi-scale-balance"
    return (
        (desc.get("application") or {}).get("icon")
        or desc.get("icon")
        or TYPE_ICONS.get(desc.get("type"), "mdi-shape-outline")
    )


LANE_GAP = 16
STEP_SECONDS = 1.4


def _facing(box, toward):
    """Side of a box (x, y, w, h) facing a point, like the editor (ends.ts)."""
    x, y, w, h = box
    dx = (toward[0] - (x + w / 2)) / max(w, 1)
    dy = (toward[1] - (y + h / 2)) / max(h, 1)
    if abs(dx) >= abs(dy):
        return "right" if dx >= 0 else "left"
    half = "left" if toward[0] < x + w / 2 else "right"
    return f"bottom-{half}" if dy >= 0 else f"top-{half}"


def _anchor(box, side, shift=0):
    """One of the six points of a box (ends.ts anchorPoint), moved `shift` px along its edge."""
    x, y, w, h = box
    edge, _, half = side.partition("-")
    if edge in ("top", "bottom"):
        f = {"left": 0.25, "right": 0.75}.get(half, 0.5)
        px = max(x + 6, min(x + w - 6, x + w * f + shift))
        return (px, y if edge == "top" else y + h)
    sy = max(-h / 2 + 6, min(h / 2 - 6, shift))
    return (x, y + h / 2 + sy) if edge == "left" else (x + w, y + h / 2 + sy)


def _label_fraction(lane, source, target):
    """Where the label of a line sits along it; parallel lines spread their labels (ends.ts labelFraction)."""
    if not lane:
        return 0.5
    forward = sorted((source, target))[0] == source
    return min(0.85, max(0.15, 0.5 + lane * 0.3 * (1 if forward else -1)))


def _along(pts, f):
    """Point at fraction f of the length of a polyline."""
    lengths = [
        ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5 for a, b in zip(pts, pts[1:])
    ]
    rest = sum(lengths) * f
    for (a, b), length in zip(zip(pts, pts[1:]), lengths):
        if rest <= length and length:
            g = rest / length
            return a[0] + (b[0] - a[0]) * g, a[1] + (b[1] - a[1]) * g
        rest -= length
    return pts[len(pts) // 2]


def _center(box):
    return box[0] + box[2] / 2, box[1] + box[3] / 2


def _message_dot(d, color, step, steps):
    """SMIL dot running along the path during its step (same timing as the editor's message path)."""
    dur = (steps + 0.5) * STEP_SECONDS
    start = max(0.0001, (step - 1) * STEP_SECONDS / dur)
    end = min(1, step * STEP_SECONDS / dur)
    return (
        f'<circle r="6" fill="{color}" stroke="#fff" stroke-width="2" opacity="0">'
        f'<animateMotion dur="{dur:.2f}s" repeatCount="indefinite" path="{d}" keyPoints="0;0;1;1" '
        f'keyTimes="0;{start:.4f};{end:.4f};1" calcMode="linear"/>'
        f'<animate attributeName="opacity" dur="{dur:.2f}s" repeatCount="indefinite" values="0;1;0" '
        f'keyTimes="0;{start:.4f};{end:.4f}" calcMode="discrete"/></circle>'
    )


# Same motion as the editor (styles.css); browsers run CSS animations in an SVG shown as <img>, e.g. in a wiki page
ANIMATION_CSS = (
    "<style>"
    "@keyframes f{from{stroke-dashoffset:60}to{stroke-dashoffset:0}}"
    "@keyframes p{0%,100%{stroke-opacity:1}50%{stroke-opacity:.35}}"
    ".flow{animation:f 1.5s linear infinite}.pulse{animation:p 2s ease-in-out infinite}"
    "@media (prefers-reduced-motion:reduce){.flow,.pulse{animation:none}}"
    "</style>"
)


def footer_cells(footer):
    """(label, value, share) of the title-block cells shown for Canvas.footer()."""
    return [
        (label, footer.get(field) or "", share)
        for field, label, share in FOOTER_CELLS
        if field == "title" or footer.get(field)
    ]


def _footer(footer, x, y, width, pal):
    """The title block as SVG: one bordered row of cells, a small label over each value."""
    cells = footer_cells(footer)
    total = sum(share for _, _, share in cells)
    out = [
        f'<rect x="{x:.0f}" y="{y:.0f}" width="{width:.0f}" height="{FOOTER_H}" fill="{pal['card']}" '
        f'stroke="{pal['fg']}" stroke-width="1.5"/>'
    ]
    cx = x
    for i, (label, value, share) in enumerate(cells):
        w = width * share / total
        if i:
            out.append(
                f'<line x1="{cx:.1f}" y1="{y:.0f}" x2="{cx:.1f}" y2="{y + FOOTER_H:.0f}" '
                f'stroke="{pal['fg']}" stroke-width="1"/>'
            )
        size, weight = (15, ' font-weight="600"') if i == 0 else (12, "")
        chars = max(4, int((w - 16) / (size * 0.56)))
        out.append(
            f'<text x="{cx + 8:.1f}" y="{y + 15:.0f}" font-size="9" fill="{pal['muted']}" '
            f'letter-spacing="0.6">{_text(label.upper(), 30)}</text>'
            f'<text x="{cx + 8:.1f}" y="{y + 36:.0f}" font-size="{size}"{weight} fill="{pal['fg']}">'
            f"{_text(value, chars)}</text>"
        )
        cx += w
    return "".join(out)


def canvas_svg(canvas, user, theme="light"):
    """
    The canvas as an SVG document. `user` limits it to the objects that user may view; None means unrestricted
    (the public share image of a canvas, which only ever shows that canvas's own objects). `theme`: "light" or "dark".
    """
    pal = PALETTES.get(theme, PALETTES["light"])
    groups = {g.pk: g for g in canvas.groups.all()}
    nodes = list(canvas.nodes.select_related("object_type"))
    keys = [
        f"{n.object_type.app_label}.{n.object_type.model}:{n.object_id}" for n in nodes
    ]
    descriptors = graph.describe_keys(user, graph.parse_keys(keys))

    boxes = {}
    for node, key in zip(nodes, keys):
        x, y = node.x, node.y
        group = groups.get(node.group_id)
        if group is not None:  # grouped node positions are relative to the group
            x, y = x + group.x, y + group.y
        lines = len(_details(descriptors.get(key)))
        height = max(node.height or 0, NODE_MIN_H, 30 + 15 * max(lines, 1) + 8)
        boxes[key] = (x, y, node.width or NODE_W, height)
    notes = list(canvas.notes.all())

    rects = [(g.x, g.y, g.width, g.height) for g in groups.values()] + list(
        boxes.values()
    )
    rects += [(n.x, n.y, n.width, n.height) for n in notes]
    for style in (
        canvas.edge_styles or {}
    ).values():  # bend points can lie outside the boxes
        for p in (style.get("points") or []) if isinstance(style, dict) else []:
            if (
                isinstance(p, dict)
                and isinstance(p.get("x"), (int, float))
                and isinstance(p.get("y"), (int, float))
            ):
                rects.append((p["x"], p["y"], 0, 0))
    if rects:
        min_x = min(r[0] for r in rects)
        min_y = min(r[1] for r in rects)
        max_x = max(r[0] + r[2] for r in rects)
        max_y = max(r[1] + r[3] for r in rects)
    else:
        min_x, min_y, max_x, max_y = 0, 0, 400, 200
    footer = canvas.footer()
    footer_w = max(max_x - min_x, FOOTER_MIN_W)
    if footer:  # the title block runs along the bottom, at least FOOTER_MIN_W wide
        max_x = max(max_x, min_x + footer_w)
        max_y += FOOTER_GAP + FOOTER_H
    vx, vy = min_x - PADDING, min_y - PADDING
    vw, vh = max_x - min_x + 2 * PADDING, max_y - min_y + 2 * PADDING

    out = [
        # width/height: an <img> of an SVG without them is drawn at 300x150 by some browsers (e.g. in wiki pages)
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{vw:.0f}" height="{vh:.0f}" '
        f'viewBox="{vx:.0f} {vy:.0f} {vw:.0f} {vh:.0f}" font-family="{_attr(FONT)}">',
        None,  # arrowhead markers, filled in once the line colours are known
        f'<rect x="{vx:.0f}" y="{vy:.0f}" width="{vw:.0f}" height="{vh:.0f}" fill="{pal['bg']}"/>',
    ]

    for g in groups.values():
        color = _color(g.color, "#607d8b")
        out.append(
            f'<rect x="{g.x:.0f}" y="{g.y:.0f}" width="{g.width:.0f}" height="{g.height:.0f}" rx="10" '
            f'fill="{color}" fill-opacity="{pal["group_opacity"]}" stroke="{color}" stroke-width="2" '
            f'stroke-dasharray="7 5"/>'
            f'<text x="{g.x + 12:.0f}" y="{g.y + 22:.0f}" font-size="13.5" font-weight="600" fill="{color}">'
            f"{_text(g.name, 60)}</text>"
        )

    visible = [k for k in keys if k in descriptors]
    edges = graph.build_edges(user, visible, descriptors) if visible else {}
    styles = canvas.edge_styles or {}
    markers = {}
    labels = []
    moving = set()
    dots = []
    shown = [
        f
        for f in edges.get("flows", [])
        if f["source"] in boxes and f["target"] in boxes
    ]
    pairs = {}
    for flow in shown:
        pairs.setdefault(tuple(sorted((flow["source"], flow["target"]))), []).append(
            flow["id"]
        )
    lanes = {
        i: (n - (len(ids) - 1) / 2 if len(ids) > 1 else 0)
        for ids in pairs.values()
        for n, i in enumerate(ids)
    }
    max_step = max(
        [int((styles.get(str(f["id"])) or {}).get("step") or 0) for f in shown] or [0]
    )

    def line(
        source,
        target,
        color,
        width=2,
        dash=None,
        arrow=False,
        points=(),
        label=None,
        both=False,
        motion="",
        sides=(None, None),
        lane=0,
        step=0,
    ):
        if source not in boxes or target not in boxes:
            return
        sbox, tbox = boxes[source], boxes[target]
        bends = [(p["x"], p["y"]) for p in points]
        from_side = sides[0] or _facing(sbox, bends[0] if bends else _center(tbox))
        to_side = sides[1] or _facing(tbox, bends[-1] if bends else _center(sbox))
        pts = [
            _anchor(sbox, from_side, lane * LANE_GAP),
            *bends,
            _anchor(tbox, to_side, lane * LANE_GAP),
        ]
        d = "M " + " L ".join(f"{x:.0f},{y:.0f}" for x, y in pts)
        extra = f' stroke-dasharray="{dash}"' if dash else ""
        if motion:
            extra += f' class="{motion}"'
            moving.add(motion)
        if arrow:
            marker = markers.setdefault(color, f"a{len(markers)}")
            extra += f' marker-end="url(#{marker})"'
            if both:
                extra += f' marker-start="url(#{marker})"'
        out.append(
            f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{width}" stroke-linecap="round"'
            f"{extra}/>"
        )
        if step:
            dots.append(_message_dot(d, color, step, max_step))
        if label:
            labels.append((*_along(pts, _label_fraction(lane, source, target)), label))

    for kind, spec in DERIVED.items():
        # Wireless links are entries of "cables"
        links = edges.get("cables" if kind == "wireless" else kind, [])
        for edge in links:
            if kind in ("cables", "wireless") and bool(edge.get("wireless")) != (kind == "wireless"):
                continue
            line(
                edge["source"],
                edge["target"],
                spec["color"],
                spec["width"],
                spec["dash"],
            )

    for flow in edges.get("flows", []):
        style = styles.get(str(flow["id"])) or {}
        color = _color(
            style.get("color"),
            STATUS_COLORS.get(flow["status"], STATUS_COLORS["active"]),
        )
        dash = {"planned": "6 4", "disabled": "2 4"}.get(flow["status"])
        motion = ""
        if style.get("animate") and flow["status"] != "disabled":
            motion = "pulse" if flow.get("direction") == "bi" else "flow"
            dash = dash or ("8 4" if motion == "flow" else None)
        step = int(style.get("step") or 0) if flow["status"] != "disabled" else 0
        label = flow.get("protocol_label") or flow["protocol"].upper()
        if style.get("step"):
            label = f"{style['step']}. {label}"
        if flow.get("port"):
            label += f" {flow['port']}"
        if flow.get("data_description"):
            label += f" · {flow['data_description']}"
        line(
            flow["source"],
            flow["target"],
            color,
            2,
            dash,
            True,
            style.get("points") or (),
            label,
            both=flow.get("direction") == "bi",
            motion=motion,
            sides=(style.get("from"), style.get("to")),
            lane=lanes.get(flow["id"], 0),
            step=step,
        )

    # Connections to linked canvases: one line per object → link node, labelled with the far objects
    portal_groups = {}
    for portal in edges.get("portals", []):
        portal_groups.setdefault((portal["source"], portal["target"]), []).append(
            portal
        )
    for (source, target), group in portal_groups.items():
        status = (
            "active"
            if any(p["flow"]["status"] == "active" for p in group)
            else group[0]["flow"]["status"]
        )
        names = sorted({p["far_name"] for p in group})
        if len(group) == 1:
            flow = group[0]["flow"]
            port = f" {flow['port']}" if flow.get("port") else ""
            text = f"↗ {names[0]} · {flow.get('protocol_label') or flow['protocol'].upper()}{port}"
        else:
            text = f"↗ {', '.join(names[:3])}{' …' if len(names) > 3 else ''} ({len(group)})"
        # Bends/sides/color drawn in the editor are stored under the connection id (first styled one of the group)
        style = next(
            (styles[str(p["flow"]["id"])] for p in group if styles.get(str(p["flow"]["id"]))),
            {},
        )
        line(
            source,
            target,
            _color(style.get("color"), STATUS_COLORS.get(status, STATUS_COLORS["active"])),
            2,
            "10 5",
            True,
            style.get("points") or (),
            label=text,
            sides=(style.get("from"), style.get("to")),
        )

    for x, y, text in labels:
        label = _text(text, 48)
        width = min(len(text), 48) * 6.1 + 10
        out.append(
            f'<rect x="{x - width / 2:.0f}" y="{y - 9:.0f}" width="{width:.0f}" height="17" rx="3" '
            f'fill="{pal['label_bg']}" fill-opacity="0.92"/>'
            f'<text x="{x:.0f}" y="{y + 4:.0f}" font-size="11" text-anchor="middle" fill="{pal['fg']}">{label}</text>'
        )

    for key, (x, y, w, h) in boxes.items():
        desc = descriptors.get(key)
        fill, status, radius, top_accent, accent = _node_style(desc, pal)
        name = desc["name"] if desc else "Not available"
        ip_role = ((desc or {}).get("ip") or {}).get("role")
        tag = (
            "VIP" if ip_role == "vip" else TYPE_LABELS.get((desc or {}).get("type"), "")
        )
        parts = [
            f"<g><title>{_attr(name)}</title>",
            f'<rect x="{x:.0f}" y="{y:.0f}" width="{w:.0f}" height="{h:.0f}" rx="{radius}" fill="{fill}" '
            f'stroke="{pal['border']}"/>',
        ]
        if top_accent:
            parts.append(
                f'<path d="M {x + radius:.0f},{y + 1.5:.1f} H {x + w - radius:.0f}" stroke="{status}" '
                f'stroke-width="4" stroke-linecap="round"/>'
            )
        else:
            inset = min(radius, 6)
            parts.append(
                f'<path d="M {x + 1.5:.1f},{y + inset:.0f} V {y + h - inset:.0f}" stroke="{status}" '
                f'stroke-width="4" stroke-linecap="round"/>'
            )
        parts.append(_icon(_node_icon(desc), x + 11, y + 9, 16, accent))
        name_room = int((w - 40 - 6 * len(tag)) / 7.4)
        parts.append(
            f'<text x="{x + 32:.0f}" y="{y + 22:.0f}" font-size="13" font-weight="600" fill="{pal['fg']}">'
            f"{_text(name, max(8, name_room))}</text>"
        )
        if tag:
            parts.append(
                f'<text x="{x + w - 8:.0f}" y="{y + 21:.0f}" font-size="10" text-anchor="end" '
                f'fill="{pal['muted']}">{_text(tag, 10)}</text>'
            )
        for i, (text, mono) in enumerate(_details(desc)):
            family = f' font-family="{_attr(MONO)}"' if mono else ""
            parts.append(
                f'<text x="{x + 12:.0f}" y="{y + 40 + i * 15:.0f}" font-size="11.5" fill="{pal['muted']}"'
                f"{family}>{_text(text, int((w - 20) / 6.3))}</text>"
            )
        parts.append("</g>")
        out.append("".join(parts))

    for n in notes:
        color = _color(n.color, "#ffe082")
        per_line = max(8, int((n.width - 20) / 6.6))
        text_lines = []
        for paragraph in (n.text or "").strip().splitlines() or [""]:
            text_lines.extend(
                _wrap(paragraph, per_line)
            )  # notes wrap like in the editor
        max_lines = max(1, int((n.height - 16) / 16))
        if len(text_lines) > max_lines:
            text_lines = text_lines[: max_lines - 1] + [
                text_lines[max_lines - 1].rstrip() + " …"
            ]
        body = "".join(
            f'<tspan x="{n.x + 11:.0f}" dy="{0 if i == 0 else 16}">{_text(t, per_line + 2)}</tspan>'
            for i, t in enumerate(text_lines)
        )
        out.append(
            f'<rect x="{n.x:.0f}" y="{n.y:.0f}" width="{n.width:.0f}" height="{n.height:.0f}" rx="4" fill="{color}"/>'
            f'<text x="{n.x + 11:.0f}" y="{n.y + 22:.0f}" font-size="13" fill="#2b2b2b">{body}</text>'
        )

    if footer:
        out.append(_footer(footer, min_x, max_y - FOOTER_H, footer_w, pal))
    out.extend(dots)  # message path on top of everything
    out[1] = (
        "<defs>"
        + "".join(
            f'<marker id="{marker}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" '
            f'orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="{color}"/></marker>'
            for color, marker in markers.items()
        )
        + (ANIMATION_CSS if moving else "")
        + "</defs>"
    )
    out.append("</svg>")
    return "\n".join(out)


def scale(svg, width):
    """Set the displayed width of an SVG made by canvas_svg() (height follows, the drawing is scaled, not cropped)."""
    match = re.match(r'<svg [^>]*width="(\d+)" height="(\d+)"', svg)
    if not match:
        return svg
    old_w, old_h = int(match.group(1)), int(match.group(2))
    height = round(old_h * width / old_w) if old_w else old_h
    return svg.replace(
        f'width="{old_w}" height="{old_h}"', f'width="{width}" height="{height}"', 1
    )
