from django.utils.translation import gettext_lazy as _

from netbox.ui import attrs, panels


class ServiceConnectionPanel(panels.ObjectAttributesPanel):
    source = attrs.GenericForeignKeyAttr('source', label=_('Source'), linkify=True)
    target = attrs.GenericForeignKeyAttr('target', label=_('Target'), linkify=True)
    direction = attrs.ChoiceAttr('direction', label=_('Direction'))
    protocol = attrs.ChoiceAttr('protocol', label=_('Protocol'))
    port = attrs.TextAttr('port', label=_('Port'))
    data_description = attrs.TextAttr('data_description', label=_('Data'))
    status = attrs.ChoiceAttr('status', label=_('Status'))
    kind = attrs.ChoiceAttr('kind', label=_('Kind'))
    redundancy_group = attrs.TextAttr('redundancy_group', label=_('Redundancy group'))
    description = attrs.TextAttr('description', label=_('Description'))


class ConnectionHopPanel(panels.ObjectAttributesPanel):
    connection = attrs.RelatedObjectAttr('connection', label=_('Connection'), linkify=True)
    order = attrs.TextAttr('order', label=_('Position'))
    object = attrs.GenericForeignKeyAttr('object', label=_('Via'), linkify=True)
    note = attrs.TextAttr('note', label=_('Note'))


class CanvasPanel(panels.ObjectAttributesPanel):
    name = attrs.TextAttr('name', label=_('Name'))
    site = attrs.RelatedObjectAttr('site', label=_('Site'), linkify=True)
    cluster = attrs.RelatedObjectAttr('cluster', label=_('Cluster'), linkify=True)
    show_footer = attrs.BooleanAttr('show_footer', label=_('Footer'))
    description = attrs.TextAttr('description', label=_('Description'))


class ApplicationPanel(panels.ObjectAttributesPanel):
    name = attrs.TextAttr('name', label=_('Name'))
    status = attrs.ChoiceAttr('status', label=_('Status'))
    criticality = attrs.ChoiceAttr('criticality', label=_('Criticality'))
    version = attrs.TextAttr('version', label=_('Version'))
    cluster = attrs.RelatedObjectAttr('cluster', label=_('Cluster'), linkify=True)
    web_url = attrs.TemplatedAttr('web_url', label=_('URL'), template_name='netbox_service_canvas/inc/url_attr.html')
    description = attrs.TextAttr('description', label=_('Description'))
