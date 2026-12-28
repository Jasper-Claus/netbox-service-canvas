from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils.text import slugify
from django.utils.translation import gettext as _
from drf_spectacular.utils import extend_schema
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import SAFE_METHODS, BasePermission
from rest_framework.response import Response
from rest_framework.routers import APIRootView

from netbox.api.viewsets import NetBoxModelViewSet
from netbox.plugins import get_plugin_config

from .. import canvas_yaml, filtersets, graph, marks, replace, revisions
from ..models import (
    Application,
    Canvas,
    CanvasGroup,
    CanvasNode,
    CanvasNote,
    CanvasRevision,
    ConnectionHop,
    ServiceConnection,
)
from . import serializers

LAYOUT_CHANGELOG_MESSAGE = 'Canvas layout saved'


class ActionPermission(BasePermission):
    """
    For custom actions that check object permissions themselves: the user must be authenticated, and an API token must
    be write-enabled for unsafe methods. NetBox's default would map POST to the "add" permission of the view's model,
    which does not fit an action like reordering.
    """

    def has_permission(self, request, view):
        if not (request.user and request.user.is_authenticated):
            return False
        if request.method in SAFE_METHODS or not hasattr(request.auth, 'write_enabled'):
            return True
        return bool(request.auth.write_enabled)


class ServiceCanvasRootView(APIRootView):
    def get_view_name(self):
        return 'Service Canvas'


class ApplicationViewSet(NetBoxModelViewSet):
    queryset = Application.objects.select_related('cluster').prefetch_related('services', 'tags')
    serializer_class = serializers.ApplicationSerializer
    filterset_class = filtersets.ApplicationFilterSet


class ServiceConnectionViewSet(NetBoxModelViewSet):
    queryset = ServiceConnection.objects.prefetch_related('source', 'target', 'tags').annotate(
        hop_count=Count('hops')
    )
    serializer_class = serializers.ServiceConnectionSerializer
    filterset_class = filtersets.ServiceConnectionFilterSet

    @extend_schema(
        request=serializers.HopOrderSerializer, responses={200: serializers.ConnectionHopSerializer(many=True)}
    )
    @action(detail=True, methods=['post'], url_path='reorder-hops', permission_classes=[ActionPermission])
    def reorder_hops(self, request, pk=None):
        """
        Set the order of all hops of a connection in one transaction: {"hops": [<hop id>, ...]} (first = 1).
        Requires `change` permission on the connection hops.
        """
        # Reordering needs "view" on the connection plus "change" on its hops (checked below), not "add".
        connection = get_object_or_404(ServiceConnection.objects.restrict(request.user, 'view'), pk=pk)
        serializer = serializers.HopOrderSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        hop_ids = serializer.validated_data['hops']

        hops = {hop.pk: hop for hop in ConnectionHop.objects.restrict(request.user, 'change').filter(
            connection=connection)}
        existing = set(ConnectionHop.objects.filter(connection=connection).values_list('pk', flat=True))
        if set(hop_ids) != existing or len(hop_ids) != len(existing):
            raise ValidationError({'hops': _('The list must contain every hop of this connection exactly once.')})
        if set(hops) != existing:
            raise PermissionDenied()

        with transaction.atomic():
            # The (connection, order) constraint is deferred, so intermediate duplicates are fine
            for index, hop_id in enumerate(hop_ids, start=1):
                hop = hops[hop_id]
                if hop.order != index:
                    hop.snapshot()
                    hop.order = index
                    hop.save()

        qs = ConnectionHop.objects.filter(connection=connection).order_by('order')
        data = serializers.ConnectionHopSerializer(qs, many=True, context={'request': request}).data
        return Response(data)


class ConnectionHopViewSet(NetBoxModelViewSet):
    queryset = ConnectionHop.objects.prefetch_related('connection', 'object', 'tags')
    serializer_class = serializers.ConnectionHopSerializer
    filterset_class = filtersets.ConnectionHopFilterSet


class CanvasGroupViewSet(NetBoxModelViewSet):
    queryset = CanvasGroup.objects.select_related('canvas', 'site', 'cluster', 'tag')
    serializer_class = serializers.CanvasGroupSerializer
    filterset_class = filtersets.CanvasGroupFilterSet


class CanvasNodeViewSet(NetBoxModelViewSet):
    queryset = CanvasNode.objects.select_related('canvas', 'group').prefetch_related('object')
    serializer_class = serializers.CanvasNodeSerializer
    filterset_class = filtersets.CanvasNodeFilterSet


class CanvasNoteViewSet(NetBoxModelViewSet):
    queryset = CanvasNote.objects.select_related('canvas')
    serializer_class = serializers.CanvasNoteSerializer
    filterset_class = filtersets.CanvasNoteFilterSet


class CanvasRevisionViewSet(NetBoxModelViewSet):
    """
    Revisions of canvases. POST saves a canvas as its next revision (needs `change` on the canvas); PUT/PATCH change
    only the note. `export` downloads one as YAML, `restore` puts it back on its canvas.
    """
    queryset = CanvasRevision.objects.select_related('canvas')
    serializer_class = serializers.CanvasRevisionSerializer
    filterset_class = filtersets.CanvasRevisionFilterSet

    def create(self, request, *args, **kwargs):
        if isinstance(request.data, list):
            raise ValidationError(_('Save one revision at a time.'))
        canvas_id = request.data.get('canvas')
        if isinstance(canvas_id, dict):
            canvas_id = canvas_id.get('id')
        canvas = get_object_or_404(Canvas.objects.restrict(request.user, 'view'), pk=canvas_id)
        try:
            revision = revisions.create_revision(canvas, request.user, request.data.get('note') or '')
        except DjangoPermissionDenied:
            raise PermissionDenied()
        data = self.get_serializer(revision).data
        return Response(data, status=201)

    @extend_schema(responses={(200, 'application/yaml'): str})
    @action(detail=True, methods=['get'], url_path='export')
    def export(self, request, pk=None):
        """The revision as YAML, for downloading or importing onto a canvas."""
        revision = self.get_object()
        response = HttpResponse(revisions.revision_yaml(revision), content_type='application/yaml')
        name = slugify(revision.canvas.name) or 'canvas'
        response['Content-Disposition'] = f'attachment; filename="{name}-rev{revision.number}.yaml"'
        return response

    @extend_schema(responses={200: dict})
    @action(detail=True, methods=['get'], url_path='compare')
    def compare(self, request, pk=None):
        """
        Differences between this revision and the canvas as it is now, or another revision (`?to=<revision id>`):
        boxes, connections, groups and notes that were added, removed or changed.
        """
        revision = self.get_object()
        other = None
        to = request.query_params.get('to')
        if to:
            if not str(to).isdigit():
                raise ValidationError({'to': _('Expected a revision ID.')})
            other = get_object_or_404(CanvasRevision.objects.restrict(request.user, 'view'), pk=int(to))
        try:
            return Response(revisions.compare_revision(revision, request.user, other))
        except DjangoPermissionDenied:
            raise PermissionDenied()

    @extend_schema(request=None, responses={200: dict})
    @action(detail=True, methods=['post'], url_path='restore', permission_classes=[ActionPermission])
    def restore(self, request, pk=None):
        """Put this revision back on its canvas (like importing its YAML; `?dry_run=true` only reports)."""
        revision = get_object_or_404(CanvasRevision.objects.restrict(request.user, 'view'), pk=pk)
        dry_run = str(request.query_params.get('dry_run', '')).lower() in ('1', 'true', 'yes')
        return Response(revisions.restore_revision(revision, request.user, dry_run=dry_run))


def _snap(value, grid):
    if value is None or not grid:
        return value
    return round(value / grid) * grid


def _layout_data(canvas):
    return {
        'canvas': canvas.pk,
        'grid_size': get_plugin_config('netbox_service_canvas', 'grid_size'),
        'groups': [
            {
                'id': g.pk, 'name': g.name, 'color': g.color,
                'x': g.x, 'y': g.y, 'width': g.width, 'height': g.height, 'collapsed': g.collapsed,
            }
            for g in canvas.groups.all()
        ],
        'nodes': [
            {
                'id': n.pk, 'object_type': f'{n.object_type.app_label}.{n.object_type.model}',
                'object_id': n.object_id, 'x': n.x, 'y': n.y, 'width': n.width, 'height': n.height,
                'group': n.group_id, 'color': n.color,
            }
            for n in canvas.nodes.select_related('object_type')
        ],
        'notes': [
            {
                'id': n.pk, 'text': n.text, 'color': n.color,
                'x': n.x, 'y': n.y, 'width': n.width, 'height': n.height,
            }
            for n in canvas.notes.all()
        ],
        'edge_styles': canvas.edge_styles or {},
    }


def _normalize_edge_styles(styles):
    """
    Drop empty entries and round coordinates, so that an unchanged layout compares equal to the stored one.
    """
    result = {}
    for key, style in styles.items():
        points = [{'x': round(p['x'], 1), 'y': round(p['y'], 1)} for p in style.get('points') or []]
        extras = {
            'color': style.get('color') or '',
            'line': style.get('line') or '',
            'animate': bool(style.get('animate')),
            'from': style.get('from') or '',
            'to': style.get('to') or '',
            'step': int(style.get('step') or 0),
        }
        extras = {k: v for k, v in extras.items() if v}
        if points or extras:
            entry = {'points': points, **extras}
            result[str(key)] = entry
    return result


class LayoutWriter:
    """
    Applies a layout payload to a canvas. Only rows whose values actually change are written; each write goes through
    snapshot() + full_clean() + save() so that a regular ObjectChange is recorded (required by netbox-branching).
    Object-level permissions are enforced per row, like NetBox's own API views do.
    """
    def __init__(self, canvas, user, grid):
        self.canvas = canvas
        self.user = user
        self.grid = grid
        self.groups = {g.pk: g for g in canvas.groups.all()}
        self.nodes = {n.pk: n for n in canvas.nodes.all()}
        self.notes = {n.pk: n for n in canvas.notes.all()}
        self.group_keys = {}
        self.result = {'created_groups': {}, 'created_nodes': {}, 'created_notes': {}, 'updated': 0, 'deleted': 0}

    def _require(self, model, perm):
        codename = f'netbox_service_canvas.{perm}_{model._meta.model_name}'
        if not self.user.has_perm(codename):
            raise PermissionDenied(_('Missing permission: {codename}').format(codename=codename))

    def _verify(self, obj, perm):
        # Enforce object-level permission constraints on the saved state
        if not type(obj).objects.restrict(self.user, perm).filter(pk=obj.pk).exists():
            raise PermissionDenied()

    def _save(self, obj, perm):
        obj._changelog_message = LAYOUT_CHANGELOG_MESSAGE
        try:
            obj.full_clean()
        except DjangoValidationError as e:
            raise ValidationError(e.message_dict if hasattr(e, 'error_dict') else e.messages)
        obj.save()
        self._verify(obj, perm)

    def _apply(self, obj, values, perm):
        changed = {k: v for k, v in values.items() if getattr(obj, k) != v}
        if not changed:
            return
        self._require(type(obj), perm)
        self._verify(obj, perm)
        obj.snapshot()
        for k, v in changed.items():
            setattr(obj, k, v)
        self._save(obj, perm)
        self.result['updated'] += 1

    def delete(self, model, pks, registry):
        for pk in pks:
            obj = registry.pop(pk, None)
            if obj is None:
                continue  # already gone (or not part of this canvas)
            self._require(model, 'delete')
            self._verify(obj, 'delete')
            obj.snapshot()
            obj._changelog_message = LAYOUT_CHANGELOG_MESSAGE
            obj.delete()
            self.result['deleted'] += 1

    def write_groups(self, groups):
        for data in groups:
            values = {
                'name': data['name'],
                'x': _snap(data['x'], self.grid), 'y': _snap(data['y'], self.grid),
                'width': _snap(data['width'], self.grid), 'height': _snap(data['height'], self.grid),
            }
            if 'color' in data:
                values['color'] = data['color']
            if 'collapsed' in data:
                values['collapsed'] = data['collapsed']
            if data.get('id'):
                group = self.groups.get(data['id'])
                if group is None:
                    raise ValidationError({'groups': _('Group {id} does not belong to this canvas.').format(
                        id=data['id'])})
                self._apply(group, values, 'change')
            else:
                self._require(CanvasGroup, 'add')
                group = CanvasGroup(canvas=self.canvas, **values)
                self._save(group, 'add')
                self.groups[group.pk] = group
                if data.get('key'):
                    self.group_keys[data['key']] = group
                    self.result['created_groups'][data['key']] = group.pk

    def _resolve_group(self, data):
        if data.get('group_key'):
            group = self.group_keys.get(data['group_key'])
            if group is None:
                raise ValidationError({'nodes': _('Unknown group key "{key}".').format(key=data['group_key'])})
            return group.pk
        group_id = data.get('group')
        if group_id and group_id not in self.groups:
            raise ValidationError({'nodes': _('Group {id} does not belong to this canvas.').format(id=group_id)})
        return group_id or None

    def write_nodes(self, nodes):
        for data in nodes:
            values = {'x': _snap(data['x'], self.grid), 'y': _snap(data['y'], self.grid)}
            # Only touch the group membership if the payload says something about it
            if 'group' in data or 'group_key' in data or not data.get('id'):
                values['group_id'] = self._resolve_group(data)
            if 'width' in data:
                values['width'] = _snap(data['width'], self.grid)
            if 'height' in data:
                values['height'] = _snap(data['height'], self.grid)
            if 'color' in data:
                values['color'] = data['color'] or ''
            if data.get('id'):
                node = self.nodes.get(data['id'])
                if node is None:
                    raise ValidationError({'nodes': _('Node {id} does not belong to this canvas.').format(
                        id=data['id'])})
                self._apply(node, values, 'change')
            else:
                self._require(CanvasNode, 'add')
                node = CanvasNode(
                    canvas=self.canvas, object_type=data['object_type'], object_id=data['object_id'], **values
                )
                self._save(node, 'add')
                self.nodes[node.pk] = node
                key = f"{data['object_type'].app_label}.{data['object_type'].model}:{data['object_id']}"
                self.result['created_nodes'][key] = node.pk


    def write_notes(self, notes):
        for data in notes:
            values = {
                'x': _snap(data['x'], self.grid), 'y': _snap(data['y'], self.grid),
                'width': _snap(data['width'], self.grid), 'height': _snap(data['height'], self.grid),
            }
            for field in ('text', 'color'):
                if field in data:
                    values[field] = data[field]
            if data.get('id'):
                note = self.notes.get(data['id'])
                if note is None:
                    raise ValidationError({'notes': _('Note {id} does not belong to this canvas.').format(
                        id=data['id'])})
                self._apply(note, values, 'change')
            else:
                self._require(CanvasNote, 'add')
                note = CanvasNote(canvas=self.canvas, **values)
                self._save(note, 'add')
                self.notes[note.pk] = note
                if data.get('key'):
                    self.result['created_notes'][data['key']] = note.pk

    def write_edge_styles(self, styles):
        if styles is None:
            return
        styles = _normalize_edge_styles(styles)
        if styles == (self.canvas.edge_styles or {}):
            return
        self.canvas.snapshot()
        self.canvas.edge_styles = styles
        self._save(self.canvas, 'change')
        self.result['updated'] += 1


class CanvasViewSet(NetBoxModelViewSet):
    queryset = Canvas.objects.select_related('site', 'cluster').prefetch_related('tags').annotate(
        node_count=Count('nodes')
    )
    serializer_class = serializers.CanvasSerializer
    filterset_class = filtersets.CanvasFilterSet

    @extend_schema(methods=['get'], responses={200: dict})
    @extend_schema(methods=['put'], request=serializers.CanvasLayoutSerializer, responses={200: dict})
    @action(detail=True, methods=['get', 'put'], url_path='layout')
    def layout(self, request, pk=None):
        """
        GET: the stored layout (groups, nodes and notes) of a canvas.
        PUT: save the layout of a canvas in a single transaction. Requires `change` permission on the canvas plus the
        respective add/change/delete permissions on canvas nodes and groups. Only rows that actually changed are
        written, so autosave does not flood the changelog.
        """
        canvas = self.get_object()  # queryset is restricted to "view" (GET) or "change" (PUT)
        if request.method == 'GET':
            return Response(_layout_data(canvas))

        serializer = serializers.CanvasLayoutSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        writer = LayoutWriter(canvas, request.user, get_plugin_config('netbox_service_canvas', 'grid_size'))
        with transaction.atomic():
            writer.delete(CanvasNode, data['deleted_nodes'], writer.nodes)
            writer.delete(CanvasGroup, data['deleted_groups'], writer.groups)
            writer.delete(CanvasNote, data['deleted_notes'], writer.notes)
            writer.write_groups(data['groups'])
            writer.write_nodes(data['nodes'])
            writer.write_notes(data['notes'])
            writer.write_edge_styles(data.get('edge_styles'))

        canvas.refresh_from_db()
        return Response({**_layout_data(canvas), **writer.result})

    @extend_schema(request=serializers.MarkObjectSerializer, responses={200: dict})
    @action(detail=True, methods=['post'], url_path='mark-object', permission_classes=[ActionPermission])
    def mark_object(self, request, pk=None):
        """
        Fix from the data check: put a NetBox tag on an object of this canvas, {"object": "ipam.prefix:4", "mark":
        "overlay"} or {"object": "ipam.service:7", "mark": "no-backup"}. The tag is the first slug of the plugin
        setting `overlay_tags` / `no_backup_tags`; it is created if it does not exist (needs `extras.add_tag`).
        Requires `view` on the canvas and `change` on the object. Returns the object's new descriptor.
        """
        canvas = get_object_or_404(Canvas.objects.restrict(request.user, 'view'), pk=pk)
        serializer = serializers.MarkObjectSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        label, _sep, object_id = data['object'].partition(':')
        if not object_id.isdigit() or not canvas.nodes.filter(
            object_type__app_label=label.partition('.')[0], object_type__model=label.partition('.')[2],
            object_id=int(object_id),
        ).exists():
            raise ValidationError({'object': _('The object is not on this canvas.')})
        try:
            descriptor = marks.mark_object(request.user, data['object'], data['mark'])
        except marks.MarkError:
            # Fixed text: the exception message is not passed on (no internal details in API errors)
            raise ValidationError({'object': _(
                'This object cannot get this mark, or the plugin setting with its tag (overlay_tags / no_backup_tags) '
                'is empty.'
            )})
        except DjangoPermissionDenied:
            raise PermissionDenied()
        return Response({'object': descriptor})

    @extend_schema(request=serializers.ReplaceObjectSerializer, responses={200: dict})
    @action(detail=True, methods=['post'], url_path='replace-object', permission_classes=[ActionPermission])
    def replace_object(self, request, pk=None):
        """
        Replace an object on this canvas by another one, keeping position, group and size:
        {"old": "dcim.device:1", "new": "virtualization.virtualmachine:5", "everywhere": true}. With `everywhere`
        (default) the object is replaced on every canvas you may change, and its connections and hops move to the new
        object. Requires `change` permission on the canvas and its nodes (plus connections/hops for `everywhere`).
        """
        canvas = get_object_or_404(Canvas.objects.restrict(request.user, 'change'), pk=pk)
        serializer = serializers.ReplaceObjectSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        return Response(replace.replace_object(request.user, canvas, data['old'], data['new'], data['everywhere']))

    @extend_schema(responses={(200, 'application/yaml'): str})
    @action(detail=True, methods=['get'], url_path='export')
    def export(self, request, pk=None):
        """
        The canvas as YAML (groups, nodes, notes, its connections and their line routing), with objects referenced by
        name, for editing as text and importing again. `?format=json` returns the same structure as JSON.
        """
        canvas = self.get_object()
        if request.query_params.get('format') == 'json':
            return Response(canvas_yaml.export_canvas(canvas, request.user))
        response = HttpResponse(canvas_yaml.export_yaml(canvas, request.user), content_type='application/yaml')
        response['Content-Disposition'] = f'attachment; filename="{slugify(canvas.name) or "canvas"}.yaml"'
        return response

    @extend_schema(request=serializers.CanvasImportSerializer, responses={200: dict})
    @action(detail=True, methods=['post'], url_path='import', url_name='import', permission_classes=[ActionPermission])
    def import_yaml(self, request, pk=None):
        """
        Replace the layout of this canvas with an export ({"yaml": "...", "dry_run": true}) and create or update the
        connections in it (connections not in the file are kept). With `dry_run` nothing is saved; the summary says
        what would change.
        """
        canvas = get_object_or_404(Canvas.objects.restrict(request.user, 'change'), pk=pk)
        serializer = serializers.CanvasImportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = canvas_yaml.parse_yaml(serializer.validated_data['yaml'])
        return Response(canvas_yaml.import_canvas(canvas, request.user, data, serializer.validated_data['dry_run']))

    @extend_schema(responses={200: dict})
    @action(detail=True, methods=['get'], url_path='graph')
    def graph(self, request, pk=None):
        """
        Everything the canvas editor needs in one request: stored layout, a descriptor for every placed object and the
        edges between them (Service.parent and ServiceConnections). Optional `?include=<key>,<key>` adds unsaved
        objects (keys like "ipam.service:12") so that their edges can be shown before the layout is saved.
        """
        canvas = self.get_object()
        layout = _layout_data(canvas)
        keys = [n['object_type'] + ':' + str(n['object_id']) for n in layout['nodes']]
        extra = [k for raw in request.query_params.getlist('include') for k in raw.split(',') if k]
        all_keys = list(dict.fromkeys(keys + extra))
        descriptors = graph.describe_keys(request.user, graph.parse_keys(all_keys))
        visible = [k for k in all_keys if k in descriptors]
        return Response({
            **layout,
            'objects': descriptors,
            'edges': graph.build_edges(request.user, visible, descriptors),
        })

    @extend_schema(responses={200: dict})
    @action(detail=True, methods=['get'], url_path='scaffold')
    def scaffold(self, request, pk=None):
        """
        Canvas assistant: devices, VMs, services and applications of a site, cluster and/or tag
        (`?site_id=`, `?cluster_id=`, `?tag_id=`; `?services=0` / `?applications=0` leave those out), with the
        band (site or cluster name) of every host. Nothing is stored; the editor places the objects.
        """
        # Not self.get_object(): site_id/cluster_id/tag_id are also filters of the canvas list and would apply here
        canvas = get_object_or_404(self.get_queryset(), pk=pk)
        self.check_object_permissions(request, canvas)
        params = request.query_params

        def number(name):
            value = params.get(name) or ''
            if value and not value.isdigit():
                raise ValidationError({name: _('Must be a number.')})
            return int(value) if value else None

        site_id, cluster_id, tag_id = number('site_id'), number('cluster_id'), number('tag_id')
        if not (site_id or cluster_id or tag_id):
            raise ValidationError(_('Choose a site, a cluster or a tag.'))
        return Response(graph.scaffold(
            request.user, site_id=site_id, cluster_id=cluster_id, tag_id=tag_id,
            services=params.get('services') != '0', applications=params.get('applications') != '0',
        ))

    @extend_schema(responses={200: dict})
    @action(detail=True, methods=['get'], url_path='missing')
    def missing(self, request, pk=None):
        """
        Objects related to the canvas' nodes that are not placed yet (services of placed hosts, parents of placed
        services, other endpoints of connections). `?include=` adds unsaved node keys, as for `graph`.
        """
        canvas = self.get_object()
        keys = [f'{n.object_type.app_label}.{n.object_type.model}:{n.object_id}'
                for n in canvas.nodes.select_related('object_type')]
        extra = [k for raw in request.query_params.getlist('include') for k in raw.split(',') if k]
        missing = graph.missing_keys(request.user, list(dict.fromkeys(keys + extra)))
        descriptors = graph.describe_keys(request.user, graph.parse_keys(missing))
        return Response({'objects': descriptors})
