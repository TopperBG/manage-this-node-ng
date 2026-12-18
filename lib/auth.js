'use strict';

/*
 * Optional basic auth: credentials from config.json ("app.auth") or from
 * BASIC_AUTH_USER / BASIC_AUTH_PASSWORD, as in the original.
 *
 * After a successful basic-auth login the dashboard also sets an HttpOnly cookie.
 * Proxied services live on other ports (or sub-domains) of the same site, so the
 * browser sends that cookie to them too; the proxy accepts it instead of asking for
 * the password again for every port. The cookie is never forwarded to the services.
 */

var crypto = require('crypto');

var AUTH_COOKIE = 'mtn_auth';

function safeEqual(a, b) {
  var x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function readCookie(header, name) {
  var found = null;
  String(header || '').split(';').forEach(function (part) {
    var i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      found = part.slice(i + 1).trim();
    }
  });
  return found;
}

/*
 * options: { user, password, cookieDomain }
 */
function Auth(options) {
  this.user = options.user || '';
  this.password = options.password || '';
  this.enabled = !!(this.user && this.password);
  this.cookieDomain = options.cookieDomain || '';
  if (!this.enabled && (this.user || this.password)) {
    console.warn('auth: both a user and a password are needed; auth is disabled');
  }
  // New secret on every start: old cookies stop working and get re-issued on the next dashboard visit.
  this.token = crypto.createHmac('sha256', crypto.randomBytes(32))
    .update(this.user + ':' + this.password).digest('base64url');
}

Auth.prototype.checkBasic = function (req) {
  var header = req.headers.authorization || '';
  var m = /^Basic\s+(.+)$/i.exec(header);
  if (!m) {
    return false;
  }
  var decoded = Buffer.from(m[1], 'base64').toString('utf8');
  var i = decoded.indexOf(':');
  if (i < 0) {
    return false;
  }
  // Evaluate both comparisons to keep timing independent of which one fails.
  var userOk = safeEqual(decoded.slice(0, i), this.user);
  var passOk = safeEqual(decoded.slice(i + 1), this.password);
  return userOk && passOk;
};

Auth.prototype.checkCookie = function (req) {
  var value = readCookie(req.headers.cookie, AUTH_COOKIE);
  return value !== null && safeEqual(value, this.token);
};

Auth.prototype.cookieHeader = function (secure) {
  var parts = [AUTH_COOKIE + '=' + this.token, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (this.cookieDomain) {
    parts.push('Domain=' + this.cookieDomain);
  }
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
};

// Express middleware for the dashboard itself.
Auth.prototype.middleware = function () {
  var self = this;
  return function (req, res, next) {
    if (!self.enabled) {
      return next();
    }
    if (!self.checkBasic(req)) {
      res.set('WWW-Authenticate', 'Basic realm="Authorization Required"');
      return res.status(401).send('Unauthorized');
    }
    if (!self.checkCookie(req)) {
      res.append('Set-Cookie', self.cookieHeader(req.secure));
    }
    next();
  };
};

// For requests that reach a proxied service.
Auth.prototype.allowsProxy = function (req) {
  return !this.enabled || this.checkCookie(req);
};

module.exports = { Auth: Auth, AUTH_COOKIE: AUTH_COOKIE, readCookie: readCookie };
