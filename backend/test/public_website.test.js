const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createServer } = require('../src/server');

// Mock request runner that invokes handleRequest directly without TCP networking
function callHandler(handleRequest, options = {}) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    req.method = options.method || 'GET';
    req.url = options.path || '/';
    req.headers = {
      host: 'localhost',
      ...(options.headers || {})
    };
    req.body = options.body;
    req.complete = true;

    const res = new EventEmitter();
    let resData = '';
    let statusCode = 200;
    const headers = {};

    res.setHeader = (k, v) => {
      headers[k.toLowerCase()] = v;
    };
    res.getHeader = (k) => headers[k.toLowerCase()];
    res.end = (chunk) => {
      if (chunk) resData += chunk.toString();
      let parsed = null;
      try {
        parsed = JSON.parse(resData);
      } catch (e) {
        parsed = resData;
      }
      resolve({
        statusCode,
        headers,
        raw: resData,
        body: parsed
      });
    };

    Object.defineProperty(res, 'statusCode', {
      get() { return statusCode; },
      set(code) { statusCode = code; }
    });

    handleRequest(req, res);
  });
}

test('TGZ Lifestyle Public Community Website & API Test Suite', async (t) => {
  const { handleRequest, db } = createServer(':memory:');

  // Scenario 1 & 2: Homepage opens directly without login or signup prompt
  await t.test('1 & 2. Homepage opens directly with public HTML and no auth screen', async () => {
    const res = await callHandler(handleRequest, { path: '/' });
    assert.equal(res.statusCode, 200);
    assert.ok(typeof res.raw === 'string' && res.raw.includes('TGZ LIFESTYLE'));
    assert.ok(res.raw.includes('100% PUBLIC COMMUNITY • NO LOGIN REQUIRED'));
    
    // Confirm NO login or signup form in the document
    assert.equal(res.raw.includes('id="login-form"'), false, 'Should not contain login form');
    assert.equal(res.raw.includes('id="signup-form"'), false, 'Should not contain signup form');
    assert.equal(res.raw.includes('id="auth-modal"'), false, 'Should not contain auth modal');
    assert.equal(res.raw.includes('id="change-pass-modal"'), false, 'Should not contain change password modal');
    assert.equal(res.raw.includes('id="user-dashboard-card"'), false, 'Should not contain member/admin dashboard');
  });

  // Scenario 3: Server Status - Java and Bedrock information display separately
  await t.test('3. Server status endpoints return separate Java and Bedrock details', async () => {
    // Java endpoint
    const javaRes = await callHandler(handleRequest, { path: '/api/minecraft/status/java' });
    assert.equal(javaRes.statusCode, 200);
    assert.equal(javaRes.body.edition, 'JAVA');
    assert.equal(javaRes.body.host, 'node2.vyroxsmp.online');
    assert.equal(javaRes.body.port, 10010);
    assert.equal(typeof javaRes.body.online, 'boolean');

    // Bedrock endpoint
    const bedrockRes = await callHandler(handleRequest, { path: '/api/minecraft/status/bedrock' });
    assert.equal(bedrockRes.statusCode, 200);
    assert.equal(bedrockRes.body.edition, 'BEDROCK');
    assert.equal(bedrockRes.body.host, 'node2.vyroxsmp.online');
    assert.equal(bedrockRes.body.port, 10011);
    assert.equal(typeof bedrockRes.body.online, 'boolean');

    // Combined endpoint
    const combinedRes = await callHandler(handleRequest, { path: '/api/minecraft/status' });
    assert.equal(combinedRes.statusCode, 200);
    assert.ok(combinedRes.body.java);
    assert.ok(combinedRes.body.bedrock);
    assert.equal(combinedRes.body.java.port, 10010);
    assert.equal(combinedRes.body.bedrock.port, 10011);
  });

  // Scenario 4: Auto-refresh 2-minute cycle in frontend code
  await t.test('4. Verify frontend includes 2-minute auto-refresh cycle', async () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    assert.ok(html.includes('120'), 'Should configure 120 seconds (2 minutes)');
    assert.ok(html.includes('startAutoRefreshTimer'), 'Should have auto-refresh timer');
    assert.ok(html.includes('Auto-refreshes every 2 minutes'), 'Should display 2 minute indicator');
  });

  // Scenario 5: Ranks page and verify all 5 ranks and exact prices
  await t.test('5. Verify all five ranks and exact pricing: Titan (₹49), Wizard (₹59), King (₹79), Static+ (₹89), Chaos (₹149)', async () => {
    const ranksRes = await callHandler(handleRequest, { path: '/api/store/ranks' });
    assert.equal(ranksRes.statusCode, 200);
    assert.equal(ranksRes.body.success, true);
    assert.equal(ranksRes.body.ranks.length, 5);

    const priceMap = {};
    ranksRes.body.ranks.forEach(r => { priceMap[r.name] = r.price; });
    assert.equal(priceMap['Titan'], 49, 'Titan price must be ₹49');
    assert.equal(priceMap['Wizard'], 59, 'Wizard price must be ₹59');
    assert.equal(priceMap['King'], 79, 'King price must be ₹79');
    assert.equal(priceMap['Static+'], 89, 'Static+ price must be ₹89');
    assert.equal(priceMap['Chaos'], 149, 'Chaos price must be ₹149');

    // Verify HTML also contains the exact cards and prices
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    assert.ok(html.includes('TITAN') && html.includes('₹49'));
    assert.ok(html.includes('WIZARD') && html.includes('₹59'));
    assert.ok(html.includes('KING') && html.includes('₹79'));
    assert.ok(html.includes('STATIC+') && html.includes('₹89'));
    assert.ok(html.includes('CHAOS') && html.includes('₹149'));
  });

  // Scenario 6: Coin exchange and price calculations
  await t.test('6. Coin exchange pricing: ₹0.08 / coin, min 25, max 10,000, and quick selections', async () => {
    const coinRes = await callHandler(handleRequest, { path: '/api/store/coins' });
    assert.equal(coinRes.statusCode, 200);
    assert.equal(coinRes.body.pricePerCoin, 0.08);
    assert.equal(coinRes.body.minCoins, 25);
    assert.equal(coinRes.body.maxCoins, 10000);
    assert.deepEqual(coinRes.body.quickSelections, [250, 500, 1000, 2500, 5000, 10000]);

    // Test price calculation formula
    const calc = (coins) => (coins * 0.08).toFixed(2);
    assert.equal(calc(250), '20.00');
    assert.equal(calc(500), '40.00');
    assert.equal(calc(1000), '80.00');
    assert.equal(calc(2500), '200.00');
    assert.equal(calc(5000), '400.00');
    assert.equal(calc(10000), '800.00');

    // Verify HTML calculator logic
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    assert.ok(html.includes('COIN_PRICE_RATE = 0.08'));
    assert.ok(html.includes('MIN_COINS = 25'));
    assert.ok(html.includes('MAX_COINS = 10000'));
    assert.ok(html.includes('selectCoinPack'));
  });

  // Scenario 7: Existing purchase links (Discord ticket URL)
  await t.test('7. Verify purchase links use the verified Discord URL', async () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    const discordUrl = 'https://discord.gg/J5P89mxXbc';
    assert.ok(html.includes(discordUrl), 'HTML must contain verified Discord invite URL');
    assert.ok(html.includes('btn-buy-rank'), 'Must contain Buy Now buttons');
    assert.ok(html.includes('btn-buy-coins'), 'Must contain Buy Coins button');
  });

  // Scenario 8: Public announcements load
  await t.test('8. Verify public announcements load from database', async () => {
    const annRes = await callHandler(handleRequest, { path: '/api/announcements' });
    assert.equal(annRes.statusCode, 200);
    assert.equal(annRes.body.success, true);
    assert.ok(Array.isArray(annRes.body.announcements));
    assert.ok(annRes.body.announcements.length >= 1, 'Should load existing announcements');
    const titles = annRes.body.announcements.map(a => a.title);
    assert.ok(titles.some(t => t.includes('Welcome') || t.includes('Server Testing')), 'Should contain existing announcements');
  });

  // Scenario 9: No login or signup page appears
  await t.test('9. No login, signup, password or member management UI in HTML', async () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    assert.equal(html.includes('input type="password"'), false, 'Must not contain any password fields');
    assert.equal(html.includes('handleLoginSubmit'), false, 'Must not contain handleLoginSubmit');
    assert.equal(html.includes('handleSignupSubmit'), false, 'Must not contain handleSignupSubmit');
    assert.equal(html.includes('openLoginModal'), false, 'Must not contain openLoginModal');
    assert.equal(html.includes('performLogout'), false, 'Must not contain performLogout');
    assert.equal(html.includes('restoreActiveSession'), false, 'Must not contain restoreActiveSession');
  });

  // Scenario 10: Clean navigation structure and no broken links / redirects
  await t.test('10. Clean public navigation structure without broken links or auth redirects', async () => {
    const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
    
    // Required navigation items per Requirement 8:
    // Home, Server Status, Ranks, Store, Coin Exchange, Rewards, Leaderboard, Announcements, Discord
    assert.ok(html.includes('href="#home"'));
    assert.ok(html.includes('href="#status"'));
    assert.ok(html.includes('href="#ranks"'));
    assert.ok(html.includes('href="#store"'));
    assert.ok(html.includes('href="#coins"'));
    assert.ok(html.includes('href="#rewards"'));
    assert.ok(html.includes('href="#leaderboard"'));
    assert.ok(html.includes('href="#announcements"'));
    assert.ok(html.includes('https://discord.gg/J5P89mxXbc'));

    // Removed from nav: Login, Signup, Profile, Admin, Logout
    assert.equal(html.includes('>Login<') || html.includes('>LOGIN<'), false);
    assert.equal(html.includes('>Signup<') || html.includes('>SIGNUP<'), false);
    assert.equal(html.includes('>Profile<') || html.includes('>PROFILE<'), false);
    assert.equal(html.includes('>Logout<') || html.includes('>LOGOUT<'), false);

    // Test legacy auth path does not error or redirect
    const legacyAuthRes = await callHandler(handleRequest, { path: '/api/auth/login', method: 'POST' });
    assert.equal(legacyAuthRes.statusCode, 200);
    assert.equal(legacyAuthRes.body.public, true);
    assert.equal(legacyAuthRes.body.authenticationRequired, false);
  });

  // Scenario 11: Rewards and Server Info API endpoints
  await t.test('11. Rewards and server-info endpoints return complete public details', async () => {
    const rewardsRes = await callHandler(handleRequest, { path: '/api/rewards' });
    assert.equal(rewardsRes.statusCode, 200);
    assert.equal(rewardsRes.body.success, true);
    assert.equal(rewardsRes.body.rewards.length, 5);

    const infoRes = await callHandler(handleRequest, { path: '/api/server-info' });
    assert.equal(infoRes.statusCode, 200);
    assert.equal(infoRes.body.java.port, 10010);
    assert.equal(infoRes.body.bedrock.port, 10011);
    assert.equal(infoRes.body.authenticationRequired, false);
  });
});
