from dcim.models import Device
from django.contrib import messages
from django.contrib.contenttypes.models import ContentType
from django.core.exceptions import PermissionDenied
from django.db.models import Case, CharField, Count, Q, Value, When
from django.http import HttpResponse
from django.shortcuts import get_object_or_404, redirect
from django.urls import reverse
from django.utils.translation import get_language, gettext_lazy as _
from django.views import View
from extras.ui.panels import CustomFieldsPanel, TagsPanel
from ipam.models import Service
from ipam.tables import ServiceTable
from netbox.plugins import get_plugin_config
from netbox.ui import actions, layout
from netbox.ui.panels import CommentsPanel, ObjectsTablePanel
from netbox.views import generic
from rest_framework.exceptions import PermissionDenied as DRFPermissionDenied
from rest_framework.exceptions import ValidationError
from utilities.views import (ConditionalLoginRequiredMixin, ViewTab,
                             register_model_view)
from virtualization.models import VirtualMachine

from . import filtersets, forms, graph, kubernetes, revisions, sharing, tables, thumbnail
from .choices import ConnectionDirectionChoices, ConnectionProtocolChoices
from .compat import TitledTemplatePanel
from .constants import EDGE_LINE_STYLES
from .models import (Application, Canvas, CanvasRevision, ConnectionHop,
                     ServiceConnection)
from .ui import panels


def _edge_line_style():
    """Default shape of connection lines from the plugin settings; unknown values fall back to "curved"."""
    value = get_plugin_config("netbox_service_canvas", "edge_line_style")
    return value if value in EDGE_LINE_STYLES else "curved"


#
# Service connections
#


@register_model_view(ServiceConnection, "list", path="", detail=False)
class ServiceConnectionListView(generic.ObjectListView):
    queryset = ServiceConnection.objects.prefetch_related("source", "target").annotate(
        hop_count=Count("hops")
    )
    filterset = filtersets.ServiceConnectionFilterSet
    filterset_form = forms.ServiceConnectionFilterForm
    table = tables.ServiceConnectionTable


@register_model_view(ServiceConnection)
class ServiceConnectionView(generic.ObjectView):
    queryset = ServiceConnection.objects.all()
    template_name = "generic/object.html"
    layout = layout.SimpleLayout(
        left_panels=[
            panels.ServiceConnectionPanel(),
        ],
        right_panels=[
            CustomFieldsPanel(),
            TagsPanel(),
            CommentsPanel(),
        ],
        bottom_panels=[
            ObjectsTablePanel(
                "netbox_service_canvas.connectionhop",
                filters={"connection_id": lambda ctx: ctx["object"].pk},
                title=_("Hops (via)"),
                actions=[
                    actions.AddObject(
                        "netbox_service_canvas.connectionhop",
                        url_params={"connection": lambda ctx: ctx["object"].pk},
                        label=_("Add hop"),
                    ),
                ],
            ),
        ],
    )


@register_model_view(ServiceConnection, "add", detail=False)
@register_model_view(ServiceConnection, "edit")
class ServiceConnectionEditView(generic.ObjectEditView):
    queryset = ServiceConnection.objects.all()
    form = forms.ServiceConnectionForm


@register_model_view(ServiceConnection, "delete")
class ServiceConnectionDeleteView(generic.ObjectDeleteView):
    queryset = ServiceConnection.objects.all()


@register_model_view(ServiceConnection, "bulk_import", path="import", detail=False)
class ServiceConnectionBulkImportView(generic.BulkImportView):
    queryset = ServiceConnection.objects.all()
    model_form = forms.ServiceConnectionImportForm


@register_model_view(ServiceConnection, "bulk_edit", path="edit", detail=False)
class ServiceConnectionBulkEditView(generic.BulkEditView):
    queryset = ServiceConnection.objects.prefetch_related("source", "target").annotate(
        hop_count=Count("hops")
    )
    filterset = filtersets.ServiceConnectionFilterSet
    table = tables.ServiceConnectionTable
    form = forms.ServiceConnectionBulkEditForm


@register_model_view(ServiceConnection, "bulk_delete", path="delete", detail=False)
class ServiceConnectionBulkDeleteView(generic.BulkDeleteView):
    queryset = ServiceConnection.objects.prefetch_related("source", "target").annotate(
        hop_count=Count("hops")
    )
    filterset = filtersets.ServiceConnectionFilterSet
    table = tables.ServiceConnectionTable


#
# Connection hops
#


@register_model_view(ConnectionHop, "list", path="", detail=False)
class ConnectionHopListView(generic.ObjectListView):
    queryset = ConnectionHop.objects.prefetch_related("object")
    filterset = filtersets.ConnectionHopFilterSet
    filterset_form = forms.ConnectionHopFilterForm
    table = tables.ConnectionHopTable


@register_model_view(ConnectionHop)
class ConnectionHopView(generic.ObjectView):
    queryset = ConnectionHop.objects.all()
    template_name = "generic/object.html"
    layout = layout.SimpleLayout(
        left_panels=[
            panels.ConnectionHopPanel(),
        ],
        right_panels=[
            CustomFieldsPanel(),
            TagsPanel(),
        ],
    )


@register_model_view(ConnectionHop, "add", detail=False)
@register_model_view(ConnectionHop, "edit")
class ConnectionHopEditView(generic.ObjectEditView):
    queryset = ConnectionHop.objects.all()
    form = forms.ConnectionHopForm


@register_model_view(ConnectionHop, "delete")
class ConnectionHopDeleteView(generic.ObjectDeleteView):
    queryset = ConnectionHop.objects.all()


@register_model_view(ConnectionHop, "bulk_import", path="import", detail=False)
class ConnectionHopBulkImportView(generic.BulkImportView):
    queryset = ConnectionHop.objects.all()
    model_form = forms.ConnectionHopImportForm


@register_model_view(ConnectionHop, "bulk_edit", path="edit", detail=False)
class ConnectionHopBulkEditView(generic.BulkEditView):
    queryset = ConnectionHop.objects.prefetch_related("object")
    filterset = filtersets.ConnectionHopFilterSet
    table = tables.ConnectionHopTable
    form = forms.ConnectionHopBulkEditForm


@register_model_view(ConnectionHop, "bulk_delete", path="delete", detail=False)
class ConnectionHopBulkDeleteView(generic.BulkDeleteView):
    queryset = ConnectionHop.objects.prefetch_related("object")
    filterset = filtersets.ConnectionHopFilterSet
    table = tables.ConnectionHopTable


#
# Applications
#


@register_model_view(Application, "list", path="", detail=False)
class ApplicationListView(generic.ObjectListView):
    queryset = Application.objects.select_related("cluster").prefetch_related("services").annotate(
        service_count=Count("services")
    )
    filterset = filtersets.ApplicationFilterSet
    filterset_form = forms.ApplicationFilterForm
    table = tables.ApplicationTable


@register_model_view(Application)
class ApplicationView(generic.ObjectView):
    queryset = Application.objects.all()
    template_name = "generic/object.html"
    layout = layout.SimpleLayout(
        left_panels=[
            panels.ApplicationPanel(),
        ],
        right_panels=[
            CustomFieldsPanel(),
            TagsPanel(),
            CommentsPanel(),
        ],
    )


@register_model_view(Application, "add", detail=False)
@register_model_view(Application, "edit")
class ApplicationEditView(generic.ObjectEditView):
    queryset = Application.objects.all()
    form = forms.ApplicationForm


@register_model_view(Application, "delete")
class ApplicationDeleteView(generic.ObjectDeleteView):
    queryset = Application.objects.all()


@register_model_view(Application, "bulk_import", path="import", detail=False)
class ApplicationBulkImportView(generic.BulkImportView):
    queryset = Application.objects.all()
    model_form = forms.ApplicationImportForm


@register_model_view(Application, "bulk_edit", path="edit", detail=False)
class ApplicationBulkEditView(generic.BulkEditView):
    queryset = Application.objects.select_related("cluster").prefetch_related("services").annotate(
        service_count=Count("services")
    )
    filterset = filtersets.ApplicationFilterSet
    table = tables.ApplicationTable
    form = forms.ApplicationBulkEditForm


@register_model_view(Application, "bulk_delete", path="delete", detail=False)
class ApplicationBulkDeleteView(generic.BulkDeleteView):
    queryset = Application.objects.select_related("cluster").prefetch_related("services").annotate(
        service_count=Count("services")
    )
    filterset = filtersets.ApplicationFilterSet
    table = tables.ApplicationTable


@register_model_view(Application, "services", path="services")
class ApplicationServicesView(generic.ObjectChildrenView):
    queryset = Application.objects.all()
    child_model = Service
    table = ServiceTable
    tab = ViewTab(
        label=_("Services"),
        badge=lambda obj: obj.services.count(),
        permission="ipam.view_service",
        weight=500,
    )

    def get_children(self, request, parent):
        return parent.services.restrict(request.user, "view").prefetch_related(
            "parent", "ipaddresses"
        )


#
# Canvases
#


@register_model_view(Canvas, "list", path="", detail=False)
class CanvasListView(generic.ObjectListView):
    queryset = Canvas.objects.select_related("site").annotate(node_count=Count("nodes"))
    filterset = filtersets.CanvasFilterSet
    filterset_form = forms.CanvasFilterForm
    table = tables.CanvasTable
    template_name = "netbox_service_canvas/canvas_list.html"


class CanvasThumbnailView(ConditionalLoginRequiredMixin, View):
    """Picture of a canvas for the tiles of the canvas list (same drawing as the share image, but behind login)."""

    def get(self, request, pk):
        canvas = get_object_or_404(Canvas.objects.restrict(request.user, "view"), pk=pk)
        theme = "dark" if request.GET.get("theme") == "dark" else "light"
        svg = thumbnail.canvas_svg(canvas, request.user, theme)
        width = request.GET.get("width", "")
        if width.isdigit() and 100 <= int(width) <= 4000:
            svg = thumbnail.scale(svg, int(width))
        response = HttpResponse(svg, content_type="image/svg+xml")
        response["Cache-Control"] = "private, max-age=60"
        response["Content-Security-Policy"] = (
            "default-src 'none'; style-src 'unsafe-inline'"
        )
        response["X-Content-Type-Options"] = "nosniff"
        return response


@register_model_view(Canvas)
class CanvasView(generic.ObjectView):
    queryset = Canvas.objects.all()
    template_name = "generic/object.html"
    layout = layout.SimpleLayout(
        left_panels=[
            panels.CanvasPanel(),
        ],
        right_panels=[
            CustomFieldsPanel(),
            TagsPanel(),
            CommentsPanel(),
        ],
        bottom_panels=[
            TitledTemplatePanel('netbox_service_canvas/inc/canvas_preview.html', title=_('Preview')),
            TitledTemplatePanel('netbox_service_canvas/inc/canvas_revisions.html', title=_('Revisions')),
            TitledTemplatePanel('netbox_service_canvas/inc/canvas_share.html', title=_('Share image')),
        ],
    )

    def get_extra_context(self, request, instance):
        can_change = (
            Canvas.objects.restrict(request.user, "change")
            .filter(pk=instance.pk)
            .exists()
        )
        return {
            "editor_config": editor_config(request, instance, preview=True),
            "can_share": can_change,
            "new_share_url": request.session.pop(f"nsc_share_url_{instance.pk}", None),
            "revisions": instance.revisions.order_by("-number"),
            "can_add_revision": can_change
            and request.user.has_perm("netbox_service_canvas.add_canvasrevision"),
            "can_delete_revision": request.user.has_perm(
                "netbox_service_canvas.delete_canvasrevision"
            ),
        }


@register_model_view(Canvas, "revisions", path="revisions")
class CanvasRevisionsView(ConditionalLoginRequiredMixin, View):
    """POST action=save (with note), action=restore or action=delete (with revision) from the Revisions panel."""

    def post(self, request, pk):
        canvas = get_object_or_404(Canvas.objects.restrict(request.user, "view"), pk=pk)
        action = request.POST.get("action")
        try:
            if action == "save":
                revision = revisions.create_revision(
                    canvas, request.user, request.POST.get("note", "")
                )
                messages.success(
                    request,
                    _("Saved revision {number}.").format(number=revision.number),
                )
            elif action in ("restore", "delete"):
                revision = get_object_or_404(
                    CanvasRevision.objects.restrict(
                        request.user, "view" if action == "restore" else "delete"
                    ),
                    canvas=canvas,
                    pk=request.POST.get("revision"),
                )
                if action == "restore":
                    revisions.restore_revision(revision, request.user)
                    messages.success(
                        request,
                        _("Restored revision {number}.").format(number=revision.number),
                    )
                else:
                    revision._changelog_message = revisions.CHANGELOG_MESSAGE
                    revision.delete()
                    messages.info(
                        request,
                        _("Deleted revision {number}.").format(number=revision.number),
                    )
        except (PermissionDenied, DRFPermissionDenied):
            messages.error(
                request, _("You may not change this canvas or its revisions.")
            )
        except ValidationError as e:
            messages.error(
                request,
                _("Could not restore: {error}").format(error=_flatten(e.detail)),
            )
        return redirect(canvas.get_absolute_url())


def _flatten(detail):
    if isinstance(detail, dict):
        return "; ".join(f"{k}: {_flatten(v)}" for k, v in detail.items())
    if isinstance(detail, (list, tuple)):
        return "; ".join(_flatten(v) for v in detail)
    return str(detail)


@register_model_view(Canvas, "share", path="share")
class CanvasShareView(ConditionalLoginRequiredMixin, View):
    """POST action=create (also regenerates) or action=revoke the public share image link of a canvas."""

    def post(self, request, pk):
        canvas = get_object_or_404(
            Canvas.objects.restrict(request.user, "change"), pk=pk
        )
        action = request.POST.get("action")
        canvas.snapshot()
        if action == "create":
            token, key = sharing.new_token()
            canvas.share_key = key
            canvas.save()
            url = request.build_absolute_uri(
                reverse(
                    "plugins:netbox_service_canvas:canvas_share_image", args=[token]
                )
            )
            # Shown once in the Share image panel (with a copy button), then gone: only the hash is stored
            request.session[f"nsc_share_url_{canvas.pk}"] = url
            messages.success(
                request,
                _(
                    "Share image link created. Copy it from the Share image panel below."
                ),
            )
        elif action == "revoke" and canvas.share_key:
            canvas.share_key = ""
            canvas.save()
            messages.info(request, _("Share image link revoked."))
        return redirect(canvas.get_absolute_url())


class CanvasShareImageView(View):
    """
    Public, read-only SVG of a shared canvas (no login): only the canvas's own objects, drawn from the saved layout.
    """

    # Shown instead of a broken-image icon where a revoked or regenerated link is still embedded
    NOT_FOUND_SVG = (
        '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="60" viewBox="0 0 420 60" '
        'font-family="Helvetica, Arial, sans-serif"><rect x="1" y="1" width="418" height="58" rx="6" fill="#f8f9fa" '
        'stroke="#adb5bd" stroke-dasharray="6 4"/><text x="210" y="27" font-size="14" text-anchor="middle" '
        'fill="#495057">NetBox Service Canvas: this image link is no longer valid</text>'
        '<text x="210" y="45" font-size="11" '
        'text-anchor="middle" fill="#868e96">It was revoked or regenerated. Ask for a new link.</text></svg>'
    )

    def get(self, request, token):
        canvas = None
        if len(token) >= 20:
            canvas = Canvas.objects.filter(share_key=sharing.hash_token(token)).first()
        if canvas is None:
            response = HttpResponse(
                self.NOT_FOUND_SVG, content_type="image/svg+xml", status=404
            )
            response["Cache-Control"] = "no-cache, max-age=0"
            response["X-Content-Type-Options"] = "nosniff"
            return response
        svg = thumbnail.canvas_svg(canvas, None)
        width = request.GET.get("width", "")
        if width.isdigit() and 100 <= int(width) <= 8000:
            svg = thumbnail.scale(svg, int(width))
        response = HttpResponse(svg, content_type="image/svg+xml")
        response["Cache-Control"] = "no-cache, max-age=0"
        response["Content-Security-Policy"] = (
            "default-src 'none'; style-src 'unsafe-inline'"
        )
        response["X-Content-Type-Options"] = "nosniff"
        response["Referrer-Policy"] = "no-referrer"
        return response


@register_model_view(Canvas, "add", detail=False)
@register_model_view(Canvas, "edit")
class CanvasEditView(generic.ObjectEditView):
    queryset = Canvas.objects.all()
    form = forms.CanvasForm


@register_model_view(Canvas, "delete")
class CanvasDeleteView(generic.ObjectDeleteView):
    queryset = Canvas.objects.all()


@register_model_view(Canvas, "bulk_import", path="import", detail=False)
class CanvasBulkImportView(generic.BulkImportView):
    queryset = Canvas.objects.all()
    model_form = forms.CanvasImportForm


@register_model_view(Canvas, "bulk_edit", path="edit", detail=False)
class CanvasBulkEditView(generic.BulkEditView):
    queryset = Canvas.objects.annotate(node_count=Count("nodes"))
    filterset = filtersets.CanvasFilterSet
    table = tables.CanvasTable
    form = forms.CanvasBulkEditForm


@register_model_view(Canvas, "bulk_delete", path="delete", detail=False)
class CanvasBulkDeleteView(generic.BulkDeleteView):
    queryset = Canvas.objects.annotate(node_count=Count("nodes"))
    filterset = filtersets.CanvasFilterSet
    table = tables.CanvasTable


#
# "Connections" tab on Device, VirtualMachine and Service (Phase 2)
#


def _member_services(obj):
    """
    Services whose connections count for `obj`: the services running on a device/VM, or those of an application.
    """
    if isinstance(obj, (Device, VirtualMachine)):
        ct = ContentType.objects.get_for_model(obj)
        return Service.objects.filter(parent_object_type=ct, parent_object_id=obj.pk)
    if isinstance(obj, Application):
        return obj.services.all()
    return Service.objects.none()


def _connection_q(obj):
    """
    Connections where `obj` is an endpoint. For devices, VMs and applications, connections of their services are
    included.
    """
    q = ServiceConnection.endpoint_q(obj)
    for service in _member_services(obj):
        q |= ServiceConnection.endpoint_q(service)
    return q


def _source_q(obj):
    """Q matching connections whose *source* is `obj` (or one of its services)."""
    q = Q(source_type=ContentType.objects.get_for_model(obj), source_id=obj.pk)
    service_ids = _member_services(obj).values_list("pk")
    return q | Q(
        source_type=ContentType.objects.get_for_model(Service),
        source_id__in=service_ids,
    )


def connection_count(obj):
    return ServiceConnection.objects.filter(_connection_q(obj)).count()


class ObjectConnectionsView(generic.ObjectChildrenView):
    child_model = ServiceConnection
    table = tables.ObjectServiceConnectionTable
    filterset = filtersets.ServiceConnectionFilterSet
    filterset_form = forms.ServiceConnectionFilterForm
    tab = ViewTab(
        label=_("Connections"),
        badge=connection_count,
        permission="netbox_service_canvas.view_serviceconnection",
        weight=2100,
        hide_if_empty=True,
    )

    def get_children(self, request, parent):
        return (
            ServiceConnection.objects.restrict(request.user, "view")
            .filter(_connection_q(parent))
            .annotate(
                relation=Case(
                    When(
                        direction=ConnectionDirectionChoices.DIRECTION_BI,
                        then=Value("bidirectional"),
                    ),
                    When(_source_q(parent), then=Value("outgoing")),
                    default=Value("incoming"),
                    output_field=CharField(),
                ),
                hop_count=Count("hops"),
            )
            .prefetch_related("source", "target")
        )


@register_model_view(Device, "service_connections", path="service-connections")
class DeviceConnectionsView(ObjectConnectionsView):
    queryset = Device.objects.all()


@register_model_view(VirtualMachine, "service_connections", path="service-connections")
class VirtualMachineConnectionsView(ObjectConnectionsView):
    queryset = VirtualMachine.objects.all()


@register_model_view(Service, "service_connections", path="service-connections")
class ServiceConnectionsView(ObjectConnectionsView):
    queryset = Service.objects.all()


@register_model_view(Application, "service_connections", path="connections")
class ApplicationConnectionsView(ObjectConnectionsView):
    queryset = Application.objects.all()
    tab = ViewTab(
        label=_("Connections"),
        badge=connection_count,
        permission="netbox_service_canvas.view_serviceconnection",
        weight=600,
    )


#
# Canvas editor (Phase 3+)
#


@register_model_view(Canvas, "editor", path="editor")
class CanvasEditorView(generic.ObjectView):
    """
    Hosts the React canvas editor. All data is loaded by the frontend through the REST API using the user's session,
    so permissions are enforced by the API; the flags passed here only control which UI elements are shown.
    """

    queryset = Canvas.objects.all()
    template_name = "netbox_service_canvas/canvas_editor.html"
    tab = ViewTab(
        label=_("Editor"),
        weight=50,
        permission="netbox_service_canvas.view_canvas",
    )

    def get_extra_context(self, request, instance):
        return {"editor_config": editor_config(request, instance)}


def _extra_types(user):
    """Sidebar entries for node types of optional plugins (see graph.register_optional_types)."""
    result = []
    if graph.DNS_RECORD in graph.MODELS and user.has_perm(
        "netbox_vitalqip.view_dnsrecord"
    ):
        result.append(
            {
                "label": graph.DNS_RECORD,
                "title": "DNS records",
                "icon": "mdi-dns",
                "list_url": reverse("plugins-api:netbox_vitalqip-api:dnsrecord-list"),
            }
        )
    if graph.ENDPOINT in graph.MODELS and user.has_perm(
        "netbox_endpoints.view_endpoint"
    ):
        result.append(
            {
                "label": graph.ENDPOINT,
                "title": "Endpoints",
                "icon": "mdi-cellphone-link",
                "list_url": reverse("plugins-api:netbox_endpoints-api:endpoint-list"),
            }
        )
    for source in kubernetes.sources().values():
        if user.has_perm(source.label.replace(".", ".view_")):
            result.append(
                {
                    "label": source.label,
                    "title": source.title_plural,
                    "icon": kubernetes.ICONS[source.role],
                    "role": source.role,
                    "list_url": reverse(
                        "plugins-api:netbox_custom_objects-api:customobject-list",
                        kwargs={"custom_object_type": source.slug},
                    ),
                }
            )
    return result


def editor_config(request, instance, preview=False):
    """
    Configuration of the React editor (rendered with json_script). `preview` mounts it read-only, without toolbar,
    sidebar and panels, for the preview on the canvas detail page.
    """
    user = request.user
    can_change_canvas = (
        Canvas.objects.restrict(user, "change").filter(pk=instance.pk).exists()
    )

    def has(perm):
        return user.has_perm(perm)

    config = {
        "canvas": {
            "id": instance.pk,
            "name": instance.name,
            "site_id": instance.site_id,
            "cluster_id": instance.cluster_id,
            "footer": instance.footer(),
        },
        "urls": {
            "api": reverse("api-root"),
            "plugin_api": reverse("plugins-api:netbox_service_canvas-api:api-root"),
            "canvas": instance.get_absolute_url(),
        },
        # Node types of other plugins that are installed: label, sidebar title, icon and REST list URL
        'extra_types': _extra_types(user),
        'grid_size': get_plugin_config('netbox_service_canvas', 'grid_size'),
        # Active NetBox UI language (user preference); the editor ships English and German texts
        'language': get_language() or 'en',
        'edge_line_style': _edge_line_style(),
        # Connection protocols including FIELD_CHOICES extensions from the NetBox configuration
        "protocols": [
            [value, str(label)] for value, label in ConnectionProtocolChoices
        ],
        "perms": {
            "change_canvas": can_change_canvas,
            "edit_layout": can_change_canvas
            and all(
                has(f"netbox_service_canvas.{p}")
                for p in (
                    "add_canvasnode",
                    "change_canvasnode",
                    "delete_canvasnode",
                )
            ),
            "edit_groups": can_change_canvas
            and all(
                has(f"netbox_service_canvas.{p}")
                for p in (
                    "add_canvasgroup",
                    "change_canvasgroup",
                    "delete_canvasgroup",
                )
            ),
            "add_connection": has("netbox_service_canvas.add_serviceconnection"),
            "change_connection": has("netbox_service_canvas.change_serviceconnection"),
            "delete_connection": has("netbox_service_canvas.delete_serviceconnection"),
            "add_hop": has("netbox_service_canvas.add_connectionhop"),
            "change_hop": has("netbox_service_canvas.change_connectionhop"),
            "delete_hop": has("netbox_service_canvas.delete_connectionhop"),
            "add_service": has("ipam.add_service"),
            "change_service": has("ipam.change_service"),
            "add_device": has("dcim.add_device"),
            "add_cable": has("dcim.add_cable"),
            "change_cable": has("dcim.change_cable"),
            "add_virtualmachine": has("virtualization.add_virtualmachine"),
            "add_application": has("netbox_service_canvas.add_application"),
            "change_application": has("netbox_service_canvas.change_application"),
            "edit_notes": can_change_canvas
            and all(
                has(f"netbox_service_canvas.{p}")
                for p in (
                    "add_canvasnote",
                    "change_canvasnote",
                    "delete_canvasnote",
                )
            ),
            "add_revision": can_change_canvas
            and has("netbox_service_canvas.add_canvasrevision"),
        },
        "focus": request.GET.get("focus", ""),
    }
    config["urls"]["editor"] = reverse(
        "plugins:netbox_service_canvas:canvas_editor", args=[instance.pk]
    )
    config["preview"] = preview
    return config
