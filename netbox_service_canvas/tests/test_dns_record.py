"""
DNS record nodes (netbox-vitalqip): descriptor, "resolves to" edges, "add missing", YAML, image, and the behaviour
without netbox-vitalqip (simulated by removing the type from graph.MODELS).
"""

from unittest import mock, skipUnless

import yaml
from django.apps import apps
from django.core.exceptions import ValidationError as DjangoValidationError
from django.test import RequestFactory
from django.urls import reverse
from ipam.models import IPAddress
from rest_framework import status
from utilities.testing import APITestCase

from .. import graph
from ..models import Canvas, CanvasNode
from ..thumbnail import canvas_svg
from ..views import editor_config

NAMESPACE = "plugins-api:netbox_service_canvas"
INSTALLED = apps.is_installed("netbox_vitalqip")


def without_vitalqip():
    """graph.MODELS / NODE_TYPE as if netbox-vitalqip were not installed."""
    models = {k: v for k, v in graph.MODELS.items() if k != graph.DNS_RECORD}
    types = {k: v for k, v in graph.NODE_TYPE.items() if k != graph.DNS_RECORD}
    return mock.patch.multiple(graph, MODELS=models, NODE_TYPE=types)


@skipUnless(INSTALLED, "netbox-vitalqip is not installed")
class DnsRecordGraphTest(APITestCase):

    @classmethod
    def setUpTestData(cls):
        from netbox_vitalqip.models import DnsRecord

        cls.vip1 = IPAddress.objects.create(
            address="10.1.0.1/32", role="vip", dns_name="app.example.com"
        )
        cls.vip2 = IPAddress.objects.create(
            address="10.2.0.1/32", role="vip", dns_name="app.gslb.example.com"
        )
        cls.alias = DnsRecord.objects.create(
            zone="example.com",
            name="reports.example.com",
            rr_type="CNAME",
            target="app.gslb.example.com",
            data=["app.gslb.example.com"],
        )
        cls.alias.ip_addresses.set([cls.vip1, cls.vip2])
        cls.key = f"{graph.DNS_RECORD}:{cls.alias.pk}"
        cls.ip1 = f"ipam.ipaddress:{cls.vip1.pk}"
        cls.ip2 = f"ipam.ipaddress:{cls.vip2.pk}"

    def grant(self, *extra):
        self.add_permissions(
            "netbox_service_canvas.view_canvas",
            "netbox_service_canvas.view_serviceconnection",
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
            "ipam.view_ipaddress",
            "netbox_vitalqip.view_dnsrecord",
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

    def test_descriptor_and_resolves_to_edges(self):
        self.grant()
        data = self.get(self.canvas_with(self.alias, self.vip1), "graph")
        desc = data["objects"][self.key]
        self.assertEqual(
            (desc["type"], desc["name"], desc["subtitle"]),
            ("dnsrecord", "reports.example.com", "CNAME app.gslb.example.com"),
        )
        self.assertEqual(desc["dns_record"]["rr_type"], "CNAME")
        self.assertEqual(desc["dns_record"]["ip_keys"], sorted([self.ip1, self.ip2]))
        # Only the VIP that is on the canvas gets an edge
        self.assertEqual(
            data["edges"]["member_of"],
            [
                {
                    "id": f"resolves_to:{self.key}:{self.ip1}",
                    "source": self.key,
                    "target": self.ip1,
                },
            ],
        )

    def test_missing_both_ways(self):
        self.grant()
        self.assertEqual(
            set(self.get(self.canvas_with(self.alias), "missing")["objects"]),
            {self.ip1, self.ip2},
        )
        self.assertIn(
            self.key, set(self.get(self.canvas_with(self.vip1), "missing")["objects"])
        )

    def test_record_not_visible_without_permission(self):
        self.add_permissions("netbox_service_canvas.view_canvas", "ipam.view_ipaddress")
        data = self.get(self.canvas_with(self.alias, self.vip1), "graph")
        self.assertNotIn(self.key, data["objects"])
        self.assertEqual(data["edges"]["member_of"], [])

    def test_yaml_round_trip(self):
        self.grant()
        canvas = self.canvas_with(self.alias, self.vip1)
        text = self.client.get(
            reverse(f"{NAMESPACE}-api:canvas-export", kwargs={"pk": canvas.pk}),
            **self.header,
        ).content.decode()
        self.assertIn(
            {"dnsrecord": "reports.example.com", "x": 0, "y": 0},
            yaml.safe_load(text)["nodes"],
        )
        copy = Canvas.objects.create(name="Copy")
        url = reverse(f"{NAMESPACE}-api:canvas-import", kwargs={"pk": copy.pk})
        response = self.client.post(
            url, {"yaml": text, "dry_run": False}, format="json", **self.header
        )
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertTrue(
            copy.nodes.filter(
                object_id=self.alias.pk, object_type__model="dnsrecord"
            ).exists()
        )
        # Without netbox-vitalqip the kind is refused
        with without_vitalqip():
            other = Canvas.objects.create(name="Other")
            url = reverse(f"{NAMESPACE}-api:canvas-import", kwargs={"pk": other.pk})
            response = self.client.post(
                url, {"yaml": text, "dry_run": False}, format="json", **self.header
            )
            self.assertHttpStatus(response, status.HTTP_400_BAD_REQUEST)
            self.assertIn("not installed", str(response.data))

    def test_yaml_qualifier_when_name_has_several_records(self):
        from netbox_vitalqip.models import DnsRecord

        from ..canvas_yaml import ref, resolve

        DnsRecord.objects.create(
            zone="example.com",
            name="reports.example.com",
            rr_type="TXT",
            target="",
            data=["v=1"],
        )
        self.assertEqual(
            ref(graph.DNS_RECORD, self.alias),
            {"dnsrecord": "reports.example.com@CNAME"},
        )
        self.grant()
        self.assertEqual(
            resolve({"dnsrecord": "reports.example.com@CNAME"}, self.user, "n")[1],
            self.alias,
        )

    def test_image_draws_record(self):
        svg = canvas_svg(self.canvas_with(self.alias, self.vip1), None)
        self.assertIn("reports.example.com", svg)
        self.assertIn("DNS", svg)

    def test_editor_offers_type(self):
        self.grant()
        request = RequestFactory().get("/")
        request.user = self.user
        canvas = self.canvas_with()
        labels = [t["label"] for t in editor_config(request, canvas)["extra_types"]]
        self.assertEqual(labels, [graph.DNS_RECORD])
        with without_vitalqip():
            self.assertEqual(editor_config(request, canvas)["extra_types"], [])

    def test_without_vitalqip(self):
        self.grant()
        canvas = self.canvas_with(self.alias, self.vip1)
        with without_vitalqip():
            # New record nodes are refused
            node = CanvasNode(
                canvas=Canvas.objects.create(name="New"), object=self.alias, x=0, y=0
            )
            with self.assertRaises(DjangoValidationError):
                node.full_clean()
            self.assertEqual(graph.parse_keys([self.key]), {})
            # Existing record nodes do not break the canvas: they come without a descriptor ("not available")
            data = self.get(canvas, "graph")
            self.assertNotIn(self.key, data["objects"])
            self.assertIn(self.ip1, data["objects"])
            self.assertEqual(data["edges"]["member_of"], [])
            self.assertIn("10.1.0.1", canvas_svg(canvas, None))
