'use strict';

/*
 * Decides, per service, whether its iframe loads the URL directly or through the proxy,
 * and runs the proxy listeners.
 *
 * Per-service "proxy" field (missing = PROXY_DEFAULT, "auto" unless set):
 *   never  - plain iframe with the configured URL (original behaviour)
 *   always - always through the proxy
 *   auto   - through the proxy only when the service forbids framing
 *            (X-Frame-Options / CSP frame-ancestors), or when the dashboard is on
 *            https and the service is on http (mixed content) and the proxy is on https.
 *
 * Proxy modes (PROXY_MODE):
 *   port      - service with _id N is served on port PROXY_PORT_BASE + N of the dashboard host
 *   subdomain - service with _id N is served on PROXY_SUBDOMAIN_TEMPLATE with {id} = N,
 *               through the dashboard's own port (needs wildcard DNS / reverse proxy)
 *   off       - no proxy
 */

var http = require('http');

var frameCheck = require('./frame-check');
var normalizeProxy = require('./config').normalizeProxy;
var escapeHtml = require('./proxy').escapeHtml;

var CHECK_TTL_MS = 10 * 60 * 1000;
var MAX_ID = 1000;

function targetUrl(service) {
  if (!service || !service.url) {
    return null;
  }
  try {
    var url = new URL(service.url);
    return (url.protocol === 'http:' || url.protocol === 'https:') ? url : null;
  } catch (e) {
    return null;
  }
}

function numericId(service) {
  var id = Number(service._id);
  return Number.isInteger(id) && id >= 0 && id < MAX_ID ? id : null;
}

function templateRegex(template) {
  var escaped = template.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('^' + escaped.replace('\\{id\\}', '(\\d+)') + '$');
}

function hostPort(hostHeader) {
  var m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(String(hostHeader || ''));
  return m ? { host: m[1].toLowerCase(), port: m[2] || '' } : { host: '', port: '' };
}

function Services(options) {
  this.settings = options.settings;
  this.config = options.config;
  this.proxy = options.proxy;
  this.auth = options.auth;
  this.mode = ['port', 'subdomain', 'off'].indexOf(this.settings.proxyMode) === -1 ?
    'port' : this.settings.proxyMode;

  if (this.mode === 'subdomain') {
    if (!/\{id\}/.test(this.settings.proxySubdomainTemplate)) {
      console.warn('PROXY_MODE=subdomain needs PROXY_SUBDOMAIN_TEMPLATE with {id}; proxy disabled');
      this.mode = 'off';
    } else {
      this.hostRegex = templateRegex(this.settings.proxySubdomainTemplate);
    }
  }

  this.checks = new Map();      // url -> { result, at, pending }
  this.listeners = new Map();   // port -> { server, serviceId }
}

Services.prototype.find = function (id) {
  return this.config.services().find(function (s) { return String(s._id) === String(id); });
};

Services.prototype.policy = function (service) {
  return normalizeProxy(service.proxy) || normalizeProxy(this.settings.proxyDefault) || 'auto';
};

// Can this service be proxied at all in the current mode?
Services.prototype.proxiable = function (service) {
  return this.mode !== 'off' && this.policy(service) !== 'never' &&
    targetUrl(service) !== null && numericId(service) !== null;
};

/* ---------- auto detection ---------- */

Services.prototype.check = function (url) {
  var self = this;
  var entry = this.checks.get(url);
  var fresh = entry && entry.result && (Date.now() - entry.at) < CHECK_TTL_MS;
  if (fresh) {
    return Promise.resolve(entry.result);
  }
  if (entry && entry.pending) {
    return entry.pending;
  }
  var pending = frameCheck.check(url, {
    timeoutMs: this.settings.frameCheckTimeoutMs,
    ignoreTlsErrors: this.settings.proxyIgnoreTlsErrors
  }).then(function (result) {
    self.checks.set(url, { result: result, at: Date.now() });
    if (result.blocked) {
      console.log('frame check: ' + url + ' blocks framing (' + result.reason + '), using proxy');
    }
    return result;
  });
  this.checks.set(url, { result: entry && entry.result, at: entry ? entry.at : 0, pending: pending });
  // Stale result: answer with it now, refresh in the background.
  return entry && entry.result ? Promise.resolve(entry.result) : pending;
};

Services.prototype.clearChecks = function () {
  this.checks.clear();
};

// Warm the cache so the first page load does not wait.
Services.prototype.checkAll = function () {
  var self = this;
  return Promise.all(this.config.services().filter(function (s) {
    return self.proxiable(s) && self.policy(s) === 'auto';
  }).map(function (s) { return self.check(s.url); }));
};

/* ---------- URLs for the page ---------- */

Services.prototype.proxyOrigin = function (service, req) {
  var id = numericId(service);
  if (this.mode === 'port') {
    return 'http://' + req.hostname + ':' + (this.settings.proxyPublicPortBase + id);
  }
  var hp = hostPort(req.get('host'));
  var host = this.settings.proxySubdomainTemplate.replace('{id}', String(id));
  return req.protocol + '://' + host + (hp.port ? ':' + hp.port : '');
};

Services.prototype.wantsProxy = function (service, req) {
  if (!this.proxiable(service)) {
    return Promise.resolve(false);
  }
  if (this.policy(service) === 'always') {
    return Promise.resolve(true);
  }
  var target = targetUrl(service);
  if (req.protocol === 'https' && target.protocol === 'http:' && this.mode === 'subdomain') {
    return Promise.resolve(true);
  }
  return this.check(service.url).then(function (result) { return result.blocked; });
};

// Resolves the URL each iframe should load.
Services.prototype.frameSrc = function (service, req) {
  var self = this;
  return this.wantsProxy(service, req).then(function (useProxy) {
    if (!useProxy) {
      return { src: service.url, proxied: false };
    }
    var target = targetUrl(service);
    return {
      src: self.proxyOrigin(service, req) + target.pathname + target.search + target.hash,
      proxied: true
    };
  });
};

/* ---------- request dispatch ---------- */

Services.prototype.handle = function (service, req, res) {
  if (!this.auth.allowsProxy(req)) {
    res.writeHead(401, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><meta charset="utf-8"><body style="font:14px sans-serif">' +
      'Not signed in. Open the dashboard first.</body>');
    return;
  }
  if (!service || !this.proxiable(service)) {
    res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><meta charset="utf-8"><body style="font:14px sans-serif">' +
      'No proxied service here' + (service ? ': ' + escapeHtml(service.name) : '') + '.</body>');
    return;
  }
  this.proxy.web(req, res, targetUrl(service));
};

Services.prototype.handleUpgrade = function (service, req, socket, head) {
  if (!service || !this.proxiable(service) || !this.auth.allowsProxy(req)) {
    socket.end('HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n');
    return;
  }
  this.proxy.ws(req, socket, head, targetUrl(service));
};

// Subdomain mode: the service a request on the dashboard port is meant for, if any.
Services.prototype.serviceForHost = function (req) {
  if (this.mode !== 'subdomain') {
    return undefined;
  }
  var m = this.hostRegex.exec(hostPort(req.headers.host).host);
  if (!m) {
    return undefined;
  }
  return this.find(parseInt(m[1], 10)) || null;
};

/* ---------- port mode listeners ---------- */

// Open/close listeners so there is one per proxiable service. Called at start and after saving settings.
Services.prototype.syncListeners = function () {
  var self = this;
  var wanted = new Map();

  if (this.mode === 'port') {
    this.config.services().forEach(function (s) {
      if (self.proxiable(s)) {
        wanted.set(self.settings.proxyPortBase + numericId(s), s._id);
      }
    });
  }

  this.listeners.forEach(function (entry, port) {
    if (!wanted.has(port)) {
      entry.server.close();
      entry.server.closeAllConnections();
      self.listeners.delete(port);
      console.log('proxy: closed port ' + port);
    }
  });

  var opened = [];
  wanted.forEach(function (serviceId, port) {
    var existing = self.listeners.get(port);
    if (existing) {
      existing.serviceId = serviceId;
      return;
    }
    var entry = { serviceId: serviceId, server: null };
    var server = http.createServer(function (req, res) {
      self.handle(self.find(entry.serviceId), req, res);
    });
    server.on('upgrade', function (req, socket, head) {
      self.handleUpgrade(self.find(entry.serviceId), req, socket, head);
    });
    entry.server = server;
    self.listeners.set(port, entry);

    opened.push(new Promise(function (resolve) {
      server.once('error', function (err) {
        console.error('proxy: cannot listen on port ' + port + ' for service ' + serviceId + ': ' + err.message);
        self.listeners.delete(port);
        resolve();
      });
      var args = [port];
      if (self.settings.proxyBindAddress) {
        args.push(self.settings.proxyBindAddress);
      }
      args.push(function () {
        console.log('proxy: service ' + serviceId + ' on port ' + port);
        resolve();
      });
      server.listen.apply(server, args);
    }));
  });
  return Promise.all(opened);
};

Services.prototype.close = function () {
  this.listeners.forEach(function (entry) {
    entry.server.close();
    entry.server.closeAllConnections();
  });
  this.listeners.clear();
};

module.exports = { Services: Services, targetUrl: targetUrl, numericId: numericId, templateRegex: templateRegex };
