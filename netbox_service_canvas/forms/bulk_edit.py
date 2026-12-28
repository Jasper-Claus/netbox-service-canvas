from django import forms
from django.utils.translation import gettext_lazy as _

from dcim.models import Site
from netbox.forms import NetBoxModelBulkEditForm, PrimaryModelBulkEditForm
from utilities.forms import add_blank_choice
from utilities.forms.fields import DynamicModelChoiceField
from utilities.forms.rendering import FieldSet
from utilities.forms.widgets import BulkEditNullBooleanSelect
from virtualization.models import Cluster

from ..choices import (
    ApplicationCriticalityChoices,
    ApplicationIconChoices,
    ApplicationStatusChoices,
    ConnectionDirectionChoices,
    ConnectionKindChoices,
    ConnectionProtocolChoices,
    ConnectionStatusChoices,
)
from ..constants import PORT_MAX, PORT_MIN
from ..models import Application, Canvas, ConnectionHop, ServiceConnection

__all__ = (
    'ApplicationBulkEditForm',
    'CanvasBulkEditForm',
    'ConnectionHopBulkEditForm',
    'ServiceConnectionBulkEditForm',
)


class ServiceConnectionBulkEditForm(PrimaryModelBulkEditForm):
    direction = forms.ChoiceField(
        label=_('Direction'),
        choices=add_blank_choice(ConnectionDirectionChoices),
        required=False,
    )
    protocol = forms.ChoiceField(
        label=_('Protocol'),
        choices=add_blank_choice(ConnectionProtocolChoices),
        required=False,
    )
    port = forms.IntegerField(
        label=_('Port'),
        min_value=PORT_MIN,
        max_value=PORT_MAX,
        required=False,
    )
    data_description = forms.CharField(
        label=_('Data'),
        max_length=200,
        required=False,
    )
    status = forms.ChoiceField(
        label=_('Status'),
        choices=add_blank_choice(ConnectionStatusChoices),
        required=False,
    )

    kind = forms.ChoiceField(
        label=_('Kind'),
        choices=add_blank_choice(ConnectionKindChoices),
        required=False,
    )
    redundancy_group = forms.CharField(
        label=_('Redundancy group'),
        max_length=50,
        required=False,
    )

    model = ServiceConnection
    fieldsets = (
        FieldSet('direction', 'protocol', 'port', 'data_description', 'status', 'kind', 'redundancy_group',
                 'description'),
    )
    nullable_fields = ('port', 'data_description', 'redundancy_group', 'description', 'comments')


class ConnectionHopBulkEditForm(NetBoxModelBulkEditForm):
    note = forms.CharField(
        label=_('Note'),
        max_length=200,
        required=False,
    )

    model = ConnectionHop
    fieldsets = (
        FieldSet('note'),
    )
    nullable_fields = ('note',)


class CanvasBulkEditForm(PrimaryModelBulkEditForm):
    site = DynamicModelChoiceField(
        label=_('Site'),
        queryset=Site.objects.all(),
        required=False,
    )
    cluster = DynamicModelChoiceField(
        label=_('Cluster'),
        queryset=Cluster.objects.all(),
        required=False,
    )

    show_footer = forms.NullBooleanField(
        label=_('Show footer'),
        required=False,
        widget=BulkEditNullBooleanSelect(),
    )

    model = Canvas
    fieldsets = (
        FieldSet('site', 'cluster', 'description'),
        FieldSet('show_footer', name=_('Footer')),
    )
    nullable_fields = ('site', 'cluster', 'description', 'comments')


class ApplicationBulkEditForm(PrimaryModelBulkEditForm):
    status = forms.ChoiceField(
        label=_('Status'),
        choices=add_blank_choice(ApplicationStatusChoices),
        required=False,
    )
    version = forms.CharField(
        label=_('Version'),
        max_length=50,
        required=False,
    )

    criticality = forms.ChoiceField(
        label=_('Criticality'),
        choices=add_blank_choice(ApplicationCriticalityChoices),
        required=False,
    )
    icon = forms.ChoiceField(
        label=_('Icon'),
        choices=add_blank_choice(ApplicationIconChoices),
        required=False,
    )
    cluster = DynamicModelChoiceField(
        label=_('Cluster'),
        queryset=Cluster.objects.all(),
        required=False,
    )

    model = Application
    fieldsets = (
        FieldSet('status', 'criticality', 'version', 'icon', 'cluster', 'description'),
    )
    nullable_fields = ('criticality', 'version', 'icon', 'cluster', 'description', 'comments')
