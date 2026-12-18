## Changelog

### v1.0.0
- Rewritten for Node.js 20+ and Express 5, no CDN dependencies (Bootstrap 3, Font Awesome 4 and jQuery served locally)
- Built-in reverse proxy for apps that block iframes (X-Frame-Options, CSP frame-ancestors), with WebSocket support
- New per-service "Proxy" setting (auto / always / never); config.json stays compatible
- `CONFIG_FILE` environment variable; Docker image builds from the local source, with a health check and docker-compose.yml
- Changelog modal uses the GitHub API instead of scraping the web page
- Settings form rejects cross-origin posts
- New app icon and web app manifest; removed unused images and scripts
- Login (basic auth) user and password can be set in config.json under "app.auth"

### v8-15-16
- Switched to Bootsrap 1 bar nav with a hamburger button

### v0.1.1
- In App configuration
- Fixed full screen showing tabs
- Added more documentation

### v0.1.0
- Initial release
