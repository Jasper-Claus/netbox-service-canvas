from types import SimpleNamespace

from django.test import SimpleTestCase, override_settings

from ..icons import device_icon, vm_icon


def device(role_slug=None, role_name='', platform=None):
    role = SimpleNamespace(slug=role_slug, name=role_name) if role_slug else None
    return SimpleNamespace(role=role, role_id=1 if role else None, platform=platform,
                           platform_id=1 if platform else None)


class IconTest(SimpleTestCase):
    def test_roles(self):
        cases = {
            ('core-router', 'Core Router'): 'mdi-router',
            ('access-switch', 'Access Switch'): 'mdi-switch',
            ('voice-switch', 'Voice Switch'): 'mdi-switch',
            ('voice-gateway', 'Voice Gateway'): 'mdi-phone-voip',
            ('firewall', 'Firewall'): 'mdi-wall-fire',
            ('load-balancer', 'Load Balancer'): 'mdi-scale-balance',
            ('wireless-controller', 'Wireless Controller'): 'mdi-access-point-network',
            ('ap', 'AP'): 'mdi-access-point',
            ('hypervisor', 'Hypervisor'): 'mdi-server-network',
            ('ucce-router', 'UCCE Router'): 'mdi-server',  # an application role, not network gear
            ('application-server', 'Application Server'): 'mdi-server',
            ('wireless-voice-badge', 'Wireless Voice Badge'): 'mdi-badge-account-horizontal-outline',
        }
        for (slug, name), icon in cases.items():
            self.assertEqual(device_icon(device(slug, name)), icon, slug)

    @override_settings(PLUGINS_CONFIG={'netbox_service_canvas': {'role_icons': {'voice-gateway': 'mdi-router'}}})
    def test_role_override(self):
        self.assertEqual(device_icon(device('voice-gateway', 'Voice Gateway')), 'mdi-router')

    def test_platforms(self):
        win = SimpleNamespace(slug='windows-server-2022', name='Windows Server 2022')
        self.assertEqual(vm_icon(SimpleNamespace(platform=win, platform_id=1)), 'mdi-microsoft-windows')
        rhel = SimpleNamespace(slug='rhel-9', name='RHEL 9')
        self.assertEqual(vm_icon(SimpleNamespace(platform=rhel, platform_id=1)), 'mdi-redhat')
        self.assertEqual(vm_icon(SimpleNamespace(platform=None, platform_id=None)), 'mdi-monitor')
        self.assertEqual(device_icon(device(platform=rhel)), 'mdi-redhat')
        self.assertEqual(device_icon(device()), 'mdi-server')
