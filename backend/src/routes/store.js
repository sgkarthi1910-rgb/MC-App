// Public Store, Ranks, Coin Exchange, and Server Info Routes
// All endpoints are 100% public with no authentication required.

const RANKS = [
  {
    id: 'titan',
    name: 'Titan',
    price: 49,
    currency: 'INR',
    symbol: '₹',
    badge: 'STARTER',
    badgeClass: 'badge-emerald',
    color: '#10B981',
    perks: [
      '[Titan] Chat Prefix',
      '+2,500 Claim Blocks',
      '1x Common Key',
      'Access to /hat'
    ]
  },
  {
    id: 'wizard',
    name: 'Wizard',
    price: 59,
    currency: 'INR',
    symbol: '₹',
    badge: 'POPULAR',
    badgeClass: 'badge-cyan',
    color: '#38BDF8',
    perks: [
      '[Wizard] Prefix & Role',
      '+5,000 Claim Blocks',
      '1x Monthly Key',
      'Vault Storage (/pv 1)'
    ]
  },
  {
    id: 'king',
    name: 'King',
    price: 79,
    currency: 'INR',
    symbol: '₹',
    badge: 'ROYAL',
    badgeClass: 'badge-gold',
    color: '#FFAA00',
    perks: [
      '[King] Prefix & Role',
      '+8,000 Claim Blocks',
      '2x Special Crate Keys',
      '2x Vault Storage (/pv 1-2)'
    ]
  },
  {
    id: 'static_plus',
    name: 'Static+',
    price: 89,
    currency: 'INR',
    symbol: '₹',
    badge: 'ELITE',
    badgeClass: 'badge-purple',
    color: '#A855F7',
    perks: [
      '[Static+] Prefix & Role',
      '+15,000 Claim Blocks',
      'Priority Queue Access',
      '3x Vault Storage (/pv 1-3)'
    ]
  },
  {
    id: 'chaos',
    name: 'Chaos',
    price: 149,
    currency: 'INR',
    symbol: '₹',
    badge: 'SUPREME',
    badgeClass: 'badge-red',
    color: '#EF4444',
    perks: [
      '[Chaos] Prefix & Role',
      '+25,000 Claim Blocks',
      '5x Vault Storage (/pv 1-5)',
      'Monthly Lifestyle Mystery Crate'
    ]
  }
];

const COIN_CONFIG = {
  pricePerCoin: 0.08,
  minCoins: 25,
  maxCoins: 10000,
  currency: 'INR',
  symbol: '₹',
  quickSelections: [250, 500, 1000, 2500, 5000, 10000],
  quickPacks: [
    { coins: 250, price: 20.00 },
    { coins: 500, price: 40.00 },
    { coins: 1000, price: 80.00 },
    { coins: 2500, price: 200.00 },
    { coins: 5000, price: 400.00 },
    { coins: 10000, price: 800.00 }
  ],
  discordTicketUrl: 'https://discord.gg/J5P89mxXbc',
  instructions: 'Open a ticket on Discord at discord.gg/J5P89mxXbc in #tickets with your Minecraft In-Game Name (IGN) and coin amount.'
};

function setupStoreRoutes(router, db) {
  // 1. GET PUBLIC RANKS & PRICING
  router.get('/api/store/ranks', (req, res) => {
    return res.json({
      success: true,
      ranks: RANKS,
      discordTicketUrl: 'https://discord.gg/J5P89mxXbc',
      currency: 'INR',
      instructions: 'Open a ticket on Discord at discord.gg/J5P89mxXbc in #tickets with your Minecraft username to complete your purchase.'
    });
  });

  // 2. GET PUBLIC COIN EXCHANGE PRICING & TIERS
  router.get('/api/store/coins', (req, res) => {
    return res.json({
      success: true,
      ...COIN_CONFIG
    });
  });

  // 3. GET SERVER CONNECTION & PUBLIC INFO
  router.get('/api/server-info', (req, res) => {
    const host = db.prepare("SELECT value FROM app_settings WHERE key = 'minecraft_server_host'").get()?.value || 'node2.vyroxsmp.online';
    const javaPort = parseInt(db.prepare("SELECT value FROM app_settings WHERE key = 'minecraft_server_port'").get()?.value || '10010', 10);
    const bedrockPort = parseInt(db.prepare("SELECT value FROM app_settings WHERE key = 'minecraft_bedrock_port'").get()?.value || '10011', 10);
    const discordUrl = db.prepare("SELECT value FROM app_settings WHERE key = 'discord_invite_url'").get()?.value || 'https://discord.gg/J5P89mxXbc';
    const motd = db.prepare("SELECT value FROM app_settings WHERE key = 'motd'").get()?.value || 'Welcome to TGZ Lifestyle SMP!';

    return res.json({
      name: 'TGZ Lifestyle SMP',
      motd,
      java: {
        host,
        port: javaPort,
        address: `${host}:${javaPort}`,
        edition: 'Java Edition (PC / Mac / Linux)',
        version: '1.20+'
      },
      bedrock: {
        host,
        port: bedrockPort,
        address: `${host}:${bedrockPort}`,
        edition: 'Bedrock Edition (Mobile / Console / Windows)',
        portNumber: bedrockPort
      },
      discord: discordUrl,
      websiteType: 'Public Minecraft Community Website',
      authenticationRequired: false
    });
  });
}

module.exports = {
  setupStoreRoutes,
  RANKS,
  COIN_CONFIG
};
