"""
Canvas revisions: numbered, frozen copies of a canvas (its YAML export as data). Saving one needs `change` on the
canvas and `add` on revisions; restoring one is a YAML import of its content, with the same permission checks.
"""
import yaml
from django.core.exceptions import PermissionDenied
from django.db import transaction
from django.db.models import Max

from . import canvas_yaml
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
