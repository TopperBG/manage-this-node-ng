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

Docker
------

1. Install [Docker](https://www.docker.com/).

2. Make a directory for the config file. An existing `config.json` can be copied into it.
   If it is empty, `config.json` is created from the template on the first start.

3. Build and run with Docker Compose (see `docker-compose.yml`):

```bash
docker compose up -d --build
```

Or with plain Docker:

```bash
docker build -t manage-this-node-ng .
docker run -d --name manage-this-node-ng \
  -p 3000:3000 -p 3101-3130:3101-3130 \
  -v <path to config folder>:/config \
  --restart always \
  manage-this-node-ng
```

The ranges `3101-3130` cover services with `_id` 1 to 30. Widen them if you use larger ids.
On Linux `--network host` avoids the port mappings altogether.

The container runs as root by default, like the previous image, so an existing `/config` volume keeps
working. Set `PUID` and `PGID` to run as another user; `/config` is then given to that user.

## Port Conflicts
If you run into a port conflict trying to run on 3000, for example if you're running
[Plex Requests](https://github.com/lokenx/plexrequests-meteor), it is simple to modify the port forwarding:

```-p 3001:3000```

The proxy ports must keep the same number on the host, or set `PROXY_PUBLIC_PORT_BASE` to the host numbers.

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
