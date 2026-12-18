'use strict';

var test   = require('node:test');
var assert = require('node:assert');

var proxy = require('../lib/proxy');
var frameCheck = require('../lib/frame-check');

var ctx = {
  targetOrigin: 'http://10.0.0.5:8989',
  targetHost: '10.0.0.5:8989',
  publicOrigin: 'http://dash.lan:3114',
  publicSecure: false,
  targetAuth: null
};

test('frame-blocking headers are removed', function () {
  var out = proxy.rewriteResponseHeaders({
    'x-frame-options': 'SAMEORIGIN',
    'content-security-policy': "default-src 'self'; frame-ancestors 'none'; img-src *",
    'strict-transport-security': 'max-age=1',
    'content-type': 'text/html',
    'transfer-encoding': 'chunked'
  }, ctx);
  assert.deepStrictEqual(out, {
    'content-security-policy': "default-src 'self'; img-src *",
    'content-type': 'text/html'
  });
});

test('CSP with only frame-ancestors is dropped', function () {
  assert.strictEqual(proxy.stripFrameAncestors("frame-ancestors 'self'"), null);
});

test('redirects to the service move to the proxy origin', function () {
  assert.strictEqual(proxy.rewriteLocation('http://10.0.0.5:8989/login?x=1', ctx), 'http://dash.lan:3114/login?x=1');
  assert.strictEqual(proxy.rewriteLocation('/login', ctx), '/login');
  assert.strictEqual(proxy.rewriteLocation('https://sso.example.com/', ctx), 'https://sso.example.com/');
});

test('cookies are re-scoped to the proxy origin', function () {
  assert.strictEqual(
    proxy.rewriteSetCookie('sid=1; Domain=10.0.0.5; Path=/; Secure; SameSite=None; HttpOnly', ctx),
    'sid=1; Path=/; SameSite=Lax; HttpOnly');
  assert.strictEqual(
    proxy.rewriteSetCookie('sid=1; Secure; SameSite=None', Object.assign({}, ctx, { publicSecure: true })),
    'sid=1; Secure; SameSite=None');
});

test('request headers point at the service', function () {
  var out = proxy.rewriteRequestHeaders({
    host: 'dash.lan:3114',
    origin: 'http://dash.lan:3114',
    referer: 'http://dash.lan:3114/page',
    cookie: 'a=1; mtn_auth=secret; b=2',
    'x-forwarded-for': '1.2.3.4',
    connection: 'keep-alive'
  }, Object.assign({}, ctx, { targetAuth: 'u:p' }), false);
  assert.deepStrictEqual(out, {
    host: '10.0.0.5:8989',
    origin: 'http://10.0.0.5:8989',
    referer: 'http://10.0.0.5:8989/page',
    cookie: 'a=1; b=2',
    authorization: 'Basic ' + Buffer.from('u:p').toString('base64')
  });
});

test('frame check detects blocking headers', function () {
  assert.ok(frameCheck.frameBlockReason({ 'x-frame-options': 'DENY' }));
  assert.ok(frameCheck.frameBlockReason({ 'content-security-policy': "frame-ancestors 'self'" }));
  assert.strictEqual(frameCheck.frameBlockReason({ 'content-security-policy': 'frame-ancestors *' }), null);
  assert.strictEqual(frameCheck.frameBlockReason({}), null);
});
