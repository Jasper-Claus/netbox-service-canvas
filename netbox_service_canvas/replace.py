"""
Replace an object on canvases with another one, e.g. a VM that was rebuilt or upgraded under a new name. The canvas
node keeps its position, group and size. With `everywhere`, the object is replaced on every canvas the user may change,
and connections and hops that point at the old object are moved to the new one, so the lines (and their routing in
Canvas.edge_styles, keyed by connection id) stay. Services of the old host are separate NetBox objects and stay put.

Every write goes through snapshot() + full_clean() + save(), so each change is in the changelog.
"""

from django.contrib.contenttypes.models import ContentType
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils.translation import gettext as _
from rest_framework.exceptions import PermissionDenied, ValidationError

from . import graph, kubernetes
from .constants import (CANVAS_NODE_TYPES, CONNECTION_ENDPOINT_TYPES,
                        HOP_OBJECT_TYPES)
from .models import Canvas, CanvasNode, ConnectionHop, ServiceConnection

CHANGELOG_MESSAGE = "Object replaced on canvas"


def _labels(types):
    return {f"{app}.{model}" for app, model in types}


def resolve(key, user):
    """Turn "app.model:pk" into (ContentType, object) the user may view; raises ValidationError."""
    label, _sep, pk = str(key).partition(":")
    if not graph.is_node_label(label) or not pk.isdigit():
        raise ValidationError(
            {"object": _("Objects of this type cannot be placed on a canvas.")}
        )
    ct = ContentType.objects.get_by_natural_key(*label.split("."))
    model = ct.model_class()
    qs = (
        model.objects.restrict(user, "view")
        if hasattr(model.objects, "restrict")
        else model.objects
    )
    obj = qs.filter(pk=int(pk)).first()
    if obj is None:
        raise ValidationError(
            {"object": _("{key} does not exist or is not visible.").format(key=key)}
        )
    return ct, obj


def _require(user, codename):
    if not user.has_perm(codename):
        raise PermissionDenied(
            _("Missing permission: {codename}").format(codename=codename)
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


def replace_object(user, canvas, old_key, new_key, everywhere=True):
    """
    Replace `old_key` by `new_key` on `canvas` (or, with `everywhere`, on all canvases the user may change, plus its
    connections and hops). Returns counts of what was changed.
    """
    old_ct, old_id = _parse_old(old_key)
    new_ct, new_obj = resolve(new_key, user)
    if old_ct == new_ct and old_id == new_obj.pk:
        raise ValidationError({"object": _("Pick a different object.")})
    new_label = f"{new_ct.app_label}.{new_ct.model}"

    _require(user, "netbox_service_canvas.change_canvasnode")
    if everywhere:
        canvases = (
            Canvas.objects.restrict(user, "change")
            .filter(
                nodes__object_type=old_ct,
                nodes__object_id=old_id,
            )
            .distinct()
        )
    else:
        canvases = [canvas]
    canvas_ids = [c.pk for c in canvases]
    if canvas.pk not in canvas_ids:
        canvas_ids.append(canvas.pk)

    result = {"canvases": 0, "connections": 0, "hops": 0, "skipped_connections": 0}
    with transaction.atomic():
        nodes = (
            CanvasNode.objects.restrict(user, "change")
            .filter(
                canvas_id__in=canvas_ids,
                object_type=old_ct,
                object_id=old_id,
            )
            .select_related("canvas")
        )
        for node in nodes:
            if CanvasNode.objects.filter(
                canvas=node.canvas, object_type=new_ct, object_id=new_obj.pk
            ).exists():
                raise ValidationError(
                    {
                        "object": _(
                            '{object} is already on the canvas "{canvas}".'
                        ).format(object=new_obj, canvas=node.canvas)
                    }
                )
            node.snapshot()
            node.object_type = new_ct
            node.object_id = new_obj.pk
            _save(node)
            result["canvases"] += 1
        if not CanvasNode.objects.filter(
            canvas=canvas, object_type=new_ct, object_id=new_obj.pk
        ).exists():
            raise ValidationError(
                {
                    "old": _(
                        "The object is not on this canvas, or you may not change it."
                    )
                }
            )

        if everywhere:
            connections = ServiceConnection.objects.filter(
                source_type=old_ct, source_id=old_id
            ) | ServiceConnection.objects.filter(target_type=old_ct, target_id=old_id)
            if connections.exists():
                if new_label not in _labels(CONNECTION_ENDPOINT_TYPES):
                    raise ValidationError(
                        {
                            "object": _(
                                "The old object has connections, and {type} cannot be a connection endpoint. "
                                "Replace it on "
                                "this canvas only, or pick another object."
                            ).format(type=new_ct.name)
                        }
                    )
                _require(user, "netbox_service_canvas.change_serviceconnection")
            for conn in connections.distinct():
                if (
                    not ServiceConnection.objects.restrict(user, "change")
                    .filter(pk=conn.pk)
                    .exists()
                ):
                    raise PermissionDenied()
                conn.snapshot()
                if conn.source_type_id == old_ct.pk and conn.source_id == old_id:
                    conn.source_type, conn.source_id = new_ct, new_obj.pk
                if conn.target_type_id == old_ct.pk and conn.target_id == old_id:
                    conn.target_type, conn.target_id = new_ct, new_obj.pk
                if (
                    conn.source_type_id == conn.target_type_id
                    and conn.source_id == conn.target_id
                ):
                    result[
                        "skipped_connections"
                    ] += 1  # would connect the new object to itself
                    continue
                _save(conn)
                result["connections"] += 1

            hops = ConnectionHop.objects.filter(object_type=old_ct, object_id=old_id)
            if hops.exists() and new_label in _labels(HOP_OBJECT_TYPES):
                _require(user, "netbox_service_canvas.change_connectionhop")
                for hop in hops:
                    if (
                        not ConnectionHop.objects.restrict(user, "change")
                        .filter(pk=hop.pk)
                        .exists()
                    ):
                        raise PermissionDenied()
                    hop.snapshot()
                    hop.object_type, hop.object_id = new_ct, new_obj.pk
                    _save(hop)
                    result["hops"] += 1
    result["new_key"] = f"{new_label}:{new_obj.pk}"
    return result


def _parse_old(key):
    label, _sep, pk = str(key).partition(":")
    if not (label in _labels(CANVAS_NODE_TYPES) or kubernetes.placeable(label)) or not pk.isdigit():
        raise ValidationError({"old": _("Invalid object key.")})
    return ContentType.objects.get_by_natural_key(*label.split(".")), int(pk)
