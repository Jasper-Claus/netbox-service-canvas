from django.db.models import Q

#
# Allowed object types for the generic relations of this plugin.
# Each tuple entry is (app_label, model). The Q objects are used as `limit_choices_to`
# and as queryset filters for ContentType selection in forms and serializers.
#


def _q(models):
    query = Q()
    for app_label, model in models:
        query |= Q(app_label=app_label, model=model)
    return query


# Endpoints of other plugins (netbox-endpoints: badges, phones, operator PCs, ...). Placed on a canvas and used as
# connection endpoints only while that plugin is installed (see graph.MODELS); listed unconditionally so the
# migration state does not depend on which plugins are installed.
OPTIONAL_ENDPOINT_TYPES = (("netbox_endpoints", "endpoint"),)

# Endpoints of a ServiceConnection
CONNECTION_ENDPOINT_TYPES = (
    ("ipam", "service"),
    ("dcim", "device"),
    ("virtualization", "virtualmachine"),
    ("netbox_service_canvas", "application"),
    ("ipam", "ipaddress"),  # e.g. a load balancer VIP
    ("circuits", "circuit"),
) + OPTIONAL_ENDPOINT_TYPES
CONNECTION_ENDPOINT_MODELS = _q(CONNECTION_ENDPOINT_TYPES)

# Intermediate stations ("via") of a ServiceConnection
HOP_OBJECT_TYPES = (
    ("ipam", "service"),
    ("dcim", "interface"),
    ("virtualization", "vminterface"),
    ("ipam", "vlan"),
    ("ipam", "vrf"),
    ("ipam", "prefix"),
    ("ipam", "ipaddress"),
    ("vpn", "tunnel"),
    ("dcim", "device"),
    ("virtualization", "virtualmachine"),
    ("circuits", "circuit"),
)
HOP_OBJECT_MODELS = _q(HOP_OBJECT_TYPES)

# Networks that can be placed on a canvas. They are not connection endpoints: their edges ("member of") are derived
# from IP addresses, interface VLANs and Prefix.vlan.
NETWORK_NODE_TYPES = (
    ("ipam", "prefix"),
    ("ipam", "vlan"),
)

# Virtualization clusters (VMware, Proxmox, ...): their VMs and hosts are linked by derived "in cluster" edges, and the
# impact analysis treats the cluster's hosts as a redundancy group for VMs that are not pinned to one host
CLUSTER_NODE_TYPES = (("virtualization", "cluster"),)

# Other canvases, placed as "portal" nodes: click to open; connections to objects that are only on the linked canvas are
# drawn to the portal (derived, never stored)
CANVAS_LINK_TYPES = (("netbox_service_canvas", "canvas"),)

# Objects of other plugins, placed only while that plugin is installed (see graph.MODELS): DNS records of
# netbox-vitalqip, linked by derived "resolves to" edges to the IP addresses (VIPs) they point at, and the endpoints
# above. Listed here unconditionally so the migration state does not depend on which plugins are installed.
OPTIONAL_NODE_TYPES = (("netbox_vitalqip", "dnsrecord"),) + OPTIONAL_ENDPOINT_TYPES

# Objects that can be placed on a canvas
CANVAS_NODE_TYPES = tuple(
    dict.fromkeys(
        CONNECTION_ENDPOINT_TYPES
        + NETWORK_NODE_TYPES
        + CLUSTER_NODE_TYPES
        + CANVAS_LINK_TYPES
        + OPTIONAL_NODE_TYPES
    )
)
# Kubernetes clusters, nodes and workloads (namespaces, …) kept as custom objects (netbox-custom-objects plugin). Their
# models are created per type at runtime ("table<ID>model"); which types can be placed is decided in kubernetes.py.
CUSTOM_OBJECT_MODELS = Q(app_label="netbox_custom_objects", model__startswith="table")
CANVAS_NODE_MODELS = _q(CANVAS_NODE_TYPES) | CUSTOM_OBJECT_MODELS

# Shapes of connection lines in the editor (stored per connection in Canvas.edge_styles; default from the
# plugin setting `edge_line_style`). Mirrors LINE_SHAPES in frontend/src/choices.ts.
EDGE_LINE_STYLES = ("curved", "straight", "step")

# Points of a box a connection line can attach to (Canvas.edge_styles "from"/"to"; unset = the point facing the other
# box): two on the top and bottom edge, one on the left and right edge. "top"/"bottom" (middle of the edge) are older
# stored values, still accepted and drawn. Mirrors SIDES in frontend/src/ends.ts.
EDGE_SIDES = ("top-left", "top-right", "right", "bottom-right", "bottom-left", "left", "top", "bottom")

PORT_MIN = 1
PORT_MAX = 65535
