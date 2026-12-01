import django.db.models.deletion
from django.db import migrations, models


# NetBox 4.7 sets related_name='+' on the inherited owner field (state only, no database change). This fork
# supports NetBox 4.7 only, so the state is recorded here.
class Migration(migrations.Migration):

    dependencies = [
        ('netbox_service_canvas', '0005_ip_circuit_endpoints'),
        ('users', '0016_default_ordering_indexes'),
    ]

    operations = [
        migrations.AlterField(
            model_name='application',
            name='owner',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name='+', to='users.owner'),
        ),
        migrations.AlterField(
            model_name='canvas',
            name='owner',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name='+', to='users.owner'),
        ),
        migrations.AlterField(
            model_name='serviceconnection',
            name='owner',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name='+', to='users.owner'),
        ),
    ]
