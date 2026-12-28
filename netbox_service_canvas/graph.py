"""
Read-side helpers for the canvas editor: turn NetBox objects into compact node descriptors and derive the edges
between them. Edges are never stored per canvas. They come from Service.parent ("runs on"), Application.services
("part of"), ServiceConnection, the cables documented in NetBox (physical layer), the cluster of VMs and hosts ("in
cluster") and, for Prefix and VLAN nodes, the IP addresses and interface VLANs of the devices/VMs ("member of").

Object keys have the form "<app_label>.<model>:<pk>", e.g. "ipam.service:12".
"""

from collections import defaultdict

from circuits.models import Circuit
from dcim.models import Cable, Device, Interface
from django.apps import apps
from django.contrib.contenttypes.models import ContentType
from django.db.models import Count, Q
from django.urls import reverse
from ipam.choices import PrefixStatusChoices
from ipam.models import VLAN, IPAddress, Prefix, Service
from netbox.plugins import get_plugin_config
from virtualization.models import Cluster, VirtualMachine, VMInterface

from . import kubernetes
from .compat import service_ports
from .icons import device_icon, vm_icon
from .models import Application, Canvas, CanvasNode, ServiceConnection

MODELS = {
    "dcim.device": Device,
    "virtualization.virtualmachine": VirtualMachine,
    "ipam.service": Service,
    "netbox_service_canvas.application": Application,
    "ipam.prefix": Prefix,
    "ipam.vlan": VLAN,
    "ipam.ipaddress": IPAddress,
    "circuits.circuit": Circuit,
    "virtualization.cluster": Cluster,
    "netbox_service_canvas.canvas": Canvas,
}
NODE_TYPE = {
    "dcim.device": "device",
    "virtualization.virtualmachine": "virtualmachine",
    "ipam.service": "service",
    "netbox_service_canvas.application": "application",
    "ipam.prefix": "prefix",
    "ipam.vlan": "vlan",
    "ipam.ipaddress": "ipaddress",
    "circuits.circuit": "circuit",
    "virtualization.cluster": "cluster",
    "netbox_service_canvas.canvas": "canvas",
}
APPLICATION = "netbox_service_canvas.application"
SERVICE = "ipam.service"
PREFIX = "ipam.prefix"
VLAN_LABEL = "ipam.vlan"
DEVICE = "dcim.device"
VM = "virtualization.virtualmachine"
IP_LABEL = "ipam.ipaddress"
CIRCUIT = "circuits.circuit"
CLUSTER = "virtualization.cluster"
# Objects the backup data check looks at (and that can be tagged "no backup needed")
BACKUP_LABELS = ("dcim.device", "virtualization.virtualmachine", "ipam.service", "netbox_service_canvas.application")
CANVAS_LABEL = "netbox_service_canvas.canvas"
DNS_RECORD = "netbox_vitalqip.dnsrecord"
ENDPOINT = "netbox_endpoints.endpoint"


def register_optional_types():
    """
    Node types of optional plugins, only usable while the plugin is installed (called from the plugin's ready()).
    """
    if apps.is_installed("netbox_vitalqip"):
        try:
            MODELS[DNS_RECORD] = apps.get_model("netbox_vitalqip", "DnsRecord")
            NODE_TYPE[DNS_RECORD] = "dnsrecord"
        except LookupError:  # netbox-vitalqip older than 0.3.0
            pass
    if apps.is_installed("netbox_endpoints"):
        try:
            MODELS[ENDPOINT] = apps.get_model("netbox_endpoints", "Endpoint")
            NODE_TYPE[ENDPOINT] = "endpoint"
        except LookupError:
            pass


def node_labels():
    """The "app.model" labels that can be placed on a canvas right now (optional plugins included if installed)."""
    return set(MODELS) | set(kubernetes.sources())


def is_node_label(label):
    """`label` can be placed on a canvas right now; asks for custom object types only when it is one."""
    return label in MODELS or kubernetes.placeable(label)


# Interface models an IP address can be assigned to, with the field pointing to their host
INTERFACE_HOSTS = {
    "dcim.interface": (DEVICE, "device_id"),
    "virtualization.vminterface": (VM, "virtual_machine_id"),
}


def _visible(queryset, user):
    """Objects `user` may view; `user=None` means unrestricted (only used for a canvas's public share image)."""
    return queryset if user is None else queryset.restrict(user, "view")


def make_key(label, pk):
    return f"{label}:{pk}"


def ct_label(ct):
    return f"{ct.app_label}.{ct.model}"


def parse_keys(raw_keys):
    """
    Parse "app.model:pk" strings into {label: {pk, ...}}. Invalid or unsupported keys are ignored.
    """
    result = defaultdict(set)
    for raw in raw_keys:
        for key in str(raw).split(","):
            label, _, pk = key.strip().partition(":")
            if pk.isdigit() and is_node_label(label):
                result[label].add(int(pk))
    return result


def _status(obj):
    if not hasattr(obj, "get_status_color"):
        return None
    return {
        "value": obj.status,
        "label": str(obj.get_status_display()),
        "color": obj.get_status_color(),
    }


def _primary_ip(obj):
    ip = getattr(obj, "primary_ip", None)
    return str(ip.address.ip) if ip else None


def describe(obj, label=None):
    label = label or obj._meta.label_lower
    if kubernetes.is_custom(label):
        found = kubernetes.sources()
        return kubernetes.describe(obj, found[label], {key: source.role for key, source in found.items()})
    data = {
        "key": make_key(label, obj.pk),
        "type": NODE_TYPE[label],
        "id": obj.pk,
        "name": getattr(obj, "name", None) or str(obj),
        "url": obj.get_absolute_url(),
        "status": None,
        "primary_ip": None,
        "subtitle": "",
    }
    if label == "dcim.device":
        data["status"] = _status(obj)
        data["primary_ip"] = _primary_ip(obj)
        role = str(obj.role) if obj.role_id else str(obj.device_type)
        manufacturer = obj.device_type.manufacturer.name if obj.device_type_id else ""
        data["subtitle"] = " · ".join(x for x in (manufacturer, role) if x)
        data["icon"] = device_icon(obj)
        data["manufacturer"] = manufacturer
        # The cluster the device is a host of (hypervisor), used for "in cluster" and impact analysis
        data["cluster_key"] = make_key(CLUSTER, obj.cluster_id) if obj.cluster_id else None
        _describe_node(data, obj)
    elif label == "virtualization.virtualmachine":
        data["status"] = _status(obj)
        data["primary_ip"] = _primary_ip(obj)
        data["subtitle"] = str(obj.cluster) if obj.cluster_id else ""
        data["icon"] = vm_icon(obj)
        # The device the VM is pinned to (optional in NetBox), used for "runs on" and impact analysis
        data["host_key"] = (
            make_key("dcim.device", obj.device_id) if obj.device_id else None
        )
        data["cluster_key"] = make_key(CLUSTER, obj.cluster_id) if obj.cluster_id else None
        _describe_node(data, obj)
    elif label == "ipam.service":
        parent = obj.parent
        parent_label = (
            obj.parent_object_type.app_label + "." + obj.parent_object_type.model
        )
        data["status"] = (
            _status(parent) if parent is not None else None
        )  # services inherit the parent's status
        data["subtitle"] = str(parent) if parent is not None else ""
        ports = service_ports(
            obj
        )  # NetBox 4.7 stores port_mappings, older versions protocol/ports
        data["service"] = {
            "protocol": ports["protocol"],
            "protocol_label": ports["protocol_label"],
            "ports": ports["ports"],
            "ports_label": ports["label"],
            "multi_protocol": ports["multi_protocol"],
            "parent_key": make_key(parent_label, obj.parent_object_id),
            "parent_type": parent_label,
            "parent_name": str(parent) if parent is not None else "",
        }
    elif label == APPLICATION:
        data["status"] = _status(obj)
        service_ids = [s.pk for s in obj.services.all()]  # prefetched
        data["subtitle"] = obj.version
        data["application"] = {
            "version": obj.version,
            "icon": obj.icon,
            "criticality": obj.criticality,
            "criticality_label": str(obj.get_criticality_display()) if obj.criticality else "",
            "web_url": obj.web_url,
            "description": obj.description,
            "service_keys": [make_key(SERVICE, pk) for pk in sorted(service_ids)],
            "cluster": {"id": obj.cluster_id, "name": str(obj.cluster)} if obj.cluster_id else None,
        }
        # Applications that run in a cluster as a whole (a Kubernetes workload, a vApp, …)
        data["cluster_key"] = make_key(CLUSTER, obj.cluster_id) if obj.cluster_id else None
        data["cluster_k8s"] = kubernetes.is_kubernetes_cluster(obj.cluster)
    elif label == PREFIX:
        data["status"] = _status(obj)
        data["name"] = str(obj.prefix)
        data["subtitle"] = " · ".join(
            str(x) for x in (obj.vrf, obj.vlan, obj.description) if x
        )
        data["network"] = {
            "vrf": str(obj.vrf) if obj.vrf_id else None,
            "vlan_key": make_key(VLAN_LABEL, obj.vlan_id) if obj.vlan_id else None,
            "vid": None,
            "overlay": is_overlay(obj),
        }
    elif label == VLAN_LABEL:
        data["status"] = _status(obj)
        data["subtitle"] = " · ".join(
            str(x)
            for x in (f"VLAN {obj.vid}", obj.group or obj.site, obj.description)
            if x
        )
        data["network"] = {
            "vrf": None,
            "vlan_key": None,
            "vid": obj.vid,
            "overlay": is_overlay(obj),
        }
    elif label == IP_LABEL:
        data["status"] = _status(obj)
        data["name"] = str(obj.address)
        data["subtitle"] = " · ".join(
            str(x) for x in (obj.dns_name, obj.description) if x
        )
        iface = obj.assigned_object
        host = None
        if iface is not None and obj.assigned_object_type_id:
            host_label, host_field = INTERFACE_HOSTS.get(
                ct_label(obj.assigned_object_type), (None, None)
            )
            if host_label:
                host = make_key(host_label, getattr(iface, host_field))
        # The device/VM the address is configured on ("runs on" and impact analysis, like a pinned VM)
        data["host_key"] = host
        data["ip"] = {
            "role": obj.role or "",
            "role_label": str(obj.get_role_display()) if obj.role else "",
            "dns_name": obj.dns_name,
            "vrf": str(obj.vrf) if obj.vrf_id else None,
            "vrf_id": obj.vrf_id,
            "interface": str(iface) if iface is not None else "",
        }
    elif label == CLUSTER:
        data["status"] = _status(obj)
        scope = getattr(obj, "scope", None) or getattr(obj, "site", None)
        data["subtitle"] = " · ".join(str(x) for x in (obj.type, obj.group, scope) if x)
        data["cluster"] = {
            "type": str(obj.type) if obj.type_id else "",
            "host_count": getattr(obj, "host_count", None),
            "vm_count": getattr(obj, "vm_count", None),
            "kubernetes": kubernetes.is_kubernetes_cluster(obj),
        }
        if data["cluster"]["kubernetes"]:
            data["icon"] = kubernetes.ICONS[kubernetes.CLUSTER]
    elif label == CIRCUIT:
        data["status"] = _status(obj)
        data["name"] = obj.cid
        data["subtitle"] = " · ".join(
            str(x) for x in (obj.provider, obj.type, obj.description) if x
        )
    elif label == ENDPOINT:
        iface = obj.connected_interface
        data["status"] = _status(obj)
        data["primary_ip"] = _primary_ip(obj)
        data["subtitle"] = " · ".join(
            str(x) for x in (obj.endpoint_type, obj.site, iface) if x
        )
        data["endpoint"] = {
            "mac_address": obj.mac_address,
            "connection_type": obj.connection_type,
            "interface": f"{iface.name}@{iface.device}" if iface is not None else "",
        }
        # The switch it is plugged into: "runs on" line, and the endpoint fails with the switch
        data["host_key"] = (
            make_key(DEVICE, iface.device_id) if iface is not None else None
        )
    elif label == DNS_RECORD:
        ip_pks = sorted(ip.pk for ip in obj.ip_addresses.all())  # prefetched
        data["subtitle"] = (
            " ".join(x for x in (obj.rr_type, obj.target or obj.value) if x)
            or obj.description
        )
        data["dns_record"] = {
            "rr_type": obj.rr_type,
            "target": obj.target,
            "ip_keys": [make_key(IP_LABEL, pk) for pk in ip_pks],
        }
    elif label == CANVAS_LABEL:
        # A link to another canvas: "open" goes to its editor
        data["url"] = reverse(
            "plugins:netbox_service_canvas:canvas_editor", args=[obj.pk]
        )
        data["subtitle"] = obj.description or (str(obj.site) if obj.site_id else "")
        data["canvas_link"] = {
            "detail_url": obj.get_absolute_url(),
            "node_count": getattr(obj, "node_count", None),
        }
    if label in BACKUP_LABELS:
        # Tagged "no backup needed": the data check does not ask for a backup connection
        data["no_backup"] = has_tag(obj, no_backup_tags())
    return data


def _describe_node(data, host):
    """Device/VM in a Kubernetes cluster: it is a node of it, in the control plane if its role says so."""
    data["cluster_k8s"] = kubernetes.is_kubernetes_cluster(host.cluster)
    data["control_plane"] = kubernetes.is_control_plane(host.role)


def fetch_objects(user, keys_by_label):
    """
    Return {key: obj} for the requested keys, restricted to what `user` may view.
    """
    objects = {}
    for label, pks in keys_by_label.items():
        if not pks:
            continue
        if kubernetes.is_custom(label):
            for obj in kubernetes.queryset(kubernetes.sources()[label], user, pks):
                objects[make_key(label, obj.pk)] = obj
            continue
        qs = _visible(MODELS[label].objects.all(), user).filter(pk__in=pks)
        if label == "dcim.device":
            qs = qs.select_related(
                "role",
                "device_type__manufacturer",
                "platform",
                "primary_ip4",
                "primary_ip6",
                "cluster__type",
            )
        elif label == "virtualization.virtualmachine":
            qs = qs.select_related("cluster__type", "role", "platform", "primary_ip4", "primary_ip6")
        elif label == "ipam.service":
            qs = qs.select_related("parent_object_type").prefetch_related("parent")
        elif label == APPLICATION:
            qs = qs.select_related("cluster__type").prefetch_related("services")
        elif label == PREFIX:
            qs = qs.select_related("vrf", "vlan").prefetch_related("tags")
        elif label == VLAN_LABEL:
            qs = qs.select_related("site", "group").prefetch_related("tags")
        elif label == IP_LABEL:
            qs = qs.select_related("vrf", "assigned_object_type").prefetch_related(
                "assigned_object"
            )
        elif label == CIRCUIT:
            qs = qs.select_related("provider", "type")
        elif label == CLUSTER:
            qs = qs.select_related("type", "group")
            if hasattr(Cluster, "scope_type"):  # NetBox 4.2+: generic scope (site, location, region, …)
                qs = qs.prefetch_related("scope")
            qs = qs.annotate(
                host_count=Count("devices", distinct=True),
                vm_count=Count("virtual_machines", distinct=True),
            )
        elif label == CANVAS_LABEL:
            qs = qs.select_related("site").annotate(node_count=Count("nodes"))
        elif label == DNS_RECORD:
            qs = qs.prefetch_related("ip_addresses")
        elif label == ENDPOINT:
            qs = qs.select_related(
                "endpoint_type",
                "site",
                "primary_ip4",
                "primary_ip6",
                "connected_interface__device",
            )
        if label in BACKUP_LABELS:
            qs = qs.prefetch_related("tags")
        for obj in qs:
            objects[make_key(label, obj.pk)] = obj
    return objects


def describe_keys(user, keys_by_label):
    return {
        key: describe(obj) for key, obj in fetch_objects(user, keys_by_label).items()
    }


def _endpoint_filter(keys_by_label, prefix):
    q = Q()
    for label, pks in keys_by_label.items():
        if pks:
            app_label, model = label.split(".")
            q |= Q(
                **{
                    f"{prefix}_type__app_label": app_label,
                    f"{prefix}_type__model": model,
                    f"{prefix}_id__in": pks,
                }
            )
    return q


def connection_data(conn):
    return {
        "id": conn.pk,
        "source": make_key(ct_label(conn.source_type), conn.source_id),
        "target": make_key(ct_label(conn.target_type), conn.target_id),
        "direction": conn.direction,
        "protocol": conn.protocol,
        "protocol_label": str(conn.get_protocol_display()),
        "port": conn.port,
        "status": conn.status,
        "status_label": str(conn.get_status_display()),
        "kind": conn.kind,
        "data_description": conn.data_description,
        "redundancy_group": conn.redundancy_group,
        "description": conn.description,
        "hop_count": getattr(conn, "hop_count", None),
        # Objects the connection passes through; if one of them fails, the connection breaks (impact analysis)
        "hop_keys": [
            make_key(ct_label(h.object_type), h.object_id) for h in conn.hops.all()
        ],
        "url": conn.get_absolute_url(),
    }


PORT_MODELS = (("dcim", "interface"), ("dcim", "frontport"), ("dcim", "rearport"))


def _path_nodes(step):
    """(content type id, object id) of every node of one cable path step ("<content type id>:<object id>")."""
    result = []
    for node in step or []:
        ct_id, _, obj_id = str(node).partition(":")
        if ct_id.isdigit() and obj_id.isdigit():
            result.append((int(ct_id), int(obj_id)))
    return result


def cable_links(user, device_pks):
    """
    Physical links of the given devices, taken from NetBox's cable paths. A link through patch panels counts as one
    link between the two devices at its ends, unless a patch panel is on the canvas itself: then the path is split
    there (switch - patch panel - server). Links between the same two devices are merged into one entry; `ports` holds
    every pair of ports with their ids and the cable at each end (for editing), `color` the common cable colour.
    Only complete paths starting at an interface are considered.
    """
    if not device_pks:
        return []
    device_pks = set(device_pks)
    rows = list(
        _visible(Interface.objects.all(), user)
        .filter(
            device_id__in=device_pks,
            _path__isnull=False,
            _path__is_complete=True,
        )
        .values_list("pk", "_path__path", "_path__is_active")
    )
    if not rows:
        return []
    cts = {
        ContentType.objects.get_by_natural_key(app, model).pk: f"{app}.{model}"
        for app, model in PORT_MODELS
    }
    cable_ct = ContentType.objects.get_by_natural_key("dcim", "cable").pk

    # Names, devices and cables of every port on the paths (only ports the user may see)
    wanted = defaultdict(set)
    for _pk, path, _active in rows:
        for step in path or []:
            for ct_id, obj_id in _path_nodes(step):
                if ct_id in cts:
                    wanted[cts[ct_id]].add(obj_id)
    ports = {}
    for label, pks in wanted.items():
        model = apps.get_model(label)
        for pk, name, device_id, cable_id in (
            _visible(model.objects.all(), user)
            .filter(pk__in=pks)
            .values_list("pk", "name", "device_id", "cable_id")
        ):
            ports[(label, pk)] = {
                "type": label,
                "id": pk,
                "name": name,
                "device": make_key("dcim.device", device_id),
                "cable": cable_id,
                "_device_pk": device_id,
            }

    links = {}
    seen = set()

    def close(start, end, cables, active):
        if start["_device_pk"] == end["_device_pk"]:
            return
        pair = frozenset(((start["type"], start["id"]), (end["type"], end["id"])))
        if pair in seen:
            return
        seen.add(pair)
        a, b = (start, end) if start["_device_pk"] < end["_device_pk"] else (end, start)
        link = links.setdefault(
            (a["_device_pk"], b["_device_pk"]),
            {
                "id": f"cable:{a['_device_pk']}-{b['_device_pk']}",
                "source": a["device"],
                "target": b["device"],
                "interfaces": [],
                "ports": [],
                "cable_ids": [],
                "active": True,
            },
        )
        link["interfaces"].append([a["name"], b["name"]])
        link["ports"].append(
            {
                "a": {k: v for k, v in a.items() if not k.startswith("_")},
                "b": {k: v for k, v in b.items() if not k.startswith("_")},
            }
        )
        link["cable_ids"].extend(c for c in cables if c not in link["cable_ids"])
        link["active"] = link["active"] and bool(active)

    for pk, path, active in rows:
        steps = path or []
        if not steps:
            continue
        origin = ports.get(("dcim.interface", pk))
        if origin is None:
            continue
        start, cables = origin, []
        for step in steps[1:]:
            nodes = _path_nodes(step)
            if nodes and nodes[0][0] == cable_ct:
                cables.extend(obj_id for _ct, obj_id in nodes)
                continue
            port = next((ports.get((cts.get(ct_id), obj_id)) for ct_id, obj_id in nodes if ct_id in cts), None)
            if port is None:
                # A port the user may not see: the far end of this path stays unknown
                start = None
                break
            if port["_device_pk"] == start["_device_pk"]:
                # Through a patch panel on the canvas: front port in, rear port out (or back); continue from here
                start = port
                continue
            if port["type"] == "dcim.interface" or port["_device_pk"] in device_pks:
                close(start, port, cables, active)
                start, cables = port, []
        # Paths ending elsewhere (an unseen port, a circuit) give no link

    for link in links.values():
        order = sorted(range(len(link["interfaces"])), key=lambda i: link["interfaces"][i])
        link["interfaces"] = [link["interfaces"][i] for i in order]
        link["ports"] = [link["ports"][i] for i in order]
        link["patched"] = len(link["cable_ids"]) > len(link["interfaces"])
    if links:
        colors = dict(
            Cable.objects.filter(
                pk__in={c for link in links.values() for c in link["cable_ids"]}
            ).values_list("pk", "color")
        )
        for link in links.values():
            found = {colors.get(c) or "" for c in link["cable_ids"]}
            link["color"] = found.pop() if len(found) == 1 else ""
    return sorted(links.values(), key=lambda link: link["id"])


def _prefix_matches(prefix, address, vrf_id):
    """The IP lies in the prefix (NetBox rule: same VRF; a global container prefix matches every VRF)."""
    if address.ip not in prefix.prefix:
        return False
    if prefix.vrf_id is None and prefix.status == PrefixStatusChoices.STATUS_CONTAINER:
        return True
    return prefix.vrf_id == vrf_id


def _host_ips(user, keys_by_label):
    """(member key, IP address, VRF id) for every IP address on an interface of the given devices/VMs."""
    result = []
    for label, iface_model, host_field in (
        (DEVICE, Interface, "device_id"),
        (VM, VMInterface, "virtual_machine_id"),
    ):
        pks = keys_by_label.get(label)
        if not pks:
            continue
        hosts = dict(
            iface_model.objects.filter(**{f"{host_field}__in": pks}).values_list(
                "pk", host_field
            )
        )
        if not hosts:
            continue
        ct = ContentType.objects.get_for_model(iface_model)
        for address, vrf_id, iface_id in (
            _visible(IPAddress.objects.all(), user)
            .filter(
                assigned_object_type=ct,
                assigned_object_id__in=hosts,
            )
            .values_list("address", "vrf_id", "assigned_object_id")
        ):
            result.append((make_key(label, hosts[iface_id]), address, vrf_id))
    return result


def _host_vlans(keys_by_label, vlan_pks):
    """(member key, VLAN pk) for the given devices/VMs whose interfaces carry one of `vlan_pks` (untagged or tagged)."""
    result = set()
    for label, iface_model, host_field in (
        (DEVICE, Interface, "device_id"),
        (VM, VMInterface, "virtual_machine_id"),
    ):
        pks = keys_by_label.get(label)
        if not pks:
            continue
        ifaces = iface_model.objects.filter(**{f"{host_field}__in": pks})
        for host, vlan in ifaces.filter(untagged_vlan_id__in=vlan_pks).values_list(
            host_field, "untagged_vlan_id"
        ):
            result.add((make_key(label, host), vlan))
        for host, vlan in ifaces.filter(tagged_vlans__in=vlan_pks).values_list(
            host_field, "tagged_vlans"
        ):
            result.add((make_key(label, host), vlan))
    return result


def setting_tags(name):
    """Tag slugs of a plugin setting (a list, or one slug as a string), lower case, in their order."""
    value = get_plugin_config("netbox_service_canvas", name)
    if isinstance(value, str):
        value = [value]
    return [str(slug).lower() for slug in (value or ()) if str(slug).strip()]


def overlay_tags():
    """Tag slugs that mark a prefix or VLAN as an overlay network (plugin setting `overlay_tags`)."""
    return set(setting_tags("overlay_tags"))


def no_backup_tags():
    """Tag slugs that exempt an object from the backup data check (plugin setting `no_backup_tags`)."""
    return set(setting_tags("no_backup_tags"))


def has_tag(obj, slugs):
    return bool(slugs) and any(tag.slug.lower() in slugs for tag in obj.tags.all())


def is_overlay(network):
    """The prefix/VLAN carries an overlay tag: a VPN (Tailscale, WireGuard, …) that runs over the other networks."""
    return has_tag(network, overlay_tags())


def member_of_edges(user, keys_by_label, objects):
    """
    Edges from devices/VMs to the networks they are in, for the Prefix and VLAN nodes present:
      * device/VM -> prefix: an IP address of one of its interfaces lies in the prefix (only the most specific prefix
        present on the canvas counts, so a /16 and a /24 on the same canvas do not both get an edge)
      * device/VM -> VLAN:   one of its interfaces carries the VLAN (untagged or tagged)
      * prefix -> VLAN:      Prefix.vlan
      * IP address -> prefix: the most specific prefix present that contains it (e.g. a VIP in its subnet)
    Edges to an overlay network (see `is_overlay`) carry `"overlay": True`.
    `objects` maps keys to the fetched (permission-checked) objects.
    """
    prefix_keys = (make_key(PREFIX, pk) for pk in keys_by_label.get(PREFIX, ()))
    prefixes = [objects[key] for key in prefix_keys if key in objects]
    vlan_pks = {
        pk
        for pk in keys_by_label.get(VLAN_LABEL, ())
        if make_key(VLAN_LABEL, pk) in objects
    }
    ip_keys = (make_key(IP_LABEL, pk) for pk in keys_by_label.get(IP_LABEL, ()))
    objects_ips = [objects[key] for key in ip_keys if key in objects]
    edges = {}

    overlays = {
        key
        for key, obj in objects.items()
        if key.startswith((f"{PREFIX}:", f"{VLAN_LABEL}:")) and is_overlay(obj)
    }

    def add(source, target):
        edge_id = f"member_of:{source}:{target}"
        edges[edge_id] = {"id": edge_id, "source": source, "target": target}
        if target in overlays:
            edges[edge_id]["overlay"] = True

    if prefixes:
        for member, address, vrf_id in _host_ips(user, keys_by_label):
            matches = [p for p in prefixes if _prefix_matches(p, address, vrf_id)]
            if matches:
                best = max(matches, key=lambda p: p.prefix.prefixlen)
                add(member, make_key(PREFIX, best.pk))
        for ip in objects_ips:
            matches = [p for p in prefixes if _prefix_matches(p, ip.address, ip.vrf_id)]
            if matches:
                best = max(matches, key=lambda p: p.prefix.prefixlen)
                add(make_key(IP_LABEL, ip.pk), make_key(PREFIX, best.pk))
        for prefix in prefixes:
            if prefix.vlan_id in vlan_pks:
                add(make_key(PREFIX, prefix.pk), make_key(VLAN_LABEL, prefix.vlan_id))
    if vlan_pks:
        for member, vlan in _host_vlans(keys_by_label, vlan_pks):
            add(member, make_key(VLAN_LABEL, vlan))
    return sorted(edges.values(), key=lambda e: e["id"])


def portal_edges(user, keys_by_label, present):
    """
    Connections from an object on this canvas to an object that is only on a linked canvas (a canvas placed here as a
    node). They are drawn to the canvas node ("portal"), with the far object's name. The first linked canvas that
    holds the far object wins.
    """
    link_ids = keys_by_label.get(CANVAS_LABEL)
    local = {
        label: pks
        for label, pks in keys_by_label.items()
        if label != CANVAS_LABEL and pks
    }
    if not link_ids or not local:
        return []
    remote = {}
    rows = (
        CanvasNode.objects.filter(canvas_id__in=link_ids)
        .order_by("canvas_id", "pk")
        .values_list(
            "canvas_id",
            "object_type__app_label",
            "object_type__model",
            "object_id",
        )
    )
    for canvas_id, app, model, object_id in rows:
        key = make_key(f"{app}.{model}", object_id)
        if (
            key not in present
            and key not in remote
            and f"{app}.{model}" != CANVAS_LABEL
        ):
            remote[key] = make_key(CANVAS_LABEL, canvas_id)
    if not remote:
        return []
    remote_by_label = parse_keys(remote)
    qs = (
        _visible(ServiceConnection.objects.all(), user)
        .filter(
            (
                _endpoint_filter(local, "source")
                & _endpoint_filter(remote_by_label, "target")
            )
            | (
                _endpoint_filter(remote_by_label, "source")
                & _endpoint_filter(local, "target")
            )
        )
        .select_related("source_type", "target_type")
        .prefetch_related("hops__object_type")
        .annotate(
            hop_count=Count("hops"),
        )
    )
    flows = [connection_data(conn) for conn in qs]
    far_keys = {f["target"] if f["target"] in remote else f["source"] for f in flows}
    names = {
        key: desc["name"]
        for key, desc in describe_keys(user, parse_keys(far_keys)).items()
    }
    edges = []
    for flow in flows:
        side = "target" if flow["target"] in remote else "source"
        far = flow[side]
        if far not in names:  # far object not visible to the user
            continue
        edges.append(
            {
                "id": f"portal:{flow['id']}",
                "source": remote[far] if side == "source" else flow["source"],
                "target": remote[far] if side == "target" else flow["target"],
                "far_key": far,
                "far_name": names[far],
                "flow": flow,
            }
        )
    return sorted(edges, key=lambda e: e["id"])


def build_edges(user, node_keys, descriptors):
    """
    Derive edges between the given nodes:
      * runs_on: service -> its parent device/VM, and VM -> the device it is pinned to (if both are present)
      * part_of: service -> application it belongs to (if both are present)
      * flow:    every ServiceConnection whose source and target are both present
      * cables:  physical links between devices (NetBox cables, also through patch panels)
      * member_of: device/VM -> prefix/VLAN it is in, prefix -> its VLAN (only if networks are on the canvas), and
        DNS record -> the IP addresses it resolves to ("resolves_to:" ids)
      * in_cluster: application -> the cluster it runs in, host device -> its cluster, VM -> its cluster (drawn only
        for VMs not pinned to a host on the canvas: those are linked to the host, which is in the cluster)
      * clusters: per cluster of a VM on the canvas (the cluster itself need not be), its hosts and VMs on the canvas;
        not drawn, used by the impact analysis (hosts as a redundancy group for VMs not pinned to a host)
    Kubernetes clusters, their nodes and workloads add to in_cluster, part_of and clusters (see kubernetes.build).
    """
    present = set(node_keys)
    runs_on = []
    part_of = []
    resolves_to = []
    for key, desc in descriptors.items():
        service = desc.get("service")
        if service and service["parent_key"] in present:
            runs_on.append(
                {"id": f"runs_on:{key}", "source": key, "target": service["parent_key"]}
            )
        host_key = desc.get("host_key")
        if host_key and host_key in present:
            runs_on.append({"id": f"runs_on:{key}", "source": key, "target": host_key})
        record = desc.get("dns_record")
        if record:
            # "resolves to": drawn and analysed like "member of" (the record is unreachable once all its IPs are)
            for ip_key in record["ip_keys"]:
                if ip_key in present:
                    resolves_to.append(
                        {
                            "id": f"resolves_to:{key}:{ip_key}",
                            "source": key,
                            "target": ip_key,
                        }
                    )
        application = desc.get("application")
        if application:
            for service_key in application["service_keys"]:
                if service_key in present:
                    part_of.append(
                        {
                            "id": f"part_of:{service_key}:{key}",
                            "source": service_key,
                            "target": key,
                        }
                    )

    keys_by_label = parse_keys(node_keys)
    flows = []
    if keys_by_label:
        qs = (
            _visible(ServiceConnection.objects.all(), user)
            .filter(
                _endpoint_filter(keys_by_label, "source")
                & _endpoint_filter(keys_by_label, "target")
            )
            .select_related("source_type", "target_type")
            .prefetch_related("hops__object_type")
            .annotate(
                hop_count=Count("hops"),
            )
        )
        flows = [connection_data(conn) for conn in qs]
    device_pks = keys_by_label.get("dcim.device", set())
    cables = [
        link
        for link in cable_links(user, device_pks)
        if link["source"] in present and link["target"] in present
    ]
    member_of = []
    if keys_by_label.get(PREFIX) or keys_by_label.get(VLAN_LABEL):
        networks = {
            label: keys_by_label[label]
            for label in (PREFIX, VLAN_LABEL, IP_LABEL)
            if keys_by_label.get(label)
        }
        member_of = [
            edge
            for edge in member_of_edges(
                user, keys_by_label, fetch_objects(user, networks)
            )
            if edge["source"] in present and edge["target"] in present
        ]
    member_of += resolves_to
    in_cluster, clusters = cluster_edges(descriptors, present)
    k8s_edges, k8s_parts, k8s_clusters = kubernetes.build(user, descriptors, present)
    in_cluster += k8s_edges
    part_of += k8s_parts
    clusters += k8s_clusters
    portals = portal_edges(user, keys_by_label, present)
    return {
        "runs_on": runs_on,
        "part_of": part_of,
        "flows": flows,
        "cables": cables,
        "member_of": member_of,
        "in_cluster": in_cluster,
        "clusters": clusters,
        "portals": portals,
    }


def cluster_edges(descriptors, present):
    """
    ("in_cluster" edges, cluster memberships) of the hosts and VMs on a canvas, from Device.cluster and
    VirtualMachine.cluster (see build_edges). Applications that run in a cluster count like VMs on any of its hosts.
    Kubernetes clusters work the other way round (their VMs are the hosts): kubernetes.build().
    """
    edges = []
    members = defaultdict(lambda: {"hosts": [], "vms": [], "floating": []})
    for key in sorted(present):
        desc = descriptors.get(key) or {}
        cluster_key = desc.get("cluster_key")
        if not cluster_key or desc.get("cluster_k8s"):
            continue
        if desc.get("type") not in ("device", "virtualmachine", "application"):
            continue
        is_vm = desc["type"] != "device"
        host_key = desc.get("host_key") if is_vm else None
        if is_vm:
            members[cluster_key]["vms"].append(key)
            if not host_key:
                members[cluster_key]["floating"].append(key)
        else:
            members[cluster_key]["hosts"].append(key)
        # A VM pinned to a host on the canvas is drawn on that host only
        if cluster_key in present and not (host_key and host_key in present):
            edges.append({"id": f"in_cluster:{key}", "source": key, "target": cluster_key})
    # Many inventories (VMware/Proxmox syncs) pin VMs to hosts but leave Device.cluster empty: a host on the canvas that
    # a VM of the cluster is pinned to counts as a host of that cluster too
    for key in sorted(present):
        desc = descriptors.get(key) or {}
        host_key = desc.get("host_key")
        cluster_key = desc.get("cluster_key")
        if desc.get("cluster_k8s"):
            continue
        if desc.get("type") == "virtualmachine" and cluster_key and host_key in present:
            hosts = members[cluster_key]["hosts"]
            if host_key not in hosts:
                hosts.append(host_key)
    clusters = [
        {"key": cluster_key, "present": cluster_key in present, **m, "hosts": sorted(m["hosts"])}
        for cluster_key, m in sorted(members.items())
        if m["vms"]
    ]
    return edges, clusters


def _network_neighbours(user, keys_by_label):
    """Keys of the members of the Prefix/VLAN nodes, the VLANs of the prefixes and the prefixes of the VLANs."""
    found = set()
    hosts = ((DEVICE, Interface, "device_id"), (VM, VMInterface, "virtual_machine_id"))
    prefix_pks = keys_by_label.get(PREFIX)
    if prefix_pks:
        for prefix in _visible(Prefix.objects.all(), user).filter(pk__in=prefix_pks):
            if prefix.vlan_id:
                found.add(make_key(VLAN_LABEL, prefix.vlan_id))
            ips = _visible(IPAddress.objects.all(), user).filter(
                address__net_host_contained=str(prefix.prefix)
            )
            if not (
                prefix.vrf_id is None
                and prefix.status == PrefixStatusChoices.STATUS_CONTAINER
            ):
                ips = ips.filter(vrf_id=prefix.vrf_id)
            for label, iface_model, host_field in hosts:
                ct = ContentType.objects.get_for_model(iface_model)
                iface_ids = ips.filter(assigned_object_type=ct).values_list(
                    "assigned_object_id", flat=True
                )
                for host in (
                    iface_model.objects.filter(pk__in=iface_ids)
                    .values_list(host_field, flat=True)
                    .distinct()
                ):
                    found.add(make_key(label, host))
    vlan_pks = keys_by_label.get(VLAN_LABEL)
    if vlan_pks:
        for pk in (
            _visible(Prefix.objects.all(), user)
            .filter(vlan_id__in=vlan_pks)
            .values_list("pk", flat=True)
        ):
            found.add(make_key(PREFIX, pk))
        for label, iface_model, host_field in hosts:
            for host in (
                iface_model.objects.filter(
                    Q(untagged_vlan_id__in=vlan_pks) | Q(tagged_vlans__in=vlan_pks)
                )
                .values_list(host_field, flat=True)
                .distinct()
            ):
                found.add(make_key(label, host))
    return found


def _cluster_neighbours(user, keys_by_label):
    """
    Applications in the clusters given, the clusters of the applications given and, for Kubernetes only, the nodes of a
    cluster and the cluster of a node (a virtualization cluster would bring hundreds of VMs along).
    """
    found = set()
    cluster_pks = keys_by_label.get(CLUSTER)
    if cluster_pks:
        apps_in = _visible(Application.objects.all(), user).filter(cluster__in=cluster_pks)
        found.update(make_key(APPLICATION, pk) for pk in apps_in.values_list("pk", flat=True))
        k8s = [
            c.pk for c in Cluster.objects.filter(pk__in=cluster_pks).select_related("type")
            if kubernetes.is_kubernetes_cluster(c)
        ]
        if k8s:
            for label, model in ((DEVICE, Device), (VM, VirtualMachine)):
                members = _visible(model.objects.all(), user).filter(cluster__in=k8s)
                found.update(make_key(label, pk) for pk in members.values_list("pk", flat=True))
    for label, model in ((APPLICATION, Application), (DEVICE, Device), (VM, VirtualMachine)):
        if keys_by_label.get(label):
            members = model.objects.filter(pk__in=keys_by_label[label], cluster__isnull=False)
            for obj in members.select_related("cluster__type"):
                if label == APPLICATION or kubernetes.is_kubernetes_cluster(obj.cluster):
                    found.add(make_key(CLUSTER, obj.cluster_id))
    return found


def missing_keys(user, node_keys):
    """
    Objects related to the nodes of a canvas that are not on it yet:
      * services running on devices/VMs of the canvas
      * VMs pinned to devices of the canvas, and the devices of VMs on the canvas
      * parents of services on the canvas
      * services of applications on the canvas, and applications of services on the canvas
      * the other endpoint of every connection touching an object on the canvas
      * devices cabled to devices on the canvas (switches, routers, …)
      * devices/VMs in prefixes and VLANs on the canvas, the VLAN of a prefix and the prefixes of a VLAN
      * the device/VM an IP address on the canvas is configured on
      * DNS records of IP addresses on the canvas, and the IP addresses of DNS records on the canvas
      * the applications that run in a cluster on the canvas, and the cluster of applications on the canvas
      * the nodes of Kubernetes clusters on the canvas, and everything related through custom objects (kubernetes.py)
      * the switch an endpoint (netbox-endpoints) is plugged into, and the wired endpoints of devices on the canvas
    """
    present = set(node_keys)
    keys_by_label = parse_keys(node_keys)
    found = set()
    found.update(_network_neighbours(user, keys_by_label))

    for label in ("dcim.device", "virtualization.virtualmachine"):
        pks = keys_by_label.get(label)
        if pks:
            ct = ContentType.objects.get_by_natural_key(*label.split("."))
            for pk in (
                _visible(Service.objects.all(), user)
                .filter(parent_object_type=ct, parent_object_id__in=pks)
                .values_list("pk", flat=True)
            ):
                found.add(make_key("ipam.service", pk))

    device_pks = keys_by_label.get("dcim.device")
    if device_pks:
        for pk in (
            _visible(VirtualMachine.objects.all(), user)
            .filter(device__in=device_pks)
            .values_list("pk", flat=True)
        ):
            found.add(make_key("virtualization.virtualmachine", pk))
        for link in cable_links(user, device_pks):
            found.update((link["source"], link["target"]))
    ip_pks = keys_by_label.get(IP_LABEL)
    if ip_pks:
        for ip in (
            IPAddress.objects.filter(pk__in=ip_pks)
            .select_related("assigned_object_type")
            .prefetch_related("assigned_object")
        ):
            host_label, host_field = INTERFACE_HOSTS.get(
                ct_label(ip.assigned_object_type) if ip.assigned_object_type_id else "",
                (None, None),
            )
            if host_label and ip.assigned_object is not None:
                found.add(make_key(host_label, getattr(ip.assigned_object, host_field)))
    if ip_pks and DNS_RECORD in MODELS:
        for pk in (
            _visible(MODELS[DNS_RECORD].objects.all(), user)
            .filter(ip_addresses__in=ip_pks)
            .values_list("pk", flat=True)
            .distinct()
        ):
            found.add(make_key(DNS_RECORD, pk))
    if ENDPOINT in MODELS:
        endpoints = _visible(MODELS[ENDPOINT].objects.all(), user)
        endpoint_pks = keys_by_label.get(ENDPOINT)
        if endpoint_pks:
            for device_id in endpoints.filter(
                pk__in=endpoint_pks, connected_interface__isnull=False
            ).values_list("connected_interface__device_id", flat=True):
                found.add(make_key(DEVICE, device_id))
        if device_pks:
            for pk in endpoints.filter(
                connected_interface__device__in=device_pks
            ).values_list("pk", flat=True):
                found.add(make_key(ENDPOINT, pk))
    record_pks = keys_by_label.get(DNS_RECORD)
    if record_pks:
        for pk in (
            _visible(IPAddress.objects.all(), user)
            .filter(dns_records__in=record_pks)
            .values_list("pk", flat=True)
            .distinct()
        ):
            found.add(make_key(IP_LABEL, pk))
    vm_pks = keys_by_label.get("virtualization.virtualmachine")
    if vm_pks:
        for device_id in VirtualMachine.objects.filter(
            pk__in=vm_pks, device__isnull=False
        ).values_list("device_id", flat=True):
            found.add(make_key("dcim.device", device_id))

    service_pks = keys_by_label.get("ipam.service")
    if service_pks:
        for ct_id, parent_id in Service.objects.filter(pk__in=service_pks).values_list(
            "parent_object_type", "parent_object_id"
        ):
            label = ct_label(ContentType.objects.get_for_id(ct_id))
            if label in MODELS:
                found.add(make_key(label, parent_id))

    app_pks = keys_by_label.get(APPLICATION)
    if app_pks:
        for pk in (
            _visible(Service.objects.all(), user)
            .filter(service_canvas_applications__in=app_pks)
            .values_list("pk", flat=True)
            .distinct()
        ):
            found.add(make_key(SERVICE, pk))
    found.update(_cluster_neighbours(user, keys_by_label))
    found.update(kubernetes.neighbours(user, present))
    if service_pks:
        for pk in (
            _visible(Application.objects.all(), user)
            .filter(services__in=service_pks)
            .values_list("pk", flat=True)
            .distinct()
        ):
            found.add(make_key(APPLICATION, pk))

    if keys_by_label:
        qs = (
            _visible(ServiceConnection.objects.all(), user)
            .filter(
                _endpoint_filter(keys_by_label, "source")
                | _endpoint_filter(keys_by_label, "target")
            )
            .select_related("source_type", "target_type")
        )
        for conn in qs:
            found.add(make_key(ct_label(conn.source_type), conn.source_id))
            found.add(make_key(ct_label(conn.target_type), conn.target_id))

    return sorted(found - present)


SCAFFOLD_LIMIT = 500


def _band_name(obj):
    """Name of the band (site, else cluster) a device/VM is drawn in by the canvas assistant."""
    site = getattr(obj, "site", None)
    if site is None and getattr(obj, "device", None) is not None:
        site = obj.device.site
    if site is not None:
        return site.name
    cluster = getattr(obj, "cluster", None)
    return cluster.name if cluster is not None else ""


def scaffold(user, site_id=None, cluster_id=None, tag_id=None, services=True, applications=True):
    """
    Objects for a new canvas, chosen by site, cluster and/or tag (all given filters must match):
      * devices and VMs of the scope (VMs of a site also via the device they are pinned to)
      * the devices the VMs are pinned to, and the clusters of the VMs
      * services running on these hosts (optional), applications those services belong to (optional)
      * with a cluster: the applications that run in it, and its Kubernetes objects (namespaces, …)
      * with a tag: also tagged services and applications, with their hosts
    Returns {"objects": {key: descriptor}, "bands": {host_key: band name}, "truncated": bool}.
    """
    devices = _visible(Device.objects.all(), user)
    vms = _visible(VirtualMachine.objects.all(), user)
    if site_id:
        devices = devices.filter(site_id=site_id)
        vms = vms.filter(Q(site_id=site_id) | Q(device__site_id=site_id))
    if cluster_id:
        devices = devices.filter(cluster_id=cluster_id)
        vms = vms.filter(cluster_id=cluster_id)
    tagged_services = tagged_apps = None
    if tag_id:
        devices = devices.filter(tags__id=tag_id)
        vms = vms.filter(tags__id=tag_id)
        tagged_services = _visible(Service.objects.all(), user).filter(tags__id=tag_id)
        tagged_apps = _visible(Application.objects.all(), user).filter(tags__id=tag_id)

    device_pks = set(devices.values_list("pk", flat=True)[:SCAFFOLD_LIMIT])
    vm_pks = set(vms.values_list("pk", flat=True)[:SCAFFOLD_LIMIT])
    service_pks = set()
    app_pks = set()
    if tagged_apps is not None:
        app_pks.update(tagged_apps.values_list("pk", flat=True)[:SCAFFOLD_LIMIT])
        service_pks.update(
            Service.objects.filter(service_canvas_applications__in=app_pks).values_list("pk", flat=True)
        )
    if tagged_services is not None:
        service_pks.update(tagged_services.values_list("pk", flat=True)[:SCAFFOLD_LIMIT])
    # Hosts of tagged services
    if service_pks:
        for ct_id, parent_id in Service.objects.filter(pk__in=service_pks).values_list(
            "parent_object_type", "parent_object_id"
        ):
            label = ct_label(ContentType.objects.get_for_id(ct_id))
            if label == DEVICE:
                device_pks.add(parent_id)
            elif label == VM:
                vm_pks.add(parent_id)
    # Devices the VMs are pinned to (hypervisors)
    if vm_pks:
        device_pks.update(
            pk for pk in VirtualMachine.objects.filter(pk__in=vm_pks, device__isnull=False)
            .values_list("device_id", flat=True)
        )
    if services:
        for label, pks in ((DEVICE, device_pks), (VM, vm_pks)):
            if not pks:
                continue
            ct = ContentType.objects.get_by_natural_key(*label.split("."))
            service_pks.update(
                _visible(Service.objects.all(), user)
                .filter(parent_object_type=ct, parent_object_id__in=pks)
                .values_list("pk", flat=True)[:SCAFFOLD_LIMIT]
            )
    if applications and service_pks:
        app_pks.update(
            _visible(Application.objects.all(), user)
            .filter(services__in=service_pks)
            .values_list("pk", flat=True)
            .distinct()[:SCAFFOLD_LIMIT]
        )

    k8s_keys = set()
    if cluster_id:
        if applications:
            app_pks.update(
                _visible(Application.objects.all(), user)
                .filter(cluster_id=cluster_id)
                .values_list("pk", flat=True)[:SCAFFOLD_LIMIT]
            )
        k8s_keys = {k for k in kubernetes.scaffold(user, make_key(CLUSTER, cluster_id)) if kubernetes.is_custom(k)}

    # Clusters of the VMs (and the chosen cluster): drawn with "in cluster" lines, the impact analysis uses their hosts
    cluster_pks = set()
    if cluster_id:
        cluster_pks.add(int(cluster_id))
    if vm_pks:
        cluster_pks.update(
            VirtualMachine.objects.filter(pk__in=vm_pks, cluster__isnull=False).values_list("cluster_id", flat=True)
        )
    cluster_pks = set(_visible(Cluster.objects.all(), user).filter(pk__in=cluster_pks).values_list("pk", flat=True))
    keys = (
        [make_key(CLUSTER, pk) for pk in sorted(cluster_pks)]
        + [make_key(DEVICE, pk) for pk in sorted(device_pks)]
        + [make_key(VM, pk) for pk in sorted(vm_pks)]
        + [make_key(SERVICE, pk) for pk in sorted(service_pks)]
        + [make_key(APPLICATION, pk) for pk in sorted(app_pks)]
        + sorted(k8s_keys)
    )
    truncated = len(keys) > SCAFFOLD_LIMIT
    keys = keys[:SCAFFOLD_LIMIT]
    objects = fetch_objects(user, parse_keys(keys))
    bands = {}
    for key, obj in objects.items():
        if key.startswith(DEVICE + ":") or key.startswith(VM + ":"):
            bands[key] = _band_name(obj)
    return {
        "objects": {key: describe(obj) for key, obj in objects.items()},
        "bands": bands,
        "truncated": truncated,
    }
