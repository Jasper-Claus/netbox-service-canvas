"""
Icons for device and VM nodes (Material Design Icons, bundled with NetBox): devices by their role, VMs by their
platform. The plugin setting `role_icons` ({role slug: "mdi-…"}) overrides the guess for any role.
NetBox's icon set has no vendor logos (Cisco, Juniper, …); the manufacturer is shown as text instead.
"""
from netbox.plugins import get_plugin_config

# First keyword found in the role slug or name wins (order matters: "voice-gateway" before "gateway")
ROLE_KEYWORDS = (
    # Application roles that only sound like network gear ("UCCE Router", "CUCM Publisher", …) are servers
    (('ucce', 'cucm', 'cuc', 'cer', 'cvp', 'cuic', 'finesse', 'vvb', 'vocera', 'spok', 'application', 'server'),
     'mdi-server'),
    (('firewall', 'fw', 'asa', 'palo'), 'mdi-wall-fire'),
    (('load-balancer', 'loadbalancer', 'netscaler', 'adc', 'f5'), 'mdi-scale-balance'),
    (('voice-gateway', 'vgw', 'agw', 'cube', 'sbc'), 'mdi-phone-voip'),
    (('wireless-controller', 'wlc'), 'mdi-access-point-network'),
    (('access-point', 'wireless-ap', 'ap'), 'mdi-access-point'),
    (('badge',), 'mdi-badge-account-horizontal-outline'),
    (('phone',), 'mdi-deskphone'),
    (('router', 'gateway', 'wan', 'edge'), 'mdi-router'),
    (('switch',), 'mdi-switch'),
    (('hypervisor', 'esx', 'ahv', 'nutanix'), 'mdi-server-network'),
    (('storage', 'nas', 'san'), 'mdi-nas'),
    (('camera', 'cctv'), 'mdi-cctv'),
    (('printer',), 'mdi-printer'),
    (('ups', 'pdu', 'power'), 'mdi-power-plug-outline'),
    (('console',), 'mdi-console'),
)

PLATFORM_KEYWORDS = (
    (('windows',), 'mdi-microsoft-windows'),
    (('ubuntu',), 'mdi-ubuntu'),
    (('red hat', 'redhat', 'rhel'), 'mdi-redhat'),
    (('debian',), 'mdi-debian'),
    (('centos',), 'mdi-centos'),
    (('linux', 'photon', 'rocky', 'alma'), 'mdi-linux'),
)


def _match(text, table):
    words = text.lower().replace('_', '-')
    for keywords, icon in table:
        for keyword in keywords:
            # short keywords must be a whole word ("ap" must not match "application")
            if len(keyword) <= 3:
                if keyword in words.replace(' ', '-').split('-'):
                    return icon
            elif keyword in words:
                return icon
    return None


def device_icon(device):
    role = getattr(device, 'role', None) if getattr(device, 'role_id', None) else None
    if role is not None:
        custom = (get_plugin_config('netbox_service_canvas', 'role_icons') or {}).get(role.slug)
        if custom:
            return str(custom)
        guess = _match(f'{role.slug} {role.name}', ROLE_KEYWORDS)
        if guess:
            return guess
    platform = getattr(device, 'platform', None) if getattr(device, 'platform_id', None) else None
    return (platform and _match(f'{platform.slug} {platform.name}', PLATFORM_KEYWORDS)) or 'mdi-server'


def vm_icon(vm):
    platform = getattr(vm, 'platform', None) if getattr(vm, 'platform_id', None) else None
    return (platform and _match(f'{platform.slug} {platform.name}', PLATFORM_KEYWORDS)) or 'mdi-monitor'
