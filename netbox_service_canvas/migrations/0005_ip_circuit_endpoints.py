import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('contenttypes', '0002_remove_content_type_name'),
        ('netbox_service_canvas', '0004_network_nodes'),
    ]

    operations = [
        migrations.AlterField(
            model_name='canvasnode',
            name='object_type',
            field=models.ForeignKey(limit_choices_to=models.Q(models.Q(('app_label', 'ipam'), ('model', 'service')), models.Q(('app_label', 'dcim'), ('model', 'device')), models.Q(('app_label', 'virtualization'), ('model', 'virtualmachine')), models.Q(('app_label', 'netbox_service_canvas'), ('model', 'application')), models.Q(('app_label', 'ipam'), ('model', 'ipaddress')), models.Q(('app_label', 'circuits'), ('model', 'circuit')), models.Q(('app_label', 'ipam'), ('model', 'prefix')), models.Q(('app_label', 'ipam'), ('model', 'vlan')), _connector='OR'), on_delete=django.db.models.deletion.PROTECT, related_name='+', to='contenttypes.contenttype'),
        ),
        migrations.AlterField(
            model_name='connectionhop',
            name='object_type',
            field=models.ForeignKey(limit_choices_to=models.Q(models.Q(('app_label', 'ipam'), ('model', 'service')), models.Q(('app_label', 'dcim'), ('model', 'interface')), models.Q(('app_label', 'virtualization'), ('model', 'vminterface')), models.Q(('app_label', 'ipam'), ('model', 'vlan')), models.Q(('app_label', 'ipam'), ('model', 'vrf')), models.Q(('app_label', 'ipam'), ('model', 'prefix')), models.Q(('app_label', 'ipam'), ('model', 'ipaddress')), models.Q(('app_label', 'vpn'), ('model', 'tunnel')), models.Q(('app_label', 'dcim'), ('model', 'device')), models.Q(('app_label', 'virtualization'), ('model', 'virtualmachine')), models.Q(('app_label', 'circuits'), ('model', 'circuit')), _connector='OR'), on_delete=django.db.models.deletion.PROTECT, related_name='+', to='contenttypes.contenttype'),
        ),
        migrations.AlterField(
            model_name='serviceconnection',
            name='source_type',
            field=models.ForeignKey(limit_choices_to=models.Q(models.Q(('app_label', 'ipam'), ('model', 'service')), models.Q(('app_label', 'dcim'), ('model', 'device')), models.Q(('app_label', 'virtualization'), ('model', 'virtualmachine')), models.Q(('app_label', 'netbox_service_canvas'), ('model', 'application')), models.Q(('app_label', 'ipam'), ('model', 'ipaddress')), models.Q(('app_label', 'circuits'), ('model', 'circuit')), _connector='OR'), on_delete=django.db.models.deletion.PROTECT, related_name='+', to='contenttypes.contenttype'),
        ),
        migrations.AlterField(
            model_name='serviceconnection',
            name='target_type',
            field=models.ForeignKey(limit_choices_to=models.Q(models.Q(('app_label', 'ipam'), ('model', 'service')), models.Q(('app_label', 'dcim'), ('model', 'device')), models.Q(('app_label', 'virtualization'), ('model', 'virtualmachine')), models.Q(('app_label', 'netbox_service_canvas'), ('model', 'application')), models.Q(('app_label', 'ipam'), ('model', 'ipaddress')), models.Q(('app_label', 'circuits'), ('model', 'circuit')), _connector='OR'), on_delete=django.db.models.deletion.PROTECT, related_name='+', to='contenttypes.contenttype'),
        ),
    ]
