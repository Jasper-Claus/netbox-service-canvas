# Applications can run in a cluster as a whole (e.g. a Kubernetes workload), and the custom objects that hold Kubernetes
# clusters, nodes and namespaces can be placed on a canvas (limit_choices_to only, no database change)

import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("contenttypes", "0002_remove_content_type_name"),
        ("netbox_service_canvas", "0014_application_criticality_node_color"),
    ]

    operations = [
        migrations.AddField(
            model_name="application",
            name="cluster",
            field=models.ForeignKey(
                blank=True,
                help_text="For applications that run in a cluster as a whole, e.g. a Kubernetes workload or namespace",
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="service_canvas_applications",
                to="virtualization.cluster",
                verbose_name="cluster",
            ),
        ),
        migrations.AlterField(
            model_name="canvasnode",
            name="object_type",
            field=models.ForeignKey(
                limit_choices_to=models.Q(
                    models.Q(("app_label", "ipam"), ("model", "service")),
                    models.Q(("app_label", "dcim"), ("model", "device")),
                    models.Q(("app_label", "virtualization"), ("model", "virtualmachine")),
                    models.Q(("app_label", "netbox_service_canvas"), ("model", "application")),
                    models.Q(("app_label", "ipam"), ("model", "ipaddress")),
                    models.Q(("app_label", "circuits"), ("model", "circuit")),
                    models.Q(("app_label", "netbox_endpoints"), ("model", "endpoint")),
                    models.Q(("app_label", "ipam"), ("model", "prefix")),
                    models.Q(("app_label", "ipam"), ("model", "vlan")),
                    models.Q(("app_label", "virtualization"), ("model", "cluster")),
                    models.Q(("app_label", "netbox_service_canvas"), ("model", "canvas")),
                    models.Q(("app_label", "netbox_vitalqip"), ("model", "dnsrecord")),
                    models.Q(("app_label", "netbox_custom_objects"), ("model__startswith", "table")),
                    _connector="OR",
                ),
                on_delete=django.db.models.deletion.PROTECT,
                related_name="+",
                to="contenttypes.contenttype",
            ),
        ),
    ]
