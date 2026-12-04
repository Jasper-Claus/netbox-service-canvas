import os
from functools import lru_cache

from django import template
from django.contrib.staticfiles import finders
from django.templatetags.static import static

from .. import __version__

register = template.Library()


@lru_cache(maxsize=None)
def _stamp(path):
    """Plugin version plus file time, so browsers load a rebuilt bundle (same file name) instead of a cached one."""
    found = finders.find(path)
    mtime = int(os.path.getmtime(found)) if found else 0
    return f"{__version__}-{mtime}"


@register.simple_tag
def canvas_asset(path):
    """URL of a static file of this plugin with a cache-busting query string."""
    return f"{static(path)}?v={_stamp(path)}"
