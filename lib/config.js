'use strict';

/*
 * config.json handling.
 *
 * The file format is unchanged from the original application:
 *
 *   {
 *     "app": { "title": "...", "port": 3000, "version": 2 },
 *     "services": [
 *       { "_id": 1, "name": "...", "url": "...", "icon": "...", "sort": 1, "default": false }
 *     ]
 *   }
 *
 * The only additions are an optional per-service "proxy" field
 * ("auto" | "always" | "never") and optional basic auth credentials in
 * "app": { "auth": { "user", "password" } }. Files without them load as before,
 * and the original application ignores them, so the file stays usable by both.
 *
 * Old layouts (pre-version-1, "0.5" and version 1) are migrated to version 2
 * exactly like the original lib/config.js did, including the backup files
 * config.json.<version>.<timestamp>.bak written next to config.json.
 */

var fs   = require('fs');
var path = require('path');

/*
  Current Config Version
  Update this when making changes to the config file.
  This allows for the config auto-migrater to work.
*/
var CONFIG_VERSION = 2;

var PROXY_VALUES = ['auto', 'always', 'never'];

function readJson(file) {
  var text = fs.readFileSync(file, 'utf8');
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error('Invalid config file ' + file + ', please make sure the file is in JSON format. (' +
      err.message + ')');
  }
}

function writeJson(file, data) {
  // Written in place (not via rename) so a bind-mounted single file keeps working.
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

function isEmpty(value) {
  return value === undefined || value === null || value === '';
}

// Keep numeric ids numeric; the original wrote whatever the form sent (strings).
function normalizeId(id) {
  if (typeof id === 'string' && /^\d+$/.test(id)) {
    return parseInt(id, 10);
  }
  return id;
}

function normalizeProxy(value) {
  if (value === true) {
    return 'always';
  }
  if (value === false) {
    return 'never';
  }
  value = String(value || '').toLowerCase();
  return PROXY_VALUES.indexOf(value) === -1 ? undefined : value;
}

/*
 * Migrate an in-memory config to CONFIG_VERSION.
 * `backup(suffix, data)` is called with the pre-migration contents, as the original did.
 * Returns { config, migrated }.
 */
function migrate(config, backup) {
  var version  = config && config.app ? config.app.version : undefined;
  var services = config ? config.services : undefined;

  if (version === CONFIG_VERSION) {
    return { config: config, migrated: false };
  }
  console.log('running migration');

  var stamp = function () { return String(new Date().getTime()); };

  // Pre-version 1: services were top-level keys next to "app".
  if (version === undefined && services === undefined) {
    console.log('Version: 0');
    backup('.0.' + stamp() + '.bak', config);

    var app = config.app || {};
    var migrated = {
      app: { title: app.title, port: app.port, version: 1 },
      services: []
    };
    Object.keys(config).forEach(function (key) {
      var n = config[key];
      if (n && n.name !== undefined && n.url !== undefined && n.icon !== undefined) {
        migrated.services.push({ name: n.name, url: n.url, icon: n.icon, default: n.default });
      }
    });
    config = migrated;
    version = 1;
    console.log('Migrated to version: 1');
  }

  // Version 0.5: "services" array but no version number.
  if (version === undefined && Array.isArray(config.services)) {
    console.log('Version: 0.5');
    backup('.0.5.' + stamp() + '.bak', config);

    config.app = config.app || {};
    config.app.version = 1;
    version = 1;
    console.log('Migrated to version: 1');
  }

  // Version 1 -> 2: add _id and sort.
  if (config.app.version === 1) {
    console.log('Version: 1');
    backup('.1.' + stamp() + '.bak', config);

    config.app.version = 2;
    config.services = (config.services || []).map(function (n, key) {
      return {
        '_id': (n._id || key),
        name: n.name,
        url: n.url,
        icon: n.icon,
        default: n.default,
        sort: (n.sort || key)
      };
    });
    console.log('Migrated to version: 2');
  }

  return { config: config, migrated: true };
}

/*
 * Build the services list from the settings form, the same way the original POST / handler did.
 * `body` is the parsed form: { title, port, default, services: { <id>: { _id, name, url, icon, sort, proxy } } }
 */
function servicesFromForm(body, previous) {
  var byId = {};
  (previous || []).forEach(function (s) { byId[String(s._id)] = s; });

  var list = body.services || [];
  var entries = Array.isArray(list) ? list : Object.keys(list).map(function (k) { return list[k]; });

  return entries.filter(Boolean).map(function (n) {
    var sort = parseInt(n.sort, 10);
    var service = {
      '_id'    : normalizeId(n._id),
      'name'   : n.name,
      'url'    : n.url,
      'icon'   : n.icon,
      'sort'   : isNaN(sort) ? null : sort,
      'default': String(n._id) === String(body.default)
    };

    var proxy = normalizeProxy(n.proxy);
    if (proxy === undefined && byId[String(n._id)]) {
      proxy = normalizeProxy(byId[String(n._id)].proxy);
    }
    if (proxy !== undefined) {
      service.proxy = proxy;
    }
    return service;
  });
}

function sortServices(services) {
  // Same ordering as lodash _.sortBy(services, 'sort'): stable, null/undefined/NaN last.
  return services
    .map(function (s, i) { return { s: s, i: i }; })
    .sort(function (a, b) {
      var x = a.s.sort, y = b.s.sort;
      var xm = isEmpty(x) || isNaN(x), ym = isEmpty(y) || isNaN(y);
      if (xm !== ym) {
        return xm ? 1 : -1;
      }
      if (!xm && x !== y) {
        return x < y ? -1 : 1;
      }
      return a.i - b.i;
    })
    .map(function (e) { return e.s; });
}

function ConfigStore(settings, env) {
  this.file     = settings.configFile;
  this.template = settings.configTemplate;
  this.env      = env || process.env;
  this.data     = null;
}

ConfigStore.prototype.load = function () {
  var file = this.file;

  if (!fs.existsSync(file)) {
    // config file not found: start from the template, like the original did.
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(this.template, file);
    console.log('Created ' + file + ' from template');
  }

  var self = this;
  var result = migrate(readJson(file), function (suffix, data) {
    var backupFile = file + suffix;
    console.log('file: ' + backupFile);
    writeJson(backupFile, data);
  });

  this.data = result.config;
  this.data.app = this.data.app || {};
  this.data.services = Array.isArray(this.data.services) ? this.data.services : [];

  if (result.migrated) {
    self.write();
  }
  return this;
};

ConfigStore.prototype.write = function () {
  var out = {
    app: {
      title: this.data.app.title,
      port: this.data.app.port,
      version: CONFIG_VERSION
    },
    services: this.data.services
  };
  if (this.data.app.auth !== undefined) {
    out.app.auth = this.data.app.auth;
  }
  writeJson(this.file, out);
};

// Title shown in the page: APP_TITLE overrides config, as before.
ConfigStore.prototype.title = function () {
  return this.env.APP_TITLE || this.data.app.title || 'Manage Server';
};

// Listening port: APP_PORT overrides config, as before.
ConfigStore.prototype.port = function () {
  return this.env.APP_PORT || this.data.app.port || 3000;
};

/*
 * Basic auth credentials: "app": { "auth": { "user": "...", "password": "..." } }.
 * BASIC_AUTH_USER / BASIC_AUTH_PASSWORD override them, as before.
 * Auth is enabled only when both a user and a password are set.
 */
ConfigStore.prototype.credentials = function () {
  var auth = this.data.app.auth || {};
  var user = this.env.BASIC_AUTH_USER || auth.user || '';
  var password = this.env.BASIC_AUTH_PASSWORD || auth.password || '';
  return { user: String(user), password: String(password) };
};

ConfigStore.prototype.services = function () {
  return this.data.services;
};

ConfigStore.prototype.updateFromForm = function (body) {
  this.data.app.title = body.title;
  this.data.app.port  = /^\d+$/.test(String(body.port)) ? parseInt(body.port, 10) : body.port;
  this.data.services  = servicesFromForm(body, this.data.services);
  this.write();
};

module.exports = {
  CONFIG_VERSION: CONFIG_VERSION,
  ConfigStore: ConfigStore,
  migrate: migrate,
  servicesFromForm: servicesFromForm,
  sortServices: sortServices,
  normalizeProxy: normalizeProxy,
  isEmpty: isEmpty
};
