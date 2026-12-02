from django import template

register = template.Library()


@register.simple_tag(takes_context=True)
def canvas_querystring(context, **kwargs):
    """
    The current query string with some parameters set or (with None) removed, e.g. for paging links.

    Own tag because NetBox 4.5/4.6 ship a `querystring` that needs the request as first argument, while NetBox 4.7
    uses Django's built-in one without it.
    """
    request = context.get('request')
    querydict = request.GET.copy() if request is not None else {}
    for key, value in kwargs.items():
        if value is not None:
            querydict[key] = str(value)
        elif key in querydict:
            querydict.pop(key)
    query = querydict.urlencode(safe='/') if querydict else ''
    return f'?{query}' if query else '?'
