// ============================================================
//  INSTACLONE — Frontend Script
//  Connects to Express/MySQL backend via REST API
//  Base URL: http://localhost:3000/api
// ============================================================

const API = 'http://localhost:3000/api';

// ---- STATE ----
let currentUser = null;
let authToken = null;
let editingPostId = null;
let selectedPostMedia = null;   // { dataUrl, type: 'image'|'video' }
let selectedStoryMedia = null;  // { dataUrl, type: 'image'|'video' }
let activeConversationId = null;
let currentCommentsPostId = null;
let toastTimer;

// ============================================================
//  API HELPER
// ============================================================
async function api(method, path, body = null, isPublic = false) {
  const headers = { 'Content-Type': 'application/json' };
  if (authToken && !isPublic) headers['Authorization'] = `Bearer ${authToken}`;
  const opts = { method, headers };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${API}${path}`, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
  return data;
}

const GET = (path) => api('GET', path);
const POST = (path, body) => api('POST', path, body);
const PUT = (path, body) => api('PUT', path, body);
const DELETE = (path) => api('DELETE', path);

// ============================================================
//  INIT
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
  const saved = localStorage.getItem('ic_token');
  const savedUser = localStorage.getItem('ic_user');
  if (saved && savedUser) {
    authToken = saved;
    currentUser = JSON.parse(savedUser);
    onLoggedIn();
  }
  setupAuthForms();
});

// ============================================================
//  AUTH
// ============================================================
function setupAuthForms() {
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('loginUsername').value.trim();
    const password = document.getElementById('loginPassword').value;
    const btn = document.getElementById('loginSubmitBtn');
    const errBox = document.getElementById('loginError');
    btn.disabled = true; btn.textContent = 'Logging in…';
    errBox.style.display = 'none';
    try {
      const data = await api('POST', '/auth/login', { username, password }, true);
      authToken = data.token;
      currentUser = data.user;
      localStorage.setItem('ic_token', authToken);
      localStorage.setItem('ic_user', JSON.stringify(currentUser));
      onLoggedIn();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.style.display = 'block';
    } finally {
      btn.disabled = false; btn.textContent = 'Log In';
    }
  });

  document.getElementById('signupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('signupUsername').value.trim();
    const full_name = document.getElementById('signupFullName').value.trim();
    const email = document.getElementById('signupEmail').value.trim();
    const password = document.getElementById('signupPassword').value;
    const btn = document.getElementById('signupSubmitBtn');
    const errBox = document.getElementById('signupError');
    btn.disabled = true; btn.textContent = 'Creating account…';
    errBox.style.display = 'none';
    try {
      await api('POST', '/auth/register', { username, full_name, email, password }, true);
      showToast('Account created! Please log in. 🎉');
      document.getElementById('loginUsername').value = username;
      showLogin();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.style.display = 'block';
    } finally {
      btn.disabled = false; btn.textContent = 'Sign Up';
    }
  });
}

function onLoggedIn() {
  document.getElementById('loginOverlay').style.display = 'none';
  document.getElementById('profileCardName').textContent = currentUser.username;
  document.getElementById('profileCardAvatar').textContent = currentUser.username[0].toUpperCase();
  loadFeed();
  loadStories();
  loadSuggestions();
  pollNotifications();
}

function logout() {
  authToken = null; currentUser = null;
  localStorage.removeItem('ic_token');
  localStorage.removeItem('ic_user');
  document.getElementById('loginOverlay').style.display = 'flex';
  document.getElementById('tabContent').innerHTML = '';
}

function showSignup() {
  document.getElementById('loginFormBox').style.display = 'none';
  document.getElementById('signupFormBox').style.display = 'block';
}
function showLogin() {
  document.getElementById('signupFormBox').style.display = 'none';
  document.getElementById('loginFormBox').style.display = 'block';
}

// ============================================================
//  NOTIFICATION POLLING
// ============================================================
async function pollNotifications() {
  try {
    const data = await GET('/notifications?unread=1');
    const count = data.notifications ? data.notifications.length : 0;
    const badge = document.getElementById('notifBadge');
    if (count > 0) { badge.textContent = count > 9 ? '9+' : count; badge.style.display = 'flex'; }
    else badge.style.display = 'none';
  } catch (_) { }
  setTimeout(pollNotifications, 30000);
}

// ============================================================
//  TAB ROUTING
// ============================================================
function setTab(tab, el) {
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  el.classList.add('active');
  switch (tab) {
    case 'home': loadFeed(); loadStories(); break;
    case 'explore': loadExplore(); break;
    case 'saved': loadSaved(); break;
    case 'notifications': loadNotifications(); break;
    case 'messages': loadConversations(); break;
    case 'profile': loadProfile(currentUser.id); break;
  }
}

// ============================================================
//  STORIES
// ============================================================
async function loadStories() {
  try { const data = await GET('/stories'); renderStories(data.stories || []); } catch (_) { }
}

function renderStories(stories) {
  const row = document.getElementById('storiesRow');
  while (row.children.length > 1) row.removeChild(row.lastChild);
  stories.forEach(s => {
    const div = document.createElement('div');
    div.className = 'story';
    div.onclick = () => viewStory(s);
    div.innerHTML = `
      <div class="story-ring">
        <div class="story-avatar">${s.username[0].toUpperCase()}</div>
      </div>
      <span class="story-name">${escapeHtml(s.username)}</span>`;
    row.appendChild(div);
  });
}

function openStoryUpload() {
  if (!currentUser) return;
  selectedStoryMedia = null;
  document.getElementById('storyCaptionInput').value = '';
  document.getElementById('storyFileInput').value = '';
  document.getElementById('storyImagePreview').style.display = 'none';
  document.getElementById('storyVideoPreview').style.display = 'none';
  document.getElementById('storyPlaceholder').style.display = 'flex';
  document.getElementById('storyChangeBtn').style.display = 'none';
  document.getElementById('storyModal').classList.add('open');
}

async function submitStory() {
  if (!selectedStoryMedia) { showToast('Please select a photo or video first!'); return; }
  const btn = document.querySelector('#storyModal .btn-submit');
  btn.disabled = true; btn.textContent = 'Posting…';
  try {
    await POST('/stories', {
      media_url: selectedStoryMedia.dataUrl,
      media_type: selectedStoryMedia.type,
      caption: document.getElementById('storyCaptionInput').value.trim()
    });
    closeModal('storyModal');
    showToast('Story posted! ✓');
    loadStories();
  } catch (err) {
    showToast('Error: ' + err.message);
  } finally {
    btn.disabled = false; btn.textContent = 'Post Story';
  }
}

function viewStory(story) {
  document.getElementById('storyViewAvatar').textContent = story.username[0].toUpperCase();
  document.getElementById('storyViewUser').textContent = story.username;
  document.getElementById('storyViewTime').textContent = timeAgo(story.created_at);
  document.getElementById('storyViewCaption').textContent = story.caption || '';
  document.getElementById('storyViewContent').innerHTML = renderMedia(story.media_url);
  document.getElementById('storyViewer').classList.add('open');
  POST(`/stories/${story.id}/view`, {}).catch(() => { });
}

// ============================================================
//  FILE HELPERS — read file as base64 data URL
// ============================================================
function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

async function handlePostFileSelect(event) {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) { showToast('File too large. Max 10 MB.'); event.target.value = ''; return; }
  try {
    const dataUrl = await readFileAsBase64(file);
    const isVideo = file.type.startsWith('video/');
    selectedPostMedia = { dataUrl, type: isVideo ? 'video' : 'image' };
    document.getElementById('postPlaceholder').style.display = 'none';
    document.getElementById('postChangeBtn').style.display = 'inline-block';
    if (isVideo) {
      document.getElementById('postImagePreview').style.display = 'none';
      const vid = document.getElementById('postVideoPreview');
      vid.src = dataUrl; vid.style.display = 'block';
    } else {
      document.getElementById('postVideoPreview').style.display = 'none';
      const img = document.getElementById('postImagePreview');
      img.src = dataUrl; img.style.display = 'block';
    }
  } catch (err) { showToast('Could not load file: ' + err.message); }
}

async function handleStoryFileSelect(event) {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) { showToast('File too large. Max 10 MB.'); event.target.value = ''; return; }
  try {
    const dataUrl = await readFileAsBase64(file);
    const isVideo = file.type.startsWith('video/');
    selectedStoryMedia = { dataUrl, type: isVideo ? 'video' : 'image' };
    document.getElementById('storyPlaceholder').style.display = 'none';
    document.getElementById('storyChangeBtn').style.display = 'inline-block';
    if (isVideo) {
      document.getElementById('storyImagePreview').style.display = 'none';
      const vid = document.getElementById('storyVideoPreview');
      vid.src = dataUrl; vid.style.display = 'block';
    } else {
      document.getElementById('storyVideoPreview').style.display = 'none';
      const img = document.getElementById('storyImagePreview');
      img.src = dataUrl; img.style.display = 'block';
    }
  } catch (err) { showToast('Could not load file: ' + err.message); }
}

// ============================================================
//  MEDIA RENDER HELPER
// ============================================================
function renderMedia(src) {
  if (!src) return '<div class="media-placeholder">📷</div>';
  if (src.startsWith('data:video') || /\.(mp4|webm|ogg)$/i.test(src))
    return `<video src="${src}" style="width:100%;height:100%;object-fit:cover;" playsinline muted loop autoplay></video>`;
  if (src.startsWith('data:') || /\.(jpg|jpeg|png|gif|webp)$/i.test(src) || src.startsWith('http'))
    return `<img src="${src}" style="width:100%;height:100%;object-fit:cover;" loading="lazy" alt="post">`;
  return `<div class="media-placeholder">${src}</div>`;
}

// ============================================================
//  HOME FEED
// ============================================================
async function loadFeed() {
  const container = document.getElementById('tabContent');
  container.innerHTML = `<div class="loading"><div class="spinner"></div><br>Loading feed…</div>`;
  try {
    const data = await GET('/feed');
    renderPosts(data.posts || [], container);
  } catch (err) {
    container.innerHTML = `<div class="empty-state"><div class="big-icon">⚠️</div><h3>Could not load feed</h3><p>${err.message}</p></div>`;
  }
}

// ============================================================
//  EXPLORE / SEARCH
// ============================================================
async function loadExplore() {
  const container = document.getElementById('tabContent');
  container.innerHTML = `
    <input class="search-bar" id="searchBar" placeholder="Search users…" oninput="handleSearch(this.value)">
    <div id="searchResults"></div>`;
  document.getElementById('searchBar').focus();
}

async function handleSearch(query) {
  const resultsDiv = document.getElementById('searchResults');
  if (!query.trim()) { resultsDiv.innerHTML = ''; return; }
  try {
    const data = await GET(`/search?q=${encodeURIComponent(query)}`);
    if (!data.users || !data.users.length) {
      resultsDiv.innerHTML = `<div class="empty-state"><div class="big-icon">🔍</div><h3>No results</h3></div>`;
      return;
    }
    resultsDiv.innerHTML = data.users.map(u => `
      <div class="search-result-item" onclick="stalkProfile(${u.id})">
        <div class="conv-avatar">${u.username[0].toUpperCase()}</div>
        <div>
          <div class="conv-name">${escapeHtml(u.username)}</div>
          <div class="conv-preview">${escapeHtml(u.full_name || '')}</div>
        </div>
      </div>`).join('');
  } catch (_) { }
}

// ============================================================
//  SAVED POSTS
// ============================================================
async function loadSaved() {
  const container = document.getElementById('tabContent');
  container.innerHTML = `<div class="loading"><div class="spinner"></div><br>Loading saved posts…</div>`;
  try {
    const data = await GET('/posts/saved');
    if (!data.posts || !data.posts.length) {
      container.innerHTML = `<div class="empty-state"><div class="big-icon">🔖</div><h3>No saved posts</h3><p>Tap the bookmark icon on any post to save it here.</p></div>`;
    } else {
      renderPosts(data.posts, container);
    }
  } catch (err) {
    container.innerHTML = `<div class="empty-state"><div class="big-icon">⚠️</div><h3>Error</h3><p>${err.message}</p></div>`;
  }
}

// ============================================================
//  NOTIFICATIONS
// ============================================================
async function loadNotifications() {
  const container = document.getElementById('tabContent');
  container.innerHTML = `<div class="loading"><div class="spinner"></div><br>Loading notifications…</div>`;
  try {
    const data = await GET('/notifications');
    const notifs = data.notifications || [];
    if (!notifs.length) {
      container.innerHTML = `<div class="empty-state"><div class="big-icon">🔔</div><h3>No notifications</h3><p>Activity will show up here.</p></div>`;
      return;
    }
    container.innerHTML = notifs.map(n => `
      <div class="notif-item ${n.is_read ? '' : 'unread'}">
        <div class="notif-avatar">${(n.actor_username || '?')[0].toUpperCase()}</div>
        <div class="notif-text">${buildNotifText(n)}</div>
        <span class="notif-time">${timeAgo(n.created_at)}</span>
      </div>`).join('');
    POST('/notifications/read-all', {}).catch(() => { });
    document.getElementById('notifBadge').style.display = 'none';
  } catch (err) {
    container.innerHTML = `<div class="empty-state"><div class="big-icon">⚠️</div><h3>Error</h3><p>${err.message}</p></div>`;
  }
}

function buildNotifText(n) {
  const actor = `<strong>${escapeHtml(n.actor_username)}</strong>`;
  switch (n.type) {
    case 'like': return `${actor} liked your post`;
    case 'comment': return `${actor} commented on your post`;
    case 'follow': return `${actor} started following you`;
    case 'follow_request': return `${actor} requested to follow you`;
    case 'message': return `${actor} sent you a message`;
    default: return `${actor} interacted with you`;
  }
}

// ============================================================
//  MESSAGES / CONVERSATIONS
// ============================================================
async function loadConversations() {
  const container = document.getElementById('tabContent');
  container.innerHTML = `<div class="loading"><div class="spinner"></div><br>Loading messages…</div>`;
  try {
    const data = await GET('/conversations');
    const convs = data.conversations || [];
    if (!convs.length) {
      container.innerHTML = `<div class="empty-state"><div class="big-icon">💬</div><h3>No messages yet</h3><p>Go to a user's profile and tap <strong>Message</strong> to start a chat.</p></div>`;
      return;
    }
    container.innerHTML = convs.map(c => `
      <div class="conv-item" onclick="openConversation(${c.id}, '${escapeHtml(c.other_username)}')">
        <div class="conv-avatar">${(c.other_username || '?')[0].toUpperCase()}</div>
        <div>
          <div class="conv-name">${escapeHtml(c.other_username)}</div>
          <div class="conv-preview">${escapeHtml(c.last_message || 'No messages yet')}</div>
        </div>
      </div>`).join('');
  } catch (err) {
    container.innerHTML = `<div class="empty-state"><div class="big-icon">⚠️</div><h3>Error</h3><p>${err.message}</p></div>`;
  }
}

async function openConversation(convId, username) {
  activeConversationId = convId;
  document.getElementById('msgModalTitle').textContent = `💬 ${username}`;
  document.getElementById('msgInput').value = '';
  document.getElementById('msgModal').classList.add('open');
  await loadMessages(convId);
}

// ---- KEY FIX: start a brand-new DM from a profile ----
async function startConversationWith(userId, username) {
  try {
    showToast('Opening chat…');
    const data = await POST('/conversations', { user_id: userId });
    const convId = data.conversation_id;
    await openConversation(convId, username);
  } catch (err) {
    showToast('Error: ' + err.message);
  }
}

async function loadMessages(convId) {
  const list = document.getElementById('msgList');
  list.innerHTML = `<div class="loading"><div class="spinner"></div></div>`;
  try {
    const data = await GET(`/conversations/${convId}/messages`);
    const msgs = data.messages || [];
    if (!msgs.length) {
      list.innerHTML = `<p style="text-align:center;color:var(--muted);padding:20px;font-size:13px">No messages yet. Say hello! 👋</p>`;
      return;
    }
    list.innerHTML = msgs.map(m => {
      const mine = m.sender_id === currentUser.id;
      return `
        <div style="display:flex;flex-direction:column;align-items:${mine ? 'flex-end' : 'flex-start'}">
          <div class="msg-bubble ${mine ? 'mine' : 'theirs'}">${escapeHtml(m.body || '')}</div>
          <div class="msg-time">${timeAgo(m.created_at)}</div>
        </div>`;
    }).join('');
    list.scrollTop = list.scrollHeight;
  } catch (err) {
    list.innerHTML = `<p style="color:var(--danger);padding:10px">${err.message}</p>`;
  }
}

async function sendMessage() {
  const input = document.getElementById('msgInput');
  const body = input.value.trim();
  if (!body || !activeConversationId) return;
  input.value = '';
  try {
    await POST(`/conversations/${activeConversationId}/messages`, { body });
    await loadMessages(activeConversationId);
  } catch (err) {
    showToast('Error: ' + err.message);
  }
}

// Enter key sends message
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && document.activeElement === document.getElementById('msgInput')) {
    e.preventDefault();
    sendMessage();
  }
});

// ============================================================
//  USER PROFILE
// ============================================================
async function loadProfile(userId) {
  const container = document.getElementById('tabContent');
  container.innerHTML = `<div class="loading"><div class="spinner"></div><br>Loading profile…</div>`;
  try {
    const [profileData, postsData] = await Promise.all([
      GET(`/users/${userId}`),
      GET(`/users/${userId}/posts`)
    ]);
    const u = profileData.user;
    const posts = postsData.posts || [];
    const isMe = u.id === currentUser.id;

    container.innerHTML = `
      <div class="profile-page-header">
        <div class="profile-big-avatar">${u.username[0].toUpperCase()}</div>
        <div class="profile-info">
          <h2>${escapeHtml(u.username)}</h2>
          <div class="profile-stats">
            <div class="profile-stat"><strong>${posts.length}</strong><span>posts</span></div>
            <div class="profile-stat"><strong id="followerCount">${u.follower_count || 0}</strong><span>followers</span></div>
            <div class="profile-stat"><strong>${u.following_count || 0}</strong><span>following</span></div>
          </div>
          ${u.bio ? `<div class="profile-bio">${escapeHtml(u.bio)}</div>` : ''}
          <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;">
            ${isMe
        ? `<button class="edit-profile-btn" onclick="openEditProfile()">Edit Profile</button>`
        : `<button class="edit-profile-btn" id="followProfileBtn" onclick="toggleFollowUser(${u.id})">
                   ${u.is_following ? 'Following' : 'Follow'}
                 </button>
                 <button class="edit-profile-btn" onclick="startConversationWith(${u.id}, '${escapeHtml(u.username)}')">
                   Message
                 </button>`
      }
          </div>
        </div>
      </div>
      <div class="profile-grid">
        ${posts.map(p => `
          <div class="profile-grid-item" onclick="viewSinglePost(${p.id})">
            ${renderMedia(p.media_url)}
          </div>`).join('')}
      </div>`;
  } catch (err) {
    container.innerHTML = `<div class="empty-state"><div class="big-icon">⚠️</div><h3>Error</h3><p>${err.message}</p></div>`;
  }
}

function stalkProfile(userId) {
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  loadProfile(userId);
}

async function toggleFollowUser(userId) {
  const btn = document.getElementById('followProfileBtn');
  const isFollowing = btn.textContent.trim() === 'Following';
  try {
    if (isFollowing) {
      await DELETE(`/users/${userId}/follow`);
      btn.textContent = 'Follow';
      showToast('Unfollowed');
    } else {
      await POST(`/users/${userId}/follow`, {});
      btn.textContent = 'Following';
      showToast('Followed! Their posts will appear in your feed ✓');
    }
    const data = await GET(`/users/${userId}`);
    document.getElementById('followerCount').textContent = data.user.follower_count || 0;
    loadSuggestions();
  } catch (err) {
    showToast('Error: ' + err.message);
  }
}

// ============================================================
//  SUGGESTIONS
// ============================================================
async function loadSuggestions() {
  try {
    const data = await GET('/users/suggestions');
    const users = data.users || [];
    document.getElementById('suggestionsList').innerHTML = users.map(u => `
      <div class="suggestion-item">
        <div class="suggestion-avatar" onclick="stalkProfile(${u.id})" style="cursor:pointer">
          ${u.username[0].toUpperCase()}
        </div>
        <div style="flex:1;cursor:pointer;min-width:0" onclick="stalkProfile(${u.id})">
          <div class="suggestion-name">${escapeHtml(u.username)}</div>
          <div class="suggestion-sub">${u.is_following ? 'Following' : 'Suggested for you'}</div>
        </div>
        <button class="follow-btn ${u.is_following ? 'following' : ''}" id="sug-${u.id}"
          onclick="toggleSuggestionFollow(${u.id}, event)">
          ${u.is_following ? 'Following' : 'Follow'}
        </button>
      </div>`).join('');
  } catch (_) { }
}

async function toggleSuggestionFollow(userId, event) {
  if (event) event.stopPropagation();
  const btn = document.getElementById(`sug-${userId}`);
  const isFollowing = btn.classList.contains('following');
  try {
    if (isFollowing) {
      await DELETE(`/users/${userId}/follow`);
      btn.classList.remove('following'); btn.textContent = 'Follow';
      showToast('Unfollowed');
    } else {
      await POST(`/users/${userId}/follow`, {});
      btn.classList.add('following'); btn.textContent = 'Following';
      showToast('Followed! ✓');
      loadSuggestions(); loadFeed();
    }
  } catch (err) { showToast('Error: ' + err.message); }
}

// ============================================================
//  POSTS — RENDER
// ============================================================
function renderPosts(posts, container) {
  if (!posts || !posts.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="big-icon">📭</div>
        <h3>No posts yet</h3>
        <p>Create your first post, or follow users to see their posts here.</p>
      </div>`;
    return;
  }
  container.innerHTML = posts.map((p, idx) => `
    <div class="post" id="post-${p.id}" style="animation-delay:${idx * 0.07}s">
      <div class="post-header">
        <div class="post-avatar" onclick="stalkProfile(${p.user_id})" style="cursor:pointer">
          ${(p.username || '?')[0].toUpperCase()}
        </div>
        <div class="post-user">
          <div class="post-username" onclick="stalkProfile(${p.user_id})" style="cursor:pointer">
            ${escapeHtml(p.username)}
          </div>
          ${p.location ? `<div class="post-location">${escapeHtml(p.location)}</div>` : ''}
        </div>
        ${p.user_id === currentUser.id ? `
        <div class="post-menu">
          <button class="post-menu-btn" onclick="toggleDropdown(${p.id})">···</button>
          <div class="dropdown" id="dropdown-${p.id}">
            <button class="dropdown-item" onclick="openEditModal(${p.id})">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/>
                <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/>
              </svg>Edit
            </button>
            <button class="dropdown-item danger" onclick="deletePost(${p.id})">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="3 6 5 6 21 6"/>
                <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/>
                <path d="M10 11v6M14 11v6M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/>
              </svg>Delete
            </button>
          </div>
        </div>` : ''}
      </div>

      <div class="post-image" data-src="${escapeHtml(p.media_url || '')}">
        ${renderMedia(p.media_url)}
      </div>

      <div class="post-actions">
        <button class="action-btn ${p.is_liked ? 'liked' : ''}" onclick="toggleLike(${p.id}, this)">
          <svg width="20" height="20" viewBox="0 0 24 24"
            fill="${p.is_liked ? '#e05252' : 'none'}"
            stroke="${p.is_liked ? '#e05252' : 'currentColor'}" stroke-width="2">
            <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/>
          </svg>
          <span id="likeCount-${p.id}">${(p.like_count || 0).toLocaleString()}</span>
        </button>
        <button class="action-btn" onclick="openComments(${p.id})">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>
          </svg>
          <span id="commentCount-${p.id}">${p.comment_count || 0}</span>
        </button>
        <button class="action-btn bookmark-btn ${p.is_saved ? 'bookmarked' : ''}" onclick="toggleBookmark(${p.id}, this)">
          <svg width="20" height="20" viewBox="0 0 24 24"
            fill="${p.is_saved ? 'currentColor' : 'none'}"
            stroke="currentColor" stroke-width="2">
            <path d="M19 21l-7-5-7 5V5a2 2 0 012-2h10a2 2 0 012 2z"/>
          </svg>
        </button>
      </div>

      <div class="post-likes" id="likesLabel-${p.id}">${(p.like_count || 0).toLocaleString()} likes</div>
      <div class="post-caption"><strong>${escapeHtml(p.username)}</strong> ${escapeHtml(p.caption || '')}</div>
      ${(p.comment_count || 0) > 0
      ? `<div class="post-comments-preview" onclick="openComments(${p.id})">View all ${p.comment_count} comments</div>`
      : ''}
      <div class="post-time">${timeAgo(p.created_at)}</div>

      <div class="comment-input-wrap">
        <input class="comment-input" id="ci-${p.id}" placeholder="Add a comment…"
          oninput="togglePostBtn('ci-${p.id}','cb-${p.id}')"
          onkeydown="if(event.key==='Enter'){event.preventDefault();quickComment(${p.id})}">
        <button class="comment-post-btn" id="cb-${p.id}" onclick="quickComment(${p.id})">Post</button>
      </div>
    </div>`).join('');
}

// ============================================================
//  POST ACTIONS
// ============================================================
async function toggleLike(postId, btn) {
  const countEl = document.getElementById(`likeCount-${postId}`);
  const labelEl = document.getElementById(`likesLabel-${postId}`);
  const isLiked = btn.classList.contains('liked');
  const current = parseInt(countEl.textContent.replace(/,/g, '')) || 0;
  const newCount = isLiked ? current - 1 : current + 1;

  // Optimistic update
  btn.classList.toggle('liked', !isLiked);
  const svg = btn.querySelector('svg');
  if (svg) {
    svg.setAttribute('fill', isLiked ? 'none' : '#e05252');
    svg.setAttribute('stroke', isLiked ? 'currentColor' : '#e05252');
  }
  countEl.textContent = newCount.toLocaleString();
  if (labelEl) labelEl.textContent = `${newCount.toLocaleString()} likes`;

  try {
    if (isLiked) await DELETE(`/posts/${postId}/like`);
    else await POST(`/posts/${postId}/like`, {});
  } catch (err) {
    // Revert
    btn.classList.toggle('liked', isLiked);
    if (svg) {
      svg.setAttribute('fill', isLiked ? '#e05252' : 'none');
      svg.setAttribute('stroke', isLiked ? '#e05252' : 'currentColor');
    }
    countEl.textContent = current.toLocaleString();
    if (labelEl) labelEl.textContent = `${current.toLocaleString()} likes`;
    showToast('Error: ' + err.message);
  }
}

async function toggleBookmark(postId, btn) {
  const isSaved = btn.classList.contains('bookmarked');
  try {
    if (isSaved) {
      await DELETE(`/posts/${postId}/save`);
      btn.classList.remove('bookmarked');
      btn.querySelector('svg').setAttribute('fill', 'none');
      showToast('Removed from saved');
    } else {
      await POST(`/posts/${postId}/save`, {});
      btn.classList.add('bookmarked');
      btn.querySelector('svg').setAttribute('fill', 'currentColor');
      showToast('Saved to collection ✓');
    }
  } catch (err) { showToast('Error: ' + err.message); }
}

async function quickComment(postId) {
  const input = document.getElementById(`ci-${postId}`);
  const body = input.value.trim();
  if (!body) return;
  try {
    await POST(`/posts/${postId}/comments`, { body });
    input.value = '';
    document.getElementById(`cb-${postId}`).classList.remove('active');
    const el = document.getElementById(`commentCount-${postId}`);
    if (el) el.textContent = parseInt(el.textContent || '0') + 1;
    showToast('Comment posted ✓');
  } catch (err) { showToast('Error: ' + err.message); }
}

function togglePostBtn(inputId, btnId) {
  const input = document.getElementById(inputId);
  const btn = document.getElementById(btnId);
  if (btn) btn.classList.toggle('active', input.value.trim().length > 0);
}

// ============================================================
//  COMMENTS MODAL
// ============================================================
async function openComments(postId) {
  currentCommentsPostId = postId;
  document.getElementById('modalCommentInput').value = '';
  document.getElementById('modalPostBtn').classList.remove('active');
  document.getElementById('commentsModal').classList.add('open');
  const list = document.getElementById('commentsList');
  list.innerHTML = `<div class="loading"><div class="spinner"></div></div>`;
  try {
    const data = await GET(`/posts/${postId}/comments`);
    const comments = data.comments || [];
    if (!comments.length) {
      list.innerHTML = `<div class="empty-state" style="padding:30px"><p>No comments yet. Be the first!</p></div>`;
      return;
    }
    list.innerHTML = comments.map(c => `
      <div class="comment-item">
        <div class="comment-avatar">${(c.username || '?')[0].toUpperCase()}</div>
        <div class="comment-body">
          <div class="comment-username">${escapeHtml(c.username)}</div>
          <div class="comment-text">${escapeHtml(c.body)}</div>
          <div class="comment-time">${timeAgo(c.created_at)}</div>
        </div>
      </div>`).join('');
  } catch (err) {
    list.innerHTML = `<p style="color:var(--danger);padding:10px">${err.message}</p>`;
  }
}

function toggleModalPostBtn() {
  const input = document.getElementById('modalCommentInput');
  document.getElementById('modalPostBtn').classList.toggle('active', input.value.trim().length > 0);
}

async function submitModalComment() {
  const input = document.getElementById('modalCommentInput');
  const body = input.value.trim();
  if (!body || !currentCommentsPostId) return;
  try {
    await POST(`/posts/${currentCommentsPostId}/comments`, { body });
    input.value = '';
    document.getElementById('modalPostBtn').classList.remove('active');
    showToast('Comment posted ✓');
    await openComments(currentCommentsPostId);
  } catch (err) { showToast('Error: ' + err.message); }
}

// ============================================================
//  CREATE / EDIT POST MODAL
// ============================================================
function openCreateModal() {
  if (!currentUser) return;
  editingPostId = null;
  selectedPostMedia = null;
  document.getElementById('modalTitle').textContent = 'Create Post';
  document.getElementById('submitBtn').textContent = 'Share';
  document.getElementById('captionInput').value = '';
  document.getElementById('locationInput').value = '';
  document.getElementById('postFileInput').value = '';
  document.getElementById('postImagePreview').style.display = 'none';
  document.getElementById('postVideoPreview').style.display = 'none';
  document.getElementById('postPlaceholder').style.display = 'flex';
  document.getElementById('postChangeBtn').style.display = 'none';
  document.getElementById('postModal').classList.add('open');
}

async function openEditModal(postId) {
  closeDropdowns();
  let post;
  try {
    const data = await GET(`/posts/${postId}`);
    post = data.post;
  } catch (err) { showToast('Could not load post: ' + err.message); return; }

  editingPostId = postId;
  selectedPostMedia = null;
  document.getElementById('modalTitle').textContent = 'Edit Post';
  document.getElementById('submitBtn').textContent = 'Save';
  document.getElementById('captionInput').value = post.caption || '';
  document.getElementById('locationInput').value = post.location || '';
  document.getElementById('postFileInput').value = '';

  const src = post.media_url || '';
  if (src.startsWith('data:') || src.startsWith('http')) {
    const isVideo = src.startsWith('data:video') || /\.(mp4|webm|ogg)$/i.test(src);
    if (isVideo) {
      document.getElementById('postVideoPreview').src = src;
      document.getElementById('postVideoPreview').style.display = 'block';
      document.getElementById('postImagePreview').style.display = 'none';
    } else {
      document.getElementById('postImagePreview').src = src;
      document.getElementById('postImagePreview').style.display = 'block';
      document.getElementById('postVideoPreview').style.display = 'none';
    }
    document.getElementById('postPlaceholder').style.display = 'none';
    document.getElementById('postChangeBtn').style.display = 'inline-block';
    selectedPostMedia = { dataUrl: src, type: isVideo ? 'video' : 'image' };
  } else {
    document.getElementById('postImagePreview').style.display = 'none';
    document.getElementById('postVideoPreview').style.display = 'none';
    document.getElementById('postPlaceholder').style.display = 'flex';
    document.getElementById('postChangeBtn').style.display = 'none';
  }
  document.getElementById('postModal').classList.add('open');
}

// ---- KEY FIX: uses authToken (not localStorage 'token'), sends selectedPostMedia ----
async function submitPost() {
  const caption = document.getElementById('captionInput').value.trim();
  const location = document.getElementById('locationInput').value.trim();

  if (!caption) { showToast('Please add a caption!'); return; }
  if (!editingPostId && !selectedPostMedia) {
    showToast('Please select a photo or video!');
    return;
  }

  const btn = document.getElementById('submitBtn');
  btn.disabled = true;
  btn.textContent = editingPostId ? 'Saving…' : 'Sharing…';

  try {
    if (editingPostId) {
      const body = { caption, location };
      if (selectedPostMedia) {
        body.media_url = selectedPostMedia.dataUrl;
        body.media_type = selectedPostMedia.type;
      }
      await PUT(`/posts/${editingPostId}`, body);
      showToast('Post updated ✓');
    } else {
      await POST('/posts', {
        caption,
        location,
        media_url: selectedPostMedia.dataUrl,
        media_type: selectedPostMedia.type
      });
      showToast('Post shared! 🎉');
    }
    closeModal('postModal');
    loadFeed();
  } catch (err) {
    showToast('Error: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = editingPostId ? 'Save' : 'Share';
  }
}

async function deletePost(postId) {
  closeDropdowns();
  if (!confirm('Delete this post?')) return;
  try {
    await DELETE(`/posts/${postId}`);
    document.getElementById(`post-${postId}`)?.remove();
    showToast('Post deleted');
  } catch (err) { showToast('Error: ' + err.message); }
}

async function viewSinglePost(postId) {
  try {
    const data = await GET(`/posts/${postId}`);
    const container = document.getElementById('tabContent');
    renderPosts([data.post], container);
  } catch (err) { showToast('Error: ' + err.message); }
}

function openEditProfile() {
  showToast('Edit profile coming soon!');
}

// ============================================================
//  UI HELPERS
// ============================================================
function toggleDropdown(id) {
  closeDropdowns();
  document.getElementById(`dropdown-${id}`)?.classList.toggle('open');
}

function closeDropdowns() {
  document.querySelectorAll('.dropdown.open').forEach(d => d.classList.remove('open'));
}

document.addEventListener('click', (e) => {
  if (!e.target.closest('.post-menu')) closeDropdowns();
});

function closeModal(id) {
  document.getElementById(id)?.classList.remove('open');
}

function handleOverlayClick(e, id) {
  if (e.target === document.getElementById(id)) closeModal(id);
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function timeAgo(dateStr) {
  if (!dateStr) return '';
  const diff = Date.now() - new Date(dateStr).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 604800) return `${Math.floor(s / 86400)}d ago`;
  return new Date(dateStr).toLocaleDateString();
}
