// Public Server Announcements Route
// Preserves existing announcement data from the database.
// All users can view public announcements without any login or session requirement.

function setupAnnouncementRoutes(router, db) {
  // 1. LIST PUBLIC ANNOUNCEMENTS
  router.get('/api/announcements', (req, res) => {
    try {
      const announcements = db.prepare(`
        SELECT id, title, content, author_name, category, is_pinned, created_at, updated_at
        FROM announcements
        ORDER BY is_pinned DESC, created_at DESC
      `).all();

      return res.json({
        success: true,
        announcements: announcements || []
      });
    } catch (err) {
      console.error('Error fetching announcements:', err);
      return res.status(500).json({ error: 'Failed to load announcements.' });
    }
  });

  // 2. LATEST ANNOUNCEMENT
  router.get('/api/announcements/latest', (req, res) => {
    try {
      const announcement = db.prepare(`
        SELECT id, title, content, author_name, category, is_pinned, created_at, updated_at
        FROM announcements
        ORDER BY is_pinned DESC, created_at DESC
        LIMIT 1
      `).get();

      return res.json({
        success: true,
        announcement: announcement || null
      });
    } catch (err) {
      console.error('Error fetching latest announcement:', err);
      return res.status(500).json({ error: 'Failed to load latest announcement.' });
    }
  });

  // 3. ANNOUNCEMENT DETAIL
  router.get('/api/announcements/:id', (req, res) => {
    try {
      const { id } = req.params;
      const announcement = db.prepare(`
        SELECT id, title, content, author_name, category, is_pinned, created_at, updated_at
        FROM announcements WHERE id = ?
      `).get(id);

      if (!announcement) {
        return res.status(404).json({ error: 'Announcement not found.' });
      }

      return res.json({
        success: true,
        announcement
      });
    } catch (err) {
      console.error('Error fetching announcement detail:', err);
      return res.status(500).json({ error: 'Failed to load announcement.' });
    }
  });
}

module.exports = setupAnnouncementRoutes;
