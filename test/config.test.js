'use strict';

var test   = require('node:test');
var assert = require('node:assert');
var fs     = require('fs');
var os     = require('os');
var path   = require('path');

var configLib = require('../lib/config');

function tmpStore(contents, env) {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mtn-'));
  var file = path.join(dir, 'config.json');
  if (contents !== undefined) {
    fs.writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
  }
  var store = new configLib.ConfigStore({
    configFile: file,
    configTemplate: path.join(__dirname, '..', 'config.json.template')
  }, env || {});
  return { dir: dir, file: file, store: store };
}

test('version 2 config loads unchanged', function () {
  var original = {
    app: { title: 'T', port: 3000, version: 2 },
    services: [{ _id: '14', name: 'Plex', url: 'http://x', icon: 'fa fa-play', sort: 1, default: true }]
  };
  var t = tmpStore(original);
  t.store.load();
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(t.file, 'utf8')), original);
  assert.strictEqual(fs.readdirSync(t.dir).length, 1, 'no backup written');
  assert.strictEqual(t.store.title(), 'T');
});

test('missing config is created from the template', function () {
  var t = tmpStore();
  t.store.load();
  assert.ok(fs.existsSync(t.file));
  assert.strictEqual(t.store.services().length, 15);
});

test('invalid JSON is reported', function () {
  var t = tmpStore('{ nope');
  assert.throws(function () { t.store.load(); }, /Invalid config file/);
});

test('version 0 config migrates to version 2 with backup', function () {
  var t = tmpStore({
    app: { title: 'Old', port: 3001 },
    plex: { name: 'Plex', url: 'http://plex', icon: 'fa fa-play', default: true },
    sonarr: { name: 'Sonarr', url: '', icon: 'fa fa-tv', default: false }
  });
  t.store.load();
  var saved = JSON.parse(fs.readFileSync(t.file, 'utf8'));
  assert.strictEqual(saved.app.version, 2);
  assert.strictEqual(saved.app.title, 'Old');
  assert.deepStrictEqual(saved.services[0], {
    _id: 0, name: 'Plex', url: 'http://plex', icon: 'fa fa-play', default: true, sort: 0
  });
  assert.strictEqual(saved.services[1]._id, 1);
  var backups = fs.readdirSync(t.dir).filter(function (f) { return /\.bak$/.test(f); });
  assert.ok(backups.some(function (f) { return /^config\.json\.0\.\d+\.bak$/.test(f); }));
  assert.ok(backups.some(function (f) { return /^config\.json\.1\.\d+\.bak$/.test(f); }));
});

test('version 0.5 config migrates to version 2', function () {
  var t = tmpStore({
    app: { title: 'Half', port: 3000 },
    services: [{ name: 'A', url: 'http://a', icon: 'i', default: false, sort: 5 }]
  });
  t.store.load();
  var saved = JSON.parse(fs.readFileSync(t.file, 'utf8'));
  assert.strictEqual(saved.app.version, 2);
  assert.strictEqual(saved.services[0]._id, 0);
  assert.strictEqual(saved.services[0].sort, 5);
});

test('env overrides title and port without writing them', function () {
  var t = tmpStore({ app: { title: 'T', port: 3000, version: 2 }, services: [] },
    { APP_TITLE: 'Env', APP_PORT: '4000' });
  t.store.load();
  assert.strictEqual(t.store.title(), 'Env');
  assert.strictEqual(t.store.port(), '4000');
  assert.strictEqual(JSON.parse(fs.readFileSync(t.file, 'utf8')).app.title, 'T');
});

test('settings form is saved in the original layout', function () {
  var t = tmpStore({
    app: { title: 'T', port: 3000, version: 2 },
    services: [{ _id: 1, name: 'A', url: '', icon: 'i', sort: null, default: false, proxy: 'always' }]
  });
  t.store.load();
  t.store.updateFromForm({
    title: 'New', port: '3005', default: '2',
    services: {
      1: { _id: '1', name: 'A', url: 'http://a', icon: 'i', sort: '' },
      2: { _id: '2', name: 'B', url: 'http://b', icon: 'j', sort: '3', proxy: 'never' }
    }
  });
  var saved = JSON.parse(fs.readFileSync(t.file, 'utf8'));
  assert.deepStrictEqual(saved, {
    app: { title: 'New', port: 3005, version: 2 },
    services: [
      { _id: 1, name: 'A', url: 'http://a', icon: 'i', sort: null, default: false, proxy: 'always' },
      { _id: 2, name: 'B', url: 'http://b', icon: 'j', sort: 3, default: true, proxy: 'never' }
    ]
  });
});

test('sortServices matches lodash sortBy with nulls last', function () {
  var sorted = configLib.sortServices([
    { _id: 'a', sort: null }, { _id: 'b', sort: 2 }, { _id: 'c', sort: 1 }, { _id: 'd' }, { _id: 'e', sort: 1 }
  ]);
  assert.deepStrictEqual(sorted.map(function (s) { return s._id; }), ['c', 'e', 'b', 'a', 'd']);
});

test('basic auth credentials come from config, env overrides them', function () {
  var data = { app: { title: 'T', port: 3000, version: 2, auth: { user: 'admin', password: 'secret' } }, services: [] };
  var t = tmpStore(data);
  t.store.load();
  assert.deepStrictEqual(t.store.credentials(), { user: 'admin', password: 'secret' });

  var e = tmpStore(data, { BASIC_AUTH_USER: 'env', BASIC_AUTH_PASSWORD: 'pw' });
  e.store.load();
  assert.deepStrictEqual(e.store.credentials(), { user: 'env', password: 'pw' });

  var none = tmpStore({ app: { title: 'T', port: 3000, version: 2 }, services: [] });
  none.store.load();
  assert.deepStrictEqual(none.store.credentials(), { user: '', password: '' });
});

test('saving settings keeps the auth block', function () {
  var t = tmpStore({ app: { title: 'T', port: 3000, version: 2, auth: { user: 'a', password: 'b' } }, services: [] });
  t.store.load();
  t.store.updateFromForm({ title: 'X', port: '3000', services: {} });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(t.file, 'utf8')).app.auth, { user: 'a', password: 'b' });
});
