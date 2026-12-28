"""
Kubernetes on the canvas: clusters of a Kubernetes type in NetBox, applications that run in a cluster, and clusters,
nodes and namespaces kept as custom objects (only with the netbox-custom-objects plugin installed).
"""

from unittest import skipUnless

from core.models import ObjectType
from dcim.models import DeviceRole
from django.apps import apps
from django.contrib.contenttypes.models import ContentType
from django.db import connection
from django.test import TestCase, override_settings
from django.urls import reverse
from utilities.testing import APITestCase, create_test_device, create_test_virtualmachine
from utilities.testing.utils import create_test_user
from virtualization.models import Cluster, ClusterType, VirtualMachine

from .. import canvas_yaml, graph, kubernetes, replace, thumbnail
from ..models import Application, Canvas, CanvasNode

HAS_CUSTOM_OBJECTS = apps.is_installed("netbox_custom_objects")
CLUSTER, DEVICE, VM, APP = graph.CLUSTER, graph.DEVICE, graph.VM, graph.APPLICATION


def key(obj):
    return f"{obj._meta.label_lower}:{obj.pk}"


def edges_of(user, *objects):
    keys = [key(o) for o in objects]
    descriptors = graph.describe_keys(user, graph.parse_keys(keys))
    return descriptors, graph.build_edges(user, keys, descriptors)


def k8s_clusters(edges):
    """Without the virtualization clusters of the VMs."""
    return [c for c in edges["clusters"] if c.get("kubernetes")]


def ids(edges):
    return sorted(e["id"] for e in edges)


def plugin_settings(**values):
    from django.conf import settings

    current = settings.PLUGINS_CONFIG.get("netbox_service_canvas", {})
    return override_settings(
        PLUGINS_CONFIG={**settings.PLUGINS_CONFIG, "netbox_service_canvas": {**current, **values}}
    )


class NativeClusterTestCase(APITestCase):
    """No custom objects: a NetBox cluster of type Kubernetes, its nodes as VMs/devices, workloads as applications."""

    @classmethod
    def setUpTestData(cls):
        k8s = ClusterType.objects.create(name="Kubernetes", slug="kubernetes")
        vmware = ClusterType.objects.create(name="VMware", slug="vmware")
        cls.k8s = Cluster.objects.create(name="k8s-prod", type=k8s)
        cls.vmware = Cluster.objects.create(name="vmware-1", type=vmware)
        control = DeviceRole.objects.create(name="Control Plane", slug="control-plane")
        cls.hypervisor = create_test_device("esx1")
        cls.hypervisor.cluster = cls.vmware
        cls.hypervisor.save()
        cls.cp = VirtualMachine.objects.create(name="cp1", cluster=cls.k8s, role=control)
        cls.w1 = VirtualMachine.objects.create(name="w1", cluster=cls.k8s)
        cls.w2 = create_test_device("w2")
        cls.w2.cluster = cls.k8s
        cls.w2.save()
        cls.app = Application.objects.create(name="shop", cluster=cls.k8s)
        cls.vapp = Application.objects.create(name="vapp", cluster=cls.vmware)

    def test_nodes_are_the_hosts_of_the_workloads(self):
        descriptors, edges = edges_of(None, self.k8s, self.cp, self.w1, self.w2, self.app)
        self.assertTrue(descriptors[key(self.k8s)]["cluster"]["kubernetes"])
        self.assertTrue(descriptors[key(self.cp)]["control_plane"])
        self.assertEqual(edges["clusters"], [{
            "key": key(self.k8s), "present": True, "kubernetes": True,
            "hosts": sorted([key(self.w1), key(self.w2)]), "control_plane": [key(self.cp)],
            "vms": [key(self.app)], "floating": [key(self.app)],
        }])
        self.assertEqual(
            ids(edges["in_cluster"]), sorted(f"in_cluster:{key(o)}" for o in (self.cp, self.w1, self.w2, self.app))
        )

    def test_only_control_plane_nodes_run_the_workloads_themselves(self):
        _, edges = edges_of(None, self.cp, self.app)
        entry = edges["clusters"][0]
        self.assertEqual((entry["hosts"], entry["control_plane"]), ([key(self.cp)], [key(self.cp)]))
        self.assertFalse(entry["present"])
        self.assertEqual(edges["in_cluster"], [])

    def test_applications_in_a_virtualization_cluster_count_like_vms(self):
        descriptors, edges = edges_of(None, self.vmware, self.hypervisor, self.vapp)
        self.assertFalse(descriptors[key(self.vmware)]["cluster"]["kubernetes"])
        entry = edges["clusters"][0]
        self.assertNotIn("kubernetes", entry)
        self.assertEqual((entry["hosts"], entry["floating"]), ([key(self.hypervisor)], [key(self.vapp)]))

    def test_the_setting_decides_what_is_kubernetes(self):
        with plugin_settings(kubernetes_cluster_types=[]):
            _, edges = edges_of(None, self.k8s, self.w1, self.w2)
        entry = edges["clusters"][0]
        self.assertEqual((entry["hosts"], entry["vms"]), ([key(self.w2)], [key(self.w1)]))

    def test_missing_brings_nodes_and_applications_of_kubernetes_only(self):
        self.assertEqual(
            graph.missing_keys(None, [key(self.k8s)]), sorted(key(o) for o in (self.cp, self.w1, self.w2, self.app))
        )
        self.assertEqual(graph.missing_keys(None, [key(self.vmware)]), [key(self.vapp)])
        self.assertEqual(graph.missing_keys(None, [key(self.app)]), [key(self.k8s)])

    def test_scaffold_of_a_cluster_includes_its_applications(self):
        self.assertIn(key(self.app), graph.scaffold(None, cluster_id=self.k8s.pk)["objects"])
        self.assertNotIn(key(self.app), graph.scaffold(None, cluster_id=self.k8s.pk, applications=False)["objects"])

    def test_application_cluster_in_the_api(self):
        self.add_permissions(
            "netbox_service_canvas.view_application", "netbox_service_canvas.change_application",
            "virtualization.view_cluster",
        )
        url = reverse("plugins-api:netbox_service_canvas-api:application-detail", args=[self.app.pk])
        response = self.client.patch(url, {"cluster": self.vmware.pk}, format="json", **self.header)
        self.assertHttpStatus(response, 200)
        self.assertEqual(response.data["cluster"]["id"], self.vmware.pk)
        listing = reverse("plugins-api:netbox_service_canvas-api:application-list")
        response = self.client.get(f"{listing}?cluster_id={self.vmware.pk}", **self.header)
        self.assertEqual(response.data["count"], 2)

    def test_deleting_the_cluster_keeps_the_application(self):
        Cluster.objects.create(name="tmp", type=self.vmware.type)
        app = Application.objects.create(name="tmp-app", cluster=Cluster.objects.get(name="tmp"))
        Cluster.objects.get(name="tmp").delete()
        app.refresh_from_db()
        self.assertIsNone(app.cluster)


@skipUnless(HAS_CUSTOM_OBJECTS, "netbox-custom-objects is not installed")
class CustomObjectTestCase(TestCase):
    """The way issue #22 describes it: cluster, nodes with roles and namespaces as custom objects."""

    def setUp(self):
        from netbox_custom_objects.models import CustomObjectType

        self.known = set(apps.all_models[kubernetes.APP_LABEL])
        CustomObjectType.clear_model_cache()
        self.cluster_type = self.make_type("k8s_cluster", "K8s cluster")
        self.node_type = self.make_type("k8s_node", "K8s node")
        self.ns_type = self.make_type("namespace", "Namespace")
        self.field(self.node_type, "cluster", "object", self.cluster_type)
        self.field(self.node_type, "role", "text")
        self.field(self.node_type, "machine", "object", ObjectType.objects.get_for_model(VirtualMachine))
        self.field(self.ns_type, "cluster", "object", self.cluster_type)
        self.field(self.ns_type, "apps", "multiobject", ObjectType.objects.get_for_model(Application))
        self.Cluster, self.Node, self.Namespace = (
            t.get_model() for t in (self.cluster_type, self.node_type, self.ns_type)
        )
        self.prod = self.Cluster.objects.create(name="prod")
        self.test = self.Cluster.objects.create(name="test")
        self.vms = [create_test_virtualmachine(f"vm{i}") for i in range(3)]
        self.cp, self.w1, self.w2 = (
            self.Node.objects.create(name=n, role=r, cluster=self.prod, machine=vm)
            for n, r, vm in zip(("cp1", "w1", "w2"), ("control-plane", "worker", "worker"), self.vms)
        )
        self.shop = Application.objects.create(name="Shop")
        self.ns = self.Namespace.objects.create(name="default", cluster=self.prod)
        self.ns.apps.add(self.shop)
        self.other = self.Namespace.objects.create(name="default", cluster=self.test)
        self.canvas = Canvas.objects.create(name="K8s")

    def tearDown(self):
        from netbox_custom_objects.models import CustomObjectType

        CustomObjectType.clear_model_cache()
        for name in set(apps.all_models[kubernetes.APP_LABEL]) - self.known:
            del apps.all_models[kubernetes.APP_LABEL][name]
        apps.clear_cache()
        ContentType.objects.clear_cache()

    @staticmethod
    def make_type(name, verbose):
        from netbox_custom_objects.models import CustomObjectType, CustomObjectTypeField

        cot = CustomObjectType.objects.create(
            name=name, slug=name.replace("_", "-"), verbose_name=verbose, verbose_name_plural=f"{verbose}s"
        )
        CustomObjectTypeField.objects.create(
            custom_object_type=cot, name="name", label="Name", type="text", primary=True, required=True
        )
        return cot

    @staticmethod
    def field(cot, name, kind, target=None):
        from netbox_custom_objects.models import CustomObjectTypeField

        if target is not None and not isinstance(target, ObjectType):
            target = ObjectType.objects.get(pk=target.object_type_id)
        CustomObjectTypeField.objects.create(
            custom_object_type=cot, name=name, label=name, type=kind, related_object_type=target
        )

    def place(self, *objects):
        for obj in objects:
            node = CanvasNode(canvas=self.canvas, object_type=ContentType.objects.get_for_model(obj), object_id=obj.pk)
            node.full_clean()
            node.save()

    def test_types_are_recognised(self):
        roles = {s.slug: s.role for s in kubernetes.sources().values()}
        self.assertEqual(roles, {"k8s-cluster": "cluster", "k8s-node": "node", "namespace": "workload"})

    def test_plain_names_are_recognised_by_their_relations(self):
        cluster, node = self.make_type("cluster", "Cluster"), self.make_type("node", "Node")
        self.make_type("node_of_a_tree", "Tree")
        self.field(self.ns_type, "home", "object", cluster)
        self.field(node, "cluster", "object", cluster)
        roles = {s.slug: s.role for s in kubernetes.sources().values()}
        self.assertEqual((roles["cluster"], roles["node"]), ("cluster", "node"))
        self.assertNotIn("node-of-a-tree", roles)

    def test_setting_overrides_the_guess(self):
        with plugin_settings(kubernetes_custom_objects={"workload": [], "node": ["k8s-node"]}):
            roles = {s.slug: s.role for s in kubernetes.sources().values()}
        self.assertEqual(roles, {"k8s-cluster": "cluster", "k8s-node": "node"})
        tenant = self.make_type("tenant_space", "Tenant space")
        self.field(tenant, "cluster", "object", self.cluster_type)
        with plugin_settings(kubernetes_custom_objects={"workload": "tenant_space"}):
            roles = {s.slug: s.role for s in kubernetes.sources().values()}
        self.assertEqual(roles["tenant-space"], "workload")
        self.assertNotIn("namespace", roles)

    def test_descriptors_and_edges(self):
        descriptors, edges = edges_of(None, self.prod, self.cp, self.w1, self.w2, self.vms[1], self.ns, self.shop)
        self.assertEqual(
            {k: descriptors[key(self.ns)][k] for k in ("type", "name", "subtitle", "type_label", "cluster_key")},
            {"type": "workload", "name": "default", "subtitle": "prod", "type_label": "Namespace",
             "cluster_key": key(self.prod)},
        )
        self.assertTrue(descriptors[key(self.cp)]["control_plane"])
        self.assertIn(f"runs_on:{key(self.w1)}", ids(edges["runs_on"]))
        self.assertEqual(ids(edges["part_of"]), [f"part_of:{key(self.ns)}:{key(self.shop)}"])
        self.assertEqual(
            ids(edges["in_cluster"]), sorted(f"in_cluster:{key(o)}" for o in (self.cp, self.w1, self.w2, self.ns))
        )
        self.assertEqual(k8s_clusters(edges), [{
            "key": key(self.prod), "present": True, "kubernetes": True, "hosts": sorted([key(self.w1), key(self.w2)]),
            "control_plane": [key(self.cp)], "vms": [key(self.ns)], "floating": [key(self.ns)],
        }])

    def test_only_machines_and_namespaces_on_the_canvas(self):
        """Neither the cluster nor the node objects are placed: the VMs behind the nodes stand in for them."""
        _, edges = edges_of(None, *self.vms, self.ns)
        entry = k8s_clusters(edges)[0]
        self.assertFalse(entry["present"])
        self.assertEqual(entry["hosts"], sorted([key(self.vms[1]), key(self.vms[2])]))
        self.assertEqual(entry["control_plane"], [key(self.vms[0])])
        _, edges = edges_of(None, *self.vms, self.prod)
        self.assertEqual(
            ids(edges["in_cluster"]), sorted(f"k8s_node:{key(vm)}:{key(self.prod)}" for vm in self.vms)
        )

    def test_nodes_listed_in_the_cluster(self):
        """No node type at all: the cluster has fields for its masters and workers."""
        vm = ObjectType.objects.get_for_model(VirtualMachine)
        self.field(self.cluster_type, "masters", "multiobject", vm)
        self.field(self.cluster_type, "workers", "multiobject", vm)
        self.field(self.cluster_type, "backup_vm", "object", ObjectType.objects.get_for_model(VirtualMachine))
        stage = self.cluster_type.get_model().objects.create(name="stage")
        stage.masters.add(self.vms[0])
        stage.workers.add(self.vms[1], self.vms[2])
        _, edges = edges_of(None, stage, *self.vms)
        entry = next(c for c in edges["clusters"] if c["key"] == key(stage))
        self.assertEqual(entry["control_plane"], [key(self.vms[0])])
        self.assertEqual(entry["hosts"], sorted([key(self.vms[1]), key(self.vms[2])]))

    def test_same_cluster_in_netbox_shares_its_nodes(self):
        native = Cluster.objects.create(name="prod", type=ClusterType.objects.create(name="K8s", slug="k8s"))
        VirtualMachine.objects.filter(pk__in=[vm.pk for vm in self.vms]).update(cluster=native)
        self.field(self.cluster_type, "netbox_cluster", "object", ObjectType.objects.get_for_model(Cluster))
        lab = self.cluster_type.get_model().objects.create(name="lab", netbox_cluster=native)
        space = self.ns_type.get_model().objects.create(name="web", cluster_id=lab.pk)
        _, edges = edges_of(None, native, lab, space, *self.vms)
        entry = next(c for c in edges["clusters"] if c["key"] == key(lab))
        self.assertEqual(entry["hosts"], sorted(key(vm) for vm in self.vms))
        self.assertIn(f"runs_on:{key(lab)}", ids(edges["runs_on"]))
        self.assertFalse([e for e in edges["in_cluster"] if e["id"].startswith("k8s_node:")])

    def test_workload_bound_to_nodes_and_nested_workloads(self):
        deployment = self.make_type("k8s_deployment", "Deployment")
        self.field(deployment, "namespace", "object", self.ns_type)
        self.field(deployment, "runs_on_nodes", "multiobject", self.node_type)
        api = deployment.get_model().objects.create(name="api", namespace_id=self.ns.pk)
        api.runs_on_nodes.add(self.w1)
        _, edges = edges_of(None, self.prod, self.w1, self.w2, self.ns, api)
        self.assertIn(f"runs_on:{key(api)}", ids(edges["runs_on"]))
        self.assertNotIn(f"in_cluster:{key(api)}", ids(edges["in_cluster"]))
        by_key = {c["key"]: c for c in edges["clusters"]}
        self.assertEqual(by_key[key(self.prod)]["vms"], sorted([key(self.ns), key(api)]))
        self.assertEqual(by_key[key(self.prod)]["floating"], [key(self.ns)])
        self.assertEqual(by_key[f"pinned:{key(api)}"]["hosts"], [key(self.w1)])

    def test_polymorphic_host_field(self):
        from netbox_custom_objects.models import CustomObjectTypeField

        node = self.make_type("rke2_node", "RKE2 node")
        f = CustomObjectTypeField(
            custom_object_type=node, name="host", label="Host", type="object", is_polymorphic=True
        )
        f._skip_polymorphic_validation = True
        f.save()
        f.related_object_types.set([ObjectType.objects.get_for_model(m) for m in (VirtualMachine, type(self.device()))])
        self.field(node, "cluster", "object", self.cluster_type)
        Node = node.get_model()
        device = self.device()
        metal = Node.objects.create(name="metal", cluster_id=self.prod.pk)
        metal.host = device
        metal.save()
        descriptors, _ = edges_of(None, Node.objects.get(pk=metal.pk))
        self.assertEqual(descriptors[key(metal)]["host_key"], key(device))
        self.assertIn(key(metal), graph.missing_keys(None, [key(device)]))

    def device(self):
        from dcim.models import Device

        return Device.objects.filter(name="metal1").first() or create_test_device("metal1")

    def test_missing_and_scaffold(self):
        self.assertEqual(
            graph.missing_keys(None, [key(self.prod)]), sorted(key(o) for o in (self.cp, self.w1, self.w2, self.ns))
        )
        self.assertEqual(graph.missing_keys(None, [key(self.ns)]), sorted([key(self.prod), key(self.shop)]))
        self.assertEqual(graph.missing_keys(None, [key(self.shop)]), [key(self.ns)])
        native = Cluster.objects.create(name="n", type=ClusterType.objects.create(name="K8s", slug="k8s"))
        self.field(self.cluster_type, "netbox_cluster", "object", ObjectType.objects.get_for_model(Cluster))
        lab = self.cluster_type.get_model().objects.create(name="lab", netbox_cluster=native)
        space = self.ns_type.get_model().objects.create(name="web", cluster_id=lab.pk)
        found = graph.scaffold(None, cluster_id=native.pk)["objects"]
        self.assertEqual(set(found), {key(native), key(lab), key(space)})

    def test_yaml_round_trip(self):
        self.place(self.prod, self.ns, self.w1)
        self.canvas.edge_styles = {f"in_cluster:{key(self.ns)}": {"points": [{"x": 1, "y": 2}]}}
        self.canvas.save()
        user = create_test_user("yaml")
        user.is_superuser = True
        user.save()
        data = canvas_yaml.export_canvas(self.canvas, user)
        self.assertEqual(
            [n["custom_object"] for n in data["nodes"]],
            ["k8s-cluster/prod", "namespace/default@prod", "k8s-node/w1"],
        )
        copy = Canvas.objects.create(name="Copy")
        text = canvas_yaml.export_yaml(self.canvas, user)
        summary = canvas_yaml.import_canvas(copy, user, canvas_yaml.parse_yaml(text))
        self.assertEqual(summary["nodes"]["added"], 3)
        self.assertEqual({n.object for n in copy.nodes.all()}, {self.prod, self.ns, self.w1})
        copy.refresh_from_db()
        self.assertEqual(list(copy.edge_styles), [f"in_cluster:{key(self.ns)}"])

    def test_replace_and_picture(self):
        self.place(self.prod, self.ns, self.w1)
        user = create_test_user("replace")
        user.is_superuser = True
        user.save()
        replace.replace_object(user, self.canvas, key(self.ns), key(self.other))
        self.assertTrue(self.canvas.nodes.filter(object_id=self.other.pk).exists())
        svg = thumbnail.canvas_svg(self.canvas, None)
        self.assertIn("Namespace", svg)
        self.assertIn(">prod<", svg)

    def test_deleting_an_object_or_the_type_cleans_up_the_canvas(self):
        self.place(self.prod, self.ns, self.other)
        self.other.delete()
        self.assertEqual(self.canvas.nodes.count(), 2)
        with connection.cursor() as cursor:  # the table is dropped in the transaction of the test
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
        self.ns_type.delete()
        self.assertEqual([n.object for n in self.canvas.nodes.all()], [self.prod])

    def test_other_custom_objects_cannot_be_placed(self):
        from django.core.exceptions import ValidationError

        book = self.make_type("book", "Book").get_model().objects.create(name="Dune")
        with self.assertRaises(ValidationError):
            self.place(book)
        self.assertEqual(graph.parse_keys([key(book)]), {})

    def test_editor_api_respects_permissions(self):
        from django.test import Client
        from users.models import ObjectPermission

        self.place(self.prod, self.ns)
        user = create_test_user("limited")
        permission = ObjectPermission.objects.create(name="canvases and clusters", actions=["view"])
        permission.users.add(user)
        permission.object_types.add(
            ObjectType.objects.get(pk=self.cluster_type.object_type_id), ObjectType.objects.get_for_model(Canvas)
        )
        client = Client()
        client.force_login(user)
        url = reverse("plugins-api:netbox_service_canvas-api:canvas-graph", args=[self.canvas.pk])
        response = client.get(url)
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertEqual(list(data["objects"]), [key(self.prod)])
        self.assertEqual(len(data["nodes"]), 2)
        page = client.get(reverse("plugins:netbox_service_canvas:canvas_editor", args=[self.canvas.pk]))
        self.assertEqual([t["title"] for t in page.context["editor_config"]["extra_types"]], ["K8s clusters"])
        list_url = page.context["editor_config"]["extra_types"][0]["list_url"]
        listing = client.get(f"{list_url}?q=pro&brief=1&ordering=name")
        self.assertEqual([r["display"] for r in listing.json()["results"]], ["prod"])

    def test_canvas_nodes_in_the_api(self):
        from django.test import Client

        user = create_test_user("admin2")
        user.is_superuser = True
        user.save()
        client = Client()
        client.force_login(user)
        url = reverse("plugins-api:netbox_service_canvas-api:canvas-layout", args=[self.canvas.pk])
        label, _, pk = key(self.ns).partition(":")
        payload = {"nodes": [{"object_type": label, "object_id": int(pk), "x": 0, "y": 0}],
                   "edge_styles": {f"k8s_node:{key(self.w1)}:{key(self.prod)}": {"points": [{"x": 5, "y": 5}]}}}
        response = client.put(url, payload, content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        nodes = client.get(reverse("plugins-api:netbox_service_canvas-api:canvasnode-list"))
        self.assertEqual(nodes.status_code, 200)
        self.assertEqual(nodes.json()["results"][0]["object"]["display"], "default")
