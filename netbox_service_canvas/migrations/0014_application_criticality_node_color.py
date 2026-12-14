# Applications get a criticality (weights the SPOF ranking), canvas nodes a colour (networks and their
# "member of" lines)

import utilities.fields
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("netbox_service_canvas", "0013_cluster_nodes_collapsed_groups"),
    ]

    operations = [
        migrations.AddField(
            model_name="application",
            name="criticality",
            field=models.CharField(
                blank=True,
                help_text="How much an outage hurts; weights the SPOF ranking of the impact analysis",
                max_length=20,
                verbose_name="criticality",
            ),
        ),
        migrations.AddField(
            model_name="canvasnode",
            name="color",
            field=utilities.fields.ColorField(blank=True, max_length=6, verbose_name="color"),
        ),
    ]
