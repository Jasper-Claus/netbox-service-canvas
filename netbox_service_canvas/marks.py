"""
Marks set from the editor's data check with one click: a NetBox tag on an object. "overlay" marks a prefix or VLAN
as VPN (plugin setting `overlay_tags`), "no-backup" exempts a service, device, VM or application from the backup check
(plugin setting `no_backup_tags`). The first slug of the setting is used; the tag is created if it does not exist.
"""
from django.core.exceptions import PermissionDenied
from django.db import transaction
from django.utils.text import slugify
from extras.models import Tag

from . import graph

MARKS = {
    # mark: (plugin setting with the tag slugs, object labels it applies to, tag name if it has to be created)
    "overlay": ("overlay_tags", (graph.PREFIX, graph.VLAN_LABEL), "Overlay"),
    "no-backup": ("no_backup_tags", graph.BACKUP_LABELS, "No backup"),
}

CHANGELOG_MESSAGE = "Service canvas data check"


class MarkError(ValueError):
    pass


def mark_object(user, key, mark):
    """Put the tag of `mark` on the object `key` ("app.model:pk"); returns the descriptor of the object."""
    if mark not in MARKS:
        raise MarkError(f"Unknown mark: {mark}")
    setting, labels, tag_name = MARKS[mark]
    slugs = graph.setting_tags(setting)
    if not slugs:
        raise MarkError(f"The plugin setting {setting} is empty.")
    label, _, pk = str(key).partition(":")
    if label not in labels or not pk.isdigit():
        raise MarkError(f"{key} cannot be marked as {mark}.")
    model = graph.MODELS[label]
    obj = model.objects.restrict(user, "change").filter(pk=int(pk)).first()
    if obj is None:
        raise PermissionDenied()
    with transaction.atomic():
        tag = Tag.objects.filter(slug=slugs[0]).first()
        if tag is None:
            if not user.has_perm("extras.add_tag"):
                raise PermissionDenied()
            tag = Tag(name=tag_name if slugify(tag_name) == slugs[0] else slugs[0], slug=slugs[0])
            tag._changelog_message = CHANGELOG_MESSAGE
            tag.full_clean()
            tag.save()
        if not obj.tags.filter(pk=tag.pk).exists():
            obj.snapshot()
            obj._changelog_message = CHANGELOG_MESSAGE
            obj.tags.add(tag)
    return graph.describe_keys(user, {label: {obj.pk}}).get(graph.make_key(label, obj.pk))
