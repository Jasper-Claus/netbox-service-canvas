"""
Public share image of a canvas: an SVG at /plugins/service-canvas/share/<token>.svg that works without a login, e.g.
to embed in a wiki or Jira page (the viewer's browser loads it on every page view, so it is always current).

Only the SHA-256 of the token is stored (Canvas.share_key), so the token is not in the API or the changelog; it is
shown once when the link is created. Regenerating replaces it, revoking clears it.
"""
import hashlib
import secrets


def hash_token(token):
    return hashlib.sha256(token.encode()).hexdigest()


def new_token():
    """A new random token and its hash."""
    token = secrets.token_urlsafe(24)
    return token, hash_token(token)
