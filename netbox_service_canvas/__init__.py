from netbox.plugins import PluginConfig

__version__ = '0.13.0'


class ServiceCanvasConfig(PluginConfig):
    name = "netbox_service_canvas"
    verbose_name = "Service Canvas"
    description = (
        "Interactive canvas for services, their hosts and the connections between them"
    )
    version = __version__
    author = 'Jasper Claus'
    base_url = 'service-canvas'
    graphql_schema = 'graphql.schema.schema'
    min_version = '4.5.0'
    max_version = '4.7.99'
    default_settings = {
        # Grid size (px) used for snapping and for rounding stored coordinates.
        "grid_size": 10,
        # Default shape of connection lines: "curved", "straight" or "step". Single lines can override it in the editor.
        "edge_line_style": "curved",
        # True: own sidebar menu "Service Canvas". False: items listed under NetBox's shared "Plugins" menu.
        "top_level_menu": True,
        # Device node icons by role slug, e.g. {"core-switch": "mdi-switch"}; other roles are guessed
        "role_icons": {},
        # Tag slugs that mark a prefix or VLAN as an overlay network (VPN such as Tailscale, WireGuard, ZeroTier).
        # An overlay runs over the other networks of a device: it is no redundant path in the impact analysis.
        "overlay_tags": ["overlay"],
        # Tag slugs that exempt a service, device, VM or application from the data check "no backup" (e.g. a cache
        # or a service whose data lives elsewhere). The data check's "No backup needed" sets the first one.
        "no_backup_tags": ["no-backup"],
        # Cluster types (slugs) whose clusters are Kubernetes: their devices and VMs are nodes, not hosts and guests.
        "kubernetes_cluster_types": [
            "kubernetes", "k8s", "k3s", "rke", "rke2", "openshift", "okd", "ocp", "tanzu", "talos", "microk8s",
            "eks", "aks", "gke",
        ],
        # Roles (slugs) of nodes that belong to the control plane; all other nodes count as workers.
        "control_plane_roles": [
            "control-plane", "controlplane", "master", "k8s-control-plane", "k8s-controlplane", "k8s-master",
            "kubernetes-control-plane", "kubernetes-controlplane", "kubernetes-master", "openshift-master",
        ],
        # Custom object types (netbox-custom-objects plugin) shown as clusters, nodes and workloads, by name or slug:
        # {"cluster": ["k8s_cluster"], "node": ["k8s_node"], "workload": ["namespace"]}. A role that is missing here
        # is guessed from the type names; an empty list turns it off.
        "kubernetes_custom_objects": {},
    }

    def ready(self):
        super().ready()
        # Connect GFK cleanup handlers (see signals.py for details)
        from . import signals  # noqa: F401
        from . import widgets  # noqa: F401  (registers the dashboard widget)
        from .graph import register_optional_types

        register_optional_types()


config = ServiceCanvasConfig
