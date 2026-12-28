from django.db import models
from django.urls import reverse
from django.utils.translation import gettext_lazy as _

from netbox.models import PrimaryModel

from ..choices import ApplicationCriticalityChoices, ApplicationIconChoices, ApplicationStatusChoices

__all__ = (
    'Application',
)


class Application(PrimaryModel):
    """
    A piece of software as users know it (e.g. "Grafana", "Paperless"). An application is made up of one or more
    NetBox services; the hosts it runs on follow from those services (Service.parent). The link lives on this plugin's
    side as a many-to-many relation, so NetBox core models stay untouched.
    """
    name = models.CharField(
        verbose_name=_('name'),
        max_length=100,
        unique=True,
    )
    status = models.CharField(
        verbose_name=_('status'),
        max_length=50,
        choices=ApplicationStatusChoices,
        default=ApplicationStatusChoices.STATUS_ACTIVE,
    )
    criticality = models.CharField(
        verbose_name=_('criticality'),
        max_length=20,
        choices=ApplicationCriticalityChoices,
        blank=True,
        help_text=_('How much an outage hurts; weights the SPOF ranking of the impact analysis'),
    )
    version = models.CharField(
        verbose_name=_('version'),
        max_length=50,
        blank=True,
    )
    web_url = models.URLField(
        verbose_name=_('URL'),
        max_length=200,
        blank=True,
        help_text=_('Where users reach the application, e.g. https://grafana.example.com'),
    )
    icon = models.CharField(
        verbose_name=_('icon'),
        max_length=50,
        choices=ApplicationIconChoices,
        blank=True,
        help_text=_('Icon shown on the canvas'),
    )
    services = models.ManyToManyField(
        to='ipam.Service',
        related_name='service_canvas_applications',
        blank=True,
        verbose_name=_('services'),
    )

    cluster = models.ForeignKey(
        to='virtualization.Cluster',
        on_delete=models.SET_NULL,
        related_name='service_canvas_applications',
        blank=True,
        null=True,
        verbose_name=_('cluster'),
        help_text=_('For applications that run in a cluster as a whole, e.g. a Kubernetes workload or namespace'),
    )

    clone_fields = ('status', 'criticality', 'version', 'icon', 'cluster')

    class Meta:
        ordering = ('name',)
        verbose_name = _('application')
        verbose_name_plural = _('applications')

    def __str__(self):
        return self.name

    def get_absolute_url(self):
        return reverse('plugins:netbox_service_canvas:application', args=[self.pk])

    def get_status_color(self):
        return ApplicationStatusChoices.colors.get(self.status)

    def get_criticality_color(self):
        return ApplicationCriticalityChoices.colors.get(self.criticality)
