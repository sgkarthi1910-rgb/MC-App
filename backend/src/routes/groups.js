const { generateId } = require('../crypto-utils');

function setupGroupRoutes(router, db) {
  function formatGroup(g) {
    if (!g) return null;
    const count = typeof g.member_count === 'number' ? g.member_count : (typeof g.memberCount === 'number' ? g.memberCount : 1);
    const unread = g.unread_count || g.unreadCount || 0;
    const lastTime = g.last_message_time || g.latestMessageTime || null;
    const latestMsg = g.last_message ? {
      content: g.last_message,
      senderId: g.last_sender_id,
      sender_id: g.last_sender_id,
      senderName: g.last_sender_name,
      sender_name: g.last_sender_name,
      createdAt: lastTime,
      created_at: lastTime
    } : (g.latestMessage || null);

    return {
      id: g.id,
      name: g.name,
      description: g.description || '',
      avatar: g.avatar || '👥',
      ownerId: g.owner_id || g.ownerId,
      owner_id: g.owner_id || g.ownerId,
      ownerName: g.owner_name || g.ownerName || '',
      owner_name: g.owner_name || g.ownerName || '',
      memberCount: count,
      member_count: count,
      myRole: g.my_role || g.myRole || 'MEMBER',
      my_role: g.my_role || g.myRole || 'MEMBER',
      createdAt: g.created_at || g.createdAt,
      created_at: g.created_at || g.createdAt,
      updatedAt: g.updated_at || g.updatedAt,
      updated_at: g.updated_at || g.updatedAt,
      unreadCount: unread,
      unread_count: unread,
      latestMessageTime: lastTime,
      latest_message_time: lastTime,
      latestMessage: latestMsg,
      latest_message: latestMsg
    };
  }

  function formatGroupMessage(m) {
    if (!m) return null;
    return {
      id: m.id,
      groupId: m.group_id || m.groupId,
      group_id: m.group_id || m.groupId,
      senderId: m.sender_id || m.senderId,
      sender_id: m.sender_id || m.senderId,
      senderName: m.sender_name || m.senderName || '',
      sender_name: m.sender_name || m.senderName || '',
      senderRole: m.sender_role || m.senderRole || 'MEMBER',
      sender_role: m.sender_role || m.senderRole || 'MEMBER',
      senderAvatar: m.sender_avatar || m.senderAvatar || 'player',
      sender_avatar: m.sender_avatar || m.senderAvatar || 'player',
      content: m.content,
      createdAt: m.created_at || m.createdAt,
      created_at: m.created_at || m.createdAt
    };
  }

  // 1. LIST GROUPS FOR CURRENT USER (OR ALL FOR ADMIN)
  router.get('/api/groups', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const currentUserId = req.user.id;
    const isAdmin = req.user.role === 'ADMIN';

    let groupRows = [];
    if (isAdmin) {
      groupRows = db.prepare('SELECT id, name, description, avatar, owner_id, created_at, updated_at FROM groups ORDER BY updated_at DESC').all();
    } else {
      const myMemberships = db.prepare('SELECT group_id, role FROM group_members WHERE user_id = ?').all(currentUserId);
      const myGroupIds = myMemberships.map(m => m.group_id);
      if (myGroupIds.length === 0) {
        return res.json({ groups: [] });
      }
      groupRows = db.prepare('SELECT id, name, description, avatar, owner_id, created_at, updated_at FROM groups ORDER BY updated_at DESC')
        .all()
        .filter(g => myGroupIds.includes(g.id));
    }

    const enrichedGroups = groupRows.map(g => {
      // Owner name
      const owner = db.prepare('SELECT display_name FROM users WHERE id = ?').get(g.owner_id);
      const ownerName = owner ? owner.display_name : g.owner_id;

      // Member count
      const memberCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM group_members WHERE group_id = ?').get(g.id);
      const memberCount = memberCountRow?.cnt || 0;

      // User's role in this group
      const membership = db.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?').get(g.id, currentUserId);
      const myRole = membership?.role || (isAdmin ? 'ADMIN' : 'NONE');

      // Latest message
      const lastMsg = db.prepare(`
        SELECT id, sender_id, content, created_at
        FROM group_messages
        WHERE group_id = ?
        ORDER BY created_at DESC
        LIMIT 1
      `).get(g.id);

      let lastSenderName = '';
      if (lastMsg) {
        const sender = db.prepare('SELECT display_name FROM users WHERE id = ?').get(lastMsg.sender_id);
        lastSenderName = sender ? sender.display_name : lastMsg.sender_id;
      }

      // Unread messages count
      const lastReadRow = db.prepare('SELECT last_read_at FROM group_message_reads WHERE group_id = ? AND user_id = ?').get(g.id, currentUserId);
      const lastReadAt = lastReadRow?.last_read_at || 0;

      let unreadCount = 0;
      if (lastReadAt > 0) {
        const unreadRow = db.prepare('SELECT COUNT(*) AS cnt FROM group_messages WHERE group_id = ? AND created_at > ?').get(g.id, lastReadAt);
        unreadCount = unreadRow?.cnt || 0;
      } else {
        const unreadRow = db.prepare('SELECT COUNT(*) AS cnt FROM group_messages WHERE group_id = ?').get(g.id);
        unreadCount = unreadRow?.cnt || 0;
      }

      return formatGroup({
        id: g.id,
        name: g.name,
        description: g.description,
        avatar: g.avatar,
        owner_id: g.owner_id,
        owner_name: ownerName,
        created_at: g.created_at,
        updated_at: g.updated_at,
        member_count: memberCount,
        my_role: myRole,
        last_message: lastMsg ? lastMsg.content : null,
        last_message_time: lastMsg ? lastMsg.created_at : null,
        last_sender_id: lastMsg ? lastMsg.sender_id : null,
        last_sender_name: lastSenderName,
        unread_count: unreadCount
      });
    });

    return res.json({ groups: enrichedGroups });
  });

  // 2. CREATE A NEW GROUP
  router.post('/api/groups', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    if (req.user.status === 'SUSPENDED' || req.user.status === 'BANNED') {
      return res.status(403).json({ error: 'Your account is suspended or banned.' });
    }

    const { name, description, avatar, member_ids, memberIds } = req.body || {};
    const candidateMembers = (Array.isArray(member_ids) ? member_ids : (Array.isArray(memberIds) ? memberIds : []));

    if (!name || typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 50) {
      return res.status(400).json({ error: 'Group name must be between 2 and 50 characters.' });
    }

    const cleanName = name.trim();
    const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 300) : '';
    const cleanAvatar = typeof avatar === 'string' && avatar.trim() ? avatar.trim() : '👥';

    const groupId = generateId('grp');
    const now = Date.now();

    db.prepare(`
      INSERT INTO groups (id, name, description, avatar, owner_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(groupId, cleanName, cleanDesc, cleanAvatar, req.user.id, now, now);

    // Creator is OWNER
    db.prepare(`
      INSERT INTO group_members (group_id, user_id, role, joined_at)
      VALUES (?, ?, 'OWNER', ?)
    `).run(groupId, req.user.id, now);

    // Add selected members
    for (const mId of candidateMembers) {
      if (!mId || typeof mId !== 'string') continue;
      const cleanMId = mId.trim().toLowerCase();
      if (cleanMId === req.user.id.toLowerCase()) continue;

      const target = db.prepare("SELECT id, status FROM users WHERE id = ?").get(cleanMId);
      if (target && target.status !== 'SUSPENDED' && target.status !== 'BANNED') {
        try {
          db.prepare(`
            INSERT INTO group_members (group_id, user_id, role, joined_at)
            VALUES (?, ?, 'MEMBER', ?)
          `).run(groupId, cleanMId, now);
        } catch (e) {}
      }
    }

    // Initialize read state for creator
    try {
      db.prepare(`
        INSERT INTO group_message_reads (group_id, user_id, last_read_at)
        VALUES (?, ?, ?)
      `).run(groupId, req.user.id, now);
    } catch (e) {}

    const memberCount = db.prepare('SELECT COUNT(*) AS cnt FROM group_members WHERE group_id = ?').get(groupId)?.cnt || 1;

    const createdGroup = formatGroup({
      id: groupId,
      name: cleanName,
      description: cleanDesc,
      avatar: cleanAvatar,
      owner_id: req.user.id,
      owner_name: req.user.display_name,
      created_at: now,
      updated_at: now,
      member_count: memberCount,
      my_role: 'OWNER'
    });

    return res.status(201).json({
      success: true,
      group: createdGroup
    });
  });

  // 3. GET GROUP DETAILS & PARTICIPANTS
  router.get('/api/groups/:groupId', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { groupId } = req.params;
    const group = db.prepare('SELECT id, name, description, avatar, owner_id, created_at, updated_at FROM groups WHERE id = ?').get(groupId);

    if (!group) {
      return res.status(404).json({ error: 'Group not found.' });
    }

    const membership = db.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?')
      .get(groupId, req.user.id);

    const isAdmin = req.user.role === 'ADMIN';
    if (!membership && !isAdmin) {
      return res.status(403).json({ error: 'You are not a member of this group.' });
    }

    const now = Date.now();
    const activeCutoff = now - (5 * 60 * 1000);

    const rawMembers = db.prepare(`
      SELECT gm.group_id, gm.user_id, gm.role, gm.joined_at,
             u.display_name, u.status, COALESCE(u.avatar, 'player') AS avatar
      FROM group_members gm
      JOIN users u ON gm.user_id = u.id
      WHERE gm.group_id = ?
      ORDER BY CASE gm.role WHEN 'OWNER' THEN 1 ELSE 2 END, gm.joined_at ASC
    `).all(groupId);

    const members = rawMembers.map(m => {
      let isOnline = false;
      try {
        const sess = db.prepare('SELECT id FROM sessions WHERE user_id = ? AND is_revoked = 0 AND expires_at > ? AND last_active_at > ?')
          .get(m.user_id, now, activeCutoff);
        isOnline = Boolean(sess);
      } catch (e) {}

      return {
        id: m.user_id,
        userId: m.user_id,
        user_id: m.user_id,
        displayName: m.display_name,
        display_name: m.display_name,
        role: m.role,
        status: m.status,
        avatar: m.avatar || 'player',
        joinedAt: m.joined_at,
        joined_at: m.joined_at,
        isOnline,
        is_online: isOnline ? 1 : 0
      };
    });

    const owner = db.prepare('SELECT display_name FROM users WHERE id = ?').get(group.owner_id);

    return res.json({
      group: formatGroup({
        ...group,
        owner_name: owner ? owner.display_name : group.owner_id,
        member_count: members.length,
        my_role: membership?.role || (isAdmin ? 'ADMIN' : 'NONE')
      }),
      members
    });
  });

  // 4. GET GROUP MESSAGES
  router.get('/api/groups/:groupId/messages', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { groupId } = req.params;
    const membership = db.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?')
      .get(groupId, req.user.id);

    const isAdmin = req.user.role === 'ADMIN';
    if (!membership && !isAdmin) {
      return res.status(403).json({ error: 'You are not a member of this group.' });
    }

    const now = Date.now();
    // Update last_read_at
    try {
      const existingRead = db.prepare('SELECT last_read_at FROM group_message_reads WHERE group_id = ? AND user_id = ?').get(groupId, req.user.id);
      if (existingRead) {
        db.prepare('UPDATE group_message_reads SET last_read_at = ? WHERE group_id = ? AND user_id = ?').run(now, groupId, req.user.id);
      } else {
        db.prepare('INSERT INTO group_message_reads (group_id, user_id, last_read_at) VALUES (?, ?, ?)').run(groupId, req.user.id, now);
      }
    } catch (e) {}

    const rawMessages = db.prepare(`
      SELECT gm.id, gm.group_id, gm.sender_id, gm.content, gm.created_at,
             u.display_name AS sender_name, u.role AS sender_role,
             COALESCE(u.avatar, 'player') AS sender_avatar
      FROM group_messages gm
      JOIN users u ON gm.sender_id = u.id
      WHERE gm.group_id = ?
      ORDER BY gm.created_at ASC
      LIMIT 200
    `).all(groupId);

    return res.json({ messages: rawMessages.map(formatGroupMessage) });
  });

  // 5. SEND MESSAGE IN GROUP
  router.post('/api/groups/:groupId/messages', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    if (req.user.status === 'SUSPENDED' || req.user.status === 'BANNED') {
      return res.status(403).json({ error: 'Your account is suspended or banned.' });
    }

    const { groupId } = req.params;
    const { content } = req.body || {};

    if (!content || typeof content !== 'string' || !content.trim()) {
      return res.status(400).json({ error: 'Message content cannot be empty.' });
    }

    const cleanContent = content.trim().slice(0, 2000);

    const membership = db.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?')
      .get(groupId, req.user.id);

    const isAdmin = req.user.role === 'ADMIN';
    if (!membership && !isAdmin) {
      return res.status(403).json({ error: 'You are not a member of this group.' });
    }

    const now = Date.now();

    // Prevent duplicate send within 2 seconds
    const duplicate = db.prepare(`
      SELECT id, group_id, sender_id, content, created_at
      FROM group_messages
      WHERE group_id = ? AND sender_id = ? AND content = ? AND created_at > ?
      ORDER BY created_at DESC
      LIMIT 1
    `).get(groupId, req.user.id, cleanContent, now - 2000);

    if (duplicate) {
      return res.status(200).json({
        success: true,
        message: formatGroupMessage({
          ...duplicate,
          sender_name: req.user.display_name,
          sender_role: req.user.role,
          sender_avatar: req.user.avatar || 'player'
        }),
        duplicatePrevented: true
      });
    }

    const msgId = generateId('gmsg');

    db.prepare(`
      INSERT INTO group_messages (id, group_id, sender_id, content, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(msgId, groupId, req.user.id, cleanContent, now);

    // Update group updated_at
    db.prepare('UPDATE groups SET updated_at = ? WHERE id = ?').run(now, groupId);

    // Update read state for sender
    try {
      const existingRead = db.prepare('SELECT last_read_at FROM group_message_reads WHERE group_id = ? AND user_id = ?').get(groupId, req.user.id);
      if (existingRead) {
        db.prepare('UPDATE group_message_reads SET last_read_at = ? WHERE group_id = ? AND user_id = ?').run(now, groupId, req.user.id);
      } else {
        db.prepare('INSERT INTO group_message_reads (group_id, user_id, last_read_at) VALUES (?, ?, ?)').run(groupId, req.user.id, now);
      }
    } catch (e) {}

    const rawMsg = {
      id: msgId,
      group_id: groupId,
      sender_id: req.user.id,
      sender_name: req.user.display_name,
      sender_role: req.user.role,
      sender_avatar: req.user.avatar || 'player',
      content: cleanContent,
      created_at: now
    };

    return res.status(201).json({
      success: true,
      message: formatGroupMessage(rawMsg)
    });
  });

  // 6. UPDATE GROUP SETTINGS (OWNER OR ADMIN)
  router.put('/api/groups/:groupId', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { groupId } = req.params;
    const group = db.prepare('SELECT id, owner_id FROM groups WHERE id = ?').get(groupId);
    if (!group) {
      return res.status(404).json({ error: 'Group not found.' });
    }

    const isOwner = group.owner_id.toLowerCase() === req.user.id.toLowerCase();
    const isAdmin = req.user.role === 'ADMIN';
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: 'Only the group owner or administrator can edit this group.' });
    }

    const { name, description, avatar } = req.body || {};
    const now = Date.now();

    if (name) {
      const cleanName = name.trim().slice(0, 50);
      if (cleanName.length >= 2) {
        db.prepare('UPDATE groups SET name = ?, updated_at = ? WHERE id = ?').run(cleanName, now, groupId);
      }
    }

    if (description !== undefined) {
      const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 300) : '';
      db.prepare('UPDATE groups SET description = ?, updated_at = ? WHERE id = ?').run(cleanDesc, now, groupId);
    }

    if (avatar) {
      db.prepare('UPDATE groups SET avatar = ?, updated_at = ? WHERE id = ?').run(avatar.trim(), now, groupId);
    }

    const updatedGroup = db.prepare('SELECT id, name, description, avatar, owner_id, created_at, updated_at FROM groups WHERE id = ?').get(groupId);
    const memberCount = db.prepare('SELECT COUNT(*) AS cnt FROM group_members WHERE group_id = ?').get(groupId)?.cnt || 1;

    return res.json({
      success: true,
      group: formatGroup({
        ...updatedGroup,
        owner_name: req.user.display_name,
        member_count: memberCount,
        my_role: isOwner ? 'OWNER' : 'ADMIN'
      }),
      message: 'Group updated successfully.'
    });
  });

  // 7. INVITE / ADD MEMBERS TO GROUP (OWNER OR ADMIN)
  router.post('/api/groups/:groupId/members', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { groupId } = req.params;
    const group = db.prepare('SELECT id, owner_id FROM groups WHERE id = ?').get(groupId);
    if (!group) {
      return res.status(404).json({ error: 'Group not found.' });
    }

    const isOwner = group.owner_id.toLowerCase() === req.user.id.toLowerCase();
    const isAdmin = req.user.role === 'ADMIN';
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: 'Only the group owner or administrator can invite members.' });
    }

    const { user_ids, userId, member_id, memberId } = req.body || {};
    const targetSingle = userId || member_id || memberId;
    const targetIds = Array.isArray(user_ids) ? user_ids : (targetSingle ? [targetSingle] : []);

    if (!targetIds.length) {
      return res.status(400).json({ error: 'No member IDs specified.' });
    }

    const now = Date.now();
    let addedCount = 0;

    for (const rawId of targetIds) {
      if (!rawId || typeof rawId !== 'string') continue;
      const cleanId = rawId.trim().toLowerCase();
      const user = db.prepare("SELECT id, status FROM users WHERE id = ?").get(cleanId);
      if (user && user.status !== 'SUSPENDED' && user.status !== 'BANNED') {
        const existing = db.prepare('SELECT user_id FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, cleanId);
        if (!existing) {
          db.prepare("INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'MEMBER', ?)").run(groupId, cleanId, now);
          // Also record invitation as accepted
          try {
            const inviteId = generateId('ginv');
            db.prepare("INSERT INTO group_invitations (id, group_id, inviter_id, invitee_id, status, created_at) VALUES (?, ?, ?, ?, 'ACCEPTED', ?)").run(inviteId, groupId, req.user.id, cleanId, now);
          } catch (e) {}
          addedCount++;
        }
      }
    }

    db.prepare('UPDATE groups SET updated_at = ? WHERE id = ?').run(now, groupId);

    return res.json({
      success: true,
      message: `Successfully added ${addedCount} member(s).`
    });
  });

  // 7B. SEND FORMAL INVITATION TO A MEMBER (FOR USER ACCEPT/REJECT WORKFLOW)
  router.post('/api/groups/:groupId/invite', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { groupId } = req.params;
    const group = db.prepare('SELECT id, owner_id, name FROM groups WHERE id = ?').get(groupId);
    if (!group) {
      return res.status(404).json({ error: 'Group not found.' });
    }

    const isOwner = group.owner_id.toLowerCase() === req.user.id.toLowerCase();
    const isAdmin = req.user.role === 'ADMIN';
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: 'Only the group owner or administrator can invite members.' });
    }

    const targetUserId = (req.body?.userId || req.body?.user_id || req.body?.inviteeId || req.body?.invitee_id || '').trim().toLowerCase();
    if (!targetUserId) {
      return res.status(400).json({ error: 'User ID is required.' });
    }

    const user = db.prepare("SELECT id, status FROM users WHERE id = ?").get(targetUserId);
    if (!user || user.status === 'SUSPENDED' || user.status === 'BANNED') {
      return res.status(404).json({ error: 'User not found or is suspended.' });
    }

    // Check if already a member
    const existingMember = db.prepare('SELECT user_id FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, targetUserId);
    if (existingMember) {
      return res.status(409).json({ error: 'User is already a member of this group.' });
    }

    // Check pending invite
    const existingInvite = db.prepare("SELECT id FROM group_invitations WHERE group_id = ? AND invitee_id = ? AND status = 'PENDING'").get(groupId, targetUserId);
    if (existingInvite) {
      return res.status(409).json({ error: 'An invitation is already pending for this member.' });
    }

    const inviteId = generateId('ginv');
    const now = Date.now();
    db.prepare(`
      INSERT INTO group_invitations (id, group_id, inviter_id, invitee_id, status, created_at)
      VALUES (?, ?, ?, ?, 'PENDING', ?)
    `).run(inviteId, groupId, req.user.id, targetUserId, now);

    return res.status(201).json({
      success: true,
      message: `Invitation sent to ${targetUserId}.`,
      invitationId: inviteId,
      invitation: {
        id: inviteId,
        groupId,
        group_id: groupId,
        inviterId: req.user.id,
        inviter_id: req.user.id,
        inviteeId: targetUserId,
        invitee_id: targetUserId,
        status: 'PENDING',
        createdAt: now,
        created_at: now
      }
    });
  });

  // 7C. GET PENDING GROUP INVITATIONS FOR CURRENT USER
  router.get('/api/groups/invitations/my', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const invitations = db.prepare(`
      SELECT gi.id, gi.group_id, gi.inviter_id, gi.status, gi.created_at,
             g.name AS group_name, g.avatar AS group_avatar, g.description AS group_description,
             u.display_name AS inviter_name
      FROM group_invitations gi
      JOIN groups g ON gi.group_id = g.id
      JOIN users u ON gi.inviter_id = u.id
      WHERE gi.invitee_id = ? AND gi.status = 'PENDING'
      ORDER BY gi.created_at DESC
    `).all(req.user.id);

    return res.json({ invitations });
  });

  // 7D. ACCEPT OR REJECT GROUP INVITATION
  router.post('/api/groups/invitations/:inviteId/respond', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { inviteId } = req.params;
    const { action } = req.body || {};
    const cleanAction = (action || '').toUpperCase().trim();

    if (cleanAction !== 'ACCEPT' && cleanAction !== 'REJECT') {
      return res.status(400).json({ error: "Action must be 'ACCEPT' or 'REJECT'." });
    }

    const invite = db.prepare("SELECT id, group_id, invitee_id, status FROM group_invitations WHERE id = ?").get(inviteId);
    if (!invite) {
      return res.status(404).json({ error: 'Invitation not found.' });
    }

    if (invite.invitee_id.toLowerCase() !== req.user.id.toLowerCase()) {
      return res.status(403).json({ error: 'This invitation was not sent to you.' });
    }

    if (invite.status !== 'PENDING') {
      return res.status(400).json({ error: `Invitation is already ${invite.status.toLowerCase()}.` });
    }

    const now = Date.now();
    if (cleanAction === 'ACCEPT') {
      // Add user to group
      try {
        db.prepare("INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'MEMBER', ?)").run(invite.group_id, req.user.id, now);
      } catch (e) {}

      // Update read time
      try {
        db.prepare('INSERT INTO group_message_reads (group_id, user_id, last_read_at) VALUES (?, ?, ?)').run(invite.group_id, req.user.id, now);
      } catch (e) {}

      db.prepare("UPDATE group_invitations SET status = 'ACCEPTED' WHERE id = ?").run(inviteId);
      db.prepare('UPDATE groups SET updated_at = ? WHERE id = ?').run(now, invite.group_id);

      return res.json({ success: true, message: 'Invitation accepted! You have joined the group.' });
    } else {
      db.prepare("UPDATE group_invitations SET status = 'REJECTED' WHERE id = ?").run(inviteId);
      return res.json({ success: true, message: 'Invitation declined.' });
    }
  });

  // 8. REMOVE MEMBER / LEAVE GROUP
  router.delete('/api/groups/:groupId/members/:userId', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { groupId, userId } = req.params;
    const cleanUserId = userId.trim().toLowerCase();

    const group = db.prepare('SELECT id, owner_id FROM groups WHERE id = ?').get(groupId);
    if (!group) {
      return res.status(404).json({ error: 'Group not found.' });
    }

    const isSelf = req.user.id.toLowerCase() === cleanUserId;
    const isOwner = group.owner_id.toLowerCase() === req.user.id.toLowerCase();
    const isAdmin = req.user.role === 'ADMIN';

    if (!isSelf && !isOwner && !isAdmin) {
      return res.status(403).json({ error: 'You do not have permission to remove this member.' });
    }

    if (isSelf && isOwner) {
      const memberCount = db.prepare('SELECT COUNT(*) AS cnt FROM group_members WHERE group_id = ?').get(groupId)?.cnt || 0;
      if (memberCount > 1) {
        return res.status(400).json({ error: 'Owner must transfer group ownership before leaving.' });
      }
      // If owner is only member, delete group
      db.prepare('DELETE FROM group_messages WHERE group_id = ?').run(groupId);
      db.prepare('DELETE FROM group_members WHERE group_id = ?').run(groupId);
      db.prepare('DELETE FROM group_message_reads WHERE group_id = ?').run(groupId);
      db.prepare('DELETE FROM group_invitations WHERE group_id = ?').run(groupId);
      db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);
      return res.json({ success: true, message: 'Group deleted as owner left.' });
    }

    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(groupId, cleanUserId);
    db.prepare('DELETE FROM group_message_reads WHERE group_id = ? AND user_id = ?').run(groupId, cleanUserId);
    db.prepare('UPDATE groups SET updated_at = ? WHERE id = ?').run(Date.now(), groupId);

    return res.json({
      success: true,
      message: isSelf ? 'You have left the group.' : `User '${cleanUserId}' was removed from the group.`
    });
  });

  // 9. TRANSFER OWNERSHIP (OWNER ONLY)
  router.post('/api/groups/:groupId/transfer', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { groupId } = req.params;
    const { new_owner_id, newOwnerId } = req.body || {};
    const targetNewOwner = newOwnerId || new_owner_id;

    if (!targetNewOwner || typeof targetNewOwner !== 'string') {
      return res.status(400).json({ error: 'New owner ID is required.' });
    }

    const cleanNewOwner = targetNewOwner.trim().toLowerCase();

    const group = db.prepare('SELECT id, owner_id FROM groups WHERE id = ?').get(groupId);
    if (!group) {
      return res.status(404).json({ error: 'Group not found.' });
    }

    const isOwner = group.owner_id.toLowerCase() === req.user.id.toLowerCase();
    const isAdmin = req.user.role === 'ADMIN';
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: 'Only the group owner or administrator can transfer ownership.' });
    }

    const targetMembership = db.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, cleanNewOwner);
    if (!targetMembership) {
      return res.status(400).json({ error: 'Target user must already be a member of the group.' });
    }

    const now = Date.now();
    db.prepare('UPDATE groups SET owner_id = ?, updated_at = ? WHERE id = ?').run(cleanNewOwner, now, groupId);
    db.prepare("UPDATE group_members SET role = 'OWNER' WHERE group_id = ? AND user_id = ?").run(groupId, cleanNewOwner);
    db.prepare("UPDATE group_members SET role = 'MEMBER' WHERE group_id = ? AND user_id = ?").run(groupId, group.owner_id);

    const updatedGroup = db.prepare('SELECT id, name, description, avatar, owner_id, created_at, updated_at FROM groups WHERE id = ?').get(groupId);
    const memberCount = db.prepare('SELECT COUNT(*) AS cnt FROM group_members WHERE group_id = ?').get(groupId)?.cnt || 1;

    return res.json({
      success: true,
      group: formatGroup({
        ...updatedGroup,
        owner_name: cleanNewOwner,
        member_count: memberCount,
        my_role: isOwner ? 'MEMBER' : (isAdmin ? 'ADMIN' : 'MEMBER')
      }),
      message: `Ownership successfully transferred to '${cleanNewOwner}'.`
    });
  });

  // 10. DELETE GROUP (OWNER OR ADMIN)
  router.delete('/api/groups/:groupId', (req, res) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const { groupId } = req.params;
    const group = db.prepare('SELECT id, owner_id FROM groups WHERE id = ?').get(groupId);
    if (!group) {
      return res.status(404).json({ error: 'Group not found.' });
    }

    const isOwner = group.owner_id.toLowerCase() === req.user.id.toLowerCase();
    const isAdmin = req.user.role === 'ADMIN';
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: 'Only the group owner or administrator can delete this group.' });
    }

    db.prepare('DELETE FROM group_messages WHERE group_id = ?').run(groupId);
    db.prepare('DELETE FROM group_members WHERE group_id = ?').run(groupId);
    db.prepare('DELETE FROM group_message_reads WHERE group_id = ?').run(groupId);
    db.prepare('DELETE FROM group_invitations WHERE group_id = ?').run(groupId);
    db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);

    return res.json({
      success: true,
      message: 'Group deleted successfully.'
    });
  });
}

module.exports = setupGroupRoutes;
