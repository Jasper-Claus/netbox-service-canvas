"""
Kubernetes, OpenShift, Tanzu, … on the canvas (#22).

NetBox has no model for namespaces or workloads, so this module reads them from where people document them and stores
nothing of its own:

* NetBox itself: a cluster whose type is a Kubernetes flavour (setting `kubernetes_cluster_types`). Its devices and VMs
  are the nodes; a node whose role is in `control_plane_roles` belongs to the control plane.
* The netbox-custom-objects plugin (optional): custom object types for clusters, nodes and workloads (namespaces,
  deployments, …). Which type is what comes from the setting `kubernetes_custom_objects`, or is guessed from its name.
  The relations are read from the types' object fields, whatever they are called: a field pointing at a cluster is the
  cluster, a field pointing at devices or VMs holds the nodes, and so on.

The result has the same shape as virtualization clusters (graph.cluster_edges): the workers are the redundancy group of
the workloads, because Kubernetes reschedules pods onto the remaining nodes.
"""

import logging
import re
from collections import defaultdict
from dataclasses import dataclass, field

from django.apps import apps
from django.contrib.contenttypes.models import ContentType
from django.utils.text import slugify
from netbox.context import current_request
from netbox.plugins import get_plugin_config

logger = logging.getLogger("netbox.plugins.netbox_service_canvas")

APP_LABEL = "netbox_custom_objects"
CLUSTER, NODE, WORKLOAD = ROLES = ("cluster", "node", "workload")

NATIVE_CLUSTER = "virtualization.cluster"
HOST_LABELS = ("dcim.device", "virtualization.virtualmachine")
APPLICATION = "netbox_service_canvas.application"

NODE_TYPES = {CLUSTER: "cluster", NODE: "k8snode", WORKLOAD: "workload"}
ICONS = {CLUSTER: "mdi-kubernetes", NODE: "mdi-server", WORKLOAD: "mdi-cube-outline"}

# Words of a type name that mark it as Kubernetes; "namespace" is clear enough on its own
FLAVOURS = {
    "k8s", "kubernetes", "k3s", "rke", "rke2", "openshift", "ocp", "okd", "tanzu", "tkg", "talos", "microk8s", "eks",
    "aks", "gke",
}
GUESSES = (
    (WORKLOAD, {"namespace", "namespaces"}, False),
    (NODE, {"node", "nodes"}, True),
    (CLUSTER, {"cluster", "clusters"}, True),
    (WORKLOAD, {"workload", "workloads", "deployment", "deployments", "statefulset", "statefulsets", "daemonset",
                "daemonsets", "project", "projects"}, True),
)
# Names of device/VM fields that hold nodes. A namespace may also point at, say, a backup server.
NODE_FIELD = re.compile(r"node|host|worker|master|control|member", re.IGNORECASE)
CONTROL_FIELD = re.compile(r"master|control", re.IGNORECASE)


# ---------------------------------------------------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------------------------------------------------


def _slugs(value):
    if isinstance(value, str):
        value = [value]
    return {slugify(str(v)).replace("_", "-") for v in (value or ()) if str(v).strip()}


def _setting(name):
    return _slugs(get_plugin_config("netbox_service_canvas", name))


def is_kubernetes_cluster(cluster):
    """The NetBox cluster's type (slug) is one of the Kubernetes flavours in `kubernetes_cluster_types`."""
    if cluster is None or not cluster.type_id:
        return False
    return cluster.type.slug.replace("_", "-") in _setting("kubernetes_cluster_types")


def is_control_plane(role):
    """`role`: a role object (slug), or the text of a custom object's role field."""
    if not role:
        return False
    slug = getattr(role, "slug", None) or slugify(str(role))
    return slug.replace("_", "-") in _setting("control_plane_roles")


# ---------------------------------------------------------------------------------------------------------------------
# Custom object types
# ---------------------------------------------------------------------------------------------------------------------


@dataclass
class Relation:
    """An object field of a custom object type that means something here."""

    name: str
    many: bool
    polymorphic: bool
    targets: frozenset  # "app.model" labels


@dataclass
class Source:
    """A custom object type that takes one of the roles."""

    label: str  # "netbox_custom_objects.table3model"
    role: str
    slug: str
    title: str
    title_plural: str
    model: type
    relations: list = field(default_factory=list)
    fields: dict = field(default_factory=dict)  # name -> CustomObjectTypeField


# Custom object roles a type of each role can point at
RELATED_ROLES = {CLUSTER: (NODE,), NODE: (CLUSTER,), WORKLOAD: (CLUSTER, NODE, WORKLOAD)}


def is_custom(label):
    return str(label).startswith(f"{APP_LABEL}.")


def _words(cot):
    """Words of a type's name and slug; "k8scluster" also gives "k8s" and "cluster"."""
    words = set(re.split(r"[^a-z0-9]+", f"{cot.name} {cot.slug}".lower()))
    for word in list(words):
        for flavour in FLAVOURS:
            if word.startswith(flavour) and word != flavour:
                words |= {flavour, word[len(flavour):]}
    return words


def _related_types(f):
    """ObjectTypes a custom object field can point at."""
    if f.type not in ("object", "multiobject"):
        return []
    related = f.related_object_types.all() if f.is_polymorphic else [f.related_object_type]
    return [ot for ot in related if ot is not None]


def _targets(cot):
    return {f"{ot.app_label}.{ot.model}" for f in cot.fields.all() for ot in _related_types(f)}


def _assign_roles(types, config):
    """{label: role} for {label: custom object type}: by the setting, else by name, else by name plus relations."""
    roles = {}
    for label, cot in types.items():
        names = _slugs([cot.name, cot.slug])
        role = next((r for r in ROLES if names & _slugs(config.get(r))), None)
        if role is None:
            words = _words(cot)
            role = next(
                (r for r, hints, flavour in GUESSES if words & hints and (not flavour or words & FLAVOURS)), None
            )
            if role in config:  # a role that is configured is not guessed any more
                role = None
        if role:
            roles[label] = role
    # A type just called "Cluster" or "Node" counts when a type found above is related to it
    for role, hints in ((CLUSTER, {"cluster", "clusters"}), (NODE, {"node", "nodes"})):
        if role in config:
            continue
        for label, cot in types.items():
            if label in roles or not _words(cot) & hints:
                continue
            if _targets(cot) & set(roles) or any(label in _targets(types[other]) for other in roles):
                roles[label] = role
    return roles


def sources():
    """{label: Source} of the custom object types that hold clusters, nodes and workloads; {} without the plugin."""
    if not apps.is_installed(APP_LABEL):
        return {}
    # Several helpers of one request need them: read the types once per request
    request = current_request.get()
    if request is None:
        return _load_sources()
    if not hasattr(request, "_service_canvas_sources"):
        request._service_canvas_sources = _load_sources()
    return request._service_canvas_sources


def _load_sources():
    from netbox_custom_objects.models import CustomObjectType

    config = get_plugin_config("netbox_service_canvas", "kubernetes_custom_objects") or {}
    types = {
        f"{APP_LABEL}.{cot.get_table_model_name(cot.pk).lower()}": cot
        for cot in CustomObjectType.objects.prefetch_related(
            "fields__related_object_type", "fields__related_object_types"
        )
    }
    roles = _assign_roles(types, config)
    found = [(cot, roles[label], label) for label, cot in types.items() if label in roles]
    result = {}
    for cot, role, label in found:
        fields = {f.name: f for f in cot.fields.all()}
        relations = [r for r in (_relation(f, role, roles) for f in fields.values()) if r]
        if role == WORKLOAD and not any(t in roles or t == NATIVE_CLUSTER for r in relations for t in r.targets):
            continue  # e.g. a "namespace" of something else
        try:
            model = cot.get_model()
        except Exception:  # a broken type must not take every canvas down with it
            logger.warning("Custom object type %s cannot be loaded, left out of the canvas", cot, exc_info=True)
            continue
        result[label] = Source(
            label=label, role=role, slug=cot.slug, title=str(cot.get_verbose_name()),
            title_plural=str(cot.get_verbose_name_plural()), model=model, relations=relations, fields=fields,
        )
    return result


def _relation(f, role, roles):
    """The field as Relation if it points at something with a meaning for `role`, else None."""
    targets = set()
    for ot in _related_types(f):
        label = f"{ot.app_label}.{ot.model}"
        target = roles.get(label)
        if target in RELATED_ROLES[role]:
            targets.add(label)
        elif label == NATIVE_CLUSTER or (label == APPLICATION and role == WORKLOAD):
            targets.add(label)
        elif label in HOST_LABELS and (role == NODE or NODE_FIELD.search(f.name)):
            targets.add(label)
    if not targets:
        return None
    return Relation(f.name, f.type == "multiobject", f.is_polymorphic, frozenset(targets))


def related_keys(obj, source):
    """[(field name, key)] of everything `obj` points at through its relations."""
    result = []
    for rel in source.relations:
        if rel.many:
            manager = getattr(obj, rel.name, None)
            keys = [f"{o._meta.label_lower}:{o.pk}" for o in manager.all()] if manager is not None else []
        elif rel.polymorphic:
            ct_id, pk = getattr(obj, f"{rel.name}_content_type_id", None), getattr(obj, f"{rel.name}_object_id", None)
            ct = ContentType.objects.get_for_id(ct_id) if ct_id and pk else None
            keys = [f"{ct.app_label}.{ct.model}:{pk}"] if ct else []
        else:
            pk = getattr(obj, f"{rel.name}_id", None)
            keys = [f"{next(iter(rel.targets))}:{pk}"] if pk else []
        result += [(rel.name, k) for k in keys if k.rpartition(":")[0] in rel.targets]
    return result


def queryset(source, user, pks=None):
    """Visible objects of a source with their relations loaded."""
    qs = source.model.objects.all()
    if user is not None:
        qs = qs.restrict(user, "view")
    if pks is not None:
        qs = qs.filter(pk__in=pks)
    single = [r.name for r in source.relations if not r.many and not r.polymorphic]
    many = [r.name for r in source.relations if r.many]
    if single:
        qs = qs.select_related(*single)
    if many:
        qs = qs.prefetch_related(*many)
    return qs


# ---------------------------------------------------------------------------------------------------------------------
# Descriptors
# ---------------------------------------------------------------------------------------------------------------------


def _status(obj, source):
    f = source.fields.get("status")
    value = getattr(obj, "status", None) if f else None
    if not value or not isinstance(value, str):
        return None
    if f.type != "select":
        return {"value": value, "label": value, "color": None}
    return {"value": value, "label": str(f.get_choice_label(value)), "color": f.get_choice_color(value)}


def _facts(obj, source, roles):
    """What the relations of a custom object say, as keys: cluster, parent workload, nodes, applications, host."""
    facts = {"cluster_key": None, "native_key": None, "parent_key": None, "host_key": None, "nodes": {}, "apps": []}
    for name, key in related_keys(obj, source):
        label = key.rpartition(":")[0]
        role = roles.get(label)
        if role == CLUSTER:
            facts["cluster_key"] = facts["cluster_key"] or key
        elif label == NATIVE_CLUSTER:
            facts["native_key"] = facts["native_key"] or key
        elif role == WORKLOAD:
            facts["parent_key"] = facts["parent_key"] or key
        elif label == APPLICATION:
            facts["apps"].append(key)
        elif source.role == NODE:
            facts["host_key"] = facts["host_key"] or key
        else:
            facts["nodes"][key] = bool(CONTROL_FIELD.search(name))
    return facts


def _related_name(obj, source, key):
    """Name of a directly related object (already loaded by queryset()), "" for the others."""
    for rel in source.relations:
        if rel.many or rel.polymorphic:
            continue
        other = getattr(obj, rel.name, None)
        if other is not None and f"{other._meta.label_lower}:{other.pk}" == key:
            return str(other)
    return ""


def cluster_name(obj, source, roles):
    """Name of the cluster (else the parent workload) an object belongs to: tells two "default" namespaces apart."""
    facts = _facts(obj, source, roles)
    for key in (facts["cluster_key"], facts["native_key"], facts["parent_key"]):
        name = _related_name(obj, source, key) if key else ""
        if name:
            return name
    return ""


def describe(obj, source, roles):
    """Descriptor of a custom object, same shape as graph.describe(), plus "k8s" with its relations."""
    facts = _facts(obj, source, roles)
    role = getattr(obj, "role", None) if "role" in source.fields else None
    data = {
        "key": f"{source.label}:{obj.pk}",
        "type": NODE_TYPES[source.role],
        "id": obj.pk,
        "name": str(obj),
        "url": obj.get_absolute_url(),
        "status": _status(obj, source),
        "primary_ip": None,
        "subtitle": " · ".join(x for x in (cluster_name(obj, source, roles), str(role or "")) if x),
        "icon": ICONS[source.role],
        "type_label": source.title,
        "k8s": {"nodes": facts["nodes"], "apps": facts["apps"]},
    }
    if source.role == CLUSTER:
        # A NetBox cluster it points at (the same one, or the virtualization below) takes it along when it fails
        data["host_key"] = facts["native_key"]
        data["cluster"] = {"type": source.title, "host_count": None, "vm_count": None, "kubernetes": True}
    else:
        data["cluster_key"] = facts["cluster_key"] or facts["native_key"]
        data["cluster_k8s"] = True
        data["host_key"] = facts["host_key"] if source.role == NODE else facts["parent_key"]
    if source.role == NODE:
        data["control_plane"] = is_control_plane(role)
    return data


# ---------------------------------------------------------------------------------------------------------------------
# Graph
# ---------------------------------------------------------------------------------------------------------------------


def _off_canvas(user, found, descriptors, present):
    """
    Descriptors of custom objects that are not on the canvas but needed to know what depends on what: the clusters and
    parents of placed workloads, and the node objects of those clusters (their device or VM may be placed instead).
    """
    roles = {label: s.role for label, s in found.items()}
    extra = {}

    def load(keys):
        wanted = defaultdict(set)
        for key in keys:
            label, _sep, pk = str(key).rpartition(":")
            if label in found and key not in present and key not in extra:
                wanted[label].add(int(pk))
        for label, pks in wanted.items():
            for obj in queryset(found[label], user, pks):
                extra[f"{label}:{obj.pk}"] = describe(obj, found[label], roles)

    placed = [descriptors[k] for k in present if k in descriptors]
    load(d["host_key"] for d in placed if d["type"] == "workload" and d.get("host_key"))
    known = placed + list(extra.values())
    load(d["cluster_key"] for d in known if d.get("cluster_k8s") and d.get("cluster_key"))
    known = placed + list(extra.values())
    load(node for d in known if d.get("k8s") for node in d["k8s"]["nodes"])
    clusters = {d["cluster_key"] for d in known if d.get("cluster_k8s") and d.get("cluster_key")}
    clusters |= {d["key"] for d in known if (d.get("cluster") or {}).get("kubernetes")}
    for source in found.values():
        if source.role == NODE:
            for obj in _pointing_at(source, user, clusters):
                key = f"{source.label}:{obj.pk}"
                if key not in present:
                    extra.setdefault(key, describe(obj, source, roles))
    return extra


def build(user, descriptors, present):
    """
    (in_cluster edges, part_of edges, cluster memberships) of the Kubernetes objects on a canvas. The memberships have
    the shape of graph.cluster_edges() plus "control_plane": `hosts` are the workers (every node when no worker is
    known), `vms` the workloads that fail with the cluster, `floating` those that may run on any worker.
    """
    present = set(present)
    placed = [descriptors[k] for k in sorted(present) if k in descriptors]
    relevant = [d for d in placed if d.get("cluster_k8s") or d.get("k8s") or (d.get("cluster") or {}).get("kubernetes")]
    if not relevant:
        return [], [], []
    found = sources()
    extra = _off_canvas(user, found, descriptors, present) if found else {}
    everything = {**extra, **{d["key"]: d for d in placed}}

    def cluster_of(desc, depth=5):
        """Cluster of a workload, else that of its parent (deployment -> namespace -> cluster)."""
        if desc.get("cluster_key"):
            return desc["cluster_key"]
        parent = everything.get(desc.get("host_key"))
        return cluster_of(parent, depth - 1) if parent and depth and desc["type"] == "workload" else None

    def on_canvas(key):
        """The node itself, or the device/VM of a node object that is not placed; None when neither is."""
        if key in present:
            return key
        host = everything.get(key, {}).get("host_key")
        return host if host in present else None

    edges, part_of = [], []
    nodes = defaultdict(dict)  # cluster -> {node on the canvas: control plane}
    workloads = defaultdict(list)
    pinned = {}

    def add_node(cluster, key, control=False):
        shown = on_canvas(key)
        if shown:
            desc = everything.get(key, {})
            control = control or bool(desc.get("control_plane")) or bool(everything[shown].get("control_plane"))
            nodes[cluster][shown] = control or nodes[cluster].get(shown, False)

    for desc in everything.values():
        key, cluster = desc["key"], desc.get("cluster_key")
        if desc["type"] in ("device", "virtualmachine", "k8snode"):
            if cluster and desc.get("cluster_k8s"):
                add_node(cluster, key)
                if key in present and cluster in present:
                    edges.append({"id": f"in_cluster:{key}", "source": key, "target": cluster})
        elif desc["type"] == "cluster":
            for node, control in (desc.get("k8s") or {}).get("nodes", {}).items():
                add_node(key, node, control)
        elif key in present and (desc["type"] == "workload" or desc.get("cluster_k8s")):
            cluster = cluster_of(desc)
            if cluster:
                workloads[cluster].append(key)
                # A deployment in a placed namespace is drawn in the namespace ("runs on")
                if cluster in present and desc.get("host_key") not in present:
                    edges.append({"id": f"in_cluster:{key}", "source": key, "target": cluster})
            own = {on_canvas(n) for n in (desc.get("k8s") or {}).get("nodes", {})} - {None}
            if own:
                pinned[key] = sorted(own)
            for app in (desc.get("k8s") or {}).get("apps", []):
                if app in present:
                    part_of.append({"id": f"part_of:{key}:{app}", "source": key, "target": app})

    # A custom object cluster that points at the same cluster in NetBox shares its nodes, unless it has its own
    shared = set()
    for desc in everything.values():
        native = desc.get("host_key")
        if desc["type"] == "cluster" and desc.get("k8s") and not nodes[desc["key"]] and nodes.get(native):
            nodes[desc["key"]] = dict(nodes[native])
            shared.add(desc["key"])

    drawn = {(e["source"], e["target"]) for e in edges}
    result = []
    for cluster in sorted(set(nodes) | set(workloads)):
        members = nodes[cluster]
        # A node object and its device both listed: the device goes, or it would count twice
        hosts = {everything[k].get("host_key") for k in members if everything[k]["type"] == "k8snode"}
        for host in hosts & set(members):
            del members[host]
        for node in sorted(members):
            if cluster in present and (node, cluster) not in drawn and cluster not in shared:
                edges.append({"id": f"k8s_node:{node}:{cluster}", "source": node, "target": cluster})
        control = sorted(k for k, is_control in members.items() if is_control)
        workers = sorted(k for k, is_control in members.items() if not is_control)
        own = sorted(workloads[cluster])
        if cluster not in present and not own:
            continue
        result.append({
            "key": cluster, "present": cluster in present, "kubernetes": True, "hosts": workers or control,
            "control_plane": control, "vms": own, "floating": [k for k in own if k not in pinned],
        })
    # Workloads bound to certain nodes: only those are their redundancy group
    for key, own in sorted(pinned.items()):
        result.append({
            "key": f"pinned:{key}", "present": False, "kubernetes": True, "hosts": own, "control_plane": [], "vms": [],
            "floating": [key],
        })
    return edges, list({e["id"]: e for e in part_of}.values()), result


def placeable(label):
    """`label` is a custom object type that can be placed on a canvas right now."""
    return is_custom(label) and label in sources()


def primary_filter(source, name):
    """Objects of a source that are shown as `name` (their primary field, or whatever makes up their name)."""
    qs = source.model.objects.all()
    primary = next((f for f in source.fields.values() if f.primary and f.type in ("text", "longtext", "url")), None)
    if primary is not None and not getattr(source.model.custom_object_type, "display_expression", ""):
        qs = qs.filter(**{primary.name: name})
    return [obj for obj in qs if str(obj) == name]


def _pointing_at(source, user, keys):
    """Visible objects of `source` whose relations point at one of `keys` (polymorphic many-relations excepted)."""
    by_label = defaultdict(set)
    for key in keys:
        label, _sep, pk = str(key).rpartition(":")
        if pk.isdigit():
            by_label[label].add(int(pk))
    found = {}
    for rel in source.relations:
        for label in rel.targets & set(by_label):
            if rel.polymorphic:
                if rel.many:
                    continue  # not a database field, cannot be filtered
                ct = ContentType.objects.get_by_natural_key(*label.split("."))
                lookup = {f"{rel.name}_content_type": ct, f"{rel.name}_object_id__in": by_label[label]}
            else:
                lookup = {f"{rel.name}__in": by_label[label]}
            for obj in queryset(source, user).filter(**lookup).distinct():
                found[obj.pk] = obj
    return list(found.values())


def neighbours(user, keys):
    """Keys related to `keys` through custom objects, in both directions (for "Add missing")."""
    found = sources()
    result = set()
    for label, source in found.items():
        pks = {int(k.rpartition(":")[2]) for k in keys if k.rpartition(":")[0] == label}
        if pks:
            for obj in queryset(source, user, pks):
                result.update(key for _name, key in related_keys(obj, source))
    return result | _pointing_keys(user, keys)


def scaffold(user, cluster_key):
    """Custom objects that belong to a NetBox cluster: directly, or through a cluster object that points at it."""
    keys, new = set(), {cluster_key}
    for _round in range(3):  # cluster object -> namespace -> deployment
        found = {k for k in _pointing_keys(user, new) if k not in keys}
        if not found:
            break
        keys |= found
        new = found
    return keys


def _pointing_keys(user, keys):
    return {
        f"{label}:{obj.pk}" for label, source in sources().items() for obj in _pointing_at(source, user, keys)
    }
