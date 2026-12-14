"""
Canvas revisions: numbered, frozen copies of a canvas (its YAML export as data). Saving one needs `change` on the
canvas and `add` on revisions; restoring one is a YAML import of its content, with the same permission checks.
"""
import yaml
from django.core.exceptions import PermissionDenied
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework.exceptions import ValidationError
from django.db import transaction
from django.db.models import Max

from . import canvas_yaml, graph
from .models import Canvas, CanvasRevision

CHANGELOG_MESSAGE = 'Canvas revision'


def _can_change(user, canvas):
    return Canvas.objects.restrict(user, 'change').filter(pk=canvas.pk).exists()


def author_name(user):
    return ((user.get_full_name() or '').strip() or user.get_username())[:150]


def create_revision(canvas, user, note=''):
    """Save the canvas as its next revision and return it."""
    if not (_can_change(user, canvas) and user.has_perm('netbox_service_canvas.add_canvasrevision')):
        raise PermissionDenied()
    with transaction.atomic():
        # Lock the canvas so two saves at the same time cannot take the same number
        Canvas.objects.select_for_update().filter(pk=canvas.pk).first()
        number = (canvas.revisions.aggregate(n=Max('number'))['n'] or 0) + 1
        revision = CanvasRevision(
            canvas=canvas, number=number, note=(note or '').strip()[:200], author=author_name(user),
            content=canvas_yaml.export_canvas(canvas, user),
        )
        revision._changelog_message = CHANGELOG_MESSAGE
        revision.full_clean()
        revision.save()
    return revision


def revision_yaml(revision):
    header = (
        f'# NetBox Service Canvas export of "{revision.canvas.name}", revision {revision.number} '
        f'({revision.created:%Y-%m-%d}{", " + revision.author if revision.author else ""}).\n'
        '# Import it in the editor toolbar to restore this revision or to copy it onto another canvas.\n'
    )
    return header + yaml.safe_dump(revision.content, sort_keys=False, allow_unicode=True, width=120)


def restore_revision(revision, user, dry_run=False):
    """Put the revision's layout back on its canvas (an import of its content); returns the import summary."""
    return canvas_yaml.import_canvas(revision.canvas, user, revision.content, dry_run=dry_run)


# ---------------------------------------------------------------------------------------------------------------------
# Comparing two states of a canvas
# ---------------------------------------------------------------------------------------------------------------------

# Boxes that moved less than this (canvas units) count as unchanged: snapping and rounding differ slightly
MOVE_TOLERANCE = 5


def _ref_id(value):
    """Stable id of a {kind: name} reference."""
    if isinstance(value, dict) and len(value) == 1:
        kind, name = next(iter(value.items()))
        return f"{kind}:{name}"
    return str(value)


def _ref_info(value, user, cache):
    """{"kind", "name", "key"} of a reference; key is None when the object is gone or not visible."""
    rid = _ref_id(value)
    if rid not in cache:
        kind, _, name = rid.partition(":")
        key = None
        try:
            label, obj = canvas_yaml.resolve(value, user, "compare")
            key = graph.make_key(label, obj.pk)
        except (ValidationError, DjangoValidationError, PermissionDenied):
            pass
        cache[rid] = {"kind": kind, "name": name, "key": key}
    return cache[rid]


def _node_ref(node):
    """The {kind: name} part of an exported node (the other keys are x, y, group, …)."""
    return {k: v for k, v in node.items() if k in canvas_yaml.LABELS}


def _connection_id(item):
    return "|".join(
        (_ref_id(item.get("source")), _ref_id(item.get("target")), str(item.get("protocol") or ""),
         str(item.get("port") or ""))
    )


def _changed(a, b, fields):
    return [f for f in fields if (a.get(f) or None) != (b.get(f) or None)]


def compare_contents(before, after, user):
    """
    Differences between two canvas exports (revision content or the current canvas):
    nodes, connections, groups and notes, each with status "added", "removed" or "changed" (and what changed).
    Objects are matched by name, connections by ends, protocol and port. `key` names the object as it is in NetBox
    now (None when it is gone), so the editor can highlight it.
    """
    cache = {}
    result = {"nodes": [], "connections": [], "groups": [], "notes": []}

    old_nodes = {_ref_id(_node_ref(n)): n for n in before.get("nodes") or []}
    new_nodes = {_ref_id(_node_ref(n)): n for n in after.get("nodes") or []}
    for rid in sorted(set(old_nodes) | set(new_nodes)):
        a, b = old_nodes.get(rid), new_nodes.get(rid)
        item = a or b
        info = _ref_info(_node_ref(item), user, cache)
        if a is None or b is None:
            status = "added" if a is None else "removed"
            changes = []
        else:
            changes = []
            if abs(float(a.get("x", 0)) - float(b.get("x", 0))) > MOVE_TOLERANCE or abs(
                float(a.get("y", 0)) - float(b.get("y", 0))
            ) > MOVE_TOLERANCE:
                changes.append("position")
            changes += _changed(a, b, ("width", "height", "group", "color"))
            if not changes:
                continue
            status = "changed"
        result["nodes"].append({**info, "status": status, "changes": changes, "x": item.get("x"), "y": item.get("y")})

    old_conns = {_connection_id(c): c for c in before.get("connections") or []}
    new_conns = {_connection_id(c): c for c in after.get("connections") or []}
    for cid in sorted(set(old_conns) | set(new_conns)):
        a, b = old_conns.get(cid), new_conns.get(cid)
        item = a or b
        if a is None or b is None:
            status, changes = ("added" if a is None else "removed"), []
        else:
            changes = _changed(a, b, canvas_yaml.CONNECTION_FIELDS + ("hops", "line"))
            if not changes:
                continue
            status = "changed"
        result["connections"].append({
            "status": status,
            "changes": changes,
            "source": _ref_info(item.get("source"), user, cache),
            "target": _ref_info(item.get("target"), user, cache),
            "protocol": item.get("protocol") or "",
            "port": item.get("port"),
        })

    for part, ident, fields in (
        ("groups", "name", ("color", "x", "y", "width", "height", "collapsed")),
        ("notes", "text", ("color",)),
    ):
        old = {g.get(ident): g for g in before.get(part) or []}
        new = {g.get(ident): g for g in after.get(part) or []}
        for name in sorted(set(old) | set(new), key=str):
            a, b = old.get(name), new.get(name)
            if a is None or b is None:
                status, changes = ("added" if a is None else "removed"), []
            else:
                changes = _changed(a, b, fields)
                if not changes:
                    continue
                status = "changed"
            result[part].append({"status": status, "changes": changes, ident: name})
    return result


def compare_revision(revision, user, other=None):
    """Compare `revision` with `other` (a later revision) or, without it, with the canvas as it is now."""
    canvas = revision.canvas
    if not Canvas.objects.restrict(user, "view").filter(pk=canvas.pk).exists():
        raise PermissionDenied()
    if other is not None and other.canvas_id != canvas.pk:
        raise ValidationError({"to": "Both revisions must belong to the same canvas."})
    after = other.content if other is not None else canvas_yaml.export_canvas(canvas, user)
    result = compare_contents(revision.content or {}, after or {}, user)
    result["from"] = {"id": revision.pk, "number": revision.number}
    result["to"] = {"id": other.pk, "number": other.number} if other is not None else None
    return result
