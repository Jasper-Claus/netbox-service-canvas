import django.db.models.deletion
from django.db import migrations, models


# Canvases can be placed on other canvases as links (limit_choices_to only, no database change)
class Migration(migrations.Migration):

    dependencies = [
        ('contenttypes', '0002_remove_content_type_name'),
        ('netbox_service_canvas', '0006_owner_related_name'),
    ]

    operations = [
        migrations.AlterField(
            model_name='canvasnode',
            name='object_type',
            field=models.ForeignKey(limit_choices_to=models.Q(models.Q(('app_label', 'ipam'), ('model', 'service')), models.Q(('app_label', 'dcim'), ('model', 'device')), models.Q(('app_label', 'virtualization'), ('model', 'virtualmachine')), models.Q(('app_label', 'netbox_service_canvas'), ('model', 'application')), models.Q(('app_label', 'ipam'), ('model', 'ipaddress')), models.Q(('app_label', 'circuits'), ('model', 'circuit')), models.Q(('app_label', 'ipam'), ('model', 'prefix')), models.Q(('app_label', 'ipam'), ('model', 'vlan')), models.Q(('app_label', 'netbox_service_canvas'), ('model', 'canvas')), _connector='OR'), on_delete=django.db.models.deletion.PROTECT, related_name='+', to='contenttypes.contenttype'),
        ),
    ]
