'use strict';

/*
 * Minimal transparent reverse proxy used to embed services that refuse to be framed.
 *
 * The browser talks to the proxy origin (its own port or host name), the proxy talks
 * to the service as if the browser were talking to it directly. Bodies are streamed
 * untouched; only headers are rewritten:
 *
 *  response: X-Frame-Options and CSP frame-ancestors removed, HSTS removed (it would
 *            pin the dashboard host to https), redirects to the service origin rewritten
 *            to the proxy origin, cookies re-scoped to the proxy origin.
 *  request:  Host/Origin/Referer point at the service, forwarding headers and the
 *            dashboard auth cookie are removed.
 */

var http  = require('http');
var https = require('https');

var AUTH_COOKIE = require('./auth').AUTH_COOKIE;

var HOP_BY_HOP = [
  'connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade'
];

var FORWARDING = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto',
  'x-forwarded-port', 'x-forwarded-prefix', 'x-real-ip'];

var RESPONSE_DROP = ['x-frame-options', 'strict-transport-security', 'cross-origin-resource-policy'];

function originOf(url) {
  return url.protocol + '//' + url.host;
}

/* ---------- header rewriting (pure functions, unit tested) ---------- */

function stripFrameAncestors(csp) {
  var policies = String(csp).split(',').map(function (policy) {
    return policy.split(';')
      .map(function (d) { return d.trim(); })
      .filter(function (d) { return d && !/^frame-ancestors(\s|$)/i.test(d); })
      .join('; ');
  }).filter(Boolean);
  return policies.length ? policies.join(', ') : null;
}

function rewriteSetCookie(cookie, ctx) {
  var parts = String(cookie).split(';');
  var head = parts.shift();
  var secure = false;
  var attrs = [];

  parts.forEach(function (raw) {
    var attr = raw.trim();
    var name = attr.split('=')[0].trim().toLowerCase();
    if (!attr || name === 'domain') {
      return;
    }
    if (name === 'secure') {
      if (ctx.publicSecure) {
        secure = true;
        attrs.push(attr);
      }
      return;
    }
    if (name === 'partitioned' && !ctx.publicSecure) {
      return;
    }
    attrs.push(attr);
  });

  if (!secure) {
    // SameSite=None without Secure is rejected by browsers; the proxy origin is same-site
    // with the dashboard, so Lax is enough for the cookie to reach the frame.
    attrs = attrs.map(function (attr) {
      return /^samesite\s*=\s*none$/i.test(attr) ? 'SameSite=Lax' : attr;
    });
  }
  return [head].concat(attrs).join('; ');
}

function rewriteLocation(location, ctx) {
  var url;
  try {
    url = new URL(location, ctx.targetOrigin + '/');
  } catch (e) {
    return location;
  }
  if (originOf(url) !== ctx.targetOrigin) {
    return location;
  }
  // Relative redirects stay relative; absolute ones to the service move to the proxy.
  if (!/^[a-z][a-z0-9+.-]*:|^\/\//i.test(location)) {
    return location;
  }
  return ctx.publicOrigin + url.pathname + url.search + url.hash;
}

function rewriteResponseHeaders(headers, ctx) {
  var out = {};
  Object.keys(headers).forEach(function (key) {
    var name = key.toLowerCase();
    var value = headers[key];

    if (HOP_BY_HOP.indexOf(name) !== -1 || RESPONSE_DROP.indexOf(name) !== -1) {
      return;
    }
    if (name === 'content-security-policy') {
      var csp = stripFrameAncestors(Array.isArray(value) ? value.join(', ') : value);
      if (csp) {
        out[name] = csp;
      }
      return;
    }
    if (name === 'set-cookie') {
      out[name] = [].concat(value).map(function (c) { return rewriteSetCookie(c, ctx); });
      return;
    }
    if (name === 'location' || name === 'content-location') {
      out[name] = rewriteLocation(value, ctx);
      return;
    }
    out[name] = value;
  });
  return out;
}

function stripCookie(cookieHeader, name) {
  if (!cookieHeader) {
    return cookieHeader;
  }
  var kept = String(cookieHeader).split(';')
    .map(function (c) { return c.trim(); })
    .filter(function (c) { return c && c.split('=')[0].trim() !== name; });
  return kept.length ? kept.join('; ') : null;
}

function rewriteRequestHeaders(headers, ctx, upgrade) {
  var out = {};
  Object.keys(headers).forEach(function (key) {
    var name = key.toLowerCase();
    if (FORWARDING.indexOf(name) !== -1) {
      return;
    }
    if (!upgrade && HOP_BY_HOP.indexOf(name) !== -1) {
      return;
    }
    out[name] = headers[key];
  });

  out.host = ctx.targetHost;

  if (out.origin && out.origin === ctx.publicOrigin) {
    out.origin = ctx.targetOrigin;
  }
  if (out.referer && out.referer.indexOf(ctx.publicOrigin) === 0) {
    out.referer = ctx.targetOrigin + out.referer.slice(ctx.publicOrigin.length);
  }

  var cookie = stripCookie(out.cookie, AUTH_COOKIE);
  if (cookie) {
    out.cookie = cookie;
  } else {
    delete out.cookie;
  }

  if (ctx.targetAuth && !out.authorization) {
    out.authorization = 'Basic ' + Buffer.from(ctx.targetAuth).toString('base64');
  }
  return out;
}

/* ---------- proxying ---------- */

function Proxy(options) {
  options = options || {};
  this.rejectUnauthorized = !options.ignoreTlsErrors;
  this.trustProxy = !!options.trustProxy;
  this.agents = {
    'http:': new http.Agent({ keepAlive: true }),
    'https:': new https.Agent({ keepAlive: true, rejectUnauthorized: this.rejectUnauthorized })
  };
}

/*
 * target: absolute service URL (string or URL). Only its origin and credentials are used;
 * the request path is forwarded as-is.
 */
Proxy.prototype.context = function (req, target) {
  var url = target instanceof URL ? target : new URL(target);
  var xfProto = this.trustProxy && req.headers['x-forwarded-proto'];
  var xfHost  = this.trustProxy && req.headers['x-forwarded-host'];
  var proto = (xfProto && String(xfProto).split(',')[0].trim()) || (req.socket.encrypted ? 'https' : 'http');
  var host  = (xfHost && String(xfHost).split(',')[0].trim()) || req.headers.host;

  var auth = null;
  if (url.username) {
    auth = decodeURIComponent(url.username) + ':' + decodeURIComponent(url.password || '');
  }

  return {
    url: url,
    targetOrigin: originOf(url),
    targetHost: url.host,
    targetAuth: auth,
    publicOrigin: proto + '://' + host,
    publicSecure: proto === 'https'
  };
};

Proxy.prototype.requestOptions = function (req, ctx, headers, agent) {
  var url = ctx.url;
  return {
    protocol: url.protocol,
    hostname: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port || (url.protocol === 'https:' ? 443 : 80),
    method: req.method,
    path: req.url,
    headers: headers,
    agent: agent,
    servername: /^[\d.]+$|:/.test(url.hostname) ? undefined : url.hostname,
    rejectUnauthorized: this.rejectUnauthorized
  };
};

Proxy.prototype.web = function (req, res, target) {
  var ctx = this.context(req, target);
  var lib = ctx.url.protocol === 'https:' ? https : http;
  var headers = rewriteRequestHeaders(req.headers, ctx, false);
  var preq = lib.request(this.requestOptions(req, ctx, headers, this.agents[ctx.url.protocol]));

  preq.on('response', function (pres) {
    res.writeHead(pres.statusCode, pres.statusMessage, rewriteResponseHeaders(pres.headers, ctx));
    pres.pipe(res);
    pres.on('error', function () { res.destroy(); });
  });

  preq.on('error', function (err) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' });
    res.end(errorPage(ctx.targetOrigin, err));
  });

  res.on('close', function () {
    if (!res.writableFinished) {
      preq.destroy();
    }
  });

  req.pipe(preq);
};

Proxy.prototype.ws = function (req, socket, head, target) {
  var ctx = this.context(req, target);
  var lib = ctx.url.protocol === 'https:' ? https : http;
  var headers = rewriteRequestHeaders(req.headers, ctx, true);
  var preq = lib.request(this.requestOptions(req, ctx, headers, false));

  socket.setTimeout(0);
  socket.setNoDelay(true);
  socket.setKeepAlive(true, 0);
  socket.on('error', function () { preq.destroy(); });

  preq.on('upgrade', function (pres, psocket, phead) {
    psocket.on('error', function () { socket.destroy(); });
    socket.on('error', function () { psocket.destroy(); });
    psocket.setTimeout(0);
    psocket.setNoDelay(true);
    psocket.setKeepAlive(true, 0);

    var lines = ['HTTP/1.1 101 Switching Protocols'];
    for (var i = 0; i < pres.rawHeaders.length; i += 2) {
      var name = pres.rawHeaders[i], value = pres.rawHeaders[i + 1];
      if (name.toLowerCase() === 'set-cookie') {
        value = rewriteSetCookie(value, ctx);
      }
      lines.push(name + ': ' + value);
    }
    socket.write(lines.join('\r\n') + '\r\n\r\n');

    if (phead && phead.length) {
      socket.write(phead);
    }
    if (head && head.length) {
      psocket.write(head);
    }
    psocket.pipe(socket).pipe(psocket);
  });

  preq.on('response', function (pres) {
    // The service refused the upgrade: relay its answer and close.
    var lines = ['HTTP/1.1 ' + pres.statusCode + ' ' + pres.statusMessage];
    var h = rewriteResponseHeaders(pres.headers, ctx);
    Object.keys(h).forEach(function (k) {
      [].concat(h[k]).forEach(function (v) { lines.push(k + ': ' + v); });
    });
    lines.push('connection: close');
    socket.write(lines.join('\r\n') + '\r\n\r\n');
    pres.pipe(socket);
  });

  preq.on('error', function () { socket.destroy(); });
  preq.end();
};

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c];
  });
}

function errorPage(origin, err) {
  return '<!doctype html><meta charset="utf-8"><title>Service unreachable</title>' +
    '<body style="font:14px sans-serif;background:#36363b;color:#ddd;padding:2em">' +
    '<h2>Service unreachable</h2><p>The proxy could not reach <code>' + escapeHtml(origin) + '</code>:</p>' +
    '<pre>' + escapeHtml(err.code || err.message) + '</pre>' +
    (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(err.code || '') ?
      '<p>The certificate is not trusted. Set <code>PROXY_IGNORE_TLS_ERRORS=true</code> to accept it.</p>' : '') +
    '</body>';
}

module.exports = {
  Proxy: Proxy,
  stripFrameAncestors: stripFrameAncestors,
  rewriteSetCookie: rewriteSetCookie,
  rewriteLocation: rewriteLocation,
  rewriteResponseHeaders: rewriteResponseHeaders,
  rewriteRequestHeaders: rewriteRequestHeaders,
  escapeHtml: escapeHtml
};
