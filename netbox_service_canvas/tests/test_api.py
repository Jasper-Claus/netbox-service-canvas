import yaml
from django.contrib.contenttypes.models import ContentType
from django.core.exceptions import ValidationError as DjangoValidationError
from django.urls import reverse
from rest_framework import status

from circuits.models import Circuit, CircuitType, Provider
from core.models import ObjectChange
from extras.models import Tag
from dcim.models import Cable, FrontPort, Interface, PortMapping, RearPort, Site
from ipam.choices import PrefixStatusChoices
from ipam.models import VLAN, VRF, IPAddress, Prefix
from users.models import ObjectPermission
from utilities.testing import APITestCase, APIViewTestCases
from virtualization.models import Cluster, ClusterType, VirtualMachine, VMInterface
from wireless.models import WirelessLink

from ..models import (
    Application,
    Canvas,
    CanvasGroup,
    CanvasNode,
    CanvasNote,
    CanvasRevision,
    ConnectionHop,
    ServiceConnection,
)
from .utils import create_base_objects, create_connection, create_test_device
from ..thumbnail import canvas_svg

NAMESPACE = 'plugins-api:netbox_service_canvas'


class ServiceConnectionAPITest(APIViewTestCases.APIViewTestCase):
    model = ServiceConnection
    view_namespace = NAMESPACE
    brief_fields = ['description', 'direction', 'display', 'id', 'port', 'protocol', 'status', 'url']
    graphql_base_name = 'service_canvas_connection'
    bulk_update_data = {
        'status': 'planned',
    }

    @classmethod
    def setUpTestData(cls):
        o = create_base_objects()
        create_connection(o['speedtest'], o['grafana'], port=3000)
        create_connection(o['grafana'], o['prometheus'], port=9090)
        create_connection(o['device1'], o['vm1'])
        cls.create_data = [
            {
                'source_type': 'ipam.service', 'source_id': o['prometheus'].pk,
                'target_type': 'ipam.service', 'target_id': o['speedtest'].pk,
                'protocol': 'http', 'port': 80, 'data_description': 'Metrics',
            },
            {
                'source_type': 'dcim.device', 'source_id': o['device2'].pk,
                'target_type': 'virtualization.virtualmachine', 'target_id': o['vm1'].pk,
                'protocol': 'nfs', 'direction': 'bi', 'status': 'planned',
            },
            {
                'source_type': 'ipam.service', 'source_id': o['traefik'].pk,
                'target_type': 'ipam.service', 'target_id': o['grafana'].pk,
                'protocol': 'https', 'port': 3000, 'kind': 'proxy',
            },
        ]

    def test_reject_disallowed_type(self):
        self.add_permissions('netbox_service_canvas.add_serviceconnection')
        data = dict(self.create_data[0], source_type='dcim.site')
        response = self.client.post(self._get_list_url(), data, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_400_BAD_REQUEST)

    def test_reject_source_equals_target(self):
        self.add_permissions('netbox_service_canvas.add_serviceconnection')
        data = dict(self.create_data[0], target_id=self.create_data[0]['source_id'])
        response = self.client.post(self._get_list_url(), data, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_400_BAD_REQUEST)


class ConnectionHopAPITest(APIViewTestCases.APIViewTestCase):
    model = ConnectionHop
    view_namespace = NAMESPACE
    brief_fields = ['display', 'id', 'note', 'object_id', 'object_type', 'order', 'url']
    graphql_base_name = 'service_canvas_connection_hop'
    bulk_update_data = {
        'note': 'updated',
    }

    @classmethod
    def setUpTestData(cls):
        o = create_base_objects()
        vrfs = [VRF.objects.create(name=f'VRF {i}') for i in range(1, 7)]
        connection = create_connection(o['speedtest'], o['grafana'])
        other = create_connection(o['prometheus'], o['grafana'])
        for i, vrf in enumerate(vrfs[:3], start=1):
            ConnectionHop.objects.create(connection=connection, order=i, object=vrf)
        cls.create_data = [
            {'connection': other.pk, 'order': 1, 'object_type': 'ipam.service', 'object_id': o['traefik'].pk},
            {'connection': other.pk, 'order': 2, 'object_type': 'ipam.vrf', 'object_id': vrfs[3].pk},
            # no order given: appended
            {'connection': other.pk, 'object_type': 'ipam.vrf', 'object_id': vrfs[4].pk, 'note': 'append'},
        ]

    def setUp(self):
        super().setUp()
        # GraphQL resolves the (non-nullable) connection of a hop with the user's permissions
        self.add_permissions('netbox_service_canvas.view_serviceconnection')


class ApplicationAPITest(APIViewTestCases.APIViewTestCase):
    model = Application
    view_namespace = NAMESPACE
    brief_fields = ['description', 'display', 'icon', 'id', 'name', 'status', 'url', 'version']
    graphql_base_name = 'service_canvas_application'
    bulk_update_data = {
        'status': 'planned',
    }

    @classmethod
    def setUpTestData(cls):
        o = create_base_objects()
        Application.objects.create(name='Grafana').services.set([o['grafana']])
        Application.objects.create(name='Prometheus').services.set([o['prometheus']])
        Application.objects.create(name='Speedtest Tracker')
        cls.create_data = [
            {
                'name': 'Paperless', 'version': '2.14', 'web_url': 'https://paperless.example.com',
                'icon': 'mdi-database', 'criticality': 'high',
            },
            {'name': 'Traefik', 'status': 'active', 'services': [o['traefik'].pk]},
            {'name': 'Home Assistant', 'status': 'planned', 'services': [o['speedtest'].pk, o['traefik'].pk]},
        ]


class CanvasAPITest(APIViewTestCases.APIViewTestCase):
    model = Canvas
    view_namespace = NAMESPACE
    brief_fields = ['description', 'display', 'id', 'name', 'url']
    graphql_base_name = 'service_canvas_canvas'
    create_data = [
        {'name': 'Canvas 4'},
        {'name': 'Canvas 5', 'description': 'Storage'},
        {'name': 'Canvas 6', 'show_footer': True},
    ]
    bulk_update_data = {
        'description': 'New description',
    }

    @classmethod
    def setUpTestData(cls):
        Canvas.objects.bulk_create([Canvas(name=f'Canvas {i}') for i in range(1, 4)])


class CanvasLayoutAPITest(APITestCase):
    """
    PUT /api/plugins/service-canvas/canvases/<id>/layout/
    """

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.canvas = Canvas.objects.create(name='Homelab')
        cls.node = CanvasNode.objects.create(canvas=cls.canvas, object=cls.o['device1'], x=0, y=0)

    def url(self):
        return reverse(f'{NAMESPACE}-api:canvas-layout', kwargs={'pk': self.canvas.pk})

    def grant_all(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas',
            'netbox_service_canvas.add_canvasnode', 'netbox_service_canvas.change_canvasnode',
            'netbox_service_canvas.delete_canvasnode', 'netbox_service_canvas.view_canvasnode',
            'netbox_service_canvas.add_canvasgroup', 'netbox_service_canvas.change_canvasgroup',
            'netbox_service_canvas.delete_canvasgroup', 'netbox_service_canvas.view_canvasgroup',
        )

    def test_get_layout(self):
        self.add_permissions('netbox_service_canvas.view_canvas')
        response = self.client.get(self.url(), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(response.data['nodes'][0]['object_type'], 'dcim.device')

    def test_put_requires_change_permission(self):
        self.add_permissions('netbox_service_canvas.view_canvas')
        response = self.client.put(self.url(), {'nodes': []}, format='json', **self.header)
        # NetBox's API permission check maps PUT to "change" and refuses before the object is looked up
        self.assertHttpStatus(response, status.HTTP_403_FORBIDDEN)

    def test_put_requires_node_permission(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        payload = {'nodes': [{'id': self.node.pk, 'x': 100, 'y': 100}]}
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_403_FORBIDDEN)

    def test_put_creates_updates_and_groups(self):
        self.grant_all()
        payload = {
            'groups': [{'key': 'g1', 'name': 'Proxmox', 'color': 'ff0000', 'x': 0, 'y': 0, 'width': 500,
                        'height': 300}],
            'nodes': [
                {'id': self.node.pk, 'x': 103, 'y': 47, 'group_key': 'g1'},
                {'object_type': 'ipam.service', 'object_id': self.o['grafana'].pk, 'x': 200, 'y': 200},
            ],
        }
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.node.refresh_from_db()
        # Snapped to the 10px grid
        self.assertEqual((self.node.x, self.node.y), (100, 50))
        group = CanvasGroup.objects.get(canvas=self.canvas)
        self.assertEqual(self.node.group, group)
        self.assertEqual(response.data['created_groups'], {'g1': group.pk})
        self.assertEqual(self.canvas.nodes.count(), 2)

    def test_unchanged_nodes_are_not_written(self):
        """Autosave must not flood the changelog: unchanged rows produce no ObjectChange."""
        self.grant_all()
        payload = {'nodes': [{'id': self.node.pk, 'x': 0, 'y': 0}]}
        before = ObjectChange.objects.count()
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(response.data['updated'], 0)
        self.assertEqual(ObjectChange.objects.count(), before)

    def test_changed_node_is_change_logged_with_snapshot(self):
        self.grant_all()
        payload = {'nodes': [{'id': self.node.pk, 'x': 300, 'y': 0}]}
        self.client.put(self.url(), payload, format='json', **self.header)
        change = ObjectChange.objects.get(
            changed_object_type=ContentType.objects.get_for_model(CanvasNode), changed_object_id=self.node.pk,
        )
        self.assertEqual(change.prechange_data['x'], 0)
        self.assertEqual(change.postchange_data['x'], 300)

    def test_delete_nodes(self):
        self.grant_all()
        payload = {'deleted_nodes': [self.node.pk]}
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertFalse(CanvasNode.objects.filter(pk=self.node.pk).exists())

    def test_invalid_payload_is_atomic(self):
        self.grant_all()
        payload = {'nodes': [
            {'id': self.node.pk, 'x': 500, 'y': 500},
            {'object_type': 'dcim.device', 'object_id': 999999, 'x': 0, 'y': 0},
        ]}
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_400_BAD_REQUEST)
        self.node.refresh_from_db()
        self.assertEqual(self.node.x, 0)

    def test_node_of_other_canvas_rejected(self):
        self.grant_all()
        other = Canvas.objects.create(name='Other')
        foreign = CanvasNode.objects.create(canvas=other, object=self.o['device2'])
        payload = {'nodes': [{'id': foreign.pk, 'x': 10, 'y': 10}]}
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_400_BAD_REQUEST)

    def test_object_permission_constraint(self):
        """Constrained permissions (e.g. only one canvas) are enforced."""
        self.add_permissions('netbox_service_canvas.view_canvas')
        perm = ObjectPermission(name='only-other', actions=['change'], constraints={'name': 'Other'})
        perm.save()
        perm.users.add(self.user)
        perm.object_types.add(ContentType.objects.get_for_model(Canvas))
        response = self.client.put(self.url(), {'nodes': []}, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_404_NOT_FOUND)

    def grant_notes(self):
        self.add_permissions(
            'netbox_service_canvas.add_canvasnote', 'netbox_service_canvas.change_canvasnote',
            'netbox_service_canvas.delete_canvasnote', 'netbox_service_canvas.view_canvasnote',
        )

    def test_notes_create_update_delete(self):
        self.grant_all()
        self.grant_notes()
        payload = {'notes': [{'key': 'n1', 'text': 'Backup prüfen', 'x': 12, 'y': 18, 'width': 220, 'height': 140}]}
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        note = CanvasNote.objects.get(canvas=self.canvas)
        self.assertEqual(response.data['created_notes'], {'n1': note.pk})
        self.assertEqual((note.x, note.y, note.text), (10, 20, 'Backup prüfen'))
        self.assertEqual(response.data['notes'][0]['id'], note.pk)

        payload = {'notes': [{'id': note.pk, 'text': 'Erledigt', 'color': 'a5d6a7', 'x': 10, 'y': 20,
                              'width': 220, 'height': 140}]}
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        note.refresh_from_db()
        self.assertEqual((note.text, note.color), ('Erledigt', 'a5d6a7'))

        response = self.client.put(self.url(), {'deleted_notes': [note.pk]}, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertFalse(CanvasNote.objects.exists())

    def test_notes_require_permission(self):
        self.grant_all()
        payload = {'notes': [{'text': 'x', 'x': 0, 'y': 0, 'width': 100, 'height': 100}]}
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_403_FORBIDDEN)

    def test_group_membership_kept_when_omitted(self):
        self.grant_all()
        group = CanvasGroup.objects.create(canvas=self.canvas, name='G', x=0, y=0, width=300, height=200)
        CanvasNode.objects.filter(pk=self.node.pk).update(group=group)
        response = self.client.put(
            self.url(), {'nodes': [{'id': self.node.pk, 'x': 20, 'y': 20}]}, format='json', **self.header
        )
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.node.refresh_from_db()
        self.assertEqual(self.node.group, group)
        # An explicit null removes the node from its group
        response = self.client.put(
            self.url(), {'nodes': [{'id': self.node.pk, 'x': 20, 'y': 20, 'group': None}]}, format='json',
            **self.header,
        )
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.node.refresh_from_db()
        self.assertIsNone(self.node.group)


class CanvasEdgeStylesAPITest(APITestCase):
    """
    Line shapes and colors of connections, saved through the layout endpoint.
    """

    @classmethod
    def setUpTestData(cls):
        cls.canvas = Canvas.objects.create(name='Homelab')

    def url(self):
        return reverse(f'{NAMESPACE}-api:canvas-layout', kwargs={'pk': self.canvas.pk})

    def test_edge_styles_saved_and_normalized(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        payload = {'edge_styles': {
            '5': {'points': [{'x': 10.04, 'y': 20}], 'color': 'ff0000'},
            '6': {'points': [], 'color': ''},  # empty: dropped
        }}
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        expected = {'5': {'points': [{'x': 10.0, 'y': 20.0}], 'color': 'ff0000'}}
        self.canvas.refresh_from_db()
        self.assertEqual(self.canvas.edge_styles, expected)
        self.assertEqual(response.data['edge_styles'], expected)
        self.assertEqual(response.data['updated'], 1)

        # Unchanged styles are not written again
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertEqual(response.data['updated'], 0)
        # Omitting edge_styles leaves them untouched
        response = self.client.put(self.url(), {'nodes': []}, format='json', **self.header)
        self.canvas.refresh_from_db()
        self.assertEqual(self.canvas.edge_styles, expected)

    def test_edge_styles_reject_invalid_keys(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        for key in ('abc', 'flow:5', 'cable:', 'runs_on:a b', 'runs_on:' + 'x' * 201):
            payload = {'edge_styles': {key: {'points': []}}}
            response = self.client.put(self.url(), payload, format='json', **self.header)
            self.assertHttpStatus(response, status.HTTP_400_BAD_REQUEST)

    def test_edge_styles_routes_of_derived_edges(self):
        # The auto layout stores the routes of cables and "runs on"/"part of"/"member of" lines under their edge ids
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        route = {'points': [{'x': 100, 'y': 10}, {'x': 100, 'y': 50}], 'from': 'right', 'to': 'left'}
        payload = {'edge_styles': {
            'cable:1-2': route,
            'runs_on:ipam.service:3': route,
            'part_of:ipam.service:3:netbox_service_canvas.application:4': route,
            'member_of:dcim.device:1:ipam.prefix:2': route,
            '5': {**route, 'line': 'step'},
        }}
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.canvas.refresh_from_db()
        self.assertEqual(set(self.canvas.edge_styles), set(payload['edge_styles']))
        self.assertEqual(self.canvas.edge_styles['runs_on:ipam.service:3'], route)

    def test_edge_styles_line_shape(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        payload = {'edge_styles': {
            '5': {'points': [], 'line': 'step'},  # a line shape alone keeps the entry
            '6': {'points': [{'x': 1, 'y': 2}], 'line': ''},  # empty shape: not stored
        }}
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        expected = {'5': {'points': [], 'line': 'step'}, '6': {'points': [{'x': 1.0, 'y': 2.0}]}}
        self.canvas.refresh_from_db()
        self.assertEqual(self.canvas.edge_styles, expected)

        response = self.client.put(
            self.url(), {'edge_styles': {'5': {'points': [], 'line': 'zigzag'}}}, format='json', **self.header
        )
        self.assertHttpStatus(response, status.HTTP_400_BAD_REQUEST)

    def test_edge_styles_sides_and_step(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        payload = {'edge_styles': {'5': {'points': [], 'from': 'bottom', 'to': '', 'step': 2}}}
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.canvas.refresh_from_db()
        self.assertEqual(self.canvas.edge_styles, {'5': {'points': [], 'from': 'bottom', 'step': 2}})
        for bad in ({'from': 'middle'}, {'step': -1}):
            response = self.client.put(
                self.url(), {'edge_styles': {'5': {'points': [], **bad}}}, format='json', **self.header
            )
            self.assertHttpStatus(response, status.HTTP_400_BAD_REQUEST)

    def test_edge_styles_animate(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        payload = {'edge_styles': {
            '5': {'points': [], 'animate': True},  # animation alone keeps the entry
            '6': {'points': [], 'animate': False},  # off: not stored
        }}
        response = self.client.put(self.url(), payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.canvas.refresh_from_db()
        self.assertEqual(self.canvas.edge_styles, {'5': {'points': [], 'animate': True}})


class CanvasGraphAPITest(APITestCase):
    """
    GET /api/plugins/service-canvas/canvases/<id>/graph/ and .../missing/
    """

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.canvas = Canvas.objects.create(name='Homelab')
        for key in ('device1', 'speedtest', 'grafana'):
            CanvasNode.objects.create(canvas=cls.canvas, object=cls.o[key], x=0, y=0)
        cls.flow = create_connection(cls.o['speedtest'], cls.o['grafana'], port=3000)
        # Not shown by default: prometheus is not on the canvas
        create_connection(cls.o['grafana'], cls.o['prometheus'], port=9090)

    def graph_url(self, action='graph'):
        return reverse(f'{NAMESPACE}-api:canvas-{action}', kwargs={'pk': self.canvas.pk})

    def grant_view(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection',
            'dcim.view_device', 'ipam.view_service', 'virtualization.view_virtualmachine',
        )

    def test_graph(self):
        self.grant_view()
        response = self.client.get(self.graph_url(), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        speedtest = f"ipam.service:{self.o['speedtest'].pk}"
        device1 = f"dcim.device:{self.o['device1'].pk}"
        self.assertEqual(set(response.data['objects']), {
            device1, speedtest, f"ipam.service:{self.o['grafana'].pk}",
        })
        desc = response.data['objects'][speedtest]
        self.assertEqual(desc['type'], 'service')
        self.assertEqual(desc['service']['parent_key'], device1)
        self.assertEqual(desc['service']['ports'], [80])
        # Services take the status of their parent
        self.assertEqual(desc['status']['value'], self.o['device1'].status)
        self.assertEqual(response.data['edges']['runs_on'], [
            {'id': f'runs_on:{speedtest}', 'source': speedtest, 'target': device1},
        ])
        flows = response.data['edges']['flows']
        self.assertEqual([f['id'] for f in flows], [self.flow.pk])
        self.assertEqual(flows[0]['port'], 3000)
        self.assertEqual(flows[0]['hop_count'], 0)
        self.assertEqual(flows[0]['kind'], 'uses')
        self.assertEqual(flows[0]['hop_keys'], [])

    def test_graph_include_unsaved(self):
        self.grant_view()
        prometheus = f"ipam.service:{self.o['prometheus'].pk}"
        response = self.client.get(self.graph_url() + f'?include={prometheus},bogus:1', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertIn(prometheus, response.data['objects'])
        self.assertEqual(len(response.data['edges']['flows']), 2)

    def test_graph_respects_object_permissions(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection', 'ipam.view_service',
        )
        response = self.client.get(self.graph_url(), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        # Devices are not viewable -> no descriptor and no runs_on edge
        self.assertNotIn(f"dcim.device:{self.o['device1'].pk}", response.data['objects'])
        self.assertEqual(response.data['edges']['runs_on'], [])

    def test_graph_requires_canvas_permission(self):
        response = self.client.get(self.graph_url(), **self.header)
        self.assertHttpStatus(response, status.HTTP_403_FORBIDDEN)

    def test_missing(self):
        self.grant_view()
        response = self.client.get(self.graph_url('missing'), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(set(response.data['objects']), {
            f"ipam.service:{self.o['traefik'].pk}",      # runs on device1
            f"dcim.device:{self.o['device2'].pk}",       # parent of grafana
            f"ipam.service:{self.o['prometheus'].pk}",   # connected to grafana
        })


class CanvasScaffoldAPITest(APITestCase):
    """
    GET /api/plugins/service-canvas/canvases/<id>/scaffold/ (canvas assistant)
    """

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.canvas = Canvas.objects.create(name='Assistant')
        cls.app = Application.objects.create(name='Grafana')
        cls.app.services.set([cls.o['grafana']])
        cls.tag = Tag.objects.create(name='Lab', slug='lab')
        cls.o['device2'].tags.add(cls.tag)

    def url(self, **params):
        base = reverse(f'{NAMESPACE}-api:canvas-scaffold', kwargs={'pk': self.canvas.pk})
        return base + ('?' + '&'.join(f'{k}={v}' for k, v in params.items()) if params else '')

    def grant_view(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_application',
            'dcim.view_device', 'ipam.view_service', 'virtualization.view_virtualmachine',
        )

    def test_site(self):
        self.grant_view()
        site = self.o['device1'].site
        response = self.client.get(self.url(site_id=site.pk), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        o = self.o
        self.assertEqual(set(response.data['objects']), {
            f"dcim.device:{o['device1'].pk}", f"dcim.device:{o['device2'].pk}",
            f"ipam.service:{o['speedtest'].pk}", f"ipam.service:{o['traefik'].pk}", f"ipam.service:{o['grafana'].pk}",
            f"netbox_service_canvas.application:{self.app.pk}",
        })
        self.assertEqual(response.data['bands'][f"dcim.device:{o['device1'].pk}"], site.name)
        self.assertFalse(response.data['truncated'])

    def test_without_services_and_applications(self):
        self.grant_view()
        response = self.client.get(
            self.url(site_id=self.o['device1'].site.pk, services=0, applications=0), **self.header,
        )
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual({k.split(':')[0] for k in response.data['objects']}, {'dcim.device'})

    def test_cluster(self):
        self.grant_view()
        vm = self.o['vm1']
        response = self.client.get(self.url(cluster_id=vm.cluster.pk), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(set(response.data['objects']), {
            f'virtualization.virtualmachine:{vm.pk}', f"ipam.service:{self.o['prometheus'].pk}",
        })

    def test_tag(self):
        self.grant_view()
        response = self.client.get(self.url(tag_id=self.tag.pk, services=0), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(set(response.data['objects']), {f"dcim.device:{self.o['device2'].pk}"})

    def test_needs_a_scope(self):
        self.grant_view()
        self.assertHttpStatus(self.client.get(self.url(), **self.header), status.HTTP_400_BAD_REQUEST)
        self.assertHttpStatus(self.client.get(self.url(site_id='x'), **self.header), status.HTTP_400_BAD_REQUEST)

    def test_only_visible_objects(self):
        self.add_permissions('netbox_service_canvas.view_canvas')
        response = self.client.get(self.url(site_id=self.o['device1'].site.pk), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(response.data['objects'], {})


class CanvasCablesAPITest(APITestCase):
    """
    Physical layer: cables between devices on the canvas, taken from NetBox's cable paths.
    """

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.switch = create_test_device('Switch')
        cls.canvas = Canvas.objects.create(name='Cables')
        for obj in (cls.o['device1'], cls.switch):
            CanvasNode.objects.create(canvas=cls.canvas, object=obj, x=0, y=0)

        def iface(device, name):
            return Interface.objects.create(device=device, name=name, type='1000base-t')

        # device1 has two links to the switch (merged into one edge), device2 one (not on the canvas)
        for local, remote in (('eth0', 'port1'), ('eth1', 'port2')):
            Cable(a_terminations=[iface(cls.o['device1'], local)], b_terminations=[iface(cls.switch, remote)]).save()
        Cable(a_terminations=[iface(cls.o['device2'], 'eth0')], b_terminations=[iface(cls.switch, 'port3')]).save()

    def url(self, action='graph'):
        return reverse(f'{NAMESPACE}-api:canvas-{action}', kwargs={'pk': self.canvas.pk})

    def grant_view(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection',
            'dcim.view_device', 'dcim.view_interface', 'ipam.view_service',
            'virtualization.view_virtualmachine',
        )

    def test_graph_cables(self):
        self.grant_view()
        response = self.client.get(self.url(), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        device1 = f"dcim.device:{self.o['device1'].pk}"
        switch = f'dcim.device:{self.switch.pk}'
        cables = response.data['edges']['cables']
        self.assertEqual(len(cables), 1)
        self.assertEqual({cables[0]['source'], cables[0]['target']}, {device1, switch})
        names = {tuple(sorted(pair)) for pair in cables[0]['interfaces']}
        self.assertEqual(names, {('eth0', 'port1'), ('eth1', 'port2')})
        self.assertEqual(len(cables[0]['cable_ids']), 2)
        self.assertFalse(cables[0]['patched'])

    def test_graph_cable_ports_and_colour(self):
        # Every port pair carries the port ids and the cable at each end (for editing in the editor), plus the colour
        Cable.objects.filter(pk__in=Cable.objects.values('pk')).update(color='ff0000')
        self.grant_view()
        response = self.client.get(self.url(), **self.header)
        link = response.data['edges']['cables'][0]
        self.assertEqual(link['color'], 'ff0000')
        self.assertEqual(len(link['ports']), 2)
        for pair, names in zip(link['ports'], link['interfaces']):
            self.assertEqual([pair['a']['name'], pair['b']['name']], names)
            for end in ('a', 'b'):
                iface = Interface.objects.get(pk=pair[end]['id'])
                self.assertEqual(pair[end]['type'], 'dcim.interface')
                self.assertEqual(pair[end]['cable'], iface.cable_id)
                self.assertEqual(pair[end]['device'], f'dcim.device:{iface.device_id}')
            self.assertEqual(pair['a']['device'], link['source'])

    def test_editor_payloads_swap_port_and_create_cable(self):
        # The editor changes cables through the NetBox API with exactly these payloads (frontend/src/cables.ts)
        self.grant_view()
        self.add_permissions('dcim.view_cable', 'dcim.change_cable', 'dcim.add_cable')
        spare = Interface.objects.create(device=self.switch, name='port9', type='1000base-t')
        old = Interface.objects.get(device=self.switch, name='port1')
        cable = old.cable
        side = 'a_terminations' if cable.a_terminations[0] == old else 'b_terminations'
        url = reverse('dcim-api:cable-detail', kwargs={'pk': cable.pk})
        payload = {side: [{'object_type': 'dcim.interface', 'object_id': spare.pk}]}
        response = self.client.patch(url, payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        link = self.client.get(self.url(), **self.header).data['edges']['cables'][0]
        names = {tuple(sorted(pair)) for pair in link['interfaces']}
        self.assertIn(('eth0', 'port9'), names)

        eth2 = Interface.objects.create(device=self.o['device1'], name='eth2', type='1000base-t')
        port10 = Interface.objects.create(device=self.switch, name='port10', type='1000base-t')
        response = self.client.post(reverse('dcim-api:cable-list'), {
            'a_terminations': [{'object_type': 'dcim.interface', 'object_id': eth2.pk}],
            'b_terminations': [{'object_type': 'dcim.interface', 'object_id': port10.pk}],
            'status': 'connected', 'type': 'cat6', 'color': 'ff0000', 'length': 2.5, 'length_unit': 'm',
        }, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_201_CREATED)
        response = self.client.patch(reverse('dcim-api:cable-detail', kwargs={'pk': response.data['id']}), {
            'label': 'K1', 'type': '', 'status': 'planned', 'color': '', 'length': None, 'length_unit': '',
        }, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)

    def test_graph_cable_colour_empty_when_mixed(self):
        cable = Cable.objects.first()
        cable.color = '00ff00'
        cable.save()
        self.grant_view()
        response = self.client.get(self.url(), **self.header)
        self.assertEqual(response.data['edges']['cables'][0]['color'], '')

    def test_cables_hidden_without_interface_permission(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection', 'dcim.view_device',
        )
        response = self.client.get(self.url(), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(response.data['edges']['cables'], [])

    def test_missing_adds_cabled_devices(self):
        self.grant_view()
        response = self.client.get(self.url('missing'), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertIn(f"dcim.device:{self.o['device2'].pk}", response.data['objects'])


class CanvasWirelessAPITest(APITestCase):
    """
    Physical layer: NetBox wireless links between devices on the canvas.
    """

    @classmethod
    def setUpTestData(cls):
        cls.router = create_test_device('Router')
        cls.repeater = create_test_device('Repeater')
        cls.bridge = create_test_device('Hue Bridge')
        cls.radio, cls.uplink, cls.client_radio = (
            Interface.objects.create(device=d, name='wlan1', type='ieee802.11ax')
            for d in (cls.router, cls.repeater, cls.bridge)
        )
        cls.canvas = Canvas.objects.create(name='WLAN')
        for obj in (cls.router, cls.repeater):
            CanvasNode.objects.create(canvas=cls.canvas, object=obj, x=0, y=0)

    def url(self, action='graph'):
        return reverse(f'{NAMESPACE}-api:canvas-{action}', kwargs={'pk': self.canvas.pk})

    def grant_view(self, *extra):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection',
            'dcim.view_device', 'dcim.view_interface', *extra,
        )

    def links(self):
        response = self.client.get(self.url(), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        return response.data['edges']['cables']

    def test_editor_creates_and_changes_a_link(self):
        # Exactly the payloads of the editor (frontend/src/cables.ts, WirelessPanel.tsx)
        self.grant_view('wireless.view_wirelesslink', 'wireless.add_wirelesslink', 'wireless.change_wirelesslink')
        response = self.client.post(reverse('wireless-api:wirelesslink-list'), {
            'interface_a': self.uplink.pk, 'interface_b': self.radio.pk, 'ssid': 'Home', 'status': 'connected',
        }, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_201_CREATED)
        pk = response.data['id']
        link, = self.links()
        # The end with the lower device pk is the source, whatever side it has in NetBox
        self.assertEqual(link['id'], f'wireless:{self.router.pk}-{self.repeater.pk}')
        self.assertEqual(link['source'], f'dcim.device:{self.router.pk}')
        self.assertEqual(link['ports'][0]['a']['id'], self.radio.pk)
        self.assertEqual((link['wireless'], link['wireless_ids'], link['cable_ids']), (True, [pk], []))
        self.assertEqual((link['ssids'], link['active']), (['Home'], True))

        response = self.client.patch(
            reverse('wireless-api:wirelesslink-detail', kwargs={'pk': pk}),
            {'ssid': '', 'status': 'planned'}, format='json', **self.header,
        )
        self.assertHttpStatus(response, status.HTTP_200_OK)
        link, = self.links()
        self.assertEqual((link['ssids'], link['active']), ([], False))

    def test_radio_with_several_links_and_a_cable_beside(self):
        for other in (self.uplink, self.client_radio):
            WirelessLink.objects.create(interface_a=self.radio, interface_b=other)
        eth = [Interface.objects.create(device=d, name='eth0', type='1000base-t') for d in (self.router, self.repeater)]
        Cable(a_terminations=[eth[0]], b_terminations=[eth[1]]).save()
        self.grant_view('wireless.view_wirelesslink')
        pair = f'{self.router.pk}-{self.repeater.pk}'
        self.assertEqual([link['id'] for link in self.links()], [f'cable:{pair}', f'wireless:{pair}'])
        # "Add missing" offers the device at the other end of the second link
        response = self.client.get(self.url('missing'), **self.header)
        self.assertIn(f'dcim.device:{self.bridge.pk}', response.data['objects'])
        self.assertIn('stroke="#0ea5e9"', canvas_svg(self.canvas, self.user))

    def test_hidden_without_permission(self):
        WirelessLink.objects.create(interface_a=self.radio, interface_b=self.uplink)
        self.grant_view()
        self.assertEqual(self.links(), [])


class CanvasPatchPanelAPITest(APITestCase):
    """
    A link through a patch panel: one link between the end devices, or two links when the patch panel is on the canvas.
    """

    @classmethod
    def setUpTestData(cls):
        cls.server = create_test_device('Server')
        cls.switch = create_test_device('Switch')
        cls.panel = create_test_device('Patch panel')
        eth0 = Interface.objects.create(device=cls.server, name='eth0', type='1000base-t')
        port5 = Interface.objects.create(device=cls.switch, name='port5', type='1000base-t')
        rear = RearPort.objects.create(device=cls.panel, name='rear1', type='8p8c')
        front = FrontPort.objects.create(device=cls.panel, name='front1', type='8p8c')
        PortMapping.objects.create(
            device=cls.panel, front_port=front, front_port_position=1, rear_port=rear, rear_port_position=1,
        )
        cls.cable_server = Cable(a_terminations=[eth0], b_terminations=[front], color='0000ff')
        cls.cable_server.save()
        cls.cable_switch = Cable(a_terminations=[rear], b_terminations=[port5], color='0000ff')
        cls.cable_switch.save()
        cls.canvas = Canvas.objects.create(name='Patch')
        for obj in (cls.server, cls.switch):
            CanvasNode.objects.create(canvas=cls.canvas, object=obj, x=0, y=0)

    def url(self):
        return reverse(f'{NAMESPACE}-api:canvas-graph', kwargs={'pk': self.canvas.pk})

    def cables(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection',
            'dcim.view_device', 'dcim.view_interface', 'dcim.view_frontport', 'dcim.view_rearport',
        )
        response = self.client.get(self.url(), **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        return response.data['edges']['cables']

    def key(self, device):
        return f'dcim.device:{device.pk}'

    def test_patch_panel_not_on_canvas_gives_one_patched_link(self):
        cables = self.cables()
        self.assertEqual(len(cables), 1)
        self.assertEqual({cables[0]['source'], cables[0]['target']}, {self.key(self.server), self.key(self.switch)})
        self.assertEqual(sorted(cables[0]['interfaces'][0]), ['eth0', 'port5'])
        self.assertTrue(cables[0]['patched'])
        self.assertEqual(sorted(cables[0]['cable_ids']), sorted([self.cable_server.pk, self.cable_switch.pk]))
        self.assertEqual(cables[0]['color'], '0000ff')
        # each end names the cable plugged into that port
        ends = {p['name']: p['cable'] for pair in cables[0]['ports'] for p in (pair['a'], pair['b'])}
        self.assertEqual(ends, {'eth0': self.cable_server.pk, 'port5': self.cable_switch.pk})

    def test_patch_panel_on_canvas_splits_the_link(self):
        CanvasNode.objects.create(canvas=self.canvas, object=self.panel, x=0, y=0)
        cables = self.cables()
        pairs = {frozenset((c['source'], c['target'])): c for c in cables}
        self.assertEqual(set(pairs), {
            frozenset((self.key(self.server), self.key(self.panel))),
            frozenset((self.key(self.panel), self.key(self.switch))),
        })
        to_server = pairs[frozenset((self.key(self.server), self.key(self.panel)))]
        self.assertEqual(sorted(to_server['interfaces'][0]), ['eth0', 'front1'])
        self.assertEqual(to_server['cable_ids'], [self.cable_server.pk])
        self.assertFalse(to_server['patched'])
        to_switch = pairs[frozenset((self.key(self.panel), self.key(self.switch)))]
        self.assertEqual(sorted(to_switch['interfaces'][0]), ['port5', 'rear1'])
        self.assertEqual(to_switch['cable_ids'], [self.cable_switch.pk])
        types = {p['name']: p['type'] for c in cables for pair in c['ports'] for p in (pair['a'], pair['b'])}
        self.assertEqual(types['front1'], 'dcim.frontport')
        self.assertEqual(types['rear1'], 'dcim.rearport')


class ReorderHopsAPITest(APITestCase):
    """
    POST /api/plugins/service-canvas/connections/<id>/reorder-hops/
    """

    @classmethod
    def setUpTestData(cls):
        o = create_base_objects()
        cls.connection = create_connection(o['speedtest'], o['grafana'])
        vrfs = [VRF.objects.create(name=f'VRF {i}') for i in range(3)]
        cls.hops = [
            ConnectionHop.objects.create(connection=cls.connection, order=i + 1, object=vrf)
            for i, vrf in enumerate(vrfs)
        ]

    def url(self):
        return reverse(f'{NAMESPACE}-api:serviceconnection-reorder-hops', kwargs={'pk': self.connection.pk})

    def test_reorder(self):
        self.add_permissions(
            'netbox_service_canvas.view_serviceconnection', 'netbox_service_canvas.change_connectionhop',
        )
        new_order = [self.hops[2].pk, self.hops[0].pk, self.hops[1].pk]
        response = self.client.post(self.url(), {'hops': new_order}, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual([h['id'] for h in response.data], new_order)
        stored = ConnectionHop.objects.filter(connection=self.connection).order_by('order')
        self.assertEqual(list(stored.values_list('pk', flat=True)), new_order)
        # Every moved hop is change-logged
        self.assertEqual(ObjectChange.objects.filter(
            changed_object_type=ContentType.objects.get_for_model(ConnectionHop)).count(), 3)

    def test_reorder_requires_all_hops(self):
        self.add_permissions(
            'netbox_service_canvas.view_serviceconnection', 'netbox_service_canvas.change_connectionhop',
        )
        response = self.client.post(self.url(), {'hops': [self.hops[0].pk]}, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_400_BAD_REQUEST)

    def test_reorder_requires_change_permission(self):
        self.add_permissions('netbox_service_canvas.view_serviceconnection')
        response = self.client.post(
            self.url(), {'hops': [h.pk for h in reversed(self.hops)]}, format='json', **self.header
        )
        self.assertHttpStatus(response, status.HTTP_403_FORBIDDEN)


class ApplicationGraphAPITest(APITestCase):
    """
    Applications on the canvas: descriptor, "part of" edges and "add missing".
    """

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.app = Application.objects.create(name='Grafana', version='11.2', status='active')
        cls.app.services.set([cls.o['grafana']])
        cls.canvas = Canvas.objects.create(name='Apps')
        for obj in (cls.app, cls.o['grafana']):
            CanvasNode.objects.create(canvas=cls.canvas, object=obj, x=0, y=0)
        cls.flow = create_connection(cls.o['speedtest'], cls.app)

    def grant_view(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection',
            'netbox_service_canvas.view_application', 'dcim.view_device', 'ipam.view_service',
            'virtualization.view_virtualmachine',
        )

    def test_graph_part_of(self):
        self.grant_view()
        url = reverse(f'{NAMESPACE}-api:canvas-graph', kwargs={'pk': self.canvas.pk})
        response = self.client.get(url, **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        app_key = f'netbox_service_canvas.application:{self.app.pk}'
        grafana = f"ipam.service:{self.o['grafana'].pk}"
        desc = response.data['objects'][app_key]
        self.assertEqual(desc['type'], 'application')
        self.assertEqual(desc['application']['service_keys'], [grafana])
        self.assertEqual(desc['status']['value'], 'active')
        self.assertEqual(response.data['edges']['part_of'], [
            {'id': f'part_of:{grafana}:{app_key}', 'source': grafana, 'target': app_key},
        ])

    def test_missing_includes_application_relations(self):
        self.grant_view()
        url = reverse(f'{NAMESPACE}-api:canvas-missing', kwargs={'pk': self.canvas.pk})
        response = self.client.get(url, **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(set(response.data['objects']), {
            f"dcim.device:{self.o['device2'].pk}",     # parent of grafana
            f"ipam.service:{self.o['speedtest'].pk}",  # connected to the application
        })


class VirtualMachineHostGraphAPITest(APITestCase):
    """
    A VM pinned to a device (VirtualMachine.device) "runs on" that device: edge, descriptor and "add missing".
    """

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        # Pin vm1 to device2 (bypasses the cluster check of VirtualMachine.clean(), irrelevant here)
        VirtualMachine.objects.filter(pk=cls.o['vm1'].pk).update(device=cls.o['device2'])
        cls.vm = f"virtualization.virtualmachine:{cls.o['vm1'].pk}"
        cls.device = f"dcim.device:{cls.o['device2'].pk}"

    def grant_view(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection',
            'dcim.view_device', 'ipam.view_service', 'virtualization.view_virtualmachine',
        )

    def canvas_with(self, *objects):
        canvas = Canvas.objects.create(name=f'Canvas {Canvas.objects.count() + 1}')
        for obj in objects:
            CanvasNode.objects.create(canvas=canvas, object=obj, x=0, y=0)
        return canvas

    def get(self, canvas, action):
        url = reverse(f'{NAMESPACE}-api:canvas-{action}', kwargs={'pk': canvas.pk})
        response = self.client.get(url, **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        return response.data

    def test_graph_runs_on_device(self):
        self.grant_view()
        data = self.get(self.canvas_with(self.o['device2'], self.o['vm1']), 'graph')
        self.assertEqual(data['objects'][self.vm]['host_key'], self.device)
        self.assertEqual(data['edges']['runs_on'], [
            {'id': f'runs_on:{self.vm}', 'source': self.vm, 'target': self.device},
        ])

    def test_missing_adds_vms_of_device(self):
        self.grant_view()
        data = self.get(self.canvas_with(self.o['device2']), 'missing')
        self.assertEqual(set(data['objects']), {self.vm, f"ipam.service:{self.o['grafana'].pk}"})

    def test_missing_adds_device_of_vm(self):
        self.grant_view()
        data = self.get(self.canvas_with(self.o['vm1']), 'missing')
        self.assertEqual(set(data['objects']), {self.device, f"ipam.service:{self.o['prometheus'].pk}"})


class ClusterGraphAPITest(APITestCase):
    """
    Clusters on a canvas (#20): "in cluster" lines from Device.cluster and VirtualMachine.cluster, and the cluster
    memberships the impact analysis uses (hosts as a redundancy group for VMs not pinned to a host).
    """

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cluster_type = ClusterType.objects.create(name='vSphere', slug='vsphere')
        cls.cluster = Cluster.objects.create(name='VMware A', type=cluster_type)
        # Bypasses the clean() checks (site of the cluster), irrelevant here
        Device = type(cls.o['device1'])
        Device.objects.filter(pk__in=[cls.o['device1'].pk, cls.o['device2'].pk]).update(cluster=cls.cluster)
        VirtualMachine.objects.filter(pk=cls.o['vm1'].pk).update(cluster=cls.cluster, device=None)
        cls.vm = f"virtualization.virtualmachine:{cls.o['vm1'].pk}"
        cls.h1 = f"dcim.device:{cls.o['device1'].pk}"
        cls.h2 = f"dcim.device:{cls.o['device2'].pk}"
        cls.cl = f"virtualization.cluster:{cls.cluster.pk}"

    def grant_view(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection',
            'dcim.view_device', 'ipam.view_service', 'virtualization.view_virtualmachine',
            'virtualization.view_cluster',
        )

    def graph(self, *objects):
        canvas = Canvas.objects.create(name=f'Canvas {Canvas.objects.count() + 1}')
        for obj in objects:
            CanvasNode.objects.create(canvas=canvas, object=obj, x=0, y=0)
        url = reverse(f'{NAMESPACE}-api:canvas-graph', kwargs={'pk': canvas.pk})
        response = self.client.get(url, **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        return response.data

    def test_cluster_node_and_lines(self):
        self.grant_view()
        data = self.graph(self.cluster, self.o['device1'], self.o['device2'], self.o['vm1'])
        desc = data['objects'][self.cl]
        self.assertEqual(desc['type'], 'cluster')
        self.assertEqual(desc['cluster']['host_count'], 2)
        self.assertEqual(data['objects'][self.vm]['cluster_key'], self.cl)
        self.assertEqual(data['objects'][self.h1]['cluster_key'], self.cl)
        self.assertEqual(
            sorted(e['id'] for e in data['edges']['in_cluster']),
            sorted(f'in_cluster:{k}' for k in (self.h1, self.h2, self.vm)),
        )
        self.assertEqual(data['edges']['clusters'], [{
            'key': self.cl, 'present': True, 'hosts': sorted([self.h1, self.h2]), 'vms': [self.vm],
            'floating': [self.vm],
        }])

    def test_memberships_without_cluster_node(self):
        """The impact analysis needs the hosts of a VM's cluster even when the cluster itself is not drawn."""
        self.grant_view()
        data = self.graph(self.o['device1'], self.o['device2'], self.o['vm1'])
        self.assertEqual(data['edges']['in_cluster'], [])
        self.assertEqual(data['edges']['clusters'][0]['present'], False)
        self.assertEqual(data['edges']['clusters'][0]['floating'], [self.vm])

    def test_pinned_vm_is_drawn_on_its_host(self):
        self.grant_view()
        VirtualMachine.objects.filter(pk=self.o['vm1'].pk).update(device=self.o['device1'])
        data = self.graph(self.cluster, self.o['device1'], self.o['vm1'])
        ids = {e['id'] for e in data['edges']['in_cluster']}
        self.assertNotIn(f'in_cluster:{self.vm}', ids)
        self.assertEqual(data['edges']['clusters'][0]['floating'], [])
        self.assertEqual(data['edges']['clusters'][0]['vms'], [self.vm])

    def test_hosts_from_pinned_vms(self):
        """Without Device.cluster, a host that a VM of the cluster is pinned to counts as a host of the cluster."""
        self.grant_view()
        type(self.o['device1']).objects.update(cluster=None)
        vm2 = VirtualMachine.objects.create(name='VM pinned', cluster=self.cluster, device=self.o['device2'])
        data = self.graph(self.o['device2'], self.o['vm1'], vm2)
        cluster = data['edges']['clusters'][0]
        self.assertEqual(cluster['hosts'], [self.h2])
        self.assertEqual(cluster['floating'], [self.vm])

    def test_collapsed_group_in_layout(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas',
            'netbox_service_canvas.view_canvasgroup', 'netbox_service_canvas.change_canvasgroup',
            'netbox_service_canvas.add_canvasgroup',
        )
        canvas = Canvas.objects.create(name='Collapse')
        group = CanvasGroup.objects.create(canvas=canvas, name='VMware A', x=0, y=0, width=400, height=300)
        url = reverse(f'{NAMESPACE}-api:canvas-layout', kwargs={'pk': canvas.pk})
        payload = {'groups': [{'id': group.pk, 'name': 'VMware A', 'x': 0, 'y': 0, 'width': 400, 'height': 300,
                               'collapsed': True}]}
        response = self.client.put(url, payload, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        group.refresh_from_db()
        self.assertTrue(group.collapsed)
        response = self.client.get(url, **self.header)
        self.assertTrue(response.data['groups'][0]['collapsed'])
        # Not sending the flag leaves it unchanged
        payload['groups'][0].pop('collapsed')
        payload['groups'][0]['x'] = 100
        self.client.put(url, payload, format='json', **self.header)
        group.refresh_from_db()
        self.assertTrue(group.collapsed)


class NetworkGraphAPITest(APITestCase):
    """
    Prefix and VLAN nodes: descriptors, derived "member of" edges and "add missing".
    """

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.vlan = VLAN.objects.create(vid=370, name='UC-Servers')
        cls.p16 = Prefix.objects.create(prefix='10.150.0.0/16', status=PrefixStatusChoices.STATUS_CONTAINER)
        cls.p24 = Prefix.objects.create(prefix='10.150.20.0/24', vlan=cls.vlan, description='UC')
        cls.other = Prefix.objects.create(prefix='10.80.20.0/24')
        cls.iface = Interface.objects.create(
            device=cls.o['device1'], name='eth0', type='1000base-t', mode='access', untagged_vlan=cls.vlan,
        )
        cls.vmiface = VMInterface.objects.create(virtual_machine=cls.o['vm1'], name='eth0', mode='tagged')
        cls.vmiface.tagged_vlans.add(cls.vlan)
        IPAddress.objects.create(address='10.150.20.10/24', assigned_object=cls.iface)
        IPAddress.objects.create(address='10.150.20.11/24', assigned_object=cls.vmiface)
        cls.device = f"dcim.device:{cls.o['device1'].pk}"
        cls.vm = f"virtualization.virtualmachine:{cls.o['vm1'].pk}"
        cls.k16 = f'ipam.prefix:{cls.p16.pk}'
        cls.k24 = f'ipam.prefix:{cls.p24.pk}'
        cls.kvlan = f'ipam.vlan:{cls.vlan.pk}'

    def grant_view(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection',
            'dcim.view_device', 'ipam.view_service', 'virtualization.view_virtualmachine',
            'ipam.view_prefix', 'ipam.view_vlan', 'ipam.view_ipaddress',
        )

    def canvas_with(self, *objects):
        canvas = Canvas.objects.create(name=f'Canvas {Canvas.objects.count() + 1}')
        for obj in objects:
            node = CanvasNode(canvas=canvas, object=obj, x=0, y=0)
            node.full_clean()
            node.save()
        return canvas

    def get(self, canvas, action):
        url = reverse(f'{NAMESPACE}-api:canvas-{action}', kwargs={'pk': canvas.pk})
        response = self.client.get(url, **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        return response.data

    def member_of(self, data):
        return {(e['source'], e['target']) for e in data['edges']['member_of']}

    def test_descriptors(self):
        self.grant_view()
        data = self.get(self.canvas_with(self.p24, self.vlan), 'graph')
        prefix = data['objects'][self.k24]
        self.assertEqual(prefix['type'], 'prefix')
        self.assertEqual(prefix['name'], '10.150.20.0/24')
        self.assertEqual(prefix['network']['vlan_key'], self.kvlan)
        vlan = data['objects'][self.kvlan]
        self.assertEqual(vlan['type'], 'vlan')
        self.assertEqual(vlan['network']['vid'], 370)
        self.assertIn('VLAN 370', vlan['subtitle'])

    def test_member_of_most_specific_prefix(self):
        self.grant_view()
        data = self.get(self.canvas_with(self.o['device1'], self.o['vm1'], self.p16, self.p24), 'graph')
        self.assertEqual(self.member_of(data), {(self.device, self.k24), (self.vm, self.k24)})

    def test_member_of_container_prefix(self):
        self.grant_view()
        data = self.get(self.canvas_with(self.o['device1'], self.p16), 'graph')
        self.assertEqual(self.member_of(data), {(self.device, self.k16)})

    def test_member_of_respects_vrf(self):
        self.grant_view()
        IPAddress.objects.filter(assigned_object_id=self.iface.pk).update(vrf=VRF.objects.create(name='Other'))
        data = self.get(self.canvas_with(self.o['device1'], self.p24, self.p16), 'graph')
        # Not in the global /24 any more, but a global container matches every VRF
        self.assertEqual(self.member_of(data), {(self.device, self.k16)})

    def test_member_of_vlan(self):
        self.grant_view()
        data = self.get(self.canvas_with(self.o['device1'], self.o['vm1'], self.p24, self.vlan), 'graph')
        self.assertEqual(self.member_of(data), {
            (self.device, self.k24), (self.vm, self.k24),
            (self.device, self.kvlan), (self.vm, self.kvlan), (self.k24, self.kvlan),
        })

    def test_overlay_network(self):
        self.grant_view()
        tailnet = Prefix.objects.create(prefix='100.64.0.0/10', status=PrefixStatusChoices.STATUS_CONTAINER)
        tailnet.tags.add(Tag.objects.create(name='Overlay', slug='overlay'))
        IPAddress.objects.create(address='100.100.1.10/32', assigned_object=self.iface)
        ktail = f'ipam.prefix:{tailnet.pk}'
        data = self.get(self.canvas_with(self.o['device1'], self.p24, tailnet), 'graph')
        self.assertTrue(data['objects'][ktail]['network']['overlay'])
        self.assertFalse(data['objects'][self.k24]['network']['overlay'])
        overlay = {(e['source'], e['target']): e.get('overlay', False) for e in data['edges']['member_of']}
        self.assertEqual(overlay, {(self.device, self.k24): False, (self.device, ktail): True})

    def mark(self, canvas, key, mark):
        url = reverse(f'{NAMESPACE}-api:canvas-mark-object', kwargs={'pk': canvas.pk})
        return self.client.post(url, {'object': key, 'mark': mark}, format='json', **self.header)

    def test_mark_overlay_creates_and_sets_the_tag(self):
        self.grant_view()
        canvas = self.canvas_with(self.p24)
        # Needs change on the prefix
        self.assertHttpStatus(self.mark(canvas, self.k24, 'overlay'), status.HTTP_403_FORBIDDEN)
        self.add_permissions('ipam.change_prefix', 'extras.add_tag')
        response = self.mark(canvas, self.k24, 'overlay')
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertTrue(response.data['object']['network']['overlay'])
        self.assertEqual(list(self.p24.tags.values_list('slug', flat=True)), ['overlay'])
        # Twice is fine; objects not on the canvas and wrong types are refused
        self.assertHttpStatus(self.mark(canvas, self.k24, 'overlay'), status.HTTP_200_OK)
        self.assertHttpStatus(self.mark(canvas, self.k16, 'overlay'), status.HTTP_400_BAD_REQUEST)
        self.assertHttpStatus(self.mark(canvas, self.k24, 'no-backup'), status.HTTP_400_BAD_REQUEST)

    def test_mark_no_backup(self):
        self.grant_view()
        self.add_permissions('dcim.change_device', 'extras.add_tag')
        canvas = self.canvas_with(self.o['device1'])
        data = self.get(canvas, 'graph')
        self.assertFalse(data['objects'][self.device]['no_backup'])
        response = self.mark(canvas, self.device, 'no-backup')
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertTrue(response.data['object']['no_backup'])
        self.assertTrue(self.get(canvas, 'graph')['objects'][self.device]['no_backup'])

    def test_no_member_of_without_networks(self):
        self.grant_view()
        data = self.get(self.canvas_with(self.o['device1'], self.o['vm1']), 'graph')
        self.assertEqual(data['edges']['member_of'], [])

    def test_missing_members_of_prefix(self):
        self.grant_view()
        data = self.get(self.canvas_with(self.p24), 'missing')
        self.assertEqual(set(data['objects']), {self.device, self.vm, self.kvlan})

    def test_missing_members_of_vlan(self):
        self.grant_view()
        data = self.get(self.canvas_with(self.vlan), 'missing')
        self.assertEqual(set(data['objects']), {self.device, self.vm, self.k24})

    def test_deleting_prefix_removes_node(self):
        canvas = self.canvas_with(self.other)
        self.other.delete()
        self.assertFalse(canvas.nodes.exists())


class IPAddressCircuitGraphAPITest(APITestCase):
    """
    IP addresses (e.g. load balancer VIPs) and circuits as nodes and connection endpoints.
    """

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.prefix = Prefix.objects.create(prefix='10.80.20.0/24')
        cls.vmiface = VMInterface.objects.create(virtual_machine=cls.o['vm1'], name='eth0')
        cls.vip = IPAddress.objects.create(
            address='10.80.20.103/32', assigned_object=cls.vmiface, role='vip', dns_name='app.example.com',
        )
        provider = Provider.objects.create(name='Lumen', slug='lumen')
        circuit_type = CircuitType.objects.create(name='PRI', slug='pri')
        cls.circuit = Circuit.objects.create(cid='5035767960891', provider=provider, type=circuit_type)
        cls.vm = f"virtualization.virtualmachine:{cls.o['vm1'].pk}"
        cls.kvip = f'ipam.ipaddress:{cls.vip.pk}'
        cls.kprefix = f'ipam.prefix:{cls.prefix.pk}'
        cls.kcircuit = f'circuits.circuit:{cls.circuit.pk}'

    def grant_view(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection',
            'dcim.view_device', 'ipam.view_service', 'virtualization.view_virtualmachine',
            'ipam.view_prefix', 'ipam.view_ipaddress', 'circuits.view_circuit',
        )

    def canvas_with(self, *objects):
        canvas = Canvas.objects.create(name=f'Canvas {Canvas.objects.count() + 1}')
        for obj in objects:
            node = CanvasNode(canvas=canvas, object=obj, x=0, y=0)
            node.full_clean()
            node.save()
        return canvas

    def get(self, canvas, action):
        url = reverse(f'{NAMESPACE}-api:canvas-{action}', kwargs={'pk': canvas.pk})
        response = self.client.get(url, **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        return response.data

    def test_vip_descriptor_and_edges(self):
        self.grant_view()
        data = self.get(self.canvas_with(self.o['vm1'], self.vip, self.prefix), 'graph')
        vip = data['objects'][self.kvip]
        self.assertEqual(vip['type'], 'ipaddress')
        self.assertEqual(vip['name'], '10.80.20.103/32')
        self.assertEqual(vip['ip']['role'], 'vip')
        self.assertEqual(vip['host_key'], self.vm)
        self.assertIn({'id': f'runs_on:{self.kvip}', 'source': self.kvip, 'target': self.vm}, data['edges']['runs_on'])
        member_of = {(e['source'], e['target']) for e in data['edges']['member_of']}
        self.assertEqual(member_of, {(self.kvip, self.kprefix), (self.vm, self.kprefix)})

    def test_vip_proxy_connection(self):
        self.grant_view()
        conn = create_connection(self.vip, self.o['grafana'], kind='proxy')
        data = self.get(self.canvas_with(self.vip, self.o['grafana']), 'graph')
        self.assertEqual([f['id'] for f in data['edges']['flows']], [conn.pk])
        self.assertEqual(data['edges']['flows'][0]['source'], self.kvip)

    def test_circuit_endpoint_and_hop(self):
        self.grant_view()
        conn = create_connection(self.o['device1'], self.circuit)
        via = create_connection(self.o['device1'], self.o['device2'])
        hop = ConnectionHop(connection=via, order=1, object=self.circuit)
        hop.full_clean()
        hop.save()
        data = self.get(self.canvas_with(self.o['device1'], self.circuit), 'graph')
        circuit = data['objects'][self.kcircuit]
        self.assertEqual(circuit['type'], 'circuit')
        self.assertEqual(circuit['name'], '5035767960891')
        self.assertIn('Lumen', circuit['subtitle'])
        self.assertEqual([f['id'] for f in data['edges']['flows']], [conn.pk])

    def test_missing_adds_host_of_ip(self):
        self.grant_view()
        data = self.get(self.canvas_with(self.vip), 'missing')
        self.assertIn(self.vm, data['objects'])

    def test_deleting_circuit_removes_node_and_connection(self):
        canvas = self.canvas_with(self.circuit)
        create_connection(self.o['device1'], self.circuit)
        self.circuit.delete()
        self.assertFalse(canvas.nodes.exists())
        self.assertFalse(ServiceConnection.objects.filter(target_id=self.circuit.pk).exists())


class ReplaceObjectAPITest(APITestCase):
    """Replace an object on canvases, keeping the node's place, and move its connections and hops."""

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.new_vm = VirtualMachine.objects.create(name='VM 1 (rebuilt)', cluster=cls.o['vm1'].cluster)
        cls.group = None

    def setUp(self):
        super().setUp()
        self.canvas = Canvas.objects.create(name='A')
        self.group = CanvasGroup.objects.create(canvas=self.canvas, name='G', x=0, y=0, width=500, height=300)
        self.node = CanvasNode.objects.create(canvas=self.canvas, object=self.o['vm1'], x=40, y=60, width=300,
                                              height=100, group=self.group)
        CanvasNode.objects.create(canvas=self.canvas, object=self.o['device1'], x=400, y=0)
        self.other = Canvas.objects.create(name='B')
        CanvasNode.objects.create(canvas=self.other, object=self.o['vm1'], x=0, y=0)
        self.conn = create_connection(self.o['device1'], self.o['vm1'])
        self.via = create_connection(self.o['device1'], self.o['device2'])
        ConnectionHop.objects.create(connection=self.via, order=1, object=self.o['vm1'])
        self.old = f"virtualization.virtualmachine:{self.o['vm1'].pk}"
        self.new = f'virtualization.virtualmachine:{self.new_vm.pk}'

    def grant(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas',
            'netbox_service_canvas.view_canvasnode', 'netbox_service_canvas.change_canvasnode',
            'netbox_service_canvas.view_serviceconnection', 'netbox_service_canvas.change_serviceconnection',
            'netbox_service_canvas.view_connectionhop', 'netbox_service_canvas.change_connectionhop',
            'virtualization.view_virtualmachine', 'dcim.view_device',
        )

    def post(self, **data):
        url = reverse(f'{NAMESPACE}-api:canvas-replace-object', kwargs={'pk': self.canvas.pk})
        return self.client.post(url, data, format='json', **self.header)

    def test_everywhere(self):
        self.grant()
        response = self.post(old=self.old, new=self.new)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(response.data['canvases'], 2)
        self.assertEqual(response.data['connections'], 1)
        self.assertEqual(response.data['hops'], 1)
        self.node.refresh_from_db()
        self.assertEqual((self.node.object_id, self.node.x, self.node.y, self.node.width, self.node.group_id),
                         (self.new_vm.pk, 40, 60, 300, self.group.pk))
        self.assertTrue(self.other.nodes.filter(object_id=self.new_vm.pk).exists())
        self.conn.refresh_from_db()
        self.assertEqual(self.conn.target_id, self.new_vm.pk)
        self.assertEqual(self.via.hops.get().object_id, self.new_vm.pk)

    def test_this_canvas_only(self):
        self.grant()
        response = self.post(old=self.old, new=self.new, everywhere=False)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(response.data['canvases'], 1)
        self.assertTrue(self.other.nodes.filter(object_id=self.o['vm1'].pk).exists())
        self.conn.refresh_from_db()
        self.assertEqual(self.conn.target_id, self.o['vm1'].pk)

    def test_already_on_canvas(self):
        self.grant()
        response = self.post(old=self.old, new=f"dcim.device:{self.o['device1'].pk}")
        self.assertHttpStatus(response, status.HTTP_400_BAD_REQUEST)
        self.node.refresh_from_db()
        self.assertEqual(self.node.object_id, self.o['vm1'].pk)  # nothing changed

    def test_requires_permission(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas',
            'virtualization.view_virtualmachine',
        )  # no change_canvasnode
        self.assertHttpStatus(self.post(old=self.old, new=self.new), status.HTTP_403_FORBIDDEN)


class CanvasLinkGraphAPITest(APITestCase):
    """Canvases placed on other canvases: descriptor, self-link check and portal lines."""

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.side_a = Canvas.objects.create(name='Side A')
        cls.side_b = Canvas.objects.create(name='Side B', description='DCW')
        CanvasNode.objects.create(canvas=cls.side_a, object=cls.o['device1'], x=0, y=0)
        CanvasNode.objects.create(canvas=cls.side_a, object=cls.side_b, x=400, y=0)
        CanvasNode.objects.create(canvas=cls.side_b, object=cls.o['device2'], x=0, y=0)
        cls.conn = create_connection(cls.o['device1'], cls.o['device2'])
        cls.d1 = f"dcim.device:{cls.o['device1'].pk}"
        cls.d2 = f"dcim.device:{cls.o['device2'].pk}"
        cls.kb = f'netbox_service_canvas.canvas:{cls.side_b.pk}'

    def grant_view(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection', 'dcim.view_device',
        )

    def get(self, canvas):
        url = reverse(f'{NAMESPACE}-api:canvas-graph', kwargs={'pk': canvas.pk})
        response = self.client.get(url, **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        return response.data

    def test_link_descriptor(self):
        self.grant_view()
        link = self.get(self.side_a)['objects'][self.kb]
        self.assertEqual(link['type'], 'canvas')
        self.assertEqual(link['name'], 'Side B')
        self.assertEqual(link['subtitle'], 'DCW')
        self.assertEqual(link['url'], reverse('plugins:netbox_service_canvas:canvas_editor', args=[self.side_b.pk]))
        self.assertEqual(link['canvas_link']['node_count'], 1)

    def test_portal_line(self):
        self.grant_view()
        data = self.get(self.side_a)
        self.assertEqual(data['edges']['flows'], [])  # device2 is not on side A
        portal = data['edges']['portals'][0]
        self.assertEqual((portal['source'], portal['target']), (self.d1, self.kb))
        self.assertEqual((portal['far_key'], portal['far_name']), (self.d2, 'Device 2'))
        self.assertEqual(portal['flow']['id'], self.conn.pk)

    def test_no_portal_when_far_object_is_here(self):
        self.grant_view()
        CanvasNode.objects.create(canvas=self.side_a, object=self.o['device2'], x=0, y=200)
        data = self.get(self.side_a)
        self.assertEqual(data['edges']['portals'], [])
        self.assertEqual(len(data['edges']['flows']), 1)

    def test_no_portal_without_permission_on_far_object(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.view_serviceconnection')
        self.assertEqual(self.get(self.side_a)['edges']['portals'], [])

    def test_cannot_link_to_itself(self):
        node = CanvasNode(canvas=self.side_b, object=self.side_b, x=0, y=0)
        with self.assertRaises(DjangoValidationError):
            node.full_clean()


class CanvasYamlAPITest(APITestCase):
    """Export a canvas as YAML, edit it as text and import it again."""

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.canvas = Canvas.objects.create(name='Homelab', description='before')
        group = CanvasGroup.objects.create(canvas=cls.canvas, name='Rack', x=100, y=100, width=600, height=300)
        CanvasNode.objects.create(canvas=cls.canvas, object=cls.o['device1'], x=20, y=40, group=group)
        CanvasNode.objects.create(canvas=cls.canvas, object=cls.o['grafana'], x=800, y=0, width=300, height=100)
        CanvasNote.objects.create(canvas=cls.canvas, text='hello', x=0, y=500)
        cls.conn = create_connection(cls.o['device1'], cls.o['grafana'], port=3000)
        cls.canvas.edge_styles = {str(cls.conn.pk): {'points': [{'x': 500, 'y': 70}], 'color': 'd63939'}}
        cls.canvas.save()

    def grant(self):
        self.add_permissions(*[f'netbox_service_canvas.{a}_{m}' for a in ('view', 'add', 'change', 'delete') for m in (
            'canvas', 'canvasnode', 'canvasgroup', 'canvasnote', 'serviceconnection', 'connectionhop')],
            'dcim.view_device', 'ipam.view_service', 'virtualization.view_virtualmachine')

    def export(self, canvas=None):
        url = reverse(f'{NAMESPACE}-api:canvas-export', kwargs={'pk': (canvas or self.canvas).pk})
        response = self.client.get(url, **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        return response.content.decode()

    def do_import(self, canvas, text, dry_run=False):
        url = reverse(f'{NAMESPACE}-api:canvas-import', kwargs={'pk': canvas.pk})
        return self.client.post(url, {'yaml': text, 'dry_run': dry_run}, format='json', **self.header)

    def test_export_names_objects_and_uses_absolute_positions(self):
        self.grant()
        data = yaml.safe_load(self.export())
        self.assertEqual(data['groups'][0]['name'], 'Rack')
        device = next(n for n in data['nodes'] if 'device' in n)
        self.assertEqual(device, {'device': 'Device 1', 'group': 'Rack', 'x': 120, 'y': 140})
        service = next(n for n in data['nodes'] if 'service' in n)
        self.assertEqual(service['service'], 'grafana@Device 2')
        self.assertEqual((service['width'], service['height']), (300, 100))
        conn = data['connections'][0]
        self.assertEqual((conn['source'], conn['target'], conn['port']), ({'device': 'Device 1'},
                                                                          {'service': 'grafana@Device 2'}, 3000))
        self.assertEqual(conn['line'], {'points': [[500, 70]], 'color': 'd63939'})

    def test_routes_of_derived_lines_round_trip(self):
        # Routes of cables and "runs on" lines are exported with object names and keyed by the new ids on import
        d1, d2 = self.o['device1'], self.o['device2']
        grafana = self.o['grafana']
        route = {'points': [{'x': 300, 'y': 40}, {'x': 300, 'y': 90}], 'from': 'right', 'to': 'left'}
        self.canvas.edge_styles = {
            **self.canvas.edge_styles,
            f'cable:{d1.pk}-{d2.pk}': route,
            f'wireless:{d1.pk}-{d2.pk}': route,
            f'runs_on:ipam.service:{grafana.pk}': route,
            'cable:999998-999999': route,  # devices that no longer exist: not exported
        }
        self.canvas.save()
        self.grant()
        data = yaml.safe_load(self.export())
        kinds = {(r['kind'], tuple(tuple(o.items())[0] for o in r['objects'])) for r in data['routes']}
        self.assertEqual(kinds, {
            ('cable', (('device', 'Device 1'), ('device', 'Device 2'))),
            ('wireless', (('device', 'Device 1'), ('device', 'Device 2'))),
            ('runs_on', (('service', 'grafana@Device 2'),)),
        })
        self.assertEqual(data['routes'][0]['points'], [[300, 40], [300, 90]])

        copy = Canvas.objects.create(name='Copy')
        response = self.do_import(copy, yaml.safe_dump(data))
        self.assertHttpStatus(response, status.HTTP_200_OK)
        copy.refresh_from_db()
        self.assertEqual(copy.edge_styles[f'cable:{d1.pk}-{d2.pk}'], route)
        self.assertEqual(copy.edge_styles[f'wireless:{d1.pk}-{d2.pk}'], route)
        self.assertEqual(copy.edge_styles[f'runs_on:ipam.service:{grafana.pk}'], route)

    def test_cable_route_turns_round_when_the_device_order_differs(self):
        d1, d2 = self.o['device1'], self.o['device2']
        self.grant()
        data = yaml.safe_load(self.export())
        data['routes'] = [{
            'kind': 'cable', 'objects': [{'device': 'Device 2'}, {'device': 'Device 1'}],
            'points': [[1, 2], [3, 4]], 'from': 'top', 'to': 'left',
        }]
        copy = Canvas.objects.create(name='Copy')
        self.assertHttpStatus(self.do_import(copy, yaml.safe_dump(data)), status.HTTP_200_OK)
        copy.refresh_from_db()
        low, high = sorted((d1.pk, d2.pk))
        expected = {'points': [{'x': 3.0, 'y': 4.0}, {'x': 1.0, 'y': 2.0}], 'from': 'left', 'to': 'top'}
        if d2.pk < d1.pk:
            expected = {'points': [{'x': 1.0, 'y': 2.0}, {'x': 3.0, 'y': 4.0}], 'from': 'top', 'to': 'left'}
        self.assertEqual(copy.edge_styles[f'cable:{low}-{high}'], expected)

    def test_round_trip_into_a_new_canvas(self):
        self.grant()
        copy = Canvas.objects.create(name='Copy')
        response = self.do_import(copy, self.export())
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(response.data['nodes']['added'], 2)
        self.assertEqual(response.data['connections'], {'added': 0, 'changed': 0, 'unchanged': 1})
        node = copy.nodes.get(object_id=self.o['device1'].pk)
        self.assertEqual((node.x, node.y, node.group.name), (20, 40, 'Rack'))  # back to group-relative
        copy.refresh_from_db()
        self.assertEqual(copy.edge_styles[str(self.conn.pk)]['color'], 'd63939')
        self.assertEqual(yaml.safe_load(self.export(copy))['nodes'], yaml.safe_load(self.export())['nodes'])

    def test_animated_line_round_trip_and_image(self):
        self.grant()
        key = str(self.conn.pk)
        self.canvas.edge_styles = {key: {'points': [], 'animate': True}}
        self.canvas.save()
        data = yaml.safe_load(self.export())
        self.assertEqual(data['connections'][0]['line'], {'animate': True})
        copy = Canvas.objects.create(name='Copy')
        self.assertHttpStatus(self.do_import(copy, self.export()), status.HTTP_200_OK)
        copy.refresh_from_db()
        self.assertEqual(copy.edge_styles[key], {'points': [], 'animate': True})
        svg = canvas_svg(self.canvas, None)
        self.assertIn('class="flow"', svg)
        self.assertIn('@keyframes', svg)
        self.canvas.edge_styles = {}
        self.assertNotIn('@keyframes', canvas_svg(self.canvas, None))

    def test_sides_and_message_path_round_trip_and_image(self):
        self.grant()
        key = str(self.conn.pk)
        self.canvas.edge_styles = {key: {'points': [], 'from': 'bottom', 'to': 'top', 'step': 1}}
        self.canvas.save()
        line = yaml.safe_load(self.export())['connections'][0]['line']
        self.assertEqual(line, {'from': 'bottom', 'to': 'top', 'step': 1})
        copy = Canvas.objects.create(name='Copy')
        self.assertHttpStatus(self.do_import(copy, self.export()), status.HTTP_200_OK)
        copy.refresh_from_db()
        self.assertEqual(copy.edge_styles[key], {'points': [], 'from': 'bottom', 'to': 'top', 'step': 1})
        svg = canvas_svg(self.canvas, None)
        self.assertIn('<animateMotion', svg)
        self.assertIn('1. ', svg)

    def test_footer_round_trip_and_image(self):
        self.grant()
        self.assertIsNone(self.canvas.footer())
        self.assertNotIn('REVISION', canvas_svg(self.canvas, None))
        site = Site.objects.create(name='Footer Site', slug='footer-site',
                                   physical_address='1 Main St,,\nPortland,OR 97239 ')
        self.canvas.site = site
        self.canvas.show_footer = True
        self.canvas.save()
        footer = self.canvas.footer()
        self.assertEqual((footer['address'], footer['site'], footer['revision']),
                         ('1 Main St, Portland, OR 97239', 'Footer Site', ''))
        CanvasRevision.objects.create(canvas=self.canvas, number=4, author='NetComm & Co', content={})
        svg = canvas_svg(self.canvas, None)
        for text in ('REVISION', '>4<', 'Footer Site', '1 Main St, Portland, OR 97239', 'NetComm &amp; Co', 'DATE'):
            self.assertIn(text, svg)
        data = yaml.safe_load(self.export())
        self.assertEqual(data['canvas']['footer'], {'show': True})
        copy = Canvas.objects.create(name='Copy')
        self.assertFalse(copy.show_footer)
        self.assertHttpStatus(self.do_import(copy, self.export()), status.HTTP_200_OK)
        copy.refresh_from_db()
        self.assertTrue(copy.show_footer)

    def grant_revisions(self):
        self.grant()
        self.add_permissions(
            *[f'netbox_service_canvas.{a}_canvasrevision' for a in ('view', 'add', 'change', 'delete')],
        )

    def save_revision(self, note=''):
        return self.client.post(reverse(f'{NAMESPACE}-api:canvasrevision-list'),
                                {'canvas': self.canvas.pk, 'note': note}, format='json', **self.header)

    def test_revisions_save_number_and_footer(self):
        self.grant_revisions()
        first = self.save_revision('first')
        self.assertHttpStatus(first, status.HTTP_201_CREATED)
        self.assertEqual((first.data['number'], first.data['note']), (1, 'first'))
        self.assertEqual(first.data['author'], self.user.username)
        self.assertEqual(first.data['content']['canvas']['name'], 'Homelab')
        self.assertEqual(self.save_revision().data['number'], 2)
        self.canvas.show_footer = True
        self.canvas.save()
        url = reverse(f'{NAMESPACE}-api:canvas-detail', kwargs={'pk': self.canvas.pk})
        footer = self.client.get(url, **self.header).data['footer']
        self.assertEqual((footer['revision'], footer['author']), ('2', self.user.username))

    def test_revision_needs_change_on_canvas(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.add_canvasrevision')
        self.assertHttpStatus(self.save_revision(), status.HTTP_403_FORBIDDEN)
        self.assertFalse(CanvasRevision.objects.exists())

    def test_revision_export_and_restore(self):
        self.grant_revisions()
        revision_id = self.save_revision('before move').data['id']
        node = self.canvas.nodes.get(object_id=self.o['device1'].pk)
        node.x = 999
        node.save()
        self.canvas.notes.all().delete()
        url = reverse(f'{NAMESPACE}-api:canvasrevision-export', kwargs={'pk': revision_id})
        response = self.client.get(url, **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertIn('revision 1', response.content.decode())
        self.assertEqual(yaml.safe_load(response.content)['canvas']['name'], 'Homelab')
        url = reverse(f'{NAMESPACE}-api:canvasrevision-restore', kwargs={'pk': revision_id})
        self.assertHttpStatus(self.client.post(url, **self.header), status.HTTP_200_OK)
        node.refresh_from_db()
        self.assertEqual(node.x, 20)
        self.assertEqual(self.canvas.notes.count(), 1)

    def test_revision_compare_with_now_and_with_another_revision(self):
        self.grant_revisions()
        first = self.save_revision('first').data['id']
        node = self.canvas.nodes.get(object_id=self.o['device1'].pk)
        node.x = 999
        node.color = '2fb344'
        node.save()
        self.canvas.nodes.filter(object_id=self.o['grafana'].pk).delete()
        CanvasNode.objects.create(canvas=self.canvas, object=self.o['vm1'], x=0, y=0)
        self.canvas.notes.all().delete()
        url = reverse(f'{NAMESPACE}-api:canvasrevision-compare', kwargs={'pk': first})
        response = self.client.get(url, **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        data = response.data
        self.assertIsNone(data['to'])
        nodes = {(n['kind'], n['name']): (n['status'], n['changes'], n['key']) for n in data['nodes']}
        device_key = f"dcim.device:{self.o['device1'].pk}"
        self.assertEqual(nodes[('device', 'Device 1')], ('changed', ['position', 'color'], device_key))
        self.assertEqual(nodes[('service', 'grafana@Device 2')][0], 'removed')
        self.assertEqual(nodes[('vm', 'VM 1')][0], 'added')
        # The connection still exists in NetBox, but one of its ends left the canvas
        self.assertEqual([c['status'] for c in data['connections']], ['removed'])
        self.assertEqual([(n['status'], n['text']) for n in data['notes']], [('removed', 'hello')])
        # Against a later revision
        second = self.save_revision('second').data['id']
        response = self.client.get(f'{url}?to={second}', **self.header)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(response.data['to']['number'], 2)
        self.assertEqual(len(response.data['nodes']), 3)
        # Nothing changed since the second revision
        url2 = reverse(f'{NAMESPACE}-api:canvasrevision-compare', kwargs={'pk': second})
        self.assertEqual(self.client.get(url2, **self.header).data['nodes'], [])

    def test_node_color_round_trip(self):
        self.grant()
        node = self.canvas.nodes.get(object_id=self.o['device1'].pk)
        url = reverse(f'{NAMESPACE}-api:canvas-layout', kwargs={'pk': self.canvas.pk})
        payload = {'nodes': [{'id': node.pk, 'x': node.x, 'y': node.y, 'color': '0d9488'}]}
        self.assertHttpStatus(self.client.put(url, payload, format='json', **self.header), status.HTTP_200_OK)
        node.refresh_from_db()
        self.assertEqual(node.color, '0d9488')
        layout = self.client.get(url, **self.header).data
        self.assertEqual(next(n['color'] for n in layout['nodes'] if n['id'] == node.pk), '0d9488')
        self.assertEqual(next(n for n in yaml.safe_load(self.export())['nodes'] if 'device' in n)['color'], '0d9488')
        bad = {'nodes': [{'id': node.pk, 'x': node.x, 'y': node.y, 'color': 'red'}]}
        self.assertHttpStatus(self.client.put(url, bad, format='json', **self.header), status.HTTP_400_BAD_REQUEST)

    def test_dry_run_then_apply_an_edit(self):
        self.grant()
        data = yaml.safe_load(self.export())
        data['nodes'] = [n for n in data['nodes'] if 'service' not in n]
        data['nodes'].append({'vm': 'VM 1', 'x': 0, 'y': 0})
        data['connections'].append({'source': {'device': 'Device 1'}, 'target': {'vm': 'VM 1'}, 'protocol': 'tcp',
                                    'port': 22})
        data['canvas']['description'] = 'after'
        text = yaml.safe_dump(data)
        response = self.do_import(self.canvas, text, dry_run=True)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertEqual(response.data['nodes'], {'added': 1, 'changed': 0, 'removed': 1})
        self.assertEqual(response.data['connections']['added'], 1)
        self.assertFalse(self.canvas.nodes.filter(object_id=self.o['vm1'].pk).exists())  # rolled back
        self.assertEqual(ServiceConnection.objects.count(), 1)
        response = self.do_import(self.canvas, text)
        self.assertHttpStatus(response, status.HTTP_200_OK)
        self.assertTrue(self.canvas.nodes.filter(object_id=self.o['vm1'].pk).exists())
        self.assertEqual(ServiceConnection.objects.count(), 2)  # the old connection is kept
        self.canvas.refresh_from_db()
        self.assertEqual(self.canvas.description, 'after')

    def test_unknown_object_changes_nothing(self):
        self.grant()
        data = yaml.safe_load(self.export())
        data['nodes'].append({'device': 'does-not-exist', 'x': 0, 'y': 0})
        response = self.do_import(self.canvas, yaml.safe_dump(data))
        self.assertHttpStatus(response, status.HTTP_400_BAD_REQUEST)
        self.assertIn('does-not-exist', str(response.data))
        self.assertEqual(self.canvas.nodes.count(), 2)

    def test_not_yaml(self):
        self.grant()
        self.assertHttpStatus(self.do_import(self.canvas, 'just: [broken'), status.HTTP_400_BAD_REQUEST)

    def test_requires_permission(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        self.assertHttpStatus(self.do_import(self.canvas, self.export()), status.HTTP_403_FORBIDDEN)


class RedundancyGroupAPITest(APITestCase):
    """The redundancy group is stored, exposed by the API and sent with the canvas graph."""

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()

    def test_round_trip(self):
        self.add_permissions(
            'netbox_service_canvas.add_serviceconnection', 'netbox_service_canvas.view_serviceconnection',
            'netbox_service_canvas.view_canvas', 'dcim.view_device',
        )
        url = reverse(f'{NAMESPACE}-api:serviceconnection-list')
        data = {
            'source_type': 'dcim.device', 'source_id': self.o['device1'].pk,
            'target_type': 'dcim.device', 'target_id': self.o['device2'].pk,
            'protocol': 'tcp', 'port': 2427, 'redundancy_group': 'MGCP call agents',
        }
        response = self.client.post(url, data, format='json', **self.header)
        self.assertHttpStatus(response, status.HTTP_201_CREATED)
        self.assertEqual(response.data['redundancy_group'], 'MGCP call agents')
        canvas = Canvas.objects.create(name='R')
        for device in (self.o['device1'], self.o['device2']):
            CanvasNode.objects.create(canvas=canvas, object=device, x=0, y=0)
        graph_url = reverse(f'{NAMESPACE}-api:canvas-graph', kwargs={'pk': canvas.pk})
        flows = self.client.get(graph_url, **self.header).data['edges']['flows']
        self.assertEqual(flows[0]['redundancy_group'], 'MGCP call agents')
