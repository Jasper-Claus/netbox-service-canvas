from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('netbox_service_canvas', '0008_connection_redundancy_group'),
    ]

    operations = [
        migrations.AddField(
            model_name='canvas',
            name='share_key',
            field=models.CharField(blank=True, db_index=True, editable=False, max_length=64),
        ),
    ]
