import re

from django.contrib.contenttypes.models import ContentType
from django.utils.translation import gettext_lazy as _
from rest_framework import serializers

from dcim.api.serializers import SiteSerializer
from extras.api.serializers import TagSerializer
from ipam.api.serializers import ServiceSerializer
from ipam.models import Service
from netbox.api.fields import ChoiceField, ContentTypeField, SerializedPKRelatedField
from netbox.api.gfk_fields import GFKSerializerField
from netbox.api.serializers import (
    ChangeLogMessageSerializer,
    NetBoxModelSerializer,
    PrimaryModelSerializer,
    ValidatedModelSerializer,
)
from virtualization.api.serializers import ClusterSerializer

from ..choices import (
    ApplicationCriticalityChoices,
    ApplicationStatusChoices,
    ConnectionDirectionChoices,
    ConnectionKindChoices,
    ConnectionProtocolChoices,
    ConnectionStatusChoices,
)
from ..constants import CANVAS_NODE_MODELS, CONNECTION_ENDPOINT_MODELS, EDGE_LINE_STYLES, EDGE_SIDES, HOP_OBJECT_MODELS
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

__all__ = (
    'ApplicationSerializer',
    'CanvasGroupSerializer',
    'CanvasImportSerializer',
    'CanvasLayoutSerializer',
    'CanvasNodeSerializer',
    'CanvasNoteSerializer',
    'CanvasRevisionSerializer',
    'CanvasSerializer',
    'ConnectionHopSerializer',
    'HopOrderSerializer',
    'ReplaceObjectSerializer',
    'ServiceConnectionSerializer',
)


class ApplicationSerializer(PrimaryModelSerializer):
    status = ChoiceField(choices=ApplicationStatusChoices, required=False)
    criticality = ChoiceField(choices=ApplicationCriticalityChoices, required=False, allow_blank=True)
    services = SerializedPKRelatedField(
        queryset=Service.objects.all(),
        serializer=ServiceSerializer,
        nested=True,
        required=False,
        many=True,
    )
    cluster = ClusterSerializer(nested=True, required=False, allow_null=True)

    class Meta:
        model = Application
        fields = (
            'id', 'url', 'display_url', 'display', 'name', 'status', 'criticality', 'version', 'icon', 'web_url',
            'services', 'cluster', 'description', 'owner', 'comments', 'tags', 'custom_fields', 'created',
            'last_updated',
        )
        brief_fields = ('id', 'url', 'display', 'name', 'status', 'version', 'icon', 'description')


class ServiceConnectionSerializer(PrimaryModelSerializer):
    source_type = ContentTypeField(
        queryset=ContentType.objects.filter(CONNECTION_ENDPOINT_MODELS),
    )
    source = GFKSerializerField(read_only=True)
    target_type = ContentTypeField(
        queryset=ContentType.objects.filter(CONNECTION_ENDPOINT_MODELS),
    )
    target = GFKSerializerField(read_only=True)
    direction = ChoiceField(choices=ConnectionDirectionChoices, required=False)
    protocol = ChoiceField(choices=ConnectionProtocolChoices)
    status = ChoiceField(choices=ConnectionStatusChoices, required=False)
    kind = ChoiceField(choices=ConnectionKindChoices, required=False)
    hop_count = serializers.IntegerField(read_only=True, required=False)

    class Meta:
        model = ServiceConnection
        fields = (
            'id', 'url', 'display_url', 'display', 'source_type', 'source_id', 'source', 'target_type', 'target_id',
            'target', 'direction', 'protocol', 'port', 'data_description', 'status', 'kind', 'redundancy_group',
            'hop_count', 'description', 'owner', 'comments', 'tags', 'custom_fields', 'created', 'last_updated',
        )
        brief_fields = ('id', 'url', 'display', 'direction', 'protocol', 'port', 'status', 'description')


class ConnectionHopSerializer(NetBoxModelSerializer):
    connection = ServiceConnectionSerializer(nested=True)
    object_type = ContentTypeField(
        queryset=ContentType.objects.filter(HOP_OBJECT_MODELS),
    )
    object = GFKSerializerField(read_only=True)
    order = serializers.IntegerField(min_value=1, required=False)

    class Meta:
        model = ConnectionHop
        fields = (
            'id', 'url', 'display_url', 'display', 'connection', 'order', 'object_type', 'object_id', 'object',
            'note', 'tags', 'custom_fields', 'created', 'last_updated',
        )
        brief_fields = ('id', 'url', 'display', 'order', 'object_type', 'object_id', 'note')

    def validate(self, data):
        # Append to the end of the connection if no position is given. In a bulk create the earlier hops of the same
        # request are not saved yet, so the positions handed out in this request are remembered in the context.
        connection = data.get('connection')
        if connection and not self.instance:
            taken = self.context.setdefault('_hop_orders', {})
            if not data.get('order'):
                last = ConnectionHop.objects.filter(connection=connection).order_by('-order') \
                    .values_list('order', flat=True).first()
                data['order'] = max(last or 0, taken.get(connection.pk, 0)) + 1
            taken[connection.pk] = max(taken.get(connection.pk, 0), data['order'])
        return super().validate(data)


class CanvasSerializer(PrimaryModelSerializer):
    site = SiteSerializer(nested=True, required=False, allow_null=True)
    cluster = ClusterSerializer(nested=True, required=False, allow_null=True)
    node_count = serializers.IntegerField(read_only=True, required=False)
    footer = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = Canvas
        fields = (
            'id', 'url', 'display_url', 'display', 'name', 'site', 'cluster', 'node_count', 'show_footer', 'footer',
            'description', 'owner', 'comments', 'tags', 'custom_fields', 'created', 'last_updated',
        )
        brief_fields = ('id', 'url', 'display', 'name', 'description')


    def get_footer(self, obj) -> dict | None:
        """Contents of the title block (null when the canvas shows none)."""
        return obj.footer()


class CanvasGroupSerializer(ChangeLogMessageSerializer, ValidatedModelSerializer):
    canvas = CanvasSerializer(nested=True)
    tag = TagSerializer(nested=True, required=False, allow_null=True)
    site = SiteSerializer(nested=True, required=False, allow_null=True)
    cluster = ClusterSerializer(nested=True, required=False, allow_null=True)

    class Meta:
        model = CanvasGroup
        fields = (
            'id', 'url', 'display', 'canvas', 'name', 'color', 'x', 'y', 'width', 'height', 'collapsed', 'site',
            'cluster', 'tag', 'created', 'last_updated',
        )
        brief_fields = ('id', 'url', 'display', 'name', 'color')


class CanvasNodeSerializer(ChangeLogMessageSerializer, ValidatedModelSerializer):
    canvas = CanvasSerializer(nested=True)
    object_type = ContentTypeField(
        queryset=ContentType.objects.filter(CANVAS_NODE_MODELS),
    )
    object = GFKSerializerField(read_only=True)
    group = CanvasGroupSerializer(nested=True, required=False, allow_null=True)

    class Meta:
        model = CanvasNode
        fields = (
            'id', 'url', 'display', 'canvas', 'object_type', 'object_id', 'object', 'x', 'y', 'width', 'height',
            'color', 'group', 'created', 'last_updated',
        )
        brief_fields = ('id', 'url', 'display', 'object_type', 'object_id')


class CanvasNoteSerializer(ChangeLogMessageSerializer, ValidatedModelSerializer):
    canvas = CanvasSerializer(nested=True)

    class Meta:
        model = CanvasNote
        fields = (
            'id', 'url', 'display', 'canvas', 'text', 'color', 'x', 'y', 'width', 'height', 'created', 'last_updated',
        )
        brief_fields = ('id', 'url', 'display', 'color')


class CanvasRevisionSerializer(ChangeLogMessageSerializer, ValidatedModelSerializer):
    """POST {"canvas": <id>, "note": "..."} saves the canvas as its next revision; number, author and content are set
    by the server."""
    canvas = CanvasSerializer(nested=True)

    class Meta:
        model = CanvasRevision
        fields = (
            'id', 'url', 'display', 'canvas', 'number', 'note', 'author', 'content', 'created', 'last_updated',
        )
        read_only_fields = ('number', 'author', 'content')
        brief_fields = ('id', 'url', 'display', 'number', 'note')


#
# Bulk layout
#

class LayoutGroupSerializer(serializers.Serializer):
    id = serializers.IntegerField(required=False, allow_null=True)
    # Client-side key for new groups, so that new nodes can reference a group created in the same request
    key = serializers.CharField(required=False, allow_blank=True, max_length=64)
    name = serializers.CharField(max_length=100)
    color = serializers.RegexField(r'^[0-9a-f]{6}$', required=False)
    x = serializers.FloatField()
    y = serializers.FloatField()
    width = serializers.FloatField(min_value=0)
    height = serializers.FloatField(min_value=0)
    # Drawn as a compact box with its objects hidden; unchanged when not sent
    collapsed = serializers.BooleanField(required=False)


class LayoutNodeSerializer(serializers.Serializer):
    id = serializers.IntegerField(required=False, allow_null=True)
    object_type = ContentTypeField(
        queryset=ContentType.objects.filter(CANVAS_NODE_MODELS),
        required=False,
    )
    object_id = serializers.IntegerField(required=False, min_value=1)
    x = serializers.FloatField()
    y = serializers.FloatField()
    width = serializers.FloatField(required=False, allow_null=True, min_value=0)
    height = serializers.FloatField(required=False, allow_null=True, min_value=0)
    # Networks: colour of the node and its "member of" lines; empty = default
    color = serializers.RegexField(r'^([0-9a-f]{6})?$', required=False, allow_blank=True)
    # Either an existing group ID, or the `key` of a group created in the same request
    group = serializers.IntegerField(required=False, allow_null=True)
    group_key = serializers.CharField(required=False, allow_blank=True, max_length=64)

    def validate(self, data):
        if not data.get('id') and not (data.get('object_type') and data.get('object_id')):
            raise serializers.ValidationError(_('New nodes require object_type and object_id.'))
        return data


class LayoutNoteSerializer(serializers.Serializer):
    id = serializers.IntegerField(required=False, allow_null=True)
    # Client-side key for new notes; the response maps it to the new database ID
    key = serializers.CharField(required=False, allow_blank=True, max_length=64)
    text = serializers.CharField(required=False, allow_blank=True, max_length=10000)
    color = serializers.RegexField(r'^[0-9a-f]{6}$', required=False)
    x = serializers.FloatField()
    y = serializers.FloatField()
    width = serializers.FloatField(min_value=0)
    height = serializers.FloatField(min_value=0)


class LayoutPointSerializer(serializers.Serializer):
    x = serializers.FloatField()
    y = serializers.FloatField()


# Ids of derived edges as built by graph.build_edges(): "cable:1-2", "runs_on:ipam.service:3", "part_of:…", …
DERIVED_EDGE_KEY = re.compile(r'^(cable|runs_on|part_of|member_of|resolves_to|in_cluster|k8s_node):[\w.:-]{1,200}$')


def _edge_style_key(key):
    key = str(key)
    return key.isdigit() or bool(DERIVED_EDGE_KEY.fullmatch(key))


class LayoutEdgeStyleSerializer(serializers.Serializer):
    # Bend points of the line in canvas coordinates; empty = automatic curve
    points = LayoutPointSerializer(many=True, required=False, default=list, max_length=50)
    # Line color; empty = color of the connection status
    color = serializers.RegexField(r'^([0-9a-f]{6})?$', required=False, allow_blank=True, default='')
    # Line shape; empty = the default of the plugin setting `edge_line_style`
    line = serializers.ChoiceField(choices=EDGE_LINE_STYLES, required=False, allow_blank=True, default='')
    # Moving dashes along the line
    animate = serializers.BooleanField(required=False, default=False)
    # Side of the source/target box the line attaches to; empty = the side facing the other box
    to = serializers.ChoiceField(choices=EDGE_SIDES, required=False, allow_blank=True, default='')
    # Order of this line in the message path played on the canvas (1, 2, …); 0 = not part of it
    step = serializers.IntegerField(required=False, default=0, min_value=0, max_value=99)

    def get_fields(self):
        fields = super().get_fields()
        # "from" is a Python keyword, so it cannot be a class attribute
        fields['from'] = serializers.ChoiceField(choices=EDGE_SIDES, required=False, allow_blank=True, default='')
        return fields


class CanvasLayoutSerializer(serializers.Serializer):
    """
    Payload of PUT /api/plugins/service-canvas/canvases/<id>/layout/
    """
    nodes = LayoutNodeSerializer(many=True, required=False, default=list)
    groups = LayoutGroupSerializer(many=True, required=False, default=list)
    deleted_nodes = serializers.ListField(child=serializers.IntegerField(), required=False, default=list)
    deleted_groups = serializers.ListField(child=serializers.IntegerField(), required=False, default=list)
    notes = LayoutNoteSerializer(many=True, required=False, default=list)
    deleted_notes = serializers.ListField(child=serializers.IntegerField(), required=False, default=list)
    # Complete map {"<connection id>" or "<derived edge id>": style}; omitted = leave the stored styles untouched.
    # Derived edges (cables, "runs on", "part of", "member of") only store the route the auto layout gave them.
    edge_styles = serializers.DictField(child=LayoutEdgeStyleSerializer(), required=False)

    def validate_edge_styles(self, value):
        if len(value) > 5000 or any(not _edge_style_key(key) for key in value):
            raise serializers.ValidationError(_('Keys must be connection IDs or IDs of derived edges.'))
        return value


class HopOrderSerializer(serializers.Serializer):
    """
    Payload of POST /api/plugins/service-canvas/connections/<id>/reorder-hops/
    """
    hops = serializers.ListField(child=serializers.IntegerField(), allow_empty=True)


class ReplaceObjectSerializer(serializers.Serializer):
    old = serializers.CharField(help_text='Key of the object on the canvas, e.g. "dcim.device:1"')
    new = serializers.CharField(help_text='Key of the replacement, e.g. "virtualization.virtualmachine:5"')
    everywhere = serializers.BooleanField(
        default=True, help_text='Replace on all canvases and move connections and hops to the new object',
    )


class MarkObjectSerializer(serializers.Serializer):
    object = serializers.CharField(help_text='Key of the object on the canvas, e.g. "ipam.prefix:4"')
    mark = serializers.ChoiceField(
        choices=('overlay', 'no-backup'),
        help_text='overlay: VPN network (tag from `overlay_tags`); no-backup: no backup needed (`no_backup_tags`)',
    )


class CanvasImportSerializer(serializers.Serializer):
    yaml = serializers.CharField(help_text='A canvas export (YAML or JSON)', trim_whitespace=False)
    dry_run = serializers.BooleanField(default=True, help_text='Only report what would change')
