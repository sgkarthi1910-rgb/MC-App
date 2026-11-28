const http = require('node:http');
const url = require('node:url');
const fs = require('node:fs');
const path = require('node:path');
const { getDatabase } = require('./db');

const setupAnnouncementRoutes = require('./routes/announcements');
const setupRewardRoutes = require('./routes/rewards');
const setupLeaderboardRoutes = require('./routes/leaderboard');
const { setupStoreRoutes } = require('./routes/store');

// Lightweight Router
class SimpleRouter {
  constructor() {
    this.routes = [];
  }

  add(method, pathPattern, handler) {
    const paramNames = [];
    const regexPath = pathPattern.replace(/:([a-zA-Z0-9_]+)/g, (_, name) => {
      paramNames.push(name);
      return '([^/]+)';
    });
    const regex = new RegExp(`^${regexPath}$`);
    this.routes.push({ method: method.toUpperCase(), regex, paramNames, handler });
  }

  get(path, handler) { this.add('GET', path, handler); }
  post(path, handler) { this.add('POST', path, handler); }
  put(path, handler) { this.add('PUT', path, handler); }
  delete(path, handler) { this.add('DELETE', path, handler); }
  all(path, handler) {
    ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'].forEach(m => this.add(m, path, handler));
  }

  match(method, pathname) {
    for (const route of this.routes) {
      if (route.method === method.toUpperCase()) {
        const match = pathname.match(route.regex);
        if (match) {
          const params = {};
          route.paramNames.forEach((name, i) => {
            params[name] = decodeURIComponent(match[i + 1]);
          });
          return { handler: route.handler, params };
        }
      }
    }
    return null;
  }
}

// MIME Types for static files
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.apk': 'application/vnd.android.package-archive',
  '.txt': 'text/plain; charset=utf-8'
};

function createServer(dbPath) {
  const db = getDatabase(dbPath);
  const router = new SimpleRouter();

  // Attach all public feature route groups
  setupLeaderboardRoutes(router, db);
  setupAnnouncementRoutes(router, db);
  setupRewardRoutes(router, db);
  setupStoreRoutes(router, db);

  // Root & Healthcheck endpoints
  router.get('/api', (req, res) => {
    res.json({
      status: 'ok',
      service: 'TGZ Lifestyle Community API',
      version: '2.0.0',
      authentication: 'none',
      websiteType: 'Public Minecraft Community Website',
      timestamp: Date.now(),
      endpoints: [
        '/api/minecraft/status',
        '/api/minecraft/status/java',
        '/api/minecraft/status/bedrock',
        '/api/leaderboard',
        '/api/rewards',
        '/api/announcements',
        '/api/store/ranks',
        '/api/store/coins',
        '/api/server-info',
        '/api/health'
      ]
    });
  });

  router.get('/api/health', (req, res) => {
    res.json({ status: 'ok', service: 'TGZ Lifestyle Community API', authentication: 'disabled', timestamp: Date.now() });
  });

  router.get('/health', (req, res) => {
    res.json({ status: 'ok', service: 'TGZ Lifestyle Community API', timestamp: Date.now() });
  });

  // App version check endpoint (for mobile / client compatibility)
  router.get('/api/version', (req, res) => {
    res.json({
      versionCode: 8,
      versionName: '1.7',
      publicWebsite: true,
      timestamp: Date.now()
    });
  });

  router.get('/api/app/version', (req, res) => {
    res.json({
      versionCode: 8,
      versionName: '1.7',
      publicWebsite: true,
      timestamp: Date.now()
    });
  });

  // Clean, informative response for any legacy auth route queries
  router.all('/api/auth/:action', (req, res) => {
    return res.json({
      public: true,
      authenticated: false,
      authenticationRequired: false,
      message: 'Authentication has been removed. TGZ Lifestyle is now a public website where all features are open without login.'
    });
  });

  const publicDirs = [
    path.join(__dirname, '..', 'public'),
    path.join(__dirname, '..', '..', 'public'),
    path.join(process.cwd(), 'public'),
    path.join(process.cwd(), 'backend', 'public')
  ];

  function findPublicFile(relPath) {
    const cleanRel = relPath.replace(/^\/+/, '');
    for (const pDir of publicDirs) {
      const candidate = path.join(pDir, cleanRel);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    }
    return null;
  }

  const handleRequest = async (req, res) => {
    // Helper helpers
    res.json = function(data) {
      const payload = JSON.stringify(data);
      this.setHeader('Content-Type', 'application/json; charset=utf-8');
      this.end(payload);
    };

    res.status = function(code) {
      this.statusCode = code;
      return this;
    };

    // CORS Headers
    const origin = req.headers.origin || '*';
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Plugin-Key');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url, 'http://localhost');
    req.pathname = parsedUrl.pathname;
    req.query = Object.fromEntries(parsedUrl.searchParams.entries());

    // 1. Check for Static Files (including index.html)
    if (req.method === 'GET' || req.method === 'HEAD') {
      let targetFile = null;
      if (req.pathname === '/' || req.pathname === '/index.html') {
        targetFile = findPublicFile('index.html');
      } else if (!req.pathname.startsWith('/api/') && !req.pathname.startsWith('/api')) {
        targetFile = findPublicFile(req.pathname);
      }

      if (targetFile) {
        try {
          const ext = path.extname(targetFile).toLowerCase();
          const contentType = MIME_TYPES[ext] || 'application/octet-stream';
          const fileContent = fs.readFileSync(targetFile);
          res.setHeader('Content-Type', contentType);
          res.statusCode = 200;
          res.end(fileContent);
          return;
        } catch (err) {
          console.error('[TGZ LIFESTEAL] Static file read error:', err);
        }
      }
    }

    // 2. Buffer request body for POST/PUT if needed
    let parsedBody = null;
    if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
      if (req.body !== undefined && req.body !== null) {
        if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
          parsedBody = req.body;
        } else if (typeof req.body === 'string') {
          try { parsedBody = JSON.parse(req.body); } catch (e) { parsedBody = {}; }
        } else if (Buffer.isBuffer(req.body)) {
          try { parsedBody = JSON.parse(req.body.toString('utf8')); } catch (e) { parsedBody = {}; }
        } else {
          parsedBody = {};
        }
      } else if (req.complete || req.readableEnded || req.destroyed || (req._readableState && req._readableState.ended)) {
        parsedBody = {};
      } else {
        parsedBody = await new Promise((resolve) => {
          let resolved = false;
          const finish = (val) => {
            if (!resolved) {
              resolved = true;
              clearTimeout(timer);
              resolve(val);
            }
          };
          const timer = setTimeout(() => finish({}), 1500);

          let bodyData = '';
          req.on('data', chunk => {
            bodyData += chunk;
            if (bodyData.length > 2 * 1024 * 1024) req.destroy();
          });
          req.on('end', () => {
            try {
              finish(bodyData ? JSON.parse(bodyData) : {});
            } catch (e) {
              finish({});
            }
          });
          req.on('error', () => finish({}));
          if (typeof req.resume === 'function') req.resume();
        });
      }
    }
    req.body = parsedBody || {};

    if (typeof db.ensureSynced === 'function') {
      await db.ensureSynced();
    }

    // 3. Dispatch to API Router
    const match = router.match(req.method, req.pathname);
    if (match) {
      req.params = match.params;
      try {
        match.handler(req, res);
      } catch (err) {
        console.error('Unhandled route error:', err);
        return res.status(500).json({ error: 'Internal Server Error' });
      }
      return;
    }

    // Fallback: If root was requested but static file wasn't found, return public API status
    if (req.pathname === '/') {
      return res.json({
        status: 'ok',
        service: 'TGZ Lifestyle Public Portal',
        public: true,
        message: 'Welcome to TGZ Lifestyle SMP Public Portal.'
      });
    }

    return res.status(404).json({ error: `Cannot ${req.method} ${req.pathname}` });
  };

  const server = http.createServer(handleRequest);

  return { server, db, router, handleRequest };
}

// Start standalone server if invoked directly
if (require.main === module) {
  const PORT = parseInt(process.env.PORT || '3000', 10);
  const HOST = process.env.HOST || '0.0.0.0';
  const { server } = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`[TGZ LIFESTEAL] Public Community Backend running at http://${HOST}:${PORT}`);
    console.log(`[TGZ LIFESTEAL] Minecraft SMP: ${process.env.MINECRAFT_SERVER_HOST || 'node2.vyroxsmp.online'}:${process.env.MINECRAFT_SERVER_PORT || '10010'}`);
    console.log(`[TGZ LIFESTEAL] Mode: 100% PUBLIC COMMUNITY (Authentication Removed)`);
  });
}

module.exports = {
  createServer
};
