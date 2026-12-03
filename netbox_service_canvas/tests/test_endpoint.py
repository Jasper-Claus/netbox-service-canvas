"""
Endpoint nodes (netbox-endpoints): descriptor, "runs on" line to the switch, "add missing", connections, YAML, and the
behaviour without netbox-endpoints (simulated by removing the type from graph.MODELS / apps.is_installed).
"""

from unittest import mock, skipUnless

import yaml
from dcim.models import (Device, DeviceRole, DeviceType, Interface,
                         Manufacturer, Site)
from django.apps import apps
from django.contrib.contenttypes.models import ContentType
from django.core.exceptions import ValidationError as DjangoValidationError
from django.test import RequestFactory
from django.urls import reverse
from rest_framework import status
from utilities.testing import APITestCase

from .. import graph
from ..models import Canvas, CanvasNode, ServiceConnection
from ..views import editor_config

NAMESPACE = "plugins-api:netbox_service_canvas"
INSTALLED = apps.is_installed("netbox_endpoints")


def without_endpoints():
    """graph.MODELS / NODE_TYPE as if netbox-endpoints were not installed."""
    models = {k: v for k, v in graph.MODELS.items() if k != graph.ENDPOINT}
    types = {k: v for k, v in graph.NODE_TYPE.items() if k != graph.ENDPOINT}
    return mock.patch.multiple(graph, MODELS=models, NODE_TYPE=types)


@skipUnless(INSTALLED, "netbox-endpoints is not installed")
class EndpointGraphTest(APITestCase):

    @classmethod
    def setUpTestData(cls):
        from netbox_endpoints.models import Endpoint, EndpointType

        site = Site.objects.create(name="Site 1", slug="site-1")
        manufacturer = Manufacturer.objects.create(name="Acme", slug="acme")
        device_type = DeviceType.objects.create(
            manufacturer=manufacturer, model="Switch", slug="switch"
        )
        role = DeviceRole.objects.create(name="Access", slug="access")
        cls.switch = Device.objects.create(
            name="sw1", site=site, device_type=device_type, role=role
        )
        cls.server = Device.objects.create(
            name="app1", site=site, device_type=device_type, role=role
        )
        port = Interface.objects.create(
            device=cls.switch, name="Gi1/0/1", type="1000base-t"
        )
        ep_type = EndpointType.objects.create(manufacturer=manufacturer, model="PC")
        cls.pc = Endpoint.objects.create(
            name="pc1",
            mac_address="AA:BB:CC:00:00:01",
            endpoint_type=ep_type,
            site=site,
            connection_type="wired",
            connected_interface=port,
        )
        cls.badge = Endpoint.objects.create(
            mac_address="AA:BB:CC:00:00:02", endpoint_type=ep_type, site=site
        )
        cls.key = f"{graph.ENDPOINT}:{cls.pc.pk}"
        cls.switch_key = f"dcim.device:{cls.switch.pk}"

    def grant(self, *extra):
        self.add_permissions(
            "netbox_service_canvas.view_canvas",
            "netbox_service_canvas.view_serviceconnection",
            "netbox_service_canvas.add_serviceconnection",
            "netbox_service_canvas.change_canvas",
            "netbox_service_canvas.add_canvasnode",
            "netbox_service_canvas.change_canvasnode",
            "netbox_service_canvas.delete_canvasnode",
            "netbox_service_canvas.add_canvasgroup",
            "netbox_service_canvas.change_canvasgroup",
            "netbox_service_canvas.delete_canvasgroup",
            "netbox_service_canvas.add_canvasnote",
            "netbox_service_canvas.change_canvasnote",
            "netbox_service_canvas.delete_canvasnote",
            "dcim.view_device",
            "netbox_endpoints.view_endpoint",
            *extra,
        )

    def canvas_with(self, *objects):
        canvas = Canvas.objects.create(name=f"Canvas {Canvas.objects.count() + 1}")
        for i, obj in enumerate(objects):
            CanvasNode.objects.create(canvas=canvas, object=obj, x=i * 300, y=0)
        return canvas

    def get(self, canvas, action):
        url = reverse(f"{NAMESPACE}-api:canvas-{action}", kwargs={"pk": canvas.pk})
        response = self.client.get(url, **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        return response.data

    def test_descriptor_and_switch_line(self):
        self.grant()
        data = self.get(self.canvas_with(self.pc, self.switch), "graph")
        desc = data["objects"][self.key]
        self.assertEqual((desc["type"], desc["name"]), ("endpoint", "pc1"))
        self.assertEqual(desc["endpoint"]["interface"], "Gi1/0/1@sw1")
        self.assertEqual(desc["host_key"], self.switch_key)
        self.assertIn(
            {
                "id": f"runs_on:{self.key}",
                "source": self.key,
                "target": self.switch_key,
            },
            data["edges"]["runs_on"],
        )

    def test_missing_both_ways(self):
        self.grant()
        self.assertIn(
            self.switch_key,
            set(self.get(self.canvas_with(self.pc), "missing")["objects"]),
        )
        missing = set(self.get(self.canvas_with(self.switch), "missing")["objects"])
        self.assertIn(self.key, missing)
        self.assertNotIn(
            f"{graph.ENDPOINT}:{self.badge.pk}", missing
        )  # wireless, no switch port

    def test_connection_to_endpoint(self):
        conn = ServiceConnection(
            source=self.pc, target=self.server, protocol="tcp", port=443
        )
        conn.full_clean()
        conn.save()
        self.grant()
        data = self.get(self.canvas_with(self.pc, self.server), "graph")
        self.assertEqual([f["id"] for f in data["edges"]["flows"]], [conn.pk])
        # Without netbox-endpoints new connections to endpoints are refused
        with mock.patch.object(
            apps, "is_installed", lambda name: name != "netbox_endpoints"
        ):
            with self.assertRaises(DjangoValidationError):
                ServiceConnection(
                    source=self.pc, target=self.server, protocol="tcp", port=80
                ).full_clean()

    def test_yaml_round_trip(self):
        self.grant()
        canvas = self.canvas_with(self.pc, self.badge)
        text = self.client.get(
            reverse(f"{NAMESPACE}-api:canvas-export", kwargs={"pk": canvas.pk}),
            **self.header,
        ).content.decode()
        nodes = yaml.safe_load(text)["nodes"]
        self.assertIn({"endpoint": "pc1", "x": 0, "y": 0}, nodes)
        self.assertIn(
            {"endpoint": "AA:BB:CC:00:00:02", "x": 300, "y": 0}, nodes
        )  # unnamed: MAC address
        copy = Canvas.objects.create(name="Copy")
        url = reverse(f"{NAMESPACE}-api:canvas-import", kwargs={"pk": copy.pk})
        response = self.client.post(
            url, {"yaml": text, "dry_run": False}, format="json", **self.header
        )
        self.assertHttpStatus(response, status.HTTP_200_OK)
        ct = ContentType.objects.get_by_natural_key("netbox_endpoints", "endpoint")
        self.assertEqual(
            set(copy.nodes.filter(object_type=ct).values_list("object_id", flat=True)),
            {self.pc.pk, self.badge.pk},
        )

    def test_editor_offers_type(self):
        self.grant()
        request = RequestFactory().get("/")
        request.user = self.user
        canvas = self.canvas_with()
        self.assertIn(
            graph.ENDPOINT,
            [t["label"] for t in editor_config(request, canvas)["extra_types"]],
        )
        with without_endpoints():
            self.assertNotIn(
                graph.ENDPOINT,
                [t["label"] for t in editor_config(request, canvas)["extra_types"]],
            )
            node = CanvasNode(canvas=canvas, object=self.pc, x=0, y=0)
            with self.assertRaises(DjangoValidationError):
                node.full_clean()
