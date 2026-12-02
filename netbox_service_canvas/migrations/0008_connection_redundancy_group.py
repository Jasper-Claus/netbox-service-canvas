from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('netbox_service_canvas', '0007_canvas_link_nodes'),
    ]

    operations = [
        migrations.AddField(
            model_name='serviceconnection',
            name='redundancy_group',
            field=models.CharField(blank=True, max_length=50),
        ),
    ]
