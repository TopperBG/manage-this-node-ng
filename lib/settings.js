'use strict';

/*
 * Runtime settings read from environment variables.
 * Everything here is optional; the defaults reproduce the behaviour of the
 * original application (config.json next to the app, port 3000, no auth).
 */

var path = require('path');

function bool(value, fallback) {
  if (value === undefined || value === '') {
    return fallback;
  }
  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

function int(value, fallback) {
  var n = parseInt(value, 10);
  return isNaN(n) ? fallback : n;
}

function load(env) {
  env = env || process.env;
  var appDir = path.resolve(__dirname, '..');

  var proxyPortBase = int(env.PROXY_PORT_BASE, 3100);

  return {
    appDir: appDir,
    configFile: path.resolve(env.CONFIG_FILE || path.join(appDir, 'config.json')),
    configTemplate: path.join(appDir, 'config.json.template'),

    // Domain for the auth cookie shared with proxied services (subdomain mode).
    authCookieDomain: env.AUTH_COOKIE_DOMAIN || '',

    // "port" (default): every proxied service gets its own port (PROXY_PORT_BASE + _id).
    // "subdomain": every proxied service gets its own host name (PROXY_SUBDOMAIN_TEMPLATE).
    // "off": no proxy, plain iframes as in the original application.
    proxyMode: (env.PROXY_MODE || 'port').toLowerCase(),
    proxyPortBase: proxyPortBase,
    // Port base the browser sees; differs from PROXY_PORT_BASE only when Docker maps ports differently.
    proxyPublicPortBase: int(env.PROXY_PUBLIC_PORT_BASE, proxyPortBase),
    proxyBindAddress: env.PROXY_BIND_ADDRESS || '',
    // e.g. "svc{id}.home.example.com"
    proxySubdomainTemplate: env.PROXY_SUBDOMAIN_TEMPLATE || '',
    proxyIgnoreTlsErrors: bool(env.PROXY_IGNORE_TLS_ERRORS, false),
    // Default for services whose "proxy" field is missing: auto | always | never.
    proxyDefault: (env.PROXY_DEFAULT || 'auto').toLowerCase(),
    frameCheckTimeoutMs: int(env.FRAME_CHECK_TIMEOUT_MS, 3000),

    trustProxy: env.TRUST_PROXY || '',
    commitsRepo: env.COMMITS_REPO || 'TopperBG/manage-this-node-ng'
  };
}

module.exports = { load: load, bool: bool, int: int };
