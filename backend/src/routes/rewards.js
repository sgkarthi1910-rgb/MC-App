// Public Playtime Rewards Route
// Returns the 5 Playtime Crate Rewards:
// 1. Common Crate
// 2. Monthly Crate
// 3. Special Crate
// 4. Arcane Crate
// 5. Matrix Crate
// Accessible publicly to all visitors without login.

function setupRewardRoutes(router, db) {
  router.get('/api/rewards', (req, res) => {
    try {
      const crates = db.prepare(`
        SELECT reward_id, name, required_playtime_minutes, description, badge
        FROM reward_configs
        WHERE reward_id IN ('common_crate', 'monthly_crate', 'special_crate', 'arcane_crate', 'matrix_crate')
        ORDER BY 
          CASE reward_id
            WHEN 'common_crate' THEN 1
            WHEN 'monthly_crate' THEN 2
            WHEN 'special_crate' THEN 3
            WHEN 'arcane_crate' THEN 4
            WHEN 'matrix_crate' THEN 5
            ELSE 6
          END
      `).all();

      const formattedRewards = crates.map(crate => {
        const reqMinutes = crate.required_playtime_minutes;
        return {
          id: crate.reward_id,
          name: crate.name,
          description: crate.description,
          badge: crate.badge,
          requiredPlaytimeMinutes: reqMinutes,
          requiredPlaytimeFormatted: reqMinutes === null ? 'Active Playtime Reward' : `${reqMinutes} mins (${(reqMinutes / 60).toFixed(1)} hrs)`,
          unlockInstructions: 'Play on TGZ Lifestyle SMP (node2.vyroxsmp.online:10010) to accumulate playtime and receive crate keys automatically in-game!'
        };
      });

      return res.json({
        success: true,
        serverHost: 'node2.vyroxsmp.online',
        javaPort: 10010,
        bedrockPort: 10011,
        rewards: formattedRewards
      });
    } catch (err) {
      console.error('Error fetching rewards:', err);
      return res.status(500).json({ error: 'Failed to load rewards.' });
    }
  });
}

module.exports = setupRewardRoutes;
