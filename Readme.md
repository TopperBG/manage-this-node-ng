# manage-this-node-ng

NodeJS version of [Muximux](https://github.com/mescon/Muximux/) and [Managethis](https://github.com/Tenzinn3/Managethis)

Based on [manage-this-node](https://github.com/onedr0p/manage-this-node) by oneDr0p.

A landing page that shows your web apps in tabs. Version 1.0 keeps the same features and the same
`config.json`, and adds a built-in reverse proxy so apps that refuse to be shown in an iframe
(`X-Frame-Options`, CSP `frame-ancestors`, cross-site cookie problems) can be displayed.

Getting Started
---------------

### Prerequisites
- [Node.js](http://nodejs.org) 20 or newer, or [Docker](https://www.docker.com/)

### Installation

```bash
git clone https://github.com/TopperBG/manage-this-node-ng.git
cd manage-this-node-ng
npm ci
```

### Configuration

On the first start `config.json` is created from `config.json.template`.
Fill in the `port` you want to use if you don't want to use port `3000`.
Everything else can be handled when the app is running via the settings menu.

**Important note**: If you must change the `config.json` file by hand, restart the app to see the changes.

### Login

To protect the dashboard with a user name and password, set them in `config.json` and restart:

```json
"app": {
  "title": "My Sweet Services",
  "port": 3000,
  "version": 2,
  "auth": { "user": "admin", "password": "change-me" }
}
```

Leave either value empty to turn the login off. `BASIC_AUTH_USER` and `BASIC_AUTH_PASSWORD`
override the values in the file. The password is stored as plain text, so keep `config.json`
readable only by you.

Existing `config.json` files from older versions work unchanged. Older layouts are migrated
automatically, with a backup (`config.json.<version>.<timestamp>.bak`) written next to the file.

### Start the app

```bash
npm start
```

Open `localhost:3000` in your browser to see the app.

### Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `APP_TITLE` | from `config.json` | Page title (overrides the config) |
| `APP_PORT` | from `config.json`, else `3000` | Dashboard port (overrides the config) |
| `BASIC_AUTH_USER`, `BASIC_AUTH_PASSWORD` | from `config.json` (`app.auth`) | Basic auth credentials (override the config) |
| `CONFIG_FILE` | `./config.json` (`/config/config.json` in Docker) | Location of the config file |
| `PROXY_MODE` | `port` | `port`, `subdomain` or `off` (see below) |
| `PROXY_PORT_BASE` | `3100` | Port mode: service with `_id` N is served on port `PROXY_PORT_BASE + N` |
| `PROXY_PUBLIC_PORT_BASE` | `PROXY_PORT_BASE` | Port base the browser uses, if Docker maps the ports to other numbers |
| `PROXY_BIND_ADDRESS` | all interfaces | Address the proxy ports listen on |
| `PROXY_SUBDOMAIN_TEMPLATE` | unset | Subdomain mode: host name per service, e.g. `svc{id}.home.example.com` |
| `AUTH_COOKIE_DOMAIN` | unset | Subdomain mode with basic auth: parent domain, e.g. `home.example.com` |
| `PROXY_DEFAULT` | `auto` | Proxy setting for services that have none: `auto`, `always`, `never` |
| `PROXY_IGNORE_TLS_ERRORS` | `false` | Accept self-signed certificates of the services |
| `FRAME_CHECK_TIMEOUT_MS` | `3000` | Timeout of the automatic frame check |
| `TRUST_PROXY` | unset | Set when the dashboard runs behind a reverse proxy (`true`, a hop count or a subnet) |
| `COMMITS_REPO` | `TopperBG/manage-this-node-ng` | GitHub repository shown by the changelog |

```bash
BASIC_AUTH_USER=user BASIC_AUTH_PASSWORD=password npm start
```

Showing apps that block iframes
-------------------------------

Every service has a **Proxy** setting in the settings menu (stored as `"proxy"` in `config.json`):

- `auto` (default): the dashboard checks the service. If it sends `X-Frame-Options` or a CSP
  `frame-ancestors` rule, the tab loads through the proxy, otherwise directly as before.
- `always`: always through the proxy. Use it for apps that load but do not work in a frame,
  for example a login that fails because of cross-site cookies.
- `never`: always directly, exactly like the original application.

The proxy passes the app through unchanged and only rewrites headers: it removes the frame-blocking
headers and HSTS, points redirects to itself, and re-scopes cookies to itself. The app sees itself
at its own root, so absolute links, single-page-app routing and WebSockets keep working.

### Port mode (default)

The service with `_id` 14 is served on `http://<dashboard host>:3114/`. The proxy ports must be
reachable from the browser. They are same-site with the dashboard, so cookies work in the frame.

Port mode serves plain http. If the dashboard is opened over https, use subdomain mode.

### Subdomain mode

For a dashboard behind a reverse proxy with TLS. Point a wildcard DNS name and the reverse proxy at
the dashboard port, then set for example:

```bash
PROXY_MODE=subdomain
PROXY_SUBDOMAIN_TEMPLATE=svc{id}.home.example.com
AUTH_COOKIE_DOMAIN=home.example.com   # only with basic auth
TRUST_PROXY=true
```

The service with `_id` 14 is then served on `https://svc14.home.example.com/`. Every app gets its own
host, so cookies and local storage are fully separated.

### Security

With basic auth enabled, the dashboard sets an HttpOnly cookie after login and the proxy accepts only
requests that carry it. The cookie is not passed on to the apps. Without basic auth, anyone who can
reach the proxy ports can use the proxied apps, the same as anyone who can reach the dashboard.

Deploying on a server
---------------------

The server needs [Docker](https://docs.docker.com/engine/install/) with the Compose plugin, and Git.

### First deploy

```bash
git clone https://github.com/TopperBG/manage-this-node-ng.git
cd manage-this-node-ng
mkdir -p config
```

Put your `config.json` in `config/`. To start from scratch, leave the folder empty:
`config/config.json` is created from the template on the first start.

To require a login, set a user and a password in `config/config.json` (see [Login](#login)).
Do this before you open the ports to other machines.

Build and start:

```bash
docker compose up -d --build
```

Open `http://<server>:3000`.

### Ports and firewall

| Port | Used for |
| --- | --- |
| `3000` | The dashboard |
| `3101`-`3130` | Proxied services: service with `_id` N uses port `3100 + N` |

Allow these ports from the machines that use the dashboard, for example with ufw:

```bash
sudo ufw allow 3000/tcp
sudo ufw allow 3101:3130/tcp
```

If a service has an `_id` above 30, widen the range in `docker-compose.yml` and in the firewall.
The proxy ports must have the same number on the host as in the container, or set
`PROXY_PUBLIC_PORT_BASE` to the host numbers.

If port 3000 is taken on the host, change only the left side of the mapping, e.g. `"3001:3000"`.

### Updating

```bash
cd manage-this-node-ng
git pull
docker compose up -d --build
docker image prune -f
```

`config/` is not tracked by Git, so updates do not change your settings.

If the history on GitHub was rewritten (force push), `git pull` fails. Then run instead:

```bash
git fetch
git reset --hard origin/master
docker compose up -d --build
```

### Moving from the old manage-this-node container

1. Stop and remove the old container. It uses the same ports:

   ```bash
   docker rm -f manage-this-node
   ```

2. Copy the old config folder (the one mounted at `/config`) to `manage-this-node-ng/config/`.
   The old `config.json` works as it is.

3. Start the new container with `docker compose up -d --build`.

### Logs, status and backup

```bash
docker compose logs -f          # logs, including which services go through the proxy
docker compose ps               # status and health check
docker compose restart          # needed after editing config/config.json by hand
```

To back up, copy `config/config.json`.

### Running as a non-root user

The container runs as root by default, like the previous image, so an existing `/config` volume keeps
working. To run as another user, set `PUID` and `PGID` in `docker-compose.yml`. `config/` is then
given to that user.

### Behind a reverse proxy with HTTPS

In port mode the proxied services are plain http on their own ports. Browsers block them inside a
dashboard opened over https. To serve everything over https, use [subdomain mode](#subdomain-mode):

1. Create a wildcard DNS record, e.g. `*.home.example.com`, pointing to the server.
2. Point the reverse proxy for `home.example.com` and `*.home.example.com` to port 3000. It must pass
   the `Host` header through, and support WebSockets.
3. Set in `docker-compose.yml`:

   ```yaml
   environment:
     - PROXY_MODE=subdomain
     - PROXY_SUBDOMAIN_TEMPLATE=svc{id}.home.example.com
     - AUTH_COOKIE_DOMAIN=home.example.com
     - TRUST_PROXY=true
   ```

4. Remove the `3101-3130` port mapping; only port 3000 is used.

An nginx example:

```nginx
server {
    listen 443 ssl;
    server_name home.example.com *.home.example.com;
    # ssl_certificate ...; ssl_certificate_key ...;   (a wildcard certificate)

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
```

### Without Compose

```bash
docker build -t manage-this-node-ng .
docker run -d --name manage-this-node-ng \
  -p 3000:3000 -p 3101-3130:3101-3130 \
  -v "$PWD/config":/config \
  --restart unless-stopped \
  manage-this-node-ng
```

On Linux, `--network host` instead of the `-p` options avoids the port mappings.

Running forever without Docker
------------------------------

```bash
npm install forever -g
forever start ./bin/www
forever stop ./bin/www
```

Development
-----------

```bash
npm test
```

Additional Information
---------------

### Contributing
Feel free to fork this and submit a PR with your code changes.

### Notes
It is strongly advised to use basic auth if this WebApp is open to the outside world.
Your URLs (and passwords) are exposed in the HTML source.

### Known Issues
- Problem: Nothing is displaying, Solution: Disable Adblock/uBlock and Ghostery/Privacy Badger for the website.
- Apps whose pages contain absolute links to their own address still load those links directly.
- Cookies whose names start with `__Secure-` or `__Host-` need https: use subdomain mode with TLS.
- In port mode, apps on the same host share cookies with the same name. Use subdomain mode if two apps log each other out.
