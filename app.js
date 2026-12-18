'use strict';

var path    = require('path');
var express = require('express');
var hbs     = require('hbs');

var sortServices = require('./lib/config').sortServices;

function sendCommits(repo, res) {
  // The original scraped the GitHub web page; the API returns the same data reliably.
  fetch('https://api.github.com/repos/' + repo + '/commits?per_page=30', {
    headers: { 'user-agent': 'manage-this-node-ng', accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(10000)
  }).then(function (r) {
    if (!r.ok) {
      throw new Error('GitHub API ' + r.status);
    }
    return r.json();
  }).then(function (commits) {
    res.json(commits.map(function (c) {
      return {
        title: String(c.commit.message || '').split('\n')[0].trim(),
        author: (c.commit.author && c.commit.author.name) || (c.author && c.author.login) || '',
        date: (c.commit.author && c.commit.author.date) || ''
      };
    }));
  }).catch(function (err) {
    console.error('commits: ' + err.message);
    res.status(502).json([]);
  });
}

// Reject cross-origin form posts (e.g. from a proxied service on another port).
function sameOrigin(req) {
  var origin = req.get('origin');
  if (!origin) {
    return true;
  }
  try {
    var allowed = [req.get('host')];
    if (req.get('x-forwarded-host') && req.app.get('trust proxy fn')(req.socket.remoteAddress, 0)) {
      allowed.push(req.get('x-forwarded-host').split(',')[0].trim());
    }
    return allowed.indexOf(new URL(origin).host) !== -1;
  } catch (e) {
    return false;
  }
}

function createApp(ctx) {
  var settings = ctx.settings;
  var config   = ctx.config;
  var services = ctx.services;
  var auth     = ctx.auth;

  var app = express();
  app.disable('x-powered-by');
  if (settings.trustProxy) {
    var tp = settings.trustProxy;
    app.set('trust proxy', /^\d+$/.test(tp) ? parseInt(tp, 10) : (tp === 'true' ? true : tp));
  }

  hbs.registerHelper('eq', function (a, b) { return String(a) === String(b); });
  app.set('views', path.join(__dirname, 'views'));
  app.set('view engine', 'hbs');

  app.get('/healthz', function (req, res) { res.type('text').send('ok'); });

  app.use(auth.middleware());

  app.use(express.urlencoded({ extended: true, parameterLimit: 10000 }));
  app.use(express.json());

  var modules = path.join(__dirname, 'node_modules');
  app.use('/vendor/bootstrap', express.static(path.join(modules, 'bootstrap', 'dist')));
  app.use('/vendor/font-awesome', express.static(path.join(modules, 'font-awesome')));
  app.use('/vendor/jquery', express.static(path.join(modules, 'jquery', 'dist')));
  app.use('/vendor/pt-sans', express.static(path.join(modules, '@fontsource', 'pt-sans')));
  app.use(express.static(path.join(__dirname, 'public')));

  /*
   * GET index
   */
  app.get('/', function (req, res, next) {
    var all = sortServices(config.services());
    var enabled = all.filter(function (item) {
      return item.url !== undefined && item.url !== null && item.url !== '';
    });

    Promise.all(enabled.map(function (s) {
      return services.frameSrc(s, req).then(function (frame) {
        return Object.assign({}, s, { frameSrc: frame.src, proxied: frame.proxied });
      });
    })).then(function (enabledServices) {
      var hasDefault = enabledServices.some(function (s) { return s.default; });
      if (!hasDefault && enabledServices.length) {
        // Nothing marked default: show the first tab instead of an empty page.
        enabledServices[0] = Object.assign({}, enabledServices[0], { default: true });
      }
      res.render('index', {
        title: config.title(),
        port: config.port(),
        proxyEnabled: services.mode !== 'off',
        enabledServices: enabledServices,
        allServices: all.map(function (s) {
          return Object.assign({}, s, { proxy: services.policy(s) });
        })
      });
    }).catch(next);
  });

  /*
   * GET commits
   */
  app.get('/commits', function (req, res) {
    sendCommits(settings.commitsRepo, res);
  });

  /*
   * POST settings
   */
  app.post('/', function (req, res, next) {
    if (!sameOrigin(req)) {
      return res.status(403).send('Cross-origin request rejected');
    }
    try {
      config.updateFromForm(req.body || {});
    } catch (err) {
      return next(err);
    }
    services.clearChecks();
    services.syncListeners().then(function () {
      return services.checkAll();
    }).catch(function (err) {
      console.error(err);
    });

    // redirect to home
    res.redirect(req.get('referer') || '/');
  });

  return app;
}

module.exports = createApp;
