# Releasing

Publishing runs from `.github/workflows/release.yml` when a `v*` tag is pushed: it checks that the tag matches
`pyproject.toml` and `netbox_service_canvas/__init__.py`, creates the GitHub release from the CHANGELOG section and
uploads to PyPI with *Trusted Publishing* (no API token stored).

## One-time setup

1. [pypi.org → Account → Publishing](https://pypi.org/manage/account/publishing/) → **Add a new pending publisher**
   (GitHub): project `netbox-canvas`, owner `sieteunoseis`, repository `netbox-canvas`, workflow `release.yml`,
   environment `pypi`.
2. GitHub: **Settings → Environments → New environment** → `pypi`.

## Each release

1. Bump the version in `pyproject.toml` and `netbox_service_canvas/__init__.py`, add the CHANGELOG section.
2. Rebuild the frontend (`cd frontend && npm test && npm run build`) and commit the bundle.
3. Push `main`, wait for CI, then tag:

```bash
git tag vX.Y.Z && git push origin vX.Y.Z
```
