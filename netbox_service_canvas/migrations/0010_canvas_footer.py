from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ('netbox_service_canvas', '0009_canvas_share_key'),
    ]

    operations = [
        # db_default: an older plugin version on a shared database can still create canvases
        migrations.AddField(
            model_name='canvas',
            name='show_footer',
            field=models.BooleanField(db_default=False, default=False),
        ),
        migrations.CreateModel(
            name='CanvasRevision',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False)),
                ('created', models.DateTimeField(auto_now_add=True, null=True)),
                ('last_updated', models.DateTimeField(auto_now=True, null=True)),
                ('number', models.PositiveIntegerField(editable=False)),
                ('note', models.CharField(blank=True, max_length=200)),
                ('author', models.CharField(blank=True, editable=False, max_length=150)),
                ('content', models.JSONField(default=dict, editable=False)),
                ('canvas', models.ForeignKey(
                    on_delete=django.db.models.deletion.CASCADE, related_name='revisions',
                    to='netbox_service_canvas.canvas',
                )),
            ],
            options={
                'ordering': ('canvas', '-number'),
                'constraints': [models.UniqueConstraint(
                    fields=('canvas', 'number'), name='netbox_service_canvas_canvasrevision_unique_canvas_number',
                )],
            },
        ),
    ]
