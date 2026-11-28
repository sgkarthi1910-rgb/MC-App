const { generateId } = require('../crypto-utils');

function setupMessageRoutes(router, db) {
  // Helper to ensure canonical conversation id and participant linkage
  function getOrCreateConversation(userA, userB) {
    const [u1, u2] = [userA, userB].sort();
    let conv = db.prepare('SELECT id, user1_id, user2_id, updated_at FROM conversations WHERE user1_id = ? AND user2_id = ?').get(u1, u2);
    if (!conv) {
      const convId = generateId('conv');
      const now = Date.now();
      db.prepare('INSERT INTO conversations (id, user1_id, user2_id, updated_at) VALUES (?, ?, ?, ?)').run(convId, u1, u2, now);
      try {
        db.prepare('INSERT INTO conversation_participants (conversation_id, user_id, joined_at) VALUES (?, ?, ?)').run(convId, u1, now);
        db.prepare('INSERT INTO conversation_participants (conversation_id, user_id, joined_at) VALUES (?, ?, ?)').run(convId, u2, now);
      } catch (e) {}
      return convId;
    }

    // Ensure participants table is populated
    try {
      db.prepare('INSERT INTO conversation_participants (conversation_id, user_id, joined_at) VALUES (?, ?, ?)').run(conv.id, u1, conv.updated_at || Date.now());
      db.prepare('INSERT INTO conversation_participants (conversation_id, user_id, joined_at) VALUES (?, ?, ?)').run(conv.id, u2, conv.updated_at || Date.now());
    } catch (e) {}

    return conv.id;
  }

  function formatMessage(m) {
    if (!m) return null;
    const isRead = Boolean(m.is_read || m.isRead);
    return {
      id: m.id,
      conversationId: m.conversation_id || m.conversationId,
      conversation_id: m.conversation_id || m.conversationId,
      senderId: m.sender_id || m.senderId,
      sender_id: m.sender_id || m.senderId,
      senderName: m.sender_name || m.senderName || '',
      sender_name: m.sender_name || m.senderName || '',
      senderRole: m.sender_role || m.senderRole || 'MEMBER',
      sender_role: m.sender_role || m.senderRole || 'MEMBER',
      senderAvatar: m.sender_avatar || m.senderAvatar || 'player',
      sender_avatar: m.sender_avatar || m.senderAvatar || 'player',
      recipientId: m.recipient_id || m.recipientId,
      recipient_id: m.recipient_id || m.recipientId,
      content: m.content,
      isRead,
      is_read: isRead ? 1 : 0,
      createdAt: m.created_at || m.createdAt,
      created_at: m.created_at || m.createdAt
    };
  }

  // 1. LIST CONVERSATIONS FOR CURRENT USER
  router.get('/api/messages/conversations', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const currentUserId = req.user.id;

    // Get current user's team for comparison
    let myTeamId = null;
    try {
      const myTeam = db.prepare('SELECT team_id FROM team_members WHERE user_id = ?').get(currentUserId);
      myTeamId = myTeam ? myTeam.team_id : null;
    } catch (e) {}

    // Find all conversations where current user is a participant
    const rawConvs = db.prepare(`
      SELECT id, user1_id, user2_id, updated_at
      FROM conversations
      WHERE user1_id = ? OR user2_id = ?
      ORDER BY updated_at DESC
    `).all(currentUserId, currentUserId);

    const conversations = rawConvs.map(c => {
      const partnerId = (c.user1_id === currentUserId ? c.user2_id : c.user1_id);
      const partner = db.prepare('SELECT id, display_name, role, status, avatar FROM users WHERE id = ?').get(partnerId);

      // Latest message
      const lastMsg = db.prepare(`
        SELECT id, sender_id, recipient_id, content, created_at, is_read
        FROM messages
        WHERE conversation_id = ?
        ORDER BY created_at DESC
        LIMIT 1
      `).get(c.id);

      // Unread count for current user
      const unreadRow = db.prepare(`
        SELECT COUNT(*) AS cnt
        FROM messages
        WHERE conversation_id = ? AND recipient_id = ? AND is_read = 0
      `).get(c.id, currentUserId);
      const unreadCount = unreadRow?.cnt || 0;

      // Partner team
      let partnerTeamName = null;
      try {
        const pTeam = db.prepare(`
          SELECT tm.team_id, t.name AS team_name
          FROM team_members tm
          JOIN teams t ON tm.team_id = t.id
          WHERE tm.user_id = ?
        `).get(partnerId);
        if (pTeam) partnerTeamName = pTeam.team_name;
      } catch (e) {}

      const partnerName = partner ? partner.display_name : partnerId;
      const partnerRole = partner ? partner.role : 'MEMBER';
      const partnerStatus = partner ? partner.status : 'ACTIVE';
      const partnerAvatar = partner?.avatar || 'player';

      return {
        id: c.id,
        conversationId: c.id,
        conversation_id: c.id,
        updatedAt: c.updated_at,
        updated_at: c.updated_at,
        partnerId,
        partner_id: partnerId,
        partnerName,
        partner_name: partnerName,
        partnerRole,
        partner_role: partnerRole,
        partnerStatus,
        partner_status: partnerStatus,
        partnerAvatar,
        partner_avatar: partnerAvatar,
        partnerTeam: partnerTeamName,
        partner_team: partnerTeamName,
        isSharedTeam: Boolean(myTeamId && partnerTeamName && myTeamId === partnerTeamName),
        lastMessage: lastMsg ? lastMsg.content : null,
        last_message: lastMsg ? lastMsg.content : null,
        lastMessageTime: lastMsg ? lastMsg.created_at : null,
        last_message_time: lastMsg ? lastMsg.created_at : null,
        lastSenderId: lastMsg ? lastMsg.sender_id : null,
        last_sender_id: lastMsg ? lastMsg.sender_id : null,
        unreadCount,
        unread_count: unreadCount
      };
    });

    return res.json({ conversations });
  });

  // 1B. SEARCH USERS TO START A NEW CONVERSATION
  router.get('/api/messages/users/search', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const query = ((req.query && req.query.q) || '').trim().toLowerCase();
    const currentUserId = req.user.id;

    let users;
    if (!query) {
      // Return recent active members up to 25
      users = db.prepare(`
        SELECT u.id, u.display_name, u.role, u.status, COALESCE(u.avatar, 'player') AS avatar,
               u.minecraft_username,
               (SELECT t.name FROM team_members tm JOIN teams t ON tm.team_id = t.id WHERE tm.user_id = u.id LIMIT 1) AS team_name
        FROM users u
        WHERE u.id != ? AND u.status NOT IN ('SUSPENDED', 'BANNED')
        ORDER BY u.created_at DESC
        LIMIT 25
      `).all(currentUserId);
    } else {
      const pattern = `%${query}%`;
      users = db.prepare(`
        SELECT u.id, u.display_name, u.role, u.status, COALESCE(u.avatar, 'player') AS avatar,
               u.minecraft_username,
               (SELECT t.name FROM team_members tm JOIN teams t ON tm.team_id = t.id WHERE tm.user_id = u.id LIMIT 1) AS team_name
        FROM users u
        WHERE u.id != ? AND u.status NOT IN ('SUSPENDED', 'BANNED')
          AND (u.id LIKE ? OR LOWER(u.display_name) LIKE ? OR LOWER(COALESCE(u.minecraft_username, '')) LIKE ?)
        ORDER BY u.display_name ASC
        LIMIT 30
      `).all(currentUserId, pattern, pattern, pattern);
    }

    // Also get current user's team to check if shared
    let myTeamId = null;
    try {
      const myTeam = db.prepare('SELECT team_id FROM team_members WHERE user_id = ?').get(currentUserId);
      myTeamId = myTeam ? myTeam.team_id : null;
    } catch (e) {}

    const formatted = users.map(u => {
      let isSharedTeam = false;
      if (myTeamId) {
        try {
          const partnerTeam = db.prepare('SELECT team_id FROM team_members WHERE user_id = ?').get(u.id);
          if (partnerTeam && partnerTeam.team_id === myTeamId) {
            isSharedTeam = true;
          }
        } catch (e) {}
      }
      return {
        id: u.id,
        displayName: u.display_name,
        display_name: u.display_name,
        role: u.role,
        status: u.status,
        avatar: u.avatar || 'player',
        minecraftUsername: u.minecraft_username || null,
        minecraft_username: u.minecraft_username || null,
        teamName: u.team_name || null,
        team_name: u.team_name || null,
        isSharedTeam
      };
    });

    return res.json({ users: formatted });
  });

  // 2. GET MESSAGES IN CONVERSATION WITH SPECIFIC USER
  router.get('/api/messages/conversations/:withUserId', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const currentUserId = req.user.id;
    const withUserId = req.params.withUserId.toLowerCase().trim();

    if (withUserId === currentUserId) {
      return res.status(400).json({ error: 'Cannot open a conversation with yourself.' });
    }

    const partner = db.prepare('SELECT id, display_name, role, status, avatar FROM users WHERE id = ?').get(withUserId);
    if (!partner) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const convId = getOrCreateConversation(currentUserId, withUserId);

    // Mark unread messages as read
    try {
      db.prepare('UPDATE messages SET is_read = 1 WHERE conversation_id = ? AND recipient_id = ?')
        .run(convId, currentUserId);
    } catch (e) {}

    const rawMessages = db.prepare(`
      SELECT m.id, m.conversation_id, m.sender_id, m.recipient_id, m.content, m.is_read, m.created_at,
             u.display_name AS sender_name, u.role AS sender_role, COALESCE(u.avatar, 'player') AS sender_avatar
      FROM messages m
      JOIN users u ON m.sender_id = u.id
      WHERE m.conversation_id = ?
      ORDER BY m.created_at ASC
    `).all(convId);

    // Check shared team
    let partnerTeamName = null;
    let isSharedTeam = false;
    try {
      const myTeam = db.prepare('SELECT team_id FROM team_members WHERE user_id = ?').get(currentUserId);
      const partnerTeam = db.prepare(`
        SELECT tm.team_id, t.name AS team_name
        FROM team_members tm
        JOIN teams t ON tm.team_id = t.id
        WHERE tm.user_id = ?
      `).get(withUserId);
      if (partnerTeam) partnerTeamName = partnerTeam.team_name;
      if (myTeam && partnerTeam && myTeam.team_id === partnerTeam.team_id) {
        isSharedTeam = true;
      }
    } catch (e) {}

    return res.json({
      conversationId: convId,
      conversation_id: convId,
      partner: {
        id: partner.id,
        displayName: partner.display_name,
        display_name: partner.display_name,
        role: partner.role,
        status: partner.status,
        avatar: partner.avatar || 'player',
        teamName: partnerTeamName,
        team_name: partnerTeamName,
        isSharedTeam
      },
      messages: rawMessages.map(formatMessage)
    });
  });

  // 3. SEND MESSAGE
  router.post('/api/messages', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    if (req.user.status === 'SUSPENDED' || req.user.status === 'BANNED') {
      return res.status(403).json({ error: 'Your account is suspended or banned. You cannot send messages.' });
    }

    const recipientId = req.body?.recipientId || req.body?.recipient_id;
    const content = req.body?.content;
    const clientMsgId = req.body?.clientMessageId || req.body?.clientMsgId;

    if (!recipientId || !content || typeof content !== 'string' || content.trim().length === 0) {
      return res.status(400).json({ error: 'Recipient and content are required.' });
    }

    const cleanRecipientId = recipientId.toLowerCase().trim();
    if (cleanRecipientId === req.user.id) {
      return res.status(400).json({ error: 'You cannot message yourself.' });
    }

    const recipient = db.prepare('SELECT id, display_name, role, status FROM users WHERE id = ?').get(cleanRecipientId);
    if (!recipient) {
      return res.status(404).json({ error: 'Recipient user does not exist.' });
    }

    if (recipient.status === 'SUSPENDED' || recipient.status === 'BANNED') {
      return res.status(400).json({ error: 'Cannot message a suspended or banned account.' });
    }

    const cleanContent = content.trim().slice(0, 2000);
    const convId = getOrCreateConversation(req.user.id, cleanRecipientId);
    const now = Date.now();

    // Deduplication check: Prevent duplicate spam within 2 seconds
    const recentDuplicate = db.prepare(`
      SELECT id, conversation_id, sender_id, recipient_id, content, is_read, created_at
      FROM messages
      WHERE conversation_id = ? AND sender_id = ? AND content = ? AND created_at > ?
      ORDER BY created_at DESC
      LIMIT 1
    `).get(convId, req.user.id, cleanContent, now - 2000);

    if (recentDuplicate) {
      return res.status(200).json({
        success: true,
        message: formatMessage({
          ...recentDuplicate,
          sender_name: req.user.display_name,
          sender_role: req.user.role,
          sender_avatar: req.user.avatar || 'player'
        }),
        duplicatePrevented: true
      });
    }

    const msgId = generateId('msg');

    db.prepare(`
      INSERT INTO messages (id, conversation_id, sender_id, recipient_id, content, is_read, created_at)
      VALUES (?, ?, ?, ?, ?, 0, ?)
    `).run(msgId, convId, req.user.id, cleanRecipientId, cleanContent, now);

    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, convId);

    const saved = {
      id: msgId,
      conversation_id: convId,
      conversationId: convId,
      sender_id: req.user.id,
      senderId: req.user.id,
      sender_name: req.user.display_name,
      senderName: req.user.display_name,
      sender_role: req.user.role,
      senderRole: req.user.role,
      sender_avatar: req.user.avatar || 'player',
      senderAvatar: req.user.avatar || 'player',
      recipient_id: cleanRecipientId,
      recipientId: cleanRecipientId,
      content: cleanContent,
      is_read: 0,
      isRead: false,
      created_at: now,
      createdAt: now
    };

    return res.status(201).json({
      success: true,
      message: formatMessage(saved)
    });
  });

  // 4. UNREAD MESSAGE COUNT (for dashboard badge)
  router.get('/api/messages/unread-count', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const unread = db.prepare('SELECT COUNT(*) AS count FROM messages WHERE recipient_id = ? AND is_read = 0')
      .get(req.user.id);
    const count = unread?.count || 0;

    return res.json({ unreadCount: count, count });
  });

  // 5. REAL-TIME MESSAGE POLLING (LIGHTWEIGHT FALLBACK)
  router.get('/api/messages/poll', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const since = parseInt(req.query?.since || '0', 10);
    const activePartner = req.query?.partner ? req.query.partner.trim().toLowerCase() : null;
    const activeGroup = req.query?.groupId ? req.query.groupId.trim() : null;
    const now = Date.now();

    // Unread DMs
    const dmUnreadRow = db.prepare('SELECT COUNT(*) AS count FROM messages WHERE recipient_id = ? AND is_read = 0').get(req.user.id);
    const unreadDMCount = dmUnreadRow?.count || 0;

    // Check if new messages in active DM conversation
    let newDMMessages = [];
    if (activePartner) {
      const [u1, u2] = [req.user.id, activePartner].sort();
      const conv = db.prepare('SELECT id FROM conversations WHERE user1_id = ? AND user2_id = ?').get(u1, u2);
      if (conv) {
        newDMMessages = db.prepare(`
          SELECT m.id, m.conversation_id, m.sender_id, m.recipient_id, m.content, m.is_read, m.created_at,
                 u.display_name AS sender_name, u.role AS sender_role, COALESCE(u.avatar, 'player') AS sender_avatar
          FROM messages m
          JOIN users u ON m.sender_id = u.id
          WHERE m.conversation_id = ? AND m.created_at > ?
          ORDER BY m.created_at ASC
        `).all(conv.id, since);
        if (newDMMessages.length > 0) {
          db.prepare('UPDATE messages SET is_read = 1 WHERE conversation_id = ? AND recipient_id = ?').run(conv.id, req.user.id);
        }
      }
    }

    // Check if new messages in active group
    let newGroupMessages = [];
    if (activeGroup) {
      const isMember = db.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?').get(activeGroup, req.user.id);
      if (isMember || req.user.role === 'ADMIN') {
        newGroupMessages = db.prepare(`
          SELECT gm.id, gm.group_id, gm.sender_id, gm.content, gm.created_at,
                 u.display_name AS sender_name, u.role AS sender_role, COALESCE(u.avatar, 'player') AS sender_avatar
          FROM group_messages gm
          JOIN users u ON gm.sender_id = u.id
          WHERE gm.group_id = ? AND gm.created_at > ?
          ORDER BY gm.created_at ASC
        `).all(activeGroup, since);
        if (newGroupMessages.length > 0) {
          try {
            db.prepare('UPDATE group_message_reads SET last_read_at = ? WHERE group_id = ? AND user_id = ?').run(now, activeGroup, req.user.id);
          } catch (e) {}
        }
      }
    }

    return res.json({
      serverTime: now,
      unreadCount: unreadDMCount,
      newDMMessages: newDMMessages.map(formatMessage),
      newGroupMessages
    });
  });

  // 6. MODERATION: Staff message overview and deletion
  router.get('/api/messages/moderation/recent', (req, res) => {
    if (!req.user || (req.user.role !== 'ADMIN' && req.user.role !== 'MODERATOR')) {
      return res.status(403).json({ error: 'Staff access required.' });
    }

    const recent = db.prepare(`
      SELECT m.id, m.conversation_id, m.sender_id, m.recipient_id, m.content, m.created_at,
             s.display_name AS sender_name, s.role AS sender_role,
             r.display_name AS recipient_name, r.role AS recipient_role
      FROM messages m
      JOIN users s ON m.sender_id = s.id
      JOIN users r ON m.recipient_id = r.id
      ORDER BY m.created_at DESC
      LIMIT 100
    `).all();

    return res.json({ messages: recent });
  });

  // 7. DELETE A SINGLE MESSAGE (Sender can delete own message, or Staff can moderate)
  router.delete('/api/messages/:id', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { id } = req.params;
    const msg = db.prepare('SELECT id, sender_id FROM messages WHERE id = ?').get(id);
    if (!msg) {
      return res.status(404).json({ error: 'Message not found.' });
    }

    const isSender = msg.sender_id === req.user.id;
    const isStaff = req.user.role === 'ADMIN' || req.user.role === 'MODERATOR';

    if (!isSender && !isStaff) {
      return res.status(403).json({ error: 'You can only delete your own messages unless you are staff.' });
    }

    db.prepare('DELETE FROM messages WHERE id = ?').run(id);
    return res.json({ success: true, message: 'Message deleted successfully.' });
  });

  // 8. DELETE / CLEAR AN ENTIRE CONVERSATION
  router.delete('/api/messages/conversations/:withUserId', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const currentUserId = req.user.id;
    const withUserId = req.params.withUserId.toLowerCase().trim();

    const [u1, u2] = [currentUserId, withUserId].sort();
    const conv = db.prepare('SELECT id FROM conversations WHERE user1_id = ? AND user2_id = ?').get(u1, u2);

    if (conv) {
      db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(conv.id);
      db.prepare('DELETE FROM conversation_participants WHERE conversation_id = ?').run(conv.id);
      db.prepare('DELETE FROM conversations WHERE id = ?').run(conv.id);
    }

    return res.json({ success: true, message: 'Conversation deleted.' });
  });
}

module.exports = setupMessageRoutes;
