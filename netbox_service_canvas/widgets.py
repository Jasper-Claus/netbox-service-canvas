"""Dashboard widget: the picture of a canvas on the NetBox home page."""

from django import forms
from django.template.loader import render_to_string
from django.utils.translation import gettext as _
from extras.dashboard.utils import register_widget
from extras.dashboard.widgets import DashboardWidget, WidgetConfigForm

from .models import Canvas


@register_widget
class CanvasWidget(DashboardWidget):
    """Shows a canvas as a live picture (light/dark like NetBox, animated lines and message path included)."""

    default_title = _('Canvas')
    description = _('Picture of a service canvas; click it to open the editor.')
    template_name = 'netbox_service_canvas/widgets/canvas.html'
    width = 6
    height = 4

    class ConfigForm(WidgetConfigForm):
        canvas = forms.ChoiceField(label=_('Canvas'), choices=())

        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            # The form has no request; names only, the picture itself is checked against the viewer's permissions
            self.fields['canvas'].choices = [('', '---------')] + [
                (str(c.pk), c.name) for c in Canvas.objects.order_by('name').only('pk', 'name')
            ]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # Untitled widget: use the canvas name
        if self.title == self.default_title and self.config.get('canvas'):
            name = Canvas.objects.filter(pk=self.config['canvas']).values_list('name', flat=True).first()
            if name:
                self.title = name

    def render(self, request):
        canvas = None
        if str(self.config.get('canvas') or '').isdigit():
            canvas = Canvas.objects.restrict(request.user, 'view').filter(pk=self.config['canvas']).first()
        return render_to_string(self.template_name, {'canvas': canvas, 'widget_id': self.id}, request=request)
