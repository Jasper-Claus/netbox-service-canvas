from django.conf import settings
from django.contrib.contenttypes.models import ContentType
from django.test import override_settings
from django.urls import reverse

from dcim.models import Device
from extras.models import Tag
from ipam.models import VRF, Service
from utilities.testing import TestCase, ViewTestCases, create_tags

from .. import sharing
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
from .utils import create_base_objects, create_connection


class PluginURLMixin:
    def _get_base_url(self):
        return f'plugins:netbox_service_canvas:{self.model._meta.model_name}_{{}}'


class ServiceConnectionViewTest(PluginURLMixin, ViewTestCases.PrimaryObjectViewTestCase):
    model = ServiceConnection
    # GFK form fields cannot be compared to model attributes directly
    validation_excluded_fields = ('source', 'target')

    @classmethod
    def setUpTestData(cls):
        o = create_base_objects()
        connections = (
            create_connection(o['speedtest'], o['grafana']),
            create_connection(o['grafana'], o['prometheus']),
            create_connection(o['traefik'], o['grafana']),
        )
        tags = create_tags('Alpha', 'Bravo', 'Charlie')
        service_ct = ContentType.objects.get_for_model(Service)

        cls.form_data = {
            'source_type': service_ct.pk,
            'source': o['prometheus'].pk,
            'target_type': ContentType.objects.get_for_model(Device).pk,
            'target': o['device1'].pk,
            'direction': 'uni',
            'kind': 'uses',
            'protocol': 'https',
            'port': 9100,
            'data_description': 'Metrics',
            'status': 'active',
            'description': 'Scrape',
            'tags': [t.pk for t in tags],
        }
        cls.csv_data = (
            'source_type,source_id,target_type,target_id,protocol,port,data_description',
            f"ipam.service,{o['prometheus'].pk},ipam.service,{o['speedtest'].pk},http,80,Metrics",
            f"ipam.service,{o['speedtest'].pk},ipam.service,{o['traefik'].pk},https,443,",
            f"dcim.device,{o['device2'].pk},virtualization.virtualmachine,{o['vm1'].pk},nfs,,Backups",
        )
        cls.csv_update_data = (
            'id,status,data_description',
            f'{connections[0].pk},planned,A',
            f'{connections[1].pk},disabled,B',
            f'{connections[2].pk},active,C',
        )
        cls.bulk_edit_data = {
            'protocol': 'mqtt',
            'status': 'planned',
            'description': 'New description',
        }


class ConnectionHopViewTest(PluginURLMixin, ViewTestCases.PrimaryObjectViewTestCase):
    model = ConnectionHop
    validation_excluded_fields = ('object',)

    @classmethod
    def setUpTestData(cls):
        o = create_base_objects()
        connection = create_connection(o['speedtest'], o['grafana'])
        other = create_connection(o['prometheus'], o['grafana'])
        vrfs = [VRF.objects.create(name=f'VRF {i}') for i in range(1, 8)]
        hops = [
            ConnectionHop.objects.create(connection=connection, order=i, object=vrfs[i - 1]) for i in (1, 2, 3)
        ]
        tags = create_tags('Alpha', 'Bravo', 'Charlie')
        cls.form_data = {
            'connection': other.pk,
            'order': 1,
            'object_type': ContentType.objects.get_for_model(Service).pk,
            'object': o['traefik'].pk,
            'note': 'reverse proxy',
            'tags': [t.pk for t in tags],
        }
        cls.csv_data = (
            'connection,order,object_type,object_id,note',
            f'{other.pk},2,ipam.vrf,{vrfs[3].pk},Tailscale',
            f'{other.pk},3,ipam.vrf,{vrfs[4].pk},',
            f'{other.pk},4,ipam.vrf,{vrfs[5].pk},',
        )
        cls.csv_update_data = (
            'id,note',
            f'{hops[0].pk},a',
            f'{hops[1].pk},b',
            f'{hops[2].pk},c',
        )
        cls.bulk_edit_data = {
            'note': 'bulk',
        }


class CanvasViewTest(PluginURLMixin, ViewTestCases.PrimaryObjectViewTestCase):
    model = Canvas

    @classmethod
    def setUpTestData(cls):
        canvases = Canvas.objects.bulk_create([Canvas(name=f'Canvas {i}') for i in range(1, 4)])
        create_tags('Alpha', 'Bravo', 'Charlie')
        cls.form_data = {
            'name': 'Canvas X',
            'description': 'Homelab',
            'tags': [t.pk for t in Tag.objects.all()],
        }
        cls.csv_data = (
            'name,description',
            'Canvas 4,Fourth',
            'Canvas 5,Fifth',
            'Canvas 6,Sixth',
        )
        cls.csv_update_data = (
            'id,description',
            f'{canvases[0].pk},A',
            f'{canvases[1].pk},B',
            f'{canvases[2].pk},C',
        )
        cls.bulk_edit_data = {
            'description': 'New description',
        }


class ApplicationViewTest(PluginURLMixin, ViewTestCases.PrimaryObjectViewTestCase):
    model = Application

    @classmethod
    def setUpTestData(cls):
        o = create_base_objects()
        apps = (
            Application.objects.create(name='Grafana'),
            Application.objects.create(name='Prometheus'),
            Application.objects.create(name='Paperless'),
        )
        apps[0].services.set([o['grafana']])
        tags = create_tags('Alpha', 'Bravo', 'Charlie')
        cls.form_data = {
            'name': 'Home Assistant',
            'status': 'planned',
            'version': '2026.11',
            'web_url': 'https://ha.example.com',
            'services': [o['speedtest'].pk, o['traefik'].pk],
            'description': 'Smart home',
            'tags': [t.pk for t in tags],
        }
        cls.csv_data = (
            'name,status,version,services',
            f"Traefik,active,3.2,{o['traefik'].pk}",
            f"Speedtest Tracker,planned,,{o['speedtest'].pk}",
            'Nextcloud,,29,',
        )
        cls.csv_update_data = (
            'id,version',
            f'{apps[0].pk},1',
            f'{apps[1].pk},2',
            f'{apps[2].pk},3',
        )
        cls.bulk_edit_data = {
            'status': 'offline',
            'version': 'latest',
        }


class ApplicationTabsTest(TestCase):

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.app = Application.objects.create(name='Grafana')
        cls.app.services.set([cls.o['grafana']])
        create_connection(cls.o['speedtest'], cls.o['grafana'], data_description='Speedtest results')

    def test_services_tab(self):
        self.add_permissions('netbox_service_canvas.view_application', 'ipam.view_service')
        url = reverse('plugins:netbox_service_canvas:application_services', kwargs={'pk': self.app.pk})
        response = self.client.get(url)
        self.assertHttpStatus(response, 200)
        self.assertContains(response, 'grafana')

    def test_connections_tab_includes_services(self):
        self.add_permissions('netbox_service_canvas.view_application', 'netbox_service_canvas.view_serviceconnection')
        url = reverse('plugins:netbox_service_canvas:application_service_connections', kwargs={'pk': self.app.pk})
        response = self.client.get(url)
        self.assertHttpStatus(response, 200)
        self.assertContains(response, 'Speedtest results')

    def test_applications_panel_on_service(self):
        self.add_permissions('ipam.view_service', 'netbox_service_canvas.view_application')
        response = self.client.get(self.o['grafana'].get_absolute_url())
        self.assertHttpStatus(response, 200)
        self.assertContains(response, 'Applications')


class ConnectionsTabTest(TestCase):
    """
    "Connections" tab on Device, VirtualMachine and Service.
    """

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.connection = create_connection(cls.o['speedtest'], cls.o['grafana'], data_description='Speedtest results')

    def test_service_tab(self):
        self.add_permissions('ipam.view_service', 'netbox_service_canvas.view_serviceconnection')
        url = reverse('ipam:service_service_connections', kwargs={'pk': self.o['grafana'].pk})
        response = self.client.get(url)
        self.assertHttpStatus(response, 200)
        self.assertContains(response, 'Speedtest results')

    def test_device_tab_includes_services(self):
        """Connections of services running on a device are listed on the device."""
        self.add_permissions('dcim.view_device', 'netbox_service_canvas.view_serviceconnection')
        url = reverse('dcim:device_service_connections', kwargs={'pk': self.o['device1'].pk})
        response = self.client.get(url)
        self.assertHttpStatus(response, 200)
        self.assertContains(response, 'Speedtest results')

    def test_vm_tab(self):
        self.add_permissions('virtualization.view_virtualmachine', 'netbox_service_canvas.view_serviceconnection')
        url = reverse('virtualization:virtualmachine_service_connections', kwargs={'pk': self.o['vm1'].pk})
        self.assertHttpStatus(self.client.get(url), 200)


class FeatureTabsTest(TestCase):
    """
    Changelog and journal tabs need a <model_name>.html base template per model.
    """

    @classmethod
    def setUpTestData(cls):
        o = create_base_objects()
        connection = create_connection(o['speedtest'], o['grafana'])
        cls.objects = (
            Application.objects.create(name='Grafana'),
            Canvas.objects.create(name='Homelab'),
            connection,
            ConnectionHop.objects.create(connection=connection, order=1, object=VRF.objects.create(name='Tailscale')),
        )

    def test_changelog_and_journal(self):
        self.user.is_superuser = True
        self.user.save()
        for obj in self.objects:
            name = obj._meta.model_name
            for tab in ('changelog', 'journal'):
                with self.subTest(model=name, tab=tab):
                    url = reverse(f'plugins:netbox_service_canvas:{name}_{tab}', kwargs={'pk': obj.pk})
                    self.assertHttpStatus(self.client.get(url), 200)


class CanvasEditorViewTest(TestCase):

    @classmethod
    def setUpTestData(cls):
        cls.canvas = Canvas.objects.create(name='Homelab')

    def url(self):
        return reverse('plugins:netbox_service_canvas:canvas_editor', kwargs={'pk': self.canvas.pk})

    def test_editor_requires_view_permission(self):
        self.assertHttpStatus(self.client.get(self.url()), 403)

    def test_editor_read_only_flags(self):
        self.add_permissions('netbox_service_canvas.view_canvas')
        response = self.client.get(self.url())
        self.assertHttpStatus(response, 200)
        self.assertContains(response, 'nsc-editor-config')
        self.assertContains(response, 'netbox_service_canvas/dist/canvas.js')
        perms = response.context['editor_config']['perms']
        self.assertFalse(perms['edit_layout'])
        self.assertFalse(perms['add_connection'])
        self.assertFalse(perms['edit_notes'])
        self.assertFalse(perms['add_application'])
        self.assertFalse(perms['add_device'])

    def test_editor_footer(self):
        self.add_permissions('netbox_service_canvas.view_canvas')
        self.assertIsNone(self.client.get(self.url()).context['editor_config']['canvas']['footer'])
        Canvas.objects.filter(pk=self.canvas.pk).update(show_footer=True)
        CanvasRevision.objects.create(canvas=self.canvas, number=3, author='NetComm', content={})
        footer = self.client.get(self.url()).context['editor_config']['canvas']['footer']
        self.assertEqual((footer['title'], footer['revision'], footer['author'], footer['site']),
                         ('Homelab', '3', 'NetComm', ''))

    def test_editor_edit_flags(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas',
            'netbox_service_canvas.add_canvasnode', 'netbox_service_canvas.change_canvasnode',
            'netbox_service_canvas.delete_canvasnode', 'netbox_service_canvas.add_serviceconnection',
        )
        response = self.client.get(self.url() + '?focus=dcim.device:1')
        perms = response.context['editor_config']['perms']
        self.assertTrue(perms['edit_layout'])
        self.assertFalse(perms['edit_groups'])
        self.assertTrue(perms['add_connection'])
        self.assertFalse(perms['edit_notes'])
        self.assertEqual(response.context['editor_config']['focus'], 'dcim.device:1')

    def test_editor_edge_line_style(self):
        self.add_permissions('netbox_service_canvas.view_canvas')
        self.assertEqual(self.client.get(self.url()).context['editor_config']['edge_line_style'], 'curved')
        plugin_config = {**settings.PLUGINS_CONFIG['netbox_service_canvas'], 'edge_line_style': 'step'}
        with override_settings(PLUGINS_CONFIG={**settings.PLUGINS_CONFIG, 'netbox_service_canvas': plugin_config}):
            self.assertEqual(self.client.get(self.url()).context['editor_config']['edge_line_style'], 'step')
        plugin_config['edge_line_style'] = 'zigzag'  # unknown values fall back to the default
        with override_settings(PLUGINS_CONFIG={**settings.PLUGINS_CONFIG, 'netbox_service_canvas': plugin_config}):
            self.assertEqual(self.client.get(self.url()).context['editor_config']['edge_line_style'], 'curved')

    def test_detail_page_preview(self):
        self.add_permissions('netbox_service_canvas.view_canvas')
        response = self.client.get(self.canvas.get_absolute_url())
        self.assertHttpStatus(response, 200)
        config = response.context['editor_config']
        self.assertTrue(config['preview'])
        self.assertEqual(config['urls']['editor'], self.url())
        self.assertContains(response, 'id="nsc-preview-config"')
        self.assertFalse(self.client.get(self.url()).context['editor_config']['preview'])

    def test_editor_protocols(self):
        self.add_permissions('netbox_service_canvas.view_canvas')
        protocols = self.client.get(self.url()).context['editor_config']['protocols']
        self.assertIn(['sip', 'SIP'], protocols)
        self.assertIn(['mgcp', 'MGCP'], protocols)
        self.assertEqual(protocols[-1][0], 'other')

    def test_editor_note_and_application_flags(self):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas',
            'netbox_service_canvas.add_canvasnote', 'netbox_service_canvas.change_canvasnote',
            'netbox_service_canvas.delete_canvasnote', 'netbox_service_canvas.add_application',
            'netbox_service_canvas.change_application',
        )
        perms = self.client.get(self.url()).context['editor_config']['perms']
        self.assertTrue(perms['edit_notes'])
        self.assertTrue(perms['add_application'])
        self.assertTrue(perms['change_application'])
        self.assertFalse(perms['edit_layout'])


class NavigationMenuTest(TestCase):
    """`top_level_menu` chooses between an own sidebar menu and items under the shared Plugins menu."""

    def load(self, **config):
        import importlib

        from .. import navigation
        for attr in ('menu', 'menu_items'):  # reload() keeps attributes the new run does not define
            navigation.__dict__.pop(attr, None)
        with override_settings(PLUGINS_CONFIG={'netbox_service_canvas': config}):
            return importlib.reload(navigation)

    def tearDown(self):
        self.load()

    def test_own_menu_by_default(self):
        navigation = self.load()
        self.assertTrue(hasattr(navigation, 'menu'))
        self.assertFalse(hasattr(navigation, 'menu_items'))

    def test_plugins_menu(self):
        navigation = self.load(top_level_menu=False)
        self.assertFalse(hasattr(navigation, 'menu'))
        self.assertEqual(
            [item.link for item in navigation.menu_items],
            [
                'plugins:netbox_service_canvas:canvas_list', 'plugins:netbox_service_canvas:application_list',
                'plugins:netbox_service_canvas:serviceconnection_list',
                'plugins:netbox_service_canvas:connectionhop_list',
            ],
        )


class CanvasShareImageTest(TestCase):
    """Public share image: created and revoked by users who may change the canvas, served without a login."""

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.canvas = Canvas.objects.create(name='Shared')
        group = CanvasGroup.objects.create(canvas=cls.canvas, name='Rack', x=-20, y=-40, width=600, height=300)
        CanvasNode.objects.create(canvas=cls.canvas, object=cls.o['device1'], x=20, y=40, group=group)
        CanvasNode.objects.create(canvas=cls.canvas, object=cls.o['device2'], x=400, y=0)
        CanvasNote.objects.create(canvas=cls.canvas, text='<b>note</b>', x=0, y=300)
        create_connection(cls.o['device1'], cls.o['device2'])

    def share_url(self):
        return reverse('plugins:netbox_service_canvas:canvas_share', kwargs={'pk': self.canvas.pk})

    def image_url(self, token):
        return reverse('plugins:netbox_service_canvas:canvas_share_image', args=[token])

    def create(self, token='x' * 32):
        from unittest import mock
        with mock.patch('netbox_service_canvas.sharing.new_token', return_value=(token, sharing.hash_token(token))):
            return self.client.post(self.share_url(), {'action': 'create'})

    def test_create_serve_revoke(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        self.assertHttpStatus(self.create(), 302)
        self.canvas.refresh_from_db()
        self.assertEqual(self.canvas.share_key, sharing.hash_token('x' * 32))  # only the hash is stored
        self.client.logout()
        response = self.client.get(self.image_url('x' * 32))
        self.assertHttpStatus(response, 200)
        self.assertEqual(response['Content-Type'], 'image/svg+xml')
        self.assertEqual(response['Cache-Control'], 'no-cache, max-age=0')
        svg = response.content.decode()
        self.assertIn('Device 1', svg)
        self.assertIn('M 220,28 L 400,28', svg)  # the connection, drawn from the saved layout
        self.assertNotIn('<b>', svg)
        self.assertRegex(svg.split('>', 1)[0], r'width="\d+" height="\d+" viewBox=')
        missing = self.client.get(self.image_url('y' * 32))
        self.assertHttpStatus(missing, 404)
        self.assertEqual(missing['Content-Type'], 'image/svg+xml')  # a placeholder, not a broken image
        self.assertIn(b'no longer valid', missing.content)
        self.client.force_login(self.user)
        self.client.post(self.share_url(), {'action': 'revoke'})
        self.client.logout()
        self.assertHttpStatus(self.client.get(self.image_url('x' * 32)), 404)

    def test_regenerate_stops_old_link(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        self.create('a' * 32)
        self.create('b' * 32)
        self.assertHttpStatus(self.client.get(self.image_url('a' * 32)), 404)
        self.assertHttpStatus(self.client.get(self.image_url('b' * 32)), 200)

    def test_link_shown_once_with_copy_button(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        self.create('c' * 32)
        page = self.client.get(self.canvas.get_absolute_url())
        self.assertContains(page, self.image_url('c' * 32))
        self.assertContains(page, 'nsc-share-copy')
        self.assertContains(page, 'id="nsc-share-width"')
        self.assertNotContains(self.client.get(self.canvas.get_absolute_url()), self.image_url('c' * 32))

    def test_width_parameter(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        self.create('d' * 32)
        svg = self.client.get(self.image_url('d' * 32) + '?width=500').content.decode()
        self.assertRegex(svg.split('>', 1)[0], r'width="500" height="\d+"')

    def test_portal_lines_in_image(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        other = Canvas.objects.create(name='Far side')
        CanvasNode.objects.create(canvas=other, object=self.o['vm1'], x=0, y=0)
        CanvasNode.objects.create(canvas=self.canvas, object=other, x=800, y=200)
        create_connection(self.o['device2'], self.o['vm1'])
        self.create('e' * 32)
        svg = self.client.get(self.image_url('e' * 32)).content.decode()
        self.assertIn('↗ VM 1', svg)

    def test_requires_change_permission(self):
        self.add_permissions('netbox_service_canvas.view_canvas')
        self.assertHttpStatus(self.create(), 404)
        self.canvas.refresh_from_db()
        self.assertEqual(self.canvas.share_key, '')

    def test_detail_page_panel(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas')
        response = self.client.get(self.canvas.get_absolute_url())
        self.assertContains(response, 'Create image link')


class CanvasTilesTest(TestCase):
    """The canvas list shows tiles by default and the regular table with ?view=table."""

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.canvas = Canvas.objects.create(name='Tiles', description='Two devices')
        CanvasNode.objects.create(canvas=cls.canvas, object=cls.o['device1'], x=0, y=0)

    def test_tiles_and_table(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'dcim.view_device')
        url = reverse('plugins:netbox_service_canvas:canvas_list')
        tiles = self.client.get(url)
        self.assertHttpStatus(tiles, 200)
        thumb = reverse('plugins:netbox_service_canvas:canvas_thumbnail', kwargs={'pk': self.canvas.pk})
        self.assertContains(tiles, thumb)
        self.assertContains(tiles, 'nsc-canvas-tiles')
        self.assertContains(tiles, '1 node')
        table = self.client.get(url + '?view=table')
        self.assertNotContains(table, 'nsc-canvas-tiles')
        self.assertContains(table, 'Tiles')

    def test_dashboard_widget(self):
        from django.test import RequestFactory

        from ..widgets import CanvasWidget

        request = RequestFactory().get('/')
        request.user = self.user
        widget = CanvasWidget(config={'canvas': str(self.canvas.pk)})
        self.assertEqual(widget.title, self.canvas.name)
        self.assertIsInstance(str(CanvasWidget()), str)  # NetBox renders the widget with str()
        self.assertNotIn('thumbnail.svg', widget.render(request))  # no view permission
        self.add_permissions('netbox_service_canvas.view_canvas')
        request.user = type(self.user).objects.get(pk=self.user.pk)  # fresh permission cache
        html = widget.render(request)
        thumb = reverse('plugins:netbox_service_canvas:canvas_thumbnail', kwargs={'pk': self.canvas.pk})
        self.assertIn(thumb, html)
        self.assertIn('theme=dark', html)
        self.assertIn(str(self.canvas.pk), dict(CanvasWidget.ConfigForm().fields['canvas'].choices))
        self.assertIn('No canvas selected', CanvasWidget(config={}).render(request))

    def test_thumbnail_requires_view_permission(self):
        thumb = reverse('plugins:netbox_service_canvas:canvas_thumbnail', kwargs={'pk': self.canvas.pk})
        self.assertHttpStatus(self.client.get(thumb), 404)
        self.add_permissions('netbox_service_canvas.view_canvas', 'dcim.view_device')
        response = self.client.get(thumb + '?width=480')
        self.assertHttpStatus(response, 200)
        self.assertIn(b'width="480"', response.content[:300])
        self.assertIn(b'Device 1', response.content)
        dark = self.client.get(thumb + '?theme=dark').content.decode()
        self.assertIn('#151f2c', dark)  # dark background
        self.assertNotIn('#151f2c', response.content.decode())


class CanvasRevisionsViewTest(TestCase):
    """The Revisions panel on the canvas page: save, restore and delete revisions."""

    @classmethod
    def setUpTestData(cls):
        cls.o = create_base_objects()
        cls.canvas = Canvas.objects.create(name='Revised')
        CanvasNode.objects.create(canvas=cls.canvas, object=cls.o['device1'], x=20, y=40)

    def post(self, **data):
        url = reverse('plugins:netbox_service_canvas:canvas_revisions', kwargs={'pk': self.canvas.pk})
        return self.client.post(url, data)

    def grant(self, *actions):
        self.add_permissions(
            'netbox_service_canvas.view_canvas', 'netbox_service_canvas.change_canvas', 'dcim.view_device',
            *[f'netbox_service_canvas.{a}_{m}' for a in ('view', 'add', 'change', 'delete')
              for m in ('canvasnode', 'canvasgroup', 'canvasnote', 'serviceconnection', 'connectionhop')],
            *[f'netbox_service_canvas.{a}_canvasrevision' for a in actions],
        )

    def test_save_list_restore_delete(self):
        self.grant('view', 'add', 'delete')
        self.assertHttpStatus(self.post(action='save', note='first cut'), 302)
        revision = CanvasRevision.objects.get(canvas=self.canvas)
        self.assertEqual((revision.number, revision.note, revision.author), (1, 'first cut', self.user.username))
        page = self.client.get(self.canvas.get_absolute_url())
        self.assertContains(page, 'first cut')
        self.assertContains(page, 'Save revision')
        node = self.canvas.nodes.get()
        node.x = 500
        node.save()
        self.assertHttpStatus(self.post(action='restore', revision=revision.pk), 302)
        node.refresh_from_db()
        self.assertEqual(node.x, 20)
        self.assertHttpStatus(self.post(action='delete', revision=revision.pk), 302)
        self.assertFalse(CanvasRevision.objects.exists())

    def test_save_needs_permission(self):
        self.add_permissions('netbox_service_canvas.view_canvas', 'netbox_service_canvas.add_canvasrevision')
        self.assertHttpStatus(self.post(action='save'), 302)
        self.assertFalse(CanvasRevision.objects.exists())
        self.assertNotContains(self.client.get(self.canvas.get_absolute_url()), 'Save revision')
