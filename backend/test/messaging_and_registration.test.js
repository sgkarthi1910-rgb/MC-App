const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { createServer } = require('../src/server');

function makeRequest(server, options, payload) {
  return new Promise((resolve, reject) => {
    const address = server.address();
    const req = http.request({
      hostname: '127.0.0.1',
      port: address.port,
      path: options.path,
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let body = null;
        try { body = data ? JSON.parse(data) : null; } catch (e) { body = data; }
        resolve({ statusCode: res.statusCode, headers: res.headers, body });
      });
    });
    req.on('error', reject);
    if (payload) {
      req.write(typeof payload === 'string' ? payload : JSON.stringify(payload));
    }
    req.end();
  });
}

test('CRITICAL VERIFICATION: MESSAGING SYSTEM & ADMIN MEMBER REGISTRATION FLOW', async (t) => {
  const tempStorePath = path.join(__dirname, 'temp_msg_test_store.json');
  if (fs.existsSync(tempStorePath)) fs.unlinkSync(tempStorePath);

  process.env.ADMIN_BOOTSTRAP_PASSWORD = 'TestBootstrapPassword2026!';
  process.env.DATABASE_PATH = tempStorePath;

  let testServerObj = createServer(tempStorePath);
  await new Promise(r => testServerObj.server.listen(0, '127.0.0.1', r));

  t.after(() => {
    try { testServerObj.server.close(); } catch(e){}
    try { if (fs.existsSync(tempStorePath)) fs.unlinkSync(tempStorePath); } catch(e){}
  });

  let adminSessionToken = '';
  let userASessionToken = '';
  let userBSessionToken = '';
  let userCSessionToken = '';

  const userAId = 'builder_alice';
  const userBId = 'miner_bob';
  const userCId = 'warrior_charlie';

  await t.test('1. Admin logs in with bootstrap credentials', async () => {
    const res = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: '/api/auth/login'
    }, {
      id: 'sg_karthi',
      password: 'TestBootstrapPassword2026!'
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.user.role, 'ADMIN');
    adminSessionToken = res.body.sessionToken || res.body.token;
    assert.ok(adminSessionToken, 'Admin token should be issued');
  });

  await t.test('2. Member signup enforces MEMBER role and blocks privilege escalation', async () => {
    // Attempt privilege escalation during signup
    const hackerSignup = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: '/api/auth/signup'
    }, {
      id: 'hacker_dude',
      displayName: 'Hacker',
      password: 'Password123!',
      confirmPassword: 'Password123!',
      role: 'ADMIN' // Trying to register as ADMIN
    });
    assert.equal(hackerSignup.statusCode, 201);
    assert.equal(hackerSignup.body.user.role, 'MEMBER', 'Public signup MUST strictly assign MEMBER role');

    // Register User A
    const resA = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: '/api/auth/signup'
    }, {
      id: userAId,
      displayName: 'Alice the Builder',
      password: 'Password123!',
      confirmPassword: 'Password123!'
    });
    assert.equal(resA.statusCode, 201);
    assert.equal(resA.body.user.id, userAId);
    assert.equal(resA.body.user.role, 'MEMBER');
    userASessionToken = resA.body.sessionToken || resA.body.token;
    assert.ok(userASessionToken);

    // Register User B
    const resB = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: '/api/auth/signup'
    }, {
      id: userBId,
      displayName: 'Bob the Miner',
      password: 'Password123!',
      confirmPassword: 'Password123!'
    });
    assert.equal(resB.statusCode, 201);
    assert.equal(resB.body.user.id, userBId);
    assert.equal(resB.body.user.role, 'MEMBER');
    userBSessionToken = resB.body.sessionToken || resB.body.token;
    assert.ok(userBSessionToken);

    // Register User C
    const resC = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: '/api/auth/signup'
    }, {
      id: userCId,
      displayName: 'Charlie the Warrior',
      password: 'Password123!',
      confirmPassword: 'Password123!'
    });
    assert.equal(resC.statusCode, 201);
    assert.equal(resC.body.user.id, userCId);
    assert.equal(resC.body.user.role, 'MEMBER');
    userCSessionToken = resC.body.sessionToken || resC.body.token;
    assert.ok(userCSessionToken);
  });

  await t.test('3. Admin Dashboard reflects newly registered members with accurate count and fields', async () => {
    const res = await makeRequest(testServerObj.server, {
      method: 'GET',
      path: '/api/settings/admin/users?page=1&limit=20',
      headers: { Authorization: `Bearer ${adminSessionToken}` }
    });
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.users && Array.isArray(res.body.users));

    const userIds = res.body.users.map(u => u.id);
    assert.ok(userIds.includes(userAId), 'User A must appear in admin members list');
    assert.ok(userIds.includes(userBId), 'User B must appear in admin members list');
    assert.ok(userIds.includes(userCId), 'User C must appear in admin members list');
    assert.ok(res.body.pagination.total >= 7, 'Total registered members count must include bootstrap staff + new signups');

    // Check dual key serialization (camelCase & snake_case)
    const userA = res.body.users.find(u => u.id === userAId);
    assert.equal(userA.displayName, 'Alice the Builder');
    assert.equal(userA.display_name, 'Alice the Builder');
    assert.equal(userA.role, 'MEMBER');
    assert.ok(userA.createdAt || userA.created_at);

    // Search by unique ID
    const searchRes = await makeRequest(testServerObj.server, {
      method: 'GET',
      path: `/api/settings/admin/users?search=${userAId}`,
      headers: { Authorization: `Bearer ${adminSessionToken}` }
    });
    assert.equal(searchRes.statusCode, 200);
    assert.equal(searchRes.body.users.length, 1);
    assert.equal(searchRes.body.users[0].id, userAId);

    // Security check: non-admin (Member) cannot access admin users list
    const unauthRes = await makeRequest(testServerObj.server, {
      method: 'GET',
      path: '/api/settings/admin/users',
      headers: { Authorization: `Bearer ${userASessionToken}` }
    });
    assert.equal(unauthRes.statusCode, 403, 'Regular member must receive HTTP 403 when accessing admin users');
  });

  let convId = '';

  await t.test('4. One-to-one private messaging between User A and User B', async () => {
    // User A searches for User B
    const searchRes = await makeRequest(testServerObj.server, {
      method: 'GET',
      path: `/api/messages/users/search?q=${userBId}`,
      headers: { Authorization: `Bearer ${userASessionToken}` }
    });
    assert.equal(searchRes.statusCode, 200);
    assert.ok(searchRes.body.users.some(u => u.id === userBId));

    // User A sends message to User B
    const sendRes = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: '/api/messages',
      headers: { Authorization: `Bearer ${userASessionToken}` }
    }, {
      recipientId: userBId,
      content: 'Hey Bob, do you have extra diamonds?'
    });
    assert.equal(sendRes.statusCode, 201);
    assert.equal(sendRes.body.success, true);
    assert.ok(sendRes.body.message);
    assert.equal(sendRes.body.message.content, 'Hey Bob, do you have extra diamonds?');
    assert.equal(sendRes.body.message.sender_id, userAId);
    convId = sendRes.body.message.conversation_id;
    assert.ok(convId, 'Message must be linked to a conversation');

    // User B lists conversations: sees User A with 1 unread message
    const convsResB = await makeRequest(testServerObj.server, {
      method: 'GET',
      path: '/api/messages/conversations',
      headers: { Authorization: `Bearer ${userBSessionToken}` }
    });
    assert.equal(convsResB.statusCode, 200);
    assert.equal(convsResB.body.conversations.length, 1);
    const convWithA = convsResB.body.conversations[0];
    assert.equal(convWithA.partner_id, userAId);
    assert.equal(convWithA.last_message, 'Hey Bob, do you have extra diamonds?');
    assert.equal(convWithA.unread_count, 1, 'User B should have 1 unread message');

    // User B opens conversation with User A: retrieves full history and marks as read
    const historyResB = await makeRequest(testServerObj.server, {
      method: 'GET',
      path: `/api/messages/conversations/${userAId}`,
      headers: { Authorization: `Bearer ${userBSessionToken}` }
    });
    assert.equal(historyResB.statusCode, 200);
    assert.equal(historyResB.body.messages.length, 1);
    assert.equal(historyResB.body.messages[0].content, 'Hey Bob, do you have extra diamonds?');

    // Confirm unread count is now 0 for User B
    const convsResBAfter = await makeRequest(testServerObj.server, {
      method: 'GET',
      path: '/api/messages/conversations',
      headers: { Authorization: `Bearer ${userBSessionToken}` }
    });
    assert.equal(convsResBAfter.body.conversations[0].unread_count, 0);

    // User B replies to User A
    const replyRes = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: '/api/messages',
      headers: { Authorization: `Bearer ${userBSessionToken}` }
    }, {
      recipientId: userAId,
      content: 'Yes Alice! Meet me at spawn coordinate 100, 64, -200.'
    });
    assert.equal(replyRes.statusCode, 201);

    // User A retrieves conversation: sees both messages
    const historyResA = await makeRequest(testServerObj.server, {
      method: 'GET',
      path: `/api/messages/conversations/${userBId}`,
      headers: { Authorization: `Bearer ${userASessionToken}` }
    });
    assert.equal(historyResA.statusCode, 200);
    assert.equal(historyResA.body.messages.length, 2);
    assert.equal(historyResA.body.messages[0].sender_id, userAId);
    assert.equal(historyResA.body.messages[1].sender_id, userBId);
  });

  await t.test('5. Private message access control prevents unauthorized eavesdropping', async () => {
    // User C attempts to read messages in User A and User B's conversation
    const eavesdropRes = await makeRequest(testServerObj.server, {
      method: 'GET',
      path: `/api/messages/conversations/${convId}/messages`,
      headers: { Authorization: `Bearer ${userCSessionToken}` }
    });
    assert.ok(eavesdropRes.statusCode === 403 || eavesdropRes.statusCode === 404, 'Unauthorized third party must be denied access to private conversations');
  });

  let groupId = '';
  let inviteId = '';

  await t.test('6. Group Chat lifecycle: creation, invitation, member acceptance, messaging, and kick', async () => {
    // User A creates a group chat
    const createRes = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: '/api/groups',
      headers: { Authorization: `Bearer ${userASessionToken}` }
    }, {
      name: 'The Nether Expedition',
      description: 'Elite squad for raiding bastions and fortresses',
      avatar: '⚔️'
    });
    assert.equal(createRes.statusCode, 201);
    assert.equal(createRes.body.success, true);
    groupId = createRes.body.group.id;
    assert.ok(groupId);
    assert.equal(createRes.body.group.ownerId, userAId);

    // User A invites User B and User C to the group
    const inviteBRes = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: `/api/groups/${groupId}/invite`,
      headers: { Authorization: `Bearer ${userASessionToken}` }
    }, {
      inviteeId: userBId
    });
    assert.equal(inviteBRes.statusCode, 201);
    inviteId = inviteBRes.body.invitation.id;
    assert.ok(inviteId);

    await makeRequest(testServerObj.server, {
      method: 'POST',
      path: `/api/groups/${groupId}/invite`,
      headers: { Authorization: `Bearer ${userASessionToken}` }
    }, {
      inviteeId: userCId
    });

    // User C has not accepted yet: verify User C cannot read or send messages in group
    const unauthGroupMsg = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: `/api/groups/${groupId}/messages`,
      headers: { Authorization: `Bearer ${userCSessionToken}` }
    }, {
      content: 'Sneaking into your group!'
    });
    assert.equal(unauthGroupMsg.statusCode, 403, 'Pending/uninvited user must receive HTTP 403 on group messaging');

    // User B views pending invitations
    const invitesResB = await makeRequest(testServerObj.server, {
      method: 'GET',
      path: '/api/groups/invitations/my',
      headers: { Authorization: `Bearer ${userBSessionToken}` }
    });
    assert.equal(invitesResB.statusCode, 200);
    assert.ok(invitesResB.body.invitations.some(i => i.id === inviteId));

    // User B accepts invitation
    const acceptRes = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: `/api/groups/invitations/${inviteId}/respond`,
      headers: { Authorization: `Bearer ${userBSessionToken}` }
    }, {
      action: 'accept'
    });
    assert.equal(acceptRes.statusCode, 200);
    assert.equal(acceptRes.body.success, true);

    // User A sends message in group
    const groupSendResA = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: `/api/groups/${groupId}/messages`,
      headers: { Authorization: `Bearer ${userASessionToken}` }
    }, {
      content: 'Welcome to the Nether Expedition team, Bob!'
    });
    assert.equal(groupSendResA.statusCode, 201);

    // User B reads group messages
    const groupMsgsResB = await makeRequest(testServerObj.server, {
      method: 'GET',
      path: `/api/groups/${groupId}/messages`,
      headers: { Authorization: `Bearer ${userBSessionToken}` }
    });
    assert.equal(groupMsgsResB.statusCode, 200);
    assert.equal(groupMsgsResB.body.messages.length, 1);
    assert.equal(groupMsgsResB.body.messages[0].content, 'Welcome to the Nether Expedition team, Bob!');

    // User B sends group message
    const groupSendResB = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: `/api/groups/${groupId}/messages`,
      headers: { Authorization: `Bearer ${userBSessionToken}` }
    }, {
      content: 'Ready! I packed 3 stacks of obsidian and fire resistance potions.'
    });
    assert.equal(groupSendResB.statusCode, 201);

    // Group owner (User A) removes User B from the group
    const kickRes = await makeRequest(testServerObj.server, {
      method: 'DELETE',
      path: `/api/groups/${groupId}/members/${userBId}`,
      headers: { Authorization: `Bearer ${userASessionToken}` }
    });
    assert.equal(kickRes.statusCode, 200);

    // User B immediately loses access: cannot send or read messages anymore
    const kickedSendRes = await makeRequest(testServerObj.server, {
      method: 'POST',
      path: `/api/groups/${groupId}/messages`,
      headers: { Authorization: `Bearer ${userBSessionToken}` }
    }, {
      content: 'Am I still here?'
    });
    assert.equal(kickedSendRes.statusCode, 403, 'Removed member must immediately lose access to send messages');

    const kickedReadRes = await makeRequest(testServerObj.server, {
      method: 'GET',
      path: `/api/groups/${groupId}/messages`,
      headers: { Authorization: `Bearer ${userBSessionToken}` }
    });
    assert.equal(kickedReadRes.statusCode, 403, 'Removed member must immediately lose access to read messages');
  });

  await t.test('7. Server Restart Simulation: All users, messages, and conversations persist permanently', async () => {
    // Shutdown original server
    await new Promise(r => testServerObj.server.close(r));

    // Create a new server instance pointing to the same database file
    let restartedServerObj = createServer(tempStorePath);
    await new Promise(r => restartedServerObj.server.listen(0, '127.0.0.1', r));

    try {
      // Re-login User A
      const loginResA = await makeRequest(restartedServerObj.server, {
        method: 'POST',
        path: '/api/auth/login'
      }, {
        id: userAId,
        password: 'Password123!'
      });
      assert.equal(loginResA.statusCode, 200);
      assert.equal(loginResA.body.user.displayName, 'Alice the Builder');
      const newTokenA = loginResA.body.sessionToken || loginResA.body.token;

      // Verify conversation history persisted
      const convsResA = await makeRequest(restartedServerObj.server, {
        method: 'GET',
        path: `/api/messages/conversations/${userBId}`,
        headers: { Authorization: `Bearer ${newTokenA}` }
      });
      assert.equal(convsResA.statusCode, 200);
      assert.equal(convsResA.body.messages.length, 2, 'All private messages must persist across server reboot');

      // Verify group and group history persisted
      const groupRes = await makeRequest(restartedServerObj.server, {
        method: 'GET',
        path: `/api/groups/${groupId}`,
        headers: { Authorization: `Bearer ${newTokenA}` }
      });
      assert.equal(groupRes.statusCode, 200);
      assert.equal(groupRes.body.group.name, 'The Nether Expedition');

      const groupMsgs = await makeRequest(restartedServerObj.server, {
        method: 'GET',
        path: `/api/groups/${groupId}/messages`,
        headers: { Authorization: `Bearer ${newTokenA}` }
      });
      assert.equal(groupMsgs.statusCode, 200);
      assert.equal(groupMsgs.body.messages.length, 2, 'All group messages must persist across server reboot');
    } finally {
      await new Promise(r => restartedServerObj.server.close(r));
    }
  });

});
