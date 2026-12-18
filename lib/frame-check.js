'use strict';

/*
 * Server-side check whether a URL can be shown in a cross-origin iframe.
 * A page is treated as "blocked" when the final response (after redirects) sends
 * X-Frame-Options, or a CSP frame-ancestors directive other than "*".
 */

var http  = require('http');
var https = require('https');

var MAX_REDIRECTS = 5;

function frameBlockReason(headers) {
  if (headers['x-frame-options']) {
    return 'X-Frame-Options: ' + headers['x-frame-options'];
  }
  var csp = [].concat(headers['content-security-policy'] || []).join(',');
  var m = /(?:^|[;,])\s*frame-ancestors\s+([^;,]*)/i.exec(csp);
  if (m && m[1].trim() !== '*') {
    return 'CSP frame-ancestors ' + m[1].trim();
  }
  return null;
}

function request(url, options) {
  return new Promise(function (resolve, reject) {
    var lib = url.protocol === 'https:' ? https : http;
    var req = lib.request(url, {
      method: 'GET',
      headers: { 'user-agent': 'Mozilla/5.0 (manage-this-node-ng frame check)', accept: 'text/html,*/*' },
      rejectUnauthorized: !options.ignoreTlsErrors,
      timeout: options.timeoutMs
    }, function (res) {
      res.resume();
      resolve(res);
      res.destroy();
    });
    req.on('timeout', function () { req.destroy(new Error('timeout')); });
    req.on('error', reject);
    req.end();
  });
}

/*
 * Resolves { blocked: boolean, reason: string|null, error: string|null }.
 * Network errors resolve as not blocked: the proxy could not reach the service either.
 */
function check(target, options) {
  options = options || {};
  var url;
  try {
    url = new URL(target);
  } catch (e) {
    return Promise.resolve({ blocked: false, reason: null, error: 'invalid url' });
  }

  var hops = 0;
  function step(current) {
    return request(current, options).then(function (res) {
      var location = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && location && hops < MAX_REDIRECTS) {
        hops++;
        return step(new URL(location, current));
      }
      var reason = frameBlockReason(res.headers);
      return { blocked: !!reason, reason: reason, error: null };
    });
  }

  return step(url).catch(function (err) {
    return { blocked: false, reason: null, error: err.code || err.message };
  });
}

module.exports = { check: check, frameBlockReason: frameBlockReason };
