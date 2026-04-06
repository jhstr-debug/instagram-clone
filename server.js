// ============================================================
//  INSTACLONE — Express + MySQL Backend
//  Install: npm install express mysql2 bcrypt jsonwebtoken cors dotenv
//  Run:     node server.js
// ============================================================

require('dotenv').config();
const express = require('express');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'change_this_secret_in_production';

// ---- MIDDLEWARE ----
app.use(cors({ origin: '*' }));   // restrict in production
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// ---- DB POOL ----
const db = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASS || '',
  database: process.env.DB_NAME || 'instagram_clone',
  waitForConnections: true,
  connectionLimit: 10,
});

// ---- AUTH MIDDLEWARE ----
function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer '))
    return res.status(401).json({ message: 'No token provided' });

  try {
    const payload = jwt.verify(header.split(' ')[1], JWT_SECRET);
    req.userId = payload.id;
    next();
  } catch {
    res.status(401).json({ message: 'Invalid or expired token' });
  }
}

// ============================================================
//  AUTH ROUTES
// ============================================================

// POST /api/auth/register
app.post('/api/auth/register', async (req, res) => {
  const { username, full_name, email, password } = req.body;
  if (!username || !email || !password)
    return res.status(400).json({ message: 'Username, email, and password required' });

  try {
    const hash = await bcrypt.hash(password, 10);
    const [result] = await db.execute(
      'INSERT INTO users (username, full_name, email, password_hash) VALUES (?, ?, ?, ?)',
      [username, full_name || null, email, hash]
    );
    res.status(201).json({ message: 'Account created', id: result.insertId });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY')
      return res.status(409).json({ message: 'Username or email already taken' });
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// POST /api/auth/login
app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password)
    return res.status(400).json({ message: 'Username and password required' });

  try {
    const [rows] = await db.execute('SELECT * FROM users WHERE username = ?', [username]);
    if (!rows.length) return res.status(401).json({ message: 'Invalid credentials' });

    const user = rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) return res.status(401).json({ message: 'Invalid credentials' });

    const token = jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: '7d' });

    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        full_name: user.full_name,
        profile_pic: user.profile_pic,
        bio: user.bio,
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
//  FEED
// ============================================================

// GET /api/feed
app.get('/api/feed', auth, async (req, res) => {
  const limit = parseInt(req.query.limit) || 20;
  const offset = parseInt(req.query.offset) || 0;

  try {
    const [posts] = await db.execute(`
      SELECT
        p.id, p.user_id, p.caption, p.location, p.created_at,
        u.username,
        (SELECT media_url FROM post_media pm WHERE pm.post_id = p.id ORDER BY pm.display_order LIMIT 1) AS media_url,
        COUNT(DISTINCT l.user_id)  AS like_count,
        COUNT(DISTINCT c.id)       AS comment_count,
        MAX(CASE WHEN l.user_id = ? THEN 1 ELSE 0 END)  AS is_liked,
        MAX(CASE WHEN sp.user_id = ? THEN 1 ELSE 0 END) AS is_saved
      FROM posts p
      JOIN users u ON u.id = p.user_id
      LEFT JOIN likes    l  ON l.post_id  = p.id
      LEFT JOIN comments c  ON c.post_id  = p.id
      LEFT JOIN saved_posts sp ON sp.post_id = p.id
      WHERE (
        p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ? AND status = 'accepted')
        OR p.user_id = ?
      )
      AND p.is_archived = 0
      GROUP BY p.id, p.user_id, p.caption, p.location, p.created_at, u.username
      ORDER BY p.created_at DESC
      LIMIT ? OFFSET ?`,
      [req.userId, req.userId, req.userId, req.userId, limit, offset]
    );
    res.json({ posts });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
//  POSTS CRUD
//  IMPORTANT: specific routes (/saved) must come BEFORE dynamic
//  routes (/:id) so Express doesn't swallow "saved" as an id.
// ============================================================

// GET /api/posts/saved — saved posts  ← MUST be before GET /api/posts/:id
app.get('/api/posts/saved', auth, async (req, res) => {
  try {
    const [posts] = await db.execute(`
      SELECT p.*, u.username,
        (SELECT media_url FROM post_media pm WHERE pm.post_id = p.id LIMIT 1) AS media_url,
        COUNT(DISTINCT l.user_id) AS like_count,
        COUNT(DISTINCT c.id)      AS comment_count,
        1 AS is_saved,
        MAX(CASE WHEN l.user_id = ? THEN 1 ELSE 0 END) AS is_liked
      FROM saved_posts sp
      JOIN posts p ON p.id = sp.post_id
      JOIN users u ON u.id = p.user_id
      LEFT JOIN likes    l ON l.post_id = p.id
      LEFT JOIN comments c ON c.post_id = p.id
      WHERE sp.user_id = ?
      GROUP BY p.id
      ORDER BY sp.created_at DESC`,
      [req.userId, req.userId]
    );
    res.json({ posts });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// POST /api/posts  — create post
app.post('/api/posts', auth, async (req, res) => {
  const { caption, location, media_url, media_type } = req.body;
  if (!caption) return res.status(400).json({ message: 'Caption required' });

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [postResult] = await conn.execute(
      'INSERT INTO posts (user_id, caption, location) VALUES (?, ?, ?)',
      [req.userId, caption, location || null]
    );
    const postId = postResult.insertId;

    if (media_url) {
      await conn.execute(
        'INSERT INTO post_media (post_id, media_url, media_type, display_order) VALUES (?, ?, ?, 0)',
        [postId, media_url, media_type || 'image']
      );
    }

    await conn.commit();
    res.status(201).json({ message: 'Post created', id: postId });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  } finally {
    conn.release();
  }
});

// GET /api/posts/:id
app.get('/api/posts/:id', auth, async (req, res) => {
  try {
    const [rows] = await db.execute(`
      SELECT p.*, u.username,
        (SELECT media_url FROM post_media pm WHERE pm.post_id = p.id ORDER BY pm.display_order LIMIT 1) AS media_url,
        COUNT(DISTINCT l.user_id)  AS like_count,
        COUNT(DISTINCT c.id)       AS comment_count,
        MAX(CASE WHEN l.user_id = ? THEN 1 ELSE 0 END)  AS is_liked,
        MAX(CASE WHEN sp.user_id = ? THEN 1 ELSE 0 END) AS is_saved
      FROM posts p
      JOIN users u ON u.id = p.user_id
      LEFT JOIN likes       l  ON l.post_id  = p.id
      LEFT JOIN comments    c  ON c.post_id  = p.id
      LEFT JOIN saved_posts sp ON sp.post_id = p.id
      WHERE p.id = ?
      GROUP BY p.id`,
      [req.userId, req.userId, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ message: 'Post not found' });
    res.json({ post: rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// PUT /api/posts/:id  — edit post
app.put('/api/posts/:id', auth, async (req, res) => {
  const { caption, location, media_url } = req.body;

  try {
    const [rows] = await db.execute('SELECT user_id FROM posts WHERE id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ message: 'Post not found' });
    if (rows[0].user_id !== req.userId)
      return res.status(403).json({ message: 'Not your post' });

    await db.execute(
      'UPDATE posts SET caption = ?, location = ? WHERE id = ?',
      [caption, location || null, req.params.id]
    );

    if (media_url) {
      await db.execute(
        'UPDATE post_media SET media_url = ? WHERE post_id = ? AND display_order = 0',
        [media_url, req.params.id]
      );
    }

    res.json({ message: 'Post updated' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// DELETE /api/posts/:id
app.delete('/api/posts/:id', auth, async (req, res) => {
  try {
    const [rows] = await db.execute('SELECT user_id FROM posts WHERE id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ message: 'Post not found' });
    if (rows[0].user_id !== req.userId)
      return res.status(403).json({ message: 'Not your post' });

    await db.execute('DELETE FROM posts WHERE id = ?', [req.params.id]);
    res.json({ message: 'Post deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
//  LIKES
// ============================================================

// POST /api/posts/:id/like
app.post('/api/posts/:id/like', auth, async (req, res) => {
  try {
    await db.execute(
      'INSERT IGNORE INTO likes (user_id, post_id) VALUES (?, ?)',
      [req.userId, req.params.id]
    );

    // Notify post owner
    const [post] = await db.execute('SELECT user_id FROM posts WHERE id = ?', [req.params.id]);
    if (post.length && post[0].user_id !== req.userId) {
      await createNotification(post[0].user_id, req.userId, 'like', 'post', req.params.id);
    }

    res.json({ message: 'Liked' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// DELETE /api/posts/:id/like
app.delete('/api/posts/:id/like', auth, async (req, res) => {
  try {
    await db.execute('DELETE FROM likes WHERE user_id = ? AND post_id = ?', [req.userId, req.params.id]);
    res.json({ message: 'Unliked' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
//  SAVE / BOOKMARK
// ============================================================

// POST /api/posts/:id/save
app.post('/api/posts/:id/save', auth, async (req, res) => {
  try {
    await db.execute('INSERT IGNORE INTO saved_posts (user_id, post_id) VALUES (?, ?)', [req.userId, req.params.id]);
    res.json({ message: 'Saved' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// DELETE /api/posts/:id/save
app.delete('/api/posts/:id/save', auth, async (req, res) => {
  try {
    await db.execute('DELETE FROM saved_posts WHERE user_id = ? AND post_id = ?', [req.userId, req.params.id]);
    res.json({ message: 'Unsaved' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
//  COMMENTS
// ============================================================

// GET /api/posts/:id/comments
app.get('/api/posts/:id/comments', auth, async (req, res) => {
  try {
    const [comments] = await db.execute(`
      SELECT c.*, u.username
      FROM comments c
      JOIN users u ON u.id = c.user_id
      WHERE c.post_id = ? AND c.parent_id IS NULL
      ORDER BY c.created_at ASC`,
      [req.params.id]
    );
    res.json({ comments });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// POST /api/posts/:id/comments
app.post('/api/posts/:id/comments', auth, async (req, res) => {
  const { body, parent_id } = req.body;
  if (!body) return res.status(400).json({ message: 'Comment body required' });

  try {
    const [result] = await db.execute(
      'INSERT INTO comments (post_id, user_id, parent_id, body) VALUES (?, ?, ?, ?)',
      [req.params.id, req.userId, parent_id || null, body]
    );

    // Notify post owner
    const [post] = await db.execute('SELECT user_id FROM posts WHERE id = ?', [req.params.id]);
    if (post.length && post[0].user_id !== req.userId) {
      await createNotification(post[0].user_id, req.userId, 'comment', 'post', req.params.id);
    }

    res.status(201).json({ message: 'Comment added', id: result.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// DELETE /api/comments/:id
app.delete('/api/comments/:id', auth, async (req, res) => {
  try {
    const [rows] = await db.execute('SELECT user_id FROM comments WHERE id = ?', [req.params.id]);
    if (!rows.length) return res.status(404).json({ message: 'Comment not found' });
    if (rows[0].user_id !== req.userId)
      return res.status(403).json({ message: 'Not your comment' });

    await db.execute('DELETE FROM comments WHERE id = ?', [req.params.id]);
    res.json({ message: 'Comment deleted' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
//  STORIES
// ============================================================

// GET /api/stories  — stories from followed users + your own
app.get('/api/stories', auth, async (req, res) => {
  try {
    const [stories] = await db.execute(`
      SELECT s.*, u.username, u.profile_pic
      FROM stories s
      JOIN users u ON u.id = s.user_id
      WHERE (
        s.user_id IN (SELECT following_id FROM follows WHERE follower_id = ? AND status = 'accepted')
        OR s.user_id = ?
      )
      AND s.expires_at > NOW()
      ORDER BY s.created_at DESC`,
      [req.userId, req.userId]
    );
    res.json({ stories });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// POST /api/stories
app.post('/api/stories', auth, async (req, res) => {
  const { media_url, media_type, caption } = req.body;
  if (!media_url) return res.status(400).json({ message: 'media_url required' });

  try {
    const [result] = await db.execute(
      `INSERT INTO stories (user_id, media_url, media_type, caption, expires_at)
       VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 24 HOUR))`,
      [req.userId, media_url, media_type || 'image', caption || null]
    );
    res.status(201).json({ message: 'Story posted', id: result.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// POST /api/stories/:id/view
app.post('/api/stories/:id/view', auth, async (req, res) => {
  try {
    await db.execute(
      'INSERT IGNORE INTO story_views (story_id, viewer_id) VALUES (?, ?)',
      [req.params.id, req.userId]
    );
    res.json({ message: 'Viewed' });
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
//  USERS + FOLLOW
//  IMPORTANT: specific routes (/suggestions) must come BEFORE
//  dynamic routes (/:id) so Express doesn't swallow "suggestions"
//  as a user id.
// ============================================================

// GET /api/users/suggestions  ← MUST be before GET /api/users/:id
app.get('/api/users/suggestions', auth, async (req, res) => {
  try {
    const [users] = await db.execute(`
      SELECT u.id, u.username, u.full_name, u.profile_pic,
        (SELECT COUNT(*) FROM follows f2
          WHERE f2.follower_id = ? AND f2.following_id = u.id) AS is_following
      FROM users u
      WHERE u.id != ?
      ORDER BY RAND()
      LIMIT 8`,
      [req.userId, req.userId]
    );
    res.json({ users });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// GET /api/users/:id
app.get('/api/users/:id', auth, async (req, res) => {
  try {
    const [rows] = await db.execute(`
      SELECT
        u.id, u.username, u.full_name, u.bio, u.profile_pic, u.is_verified,
        (SELECT COUNT(*) FROM follows WHERE following_id = u.id AND status = 'accepted') AS follower_count,
        (SELECT COUNT(*) FROM follows WHERE follower_id  = u.id AND status = 'accepted') AS following_count,
        (SELECT COUNT(*) FROM posts WHERE user_id = u.id AND is_archived = 0) AS post_count,
        (SELECT COUNT(*) FROM follows WHERE follower_id = ? AND following_id = u.id) AS is_following
      FROM users u
      WHERE u.id = ?`,
      [req.userId, req.params.id]
    );
    if (!rows.length) return res.status(404).json({ message: 'User not found' });
    res.json({ user: rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// GET /api/users/:id/posts
app.get('/api/users/:id/posts', auth, async (req, res) => {
  try {
    const [posts] = await db.execute(`
      SELECT p.id, p.caption, p.created_at,
        (SELECT media_url FROM post_media pm WHERE pm.post_id = p.id ORDER BY pm.display_order LIMIT 1) AS media_url
      FROM posts p
      WHERE p.user_id = ? AND p.is_archived = 0
      ORDER BY p.created_at DESC`,
      [req.params.id]
    );
    res.json({ posts });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// POST /api/users/:id/follow
app.post('/api/users/:id/follow', auth, async (req, res) => {
  if (parseInt(req.params.id) === req.userId)
    return res.status(400).json({ message: 'Cannot follow yourself' });

  try {
    // Check if target user is private
    const [target] = await db.execute('SELECT is_private FROM users WHERE id = ?', [req.params.id]);
    const status = target[0]?.is_private ? 'pending' : 'accepted';

    await db.execute(
      'INSERT IGNORE INTO follows (follower_id, following_id, status) VALUES (?, ?, ?)',
      [req.userId, req.params.id, status]
    );

    const notifType = status === 'pending' ? 'follow_request' : 'follow';
    await createNotification(req.params.id, req.userId, notifType, 'user', req.userId);

    res.json({ message: status === 'pending' ? 'Follow request sent' : 'Followed' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// DELETE /api/users/:id/follow
app.delete('/api/users/:id/follow', auth, async (req, res) => {
  try {
    await db.execute(
      'DELETE FROM follows WHERE follower_id = ? AND following_id = ?',
      [req.userId, req.params.id]
    );
    res.json({ message: 'Unfollowed' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
//  MESSAGES / CONVERSATIONS
// ============================================================

// GET /api/conversations
app.get('/api/conversations', auth, async (req, res) => {
  try {
    const [convs] = await db.execute(`
      SELECT
        c.id,
        c.updated_at,
        u.id   AS other_id,
        u.username AS other_username,
        (SELECT body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message
      FROM conversations c
      JOIN conversation_participants cp1 ON cp1.conversation_id = c.id AND cp1.user_id = ?
      JOIN conversation_participants cp2 ON cp2.conversation_id = c.id AND cp2.user_id != ?
      JOIN users u ON u.id = cp2.user_id
      ORDER BY c.updated_at DESC`,
      [req.userId, req.userId]
    );
    res.json({ conversations: convs });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// POST /api/conversations  — start a DM
app.post('/api/conversations', auth, async (req, res) => {
  const { user_id } = req.body;
  if (!user_id) return res.status(400).json({ message: 'user_id required' });

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    // Check existing
    const [existing] = await conn.execute(`
      SELECT c.id FROM conversations c
      JOIN conversation_participants p1 ON p1.conversation_id = c.id AND p1.user_id = ?
      JOIN conversation_participants p2 ON p2.conversation_id = c.id AND p2.user_id = ?
      LIMIT 1`,
      [req.userId, user_id]
    );

    if (existing.length) {
      await conn.commit();
      return res.json({ conversation_id: existing[0].id });
    }

    const [result] = await conn.execute('INSERT INTO conversations () VALUES ()');
    const convId = result.insertId;
    await conn.execute('INSERT INTO conversation_participants (conversation_id, user_id) VALUES (?, ?), (?, ?)',
      [convId, req.userId, convId, user_id]
    );

    await conn.commit();
    res.status(201).json({ conversation_id: convId });
  } catch (err) {
    await conn.rollback();
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  } finally {
    conn.release();
  }
});

// GET /api/conversations/:id/messages
app.get('/api/conversations/:id/messages', auth, async (req, res) => {
  try {
    // Verify participant
    const [check] = await db.execute(
      'SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?',
      [req.params.id, req.userId]
    );
    if (!check.length) return res.status(403).json({ message: 'Not a participant' });

    const [messages] = await db.execute(
      'SELECT * FROM messages WHERE conversation_id = ? AND is_deleted = 0 ORDER BY created_at ASC',
      [req.params.id]
    );
    res.json({ messages });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// POST /api/conversations/:id/messages
app.post('/api/conversations/:id/messages', auth, async (req, res) => {
  const { body } = req.body;
  if (!body) return res.status(400).json({ message: 'Message body required' });

  try {
    const [check] = await db.execute(
      'SELECT 1 FROM conversation_participants WHERE conversation_id = ? AND user_id = ?',
      [req.params.id, req.userId]
    );
    if (!check.length) return res.status(403).json({ message: 'Not a participant' });

    const [result] = await db.execute(
      'INSERT INTO messages (conversation_id, sender_id, body) VALUES (?, ?, ?)',
      [req.params.id, req.userId, body]
    );

    await db.execute('UPDATE conversations SET updated_at = NOW() WHERE id = ?', [req.params.id]);

    // Notify the other participant
    const [others] = await db.execute(
      'SELECT user_id FROM conversation_participants WHERE conversation_id = ? AND user_id != ?',
      [req.params.id, req.userId]
    );
    for (const other of others) {
      await createNotification(other.user_id, req.userId, 'message', 'message', result.insertId);
    }

    res.status(201).json({ message: 'Sent', id: result.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
//  NOTIFICATIONS
// ============================================================

// GET /api/notifications
app.get('/api/notifications', auth, async (req, res) => {
  const unreadOnly = req.query.unread === '1';

  try {
    const [notifs] = await db.execute(`
      SELECT n.*, u.username AS actor_username
      FROM notifications n
      JOIN users u ON u.id = n.actor_id
      WHERE n.recipient_id = ?
      ${unreadOnly ? 'AND n.is_read = 0' : ''}
      ORDER BY n.created_at DESC
      LIMIT 50`,
      [req.userId]
    );
    res.json({ notifications: notifs });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// POST /api/notifications/read-all
app.post('/api/notifications/read-all', auth, async (req, res) => {
  try {
    await db.execute('UPDATE notifications SET is_read = 1 WHERE recipient_id = ?', [req.userId]);
    res.json({ message: 'Marked all as read' });
  } catch (err) {
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
//  SEARCH
// ============================================================

// GET /api/search?q=query
app.get('/api/search', auth, async (req, res) => {
  const q = `%${req.query.q || ''}%`;

  try {
    const [users] = await db.execute(
      'SELECT id, username, full_name, profile_pic FROM users WHERE username LIKE ? OR full_name LIKE ? LIMIT 20',
      [q, q]
    );

    // Log to search history
    if (req.query.q) {
      db.execute(
        'INSERT INTO search_history (searcher_id, query) VALUES (?, ?)',
        [req.userId, req.query.q]
      ).catch(() => { });
    }

    res.json({ users });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
});

// ============================================================
//  HELPER — Create Notification
// ============================================================
async function createNotification(recipientId, actorId, type, entityType, entityId) {
  if (recipientId == actorId) return; // don't notify yourself
  try {
    await db.execute(
      'INSERT INTO notifications (recipient_id, actor_id, type, entity_type, entity_id) VALUES (?, ?, ?, ?, ?)',
      [recipientId, actorId, type, entityType, entityId]
    );
  } catch (_) { }
}

// ============================================================
//  START
// ============================================================
app.listen(PORT, () => console.log(`✅  Instaclone API running on http://localhost:${PORT}`));