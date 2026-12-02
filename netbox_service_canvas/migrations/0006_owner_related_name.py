from django.db import migrations


# Intentionally empty. The NetBox Canvas fork recorded NetBox 4.7's related_name='+' on the inherited owner field
# here; this plugin supports NetBox 4.5 to 4.7, so the state is left as on 4.5 (no database change either way).
# The migration is kept so the numbering matches the fork and installs that came from it.
class Migration(migrations.Migration):

    dependencies = [
        ('netbox_service_canvas', '0005_ip_circuit_endpoints'),
    ]

    operations = []
