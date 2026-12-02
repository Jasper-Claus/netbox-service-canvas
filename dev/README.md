# Dev environment: NetBox 4.7.6 with netbox-docker on an Ubuntu VM

This sets up NetBox **v4.7.6** for developing and testing on an **empty Ubuntu VM**, using netbox-docker release
**5.1.2** (image `netboxcommunity/netbox:v4.7.6-5.1.2`). The plugin is loaded straight from your working copy: NetBox
reloads Python changes on its own, no image rebuild needed.

```
Workstation (code)  ──scp/git──►  VM: ~/netbox-canvas   (plugin source)
                                  VM: ~/netbox-dev       (netbox-docker 5.1.2 + the dev files)
                                        ├─ netbox         (runserver, DEBUG, plugin mounted)
                                        ├─ netbox-worker
                                        ├─ postgres
                                        └─ redis / redis-cache (Valkey)
Browser  ──►  http://VM-IP:8000
```

## 0. VM

- Ubuntu Server 22.04 or 24.04, at least **2 vCPU, 4 GB RAM, 20 GB disk**
- SSH access, and port 8000 reachable from your workstation (`sudo ufw allow 8000/tcp` if ufw is on)

## 1. Install Docker (once)

Use Docker's own package source (https://docs.docker.com/engine/install/ubuntu/), then add yourself to the `docker`
group and log in again:

```bash
sudo usermod -aG docker "$USER"
docker run --rm hello-world   # after logging in again
```

## 2. Get the plugin code onto the VM

```bash
git clone https://github.com/sieteunoseis/netbox-canvas.git ~/netbox-canvas
```

No Node.js is needed on the VM: the built frontend is committed under `netbox_service_canvas/static/`.

## 3. Set up and start netbox-docker

```bash
cd ~/netbox-canvas
./dev/setup-vm.sh
```

The script does this (you can run the steps by hand):

```bash
git clone --depth 1 --branch 5.1.2 https://github.com/netbox-community/netbox-docker.git ~/netbox-dev
cp ~/netbox-canvas/dev/docker-compose.override.yml ~/netbox-dev/
cp ~/netbox-canvas/dev/plugins.py ~/netbox-dev/configuration/plugins.py
echo "PLUGIN_SRC=$HOME/netbox-canvas" > ~/netbox-dev/.env
cd ~/netbox-dev
docker compose build netbox      # dev image = official image + the plugin (editable install)
docker compose up -d             # first start runs all migrations, 2–5 minutes
```

Follow it with `docker compose logs -f netbox`; it is ready when `Starting development server at
http://0.0.0.0:8080/` appears. Then create an admin user and open **http://VM-IP:8000**:

```bash
docker compose exec netbox /opt/netbox/netbox/manage.py createsuperuser
```

| File | Purpose |
|---|---|
| `dev/Dockerfile.dev` | Official image plus `uv pip install -e` of the plugin |
| `dev/docker-compose.override.yml` | Plugin folder mounted, `DEBUG=true`, `runserver` instead of Granian, port 8000 |
| `dev/plugins.py` | `PLUGINS = ['netbox_service_canvas']` |

## 4. Sample data

```bash
cd ~/netbox-dev
docker compose exec -T netbox /opt/netbox/netbox/manage.py nbshell < ~/netbox-canvas/dev/demo_data.py
docker compose exec -T netbox /opt/netbox/netbox/manage.py nbshell < ~/netbox-canvas/dev/test_scenario.py
```

`demo_data.py` creates the canvas "Homelab" (devices `rick` and `nas`, VM `monitoring`, a few services and
connections). `test_scenario.py` creates the canvas "Test lab" (proxy chain, hops, redundancy, line styles) with a note
of things to try.

## 5. Tests

```bash
docker compose exec netbox /opt/netbox/netbox/manage.py test netbox_service_canvas --keepdb
```

## 6. Day to day

| Task | Command (in `~/netbox-dev`) |
|---|---|
| Update code | `git -C ~/netbox-canvas pull`, then `docker compose restart netbox netbox-worker`; reload the browser with Ctrl+F5. No `collectstatic` needed (DEBUG serves the files) |
| New migration | `docker compose exec netbox /opt/netbox/netbox/manage.py migrate` |
| Logs | `docker compose logs -f netbox` |
| Shell | `docker compose exec netbox /opt/netbox/netbox/manage.py nbshell` |
| After changing `pyproject.toml` | `docker compose build netbox && docker compose up -d` |
| Remove everything incl. database | `docker compose down -v` |

## 7. Problems

| Symptom | Cause / fix |
|---|---|
| `permission denied ... docker.sock` | Not logged in again after `usermod -aG docker` |
| `set PLUGIN_SRC in .env` | `~/netbox-dev/.env` is missing, see step 3 |
| `ImproperlyConfigured: Unable to import plugin` | Image built without the plugin: `docker compose build netbox` |
| `Plugin netbox_service_canvas does not provide a 'config' variable` | The container cannot read the code folder: `chmod -R a+rX ~/netbox-canvas`, then `docker compose up -d` |
| Editor without CSS/JS | `DEBUG` is not `true`; check the override file |
