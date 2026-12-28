"""
Export a canvas as YAML that can be edited as text and imported again.

Objects are named, not numbered: `vm: ucce15pg1a`, `prefix: 10.156.20.0/24`, `service: grafana@nas`. Where a name is
not unique, a qualifier follows after "@" (device@site, vm@cluster, prefix@vrf, …). Positions are absolute canvas
coordinates (also for nodes in a group). Connections between objects on the canvas are included with their line
routing.

Import replaces the canvas layout (groups, nodes, notes, line routing) with the file and creates or updates the
connections in it. Connections that are not in the file are left alone, never deleted. A dry run reports what would
change and rolls everything back. Every write goes through snapshot() + full_clean() + save() (changelog).
"""

import re
from collections import Counter

import yaml
from django.contrib.contenttypes.models import ContentType
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils.translation import gettext as _
from rest_framework.exceptions import PermissionDenied, ValidationError

from . import graph, kubernetes
from .constants import EDGE_SIDES, OPTIONAL_NODE_TYPES
from .models import (Canvas, CanvasGroup, CanvasNode, CanvasNote,
                     ConnectionHop, ServiceConnection)

FORMAT_VERSION = 1
CHANGELOG_MESSAGE = "Canvas imported from YAML"

# YAML key per object type
KINDS = {
    "dcim.device": "device",
    "virtualization.virtualmachine": "vm",
    "ipam.service": "service",
    "netbox_service_canvas.application": "application",
    "ipam.prefix": "prefix",
    "ipam.vlan": "vlan",
    "ipam.ipaddress": "ip",
    "circuits.circuit": "circuit",
    "virtualization.cluster": "cluster",
    "netbox_service_canvas.canvas": "canvas",
    "netbox_vitalqip.dnsrecord": "dnsrecord",
    "netbox_endpoints.endpoint": "endpoint",
    "dcim.interface": "interface",
    "virtualization.vminterface": "vminterface",
    "ipam.vrf": "vrf",
    "vpn.tunnel": "tunnel",
}
LABELS = {kind: label for label, kind in KINDS.items()}
# Custom objects (Kubernetes clusters, nodes, namespaces, …): "custom_object: <type slug>/<name>"
CUSTOM_OBJECT = "custom_object"
OPTIONAL_LABELS = {f"{app}.{model}" for app, model in OPTIONAL_NODE_TYPES}
# Their names already carry the host ("grafana@nas", "eth0@server1")
HOST_QUALIFIED = ("ipam.service", "dcim.interface", "virtualization.vminterface")
CONNECTION_FIELDS = (
    "protocol",
    "port",
    "direction",
    "kind",
    "status",
    "redundancy_group",
    "data_description",
    "description",
)


# ---------------------------------------------------------------------------------------------------------------------
# Naming objects
# ---------------------------------------------------------------------------------------------------------------------


def _base_name(label, obj):
    if kubernetes.is_custom(label):
        return str(obj)
    if label == "ipam.service":
        return f"{obj.name}@{obj.parent}" if obj.parent is not None else obj.name
    if label == "ipam.prefix":
        return str(obj.prefix)
    if label == "ipam.ipaddress":
        return str(obj.address)
    if label == "circuits.circuit":
        return obj.cid
    if label in ("dcim.interface", "virtualization.vminterface"):
        return f"{obj.name}@{obj.parent_object}"
    if label == "netbox_endpoints.endpoint":
        return obj.name or obj.mac_address
    return obj.name


def _qualifier(label, obj):
    if kubernetes.is_custom(label):
        found = kubernetes.sources()
        return kubernetes.cluster_name(obj, found[label], {key: source.role for key, source in found.items()})
    if label == "dcim.device":
        return obj.site.slug if obj.site_id else ""
    if label == "virtualization.virtualmachine":
        return obj.cluster.name if obj.cluster_id else ""
    if label == "virtualization.cluster":
        return obj.group.name if obj.group_id else ""
    if label in ("ipam.prefix", "ipam.ipaddress"):
        return obj.vrf.name if obj.vrf_id else ""
    if label == "ipam.vlan":
        return f"{obj.vid}"
    if label == "circuits.circuit":
        return obj.provider.slug
    if label == "netbox_endpoints.endpoint":
        return obj.mac_address  # unique
    if label == "netbox_vitalqip.dnsrecord":
        # "@CNAME"; "@MX:mail1.example.com" when the name has several records of that type
        same_type = type(obj).objects.filter(name=obj.name, rr_type=obj.rr_type).count()
        return obj.rr_type if same_type <= 1 else f"{obj.rr_type}:{obj.target}"
    return ""


def _queryset(label):
    model = ContentType.objects.get_by_natural_key(*label.split(".")).model_class()
    return model.objects.all()


def _candidates(label, name):
    """Objects of `label` whose base name is `name` (before the qualifier)."""
    if kubernetes.is_custom(label):
        return kubernetes.primary_filter(kubernetes.sources()[label], name)
    qs = _queryset(label)
    if label == "ipam.service":
        service_name, _sep, host = name.partition("@")
        found = [
            s for s in qs.filter(name=service_name) if not host or str(s.parent) == host
        ]
        return found
    if label == "ipam.prefix":
        return list(qs.filter(prefix=name))
    if label == "ipam.ipaddress":
        return list(qs.filter(address=name))
    if label == "circuits.circuit":
        return list(qs.filter(cid=name))
    if label in ("dcim.interface", "virtualization.vminterface"):
        iface, _sep, host = name.partition("@")
        field = "device__name" if label == "dcim.interface" else "virtual_machine__name"
        return list(qs.filter(name=iface, **{field: host}))
    if label == "netbox_endpoints.endpoint":
        # Named endpoints by name, unnamed ones by MAC address
        return list(qs.filter(name=name)) or list(
            qs.filter(name="", mac_address__iexact=name)
        )
    return list(qs.filter(name=name))


def ref(label, obj):
    """{kind: name} for an object, with "@qualifier" when the base name alone is not unique."""
    name = _base_name(label, obj)
    if label not in HOST_QUALIFIED and len(_candidates(label, name)) > 1:
        qualifier = _qualifier(label, obj)
        if qualifier:
            name = f"{name}@{qualifier}"
    if kubernetes.is_custom(label):
        return {CUSTOM_OBJECT: f"{kubernetes.sources()[label].slug}/{name}"}
    return {KINDS[label]: name}


def resolve(value, user, where):
    """Turn {kind: name} into (label, object); raise ValidationError with `where` in the message."""
    if not isinstance(value, dict) or len(value) != 1:
        raise ValidationError(
            {where: _('Expected one "kind: name" entry, e.g. "vm: ucce15pg1a".')}
        )
    kind, name = next(iter(value.items()))
    label = LABELS.get(kind)
    if kind == CUSTOM_OBJECT:
        slug, _sep, name = str(name).partition("/")
        label = next((key for key, source in kubernetes.sources().items() if source.slug == slug), None)
        if not label:
            message = _('There is no custom object type "{slug}" for clusters, nodes or workloads.')
            raise ValidationError({where: message.format(slug=slug)})
    if not label:
        raise ValidationError({where: _('Unknown kind "{kind}".').format(kind=kind)})
    if label in OPTIONAL_LABELS and label not in graph.MODELS:
        raise ValidationError(
            {
                where: _('"{kind}" needs a plugin that is not installed.').format(
                    kind=kind
                )
            }
        )
    name = str(name)
    found = _candidates(label, name)
    if len(found) != 1 and "@" in name and label not in HOST_QUALIFIED:
        base, _sep, qualifier = name.rpartition("@")
        found = [
            o for o in _candidates(label, base) if _qualifier(label, o) == qualifier
        ]
    model = ContentType.objects.get_by_natural_key(*label.split(".")).model_class()
    visible = (
        set(
            model.objects.restrict(user, "view")
            .filter(pk__in=[o.pk for o in found])
            .values_list("pk", flat=True)
        )
        if found and hasattr(model.objects, "restrict")
        else {o.pk for o in found}
    )
    found = [o for o in found if o.pk in visible]
    if not found:
        raise ValidationError(
            {where: _('{kind} "{name}" not found.').format(kind=kind, name=name)}
        )
    if len(found) > 1:
        message = _('{kind} "{name}" is ambiguous; add "@qualifier".')
        raise ValidationError({where: message.format(kind=kind, name=name)})
    return label, found[0]


# ---------------------------------------------------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------------------------------------------------


def export_canvas(canvas, user):
    """The canvas as a dict ready for yaml.safe_dump()."""
    groups = {g.pk: g for g in canvas.groups.all()}
    group_names = _unique_group_names(groups.values())
    nodes = []
    keys = []
    for node in canvas.nodes.select_related("object_type").prefetch_related("object"):
        label = f"{node.object_type.app_label}.{node.object_type.model}"
        obj = node.object
        if obj is None or not graph.is_node_label(label):
            continue
        x, y = node.x, node.y
        group = groups.get(node.group_id)
        item = ref(label, obj)
        if group is not None:
            x, y = x + group.x, y + group.y
            item["group"] = group_names[group.pk]
        item.update({"x": _num(x), "y": _num(y)})
        if node.width and node.height:
            item.update({"width": _num(node.width), "height": _num(node.height)})
        if node.color:
            item["color"] = node.color
        nodes.append(item)
        keys.append(graph.make_key(label, obj.pk))

    styles = canvas.edge_styles or {}
    connections = []
    by_label = graph.parse_keys(keys)
    if by_label:
        qs = (
            ServiceConnection.objects.restrict(user, "view")
            .filter(
                graph._endpoint_filter(by_label, "source")
                & graph._endpoint_filter(by_label, "target")
            )
            .prefetch_related("source", "target", "hops__object")
        )
        for conn in qs.order_by("pk"):
            if conn.source is None or conn.target is None:
                continue
            item = {
                "source": ref(graph.ct_label(conn.source_type), conn.source),
                "target": ref(graph.ct_label(conn.target_type), conn.target),
            }
            for field in CONNECTION_FIELDS:
                value = getattr(conn, field)
                if value not in ("", None):
                    item[field] = value
            hops = [
                ref(graph.ct_label(h.object_type), h.object)
                for h in conn.hops.order_by("order")
                if h.object
            ]
            if hops:
                item["hops"] = hops
            style = styles.get(str(conn.pk))
            if style:
                line = {}
                if style.get("points"):
                    line["points"] = [
                        [_num(p["x"]), _num(p["y"])] for p in style["points"]
                    ]
                for field in ("color", "line"):
                    if style.get(field):
                        line["shape" if field == "line" else field] = style[field]
                for field in ("animate", "from", "to", "step"):
                    if style.get(field):
                        line[field] = style[field]
                if line:
                    item["line"] = line
            connections.append(item)

    routes = _export_routes(styles, user)

    return {
        "netbox_canvas": FORMAT_VERSION,
        "canvas": {
            "name": canvas.name,
            "description": canvas.description,
            "footer": {"show": canvas.show_footer},
        },
        "groups": [
            {
                "name": group_names[g.pk],
                "color": g.color,
                "x": _num(g.x),
                "y": _num(g.y),
                "width": _num(g.width),
                "height": _num(g.height),
                **({"collapsed": True} if g.collapsed else {}),
            }
            for g in sorted(groups.values(), key=lambda g: g.pk)
        ],
        "nodes": nodes,
        "notes": [
            {
                "text": n.text,
                "color": n.color,
                "x": _num(n.x),
                "y": _num(n.y),
                "width": _num(n.width),
                "height": _num(n.height),
            }
            for n in canvas.notes.order_by("pk")
        ],
        "connections": connections,
        **({"routes": routes} if routes else {}),
    }


# Routes of derived lines (cables, "runs on", "part of", "member of", "resolves to", "in cluster") in Canvas.edge_styles
# are keyed by edge ids built from primary keys. The export names the objects instead, so a route survives an import
# elsewhere.
DERIVED_KINDS = ("cable", "runs_on", "part_of", "member_of", "resolves_to", "in_cluster", "k8s_node")
# Kinds whose id names one object (the line's other end is derived from it)
SINGLE_OBJECT_KINDS = ("runs_on", "in_cluster")
_KEY = re.compile(r"([a-z_]+\.[a-z0-9_]+):(\d+)")


def _derived_objects(key):
    """(kind, [(label, pk), ...]) of a derived edge id, or None."""
    kind, _sep, rest = key.partition(":")
    if kind not in DERIVED_KINDS or not rest:
        return None
    if kind == "cable":
        a, _sep, b = rest.partition("-")
        if not (a.isdigit() and b.isdigit()):
            return None
        return kind, [("dcim.device", int(a)), ("dcim.device", int(b))]
    found = [(label, int(pk)) for label, pk in _KEY.findall(rest)]
    expected = 1 if kind in SINGLE_OBJECT_KINDS else 2
    return (kind, found) if len(found) == expected else None


def _derived_key(kind, objects):
    """Derived edge id from resolved objects (inverse of _derived_objects); cables: lower device pk first."""
    if kind == "cable":
        a, b = sorted(obj.pk for _label, obj in objects)
        return f"cable:{a}-{b}"
    return kind + ":" + ":".join(f"{label}:{obj.pk}" for label, obj in objects)


def _route_line(style):
    line = {}
    if style.get("points"):
        line["points"] = [[_num(p["x"]), _num(p["y"])] for p in style["points"]]
    for field in ("from", "to"):
        if style.get(field):
            line[field] = style[field]
    return line


def _export_routes(styles, user):
    routes = []
    for key, style in sorted(styles.items()):
        parsed = _derived_objects(str(key))
        if not parsed or not isinstance(style, dict):
            continue
        kind, objects = parsed
        if not all(graph.is_node_label(label) for label, _pk in objects):
            continue  # e.g. a custom object type that is gone
        refs = []
        for label, pk in objects:
            model = ContentType.objects.get_by_natural_key(*label.split(".")).model_class()
            qs = model.objects.restrict(user, "view") if hasattr(model.objects, "restrict") else model.objects
            obj = qs.filter(pk=pk).first()
            if obj is None:
                break
            refs.append(ref(label, obj))
        line = _route_line(style)
        if len(refs) == len(objects) and line:
            routes.append({"kind": kind, "objects": refs, **line})
    return routes


def _import_routes(items, user):
    """Styles of derived lines from the "routes" list; routes whose objects cannot be found are skipped."""
    styles = {}
    for index, item in enumerate(items or []):
        where = f"routes[{index}]"
        if not isinstance(item, dict) or item.get("kind") not in DERIVED_KINDS:
            raise ValidationError({where: _('Unknown route kind.')})
        try:
            objects = [resolve(o, user, f"{where}.objects[{i}]") for i, o in enumerate(item.get("objects") or [])]
        except ValidationError:
            continue
        kind = item["kind"]
        if len(objects) != (1 if kind in SINGLE_OBJECT_KINDS else 2):
            raise ValidationError({where: _('Wrong number of objects for this route.')})
        style = {
            "points": [{"x": float(pt[0]), "y": float(pt[1])} for pt in item.get("points") or []],
        }
        for field in ("from", "to"):
            if item.get(field) in EDGE_SIDES:
                style[field] = item[field]
        # A cable is drawn from its lower device pk; if that order differs here, the route runs the other way
        if kind == "cable" and objects[0][1].pk > objects[1][1].pk:
            style["points"].reverse()
            style["from"], style["to"] = style.get("to", ""), style.get("from", "")
            style = {k: v for k, v in style.items() if v != ""}
            style.setdefault("points", [])
        styles[_derived_key(kind, objects)] = style
    return styles


def export_yaml(canvas, user):
    header = (
        f'# NetBox Service Canvas export of "{canvas.name}". Edit and import it again (Import in the editor toolbar).\n'
        '# Objects are referenced by name ("name@qualifier" where a name is not unique); x/y are absolute.\n'
    )
    return header + yaml.safe_dump(
        export_canvas(canvas, user), sort_keys=False, allow_unicode=True, width=120
    )


def _num(value):
    value = float(value or 0)
    return int(value) if value.is_integer() else round(value, 1)


def _unique_group_names(groups):
    counts = Counter(g.name for g in groups)
    seen = Counter()
    names = {}
    for g in sorted(groups, key=lambda g: g.pk):
        if counts[g.name] > 1:
            seen[g.name] += 1
            names[g.pk] = f"{g.name} ({seen[g.name]})"
        else:
            names[g.pk] = g.name
    return names


# ---------------------------------------------------------------------------------------------------------------------
# Import
# ---------------------------------------------------------------------------------------------------------------------


def _require(user, *perms):
    for perm in perms:
        if not user.has_perm(perm):
            raise PermissionDenied(
                _("Missing permission: {codename}").format(codename=perm)
            )


def _save(obj):
    obj._changelog_message = CHANGELOG_MESSAGE
    try:
        obj.full_clean()
    except DjangoValidationError as e:
        raise ValidationError(
            e.message_dict if hasattr(e, "error_dict") else e.messages
        )
    obj.save()


def parse_yaml(text):
    try:
        data = yaml.safe_load(text)
    except yaml.YAMLError as e:
        # Only the problem and its position, not the whole exception text
        mark = getattr(e, 'problem_mark', None)
        problem = getattr(e, 'problem', None) or 'parse error'
        where = f' (line {mark.line + 1}, column {mark.column + 1})' if mark else ''
        raise ValidationError({'yaml': _('Not valid YAML: {error}').format(error=f'{problem}{where}')})
    if not isinstance(data, dict) or 'nodes' not in data:
        raise ValidationError({'yaml': _('This is not a NetBox Service Canvas export (no "nodes" list).')})
    return data


def import_canvas(canvas, user, data, dry_run=False):
    """Apply an export dict to `canvas`. Returns a summary; with dry_run nothing is kept."""
    p = "netbox_service_canvas."
    _require(
        user,
        p + "change_canvas",
        p + "add_canvasnode",
        p + "change_canvasnode",
        p + "delete_canvasnode",
        p + "add_canvasgroup",
        p + "change_canvasgroup",
        p + "delete_canvasgroup",
        p + "add_canvasnote",
        p + "change_canvasnote",
        p + "delete_canvasnote",
    )
    if not Canvas.objects.restrict(user, "change").filter(pk=canvas.pk).exists():
        raise PermissionDenied()
    summary = {
        "groups": {"added": 0, "changed": 0, "removed": 0},
        "nodes": {"added": 0, "changed": 0, "removed": 0},
        "notes": {"added": 0, "removed": 0},
        "connections": {"added": 0, "changed": 0, "unchanged": 0},
        "dry_run": dry_run,
    }
    with transaction.atomic():
        groups = _import_groups(canvas, data.get("groups") or [], summary)
        placed = _import_nodes(canvas, user, data.get("nodes") or [], groups, summary)
        _import_notes(canvas, data.get("notes") or [], summary)
        styles = _import_connections(
            canvas, user, data.get("connections") or [], placed, summary
        )
        styles.update(_import_routes(data.get("routes"), user))
        canvas.refresh_from_db()
        canvas.snapshot()
        canvas.edge_styles = styles
        meta = data.get("canvas") or {}
        if meta.get("description") is not None:
            canvas.description = str(meta["description"])
        footer = meta.get("footer")
        if isinstance(footer, dict) and "show" in footer:
            canvas.show_footer = bool(footer["show"])
        _save(canvas)
        if dry_run:
            transaction.set_rollback(True)
    return summary


def _num_field(item, field, where, default=None):
    value = item.get(field, default)
    try:
        return float(value)
    except (TypeError, ValueError):
        raise ValidationError(
            {where: _('"{field}" must be a number.').format(field=field)}
        )


def _import_groups(canvas, items, summary):
    existing = {}
    for g in canvas.groups.order_by("pk"):
        existing.setdefault(g.name, []).append(g)
    by_name = {}
    for index, item in enumerate(items):
        where = f"groups[{index}]"
        name = str(item.get("name") or "").strip()
        if not name:
            raise ValidationError({where: _("A group needs a name.")})
        values = {
            "x": _num_field(item, "x", where, 0),
            "y": _num_field(item, "y", where, 0),
            "width": _num_field(item, "width", where, 400),
            "height": _num_field(item, "height", where, 300),
            "collapsed": bool(item.get("collapsed", False)),
        }
        if item.get("color"):
            values["color"] = str(item["color"])
        group = existing.get(name, []).pop(0) if existing.get(name) else None
        if group is None:
            group = CanvasGroup(canvas=canvas, name=name, **values)
            _save(group)
            summary["groups"]["added"] += 1
        elif any(getattr(group, k) != v for k, v in values.items()):
            group.snapshot()
            for k, v in values.items():
                setattr(group, k, v)
            _save(group)
            summary["groups"]["changed"] += 1
        by_name[name] = group
    for leftovers in existing.values():
        for group in leftovers:
            group.delete()
            summary["groups"]["removed"] += 1
    return by_name


def _import_nodes(canvas, user, items, groups, summary):
    existing = {(n.object_type_id, n.object_id): n for n in canvas.nodes.all()}
    placed = {}
    for index, item in enumerate(items):
        where = f"nodes[{index}]"
        kinds = {k: v for k, v in item.items() if k in LABELS or k == CUSTOM_OBJECT}
        label, obj = resolve(kinds, user, where)
        ct = ContentType.objects.get_for_model(obj)
        group = None
        if item.get("group"):
            group = groups.get(str(item["group"]))
            if group is None:
                raise ValidationError(
                    {
                        where: _('Group "{name}" is not in the file.').format(
                            name=item["group"]
                        )
                    }
                )
        x, y = _num_field(item, "x", where, 0), _num_field(item, "y", where, 0)
        if group is not None:
            x, y = x - group.x, y - group.y
        color = str(item.get("color") or "").lstrip("#").lower()
        values = {"x": x, "y": y, "group": group, "width": None, "height": None, "color": color}
        if item.get("width") and item.get("height"):
            values["width"] = _num_field(item, "width", where)
            values["height"] = _num_field(item, "height", where)
        node = existing.pop((ct.pk, obj.pk), None)
        if node is None:
            node = CanvasNode(canvas=canvas, object_type=ct, object_id=obj.pk, **values)
            _save(node)
            summary["nodes"]["added"] += 1
        elif any(getattr(node, k) != v for k, v in values.items()):
            node.snapshot()
            for k, v in values.items():
                setattr(node, k, v)
            _save(node)
            summary["nodes"]["changed"] += 1
        placed[graph.make_key(label, obj.pk)] = obj
    for node in existing.values():
        node.delete()
        summary["nodes"]["removed"] += 1
    return placed


def _import_notes(canvas, items, summary):
    # Notes have no identity in the file: replace them all, unless they are unchanged
    current = [
        (n.text, n.color, n.x, n.y, n.width, n.height)
        for n in canvas.notes.order_by("pk")
    ]
    wanted = []
    for index, item in enumerate(items):
        where = f"notes[{index}]"
        wanted.append(
            (
                str(item.get("text") or ""),
                str(item.get("color") or "ffe082"),
                _num_field(item, "x", where, 0),
                _num_field(item, "y", where, 0),
                _num_field(item, "width", where, 220),
                _num_field(item, "height", where, 140),
            )
        )
    if current == wanted:
        return
    for note in canvas.notes.all():
        note.delete()
        summary["notes"]["removed"] += 1
    for text, color, x, y, width, height in wanted:
        _save(
            CanvasNote(
                canvas=canvas,
                text=text,
                color=color,
                x=x,
                y=y,
                width=width,
                height=height,
            )
        )
        summary["notes"]["added"] += 1


def _import_connections(canvas, user, items, placed, summary):
    styles = {}
    p = "netbox_service_canvas."
    for index, item in enumerate(items):
        where = f"connections[{index}]"
        src_label, source = resolve(item.get("source"), user, f"{where}.source")
        dst_label, target = resolve(item.get("target"), user, f"{where}.target")
        values = {field: item[field] for field in CONNECTION_FIELDS if field in item}
        src_ct = ContentType.objects.get_for_model(source)
        dst_ct = ContentType.objects.get_for_model(target)
        match = {
            "source_type": src_ct,
            "source_id": source.pk,
            "target_type": dst_ct,
            "target_id": target.pk,
        }
        if "protocol" in values:
            match["protocol"] = values["protocol"]
        if "port" in values:
            match["port"] = values["port"]
        conn = ServiceConnection.objects.filter(**match).order_by("pk").first()
        if conn is None:
            _require(user, p + "add_serviceconnection")
            conn = ServiceConnection(source=source, target=target, **values)
            _save(conn)
            summary["connections"]["added"] += 1
        else:
            changed = {k: v for k, v in values.items() if getattr(conn, k) != v}
            if changed:
                _require(user, p + "change_serviceconnection")
                if (
                    not ServiceConnection.objects.restrict(user, "change")
                    .filter(pk=conn.pk)
                    .exists()
                ):
                    raise PermissionDenied()
                conn.snapshot()
                for k, v in changed.items():
                    setattr(conn, k, v)
                _save(conn)
                summary["connections"]["changed"] += 1
            else:
                summary["connections"]["unchanged"] += 1
        if "hops" in item:
            _import_hops(conn, user, item["hops"] or [], where)
        line = item.get("line") or {}
        style = {}
        if line.get("points"):
            style["points"] = [
                {"x": float(pt[0]), "y": float(pt[1])} for pt in line["points"]
            ]
        if line.get("color"):
            style["color"] = str(line["color"]).lstrip("#")
        if line.get("shape"):
            style["line"] = str(line["shape"])
        if line.get("animate"):
            style["animate"] = True
        for field in ("from", "to"):
            if line.get(field) in EDGE_SIDES:
                style[field] = line[field]
        if line.get("step"):
            style["step"] = int(line["step"])
        if style:
            style.setdefault("points", [])
            styles[str(conn.pk)] = style
    return styles


def _import_hops(conn, user, items, where):
    wanted = [resolve(h, user, f"{where}.hops[{i}]") for i, h in enumerate(items)]
    current = [
        (graph.ct_label(h.object_type), h.object_id)
        for h in conn.hops.order_by("order")
    ]
    if current == [(label, obj.pk) for label, obj in wanted]:
        return
    p = "netbox_service_canvas."
    _require(user, p + "add_connectionhop", p + "delete_connectionhop")
    for hop in conn.hops.all():
        hop.delete()
    for order, (_label, obj) in enumerate(wanted, start=1):
        _save(ConnectionHop(connection=conn, order=order, object=obj))
