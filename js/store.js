/**
 * Workspace Store & Session Utilities
 * Starts empty on first launch; persists everything added by users.
 */
(function (global) {
  "use strict";

  const STORAGE_KEY = "teamorbit_workspace_v3";
  const SESSION_USER_KEY = "teamorbit_session_user_id_v3";

  const INITIAL_DATA = () => ({
    activeView: "home",
    activeChatId: "",
    activeDocId: "",
    members: [],
    channels: [],
    messages: [],
    files: [],
    tasks: [],
    docs: [],
  });

  function loadSharedState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return INITIAL_DATA();
      return Object.assign(INITIAL_DATA(), JSON.parse(raw));
    } catch (err) {
      return INITIAL_DATA();
    }
  }

  let state = loadSharedState();
  let lastLocalWriteAt = 0;

  function getSessionUserId() {
    return sessionStorage.getItem(SESSION_USER_KEY) || "";
  }

  function setSessionUserId(userId) {
    if (userId) {
      sessionStorage.setItem(SESSION_USER_KEY, userId);
    } else {
      sessionStorage.removeItem(SESSION_USER_KEY);
    }
  }

  function markLocalWrite() {
    lastLocalWriteAt = Date.now();
  }

  function hasRecentLocalWrite(ms) {
    return Date.now() - lastLocalWriteAt < (ms || 1800);
  }

  function saveState() {
    try {
      const copy = Object.assign({}, state);
      delete copy.currentUserId;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(copy));
      if (global.SupabaseLive) {
        global.SupabaseLive.notifyLocalTabs("state_saved");
      }
    } catch (err) {
      showToast("Saved in memory (browser storage limit reached).");
    }
  }

  function reloadFromLocalStorage() {
    const fresh = loadSharedState();
    fresh.activeView = state.activeView;
    fresh.activeChatId = state.activeChatId;
    fresh.activeDocId = state.activeDocId;
    state = fresh;
    return state;
  }

  function mergeRemoteData(remote) {
    if (!remote) return;

    if (Array.isArray(remote.members)) {
      state.members = remote.members.map((m) => ({
        id: m.id,
        name: m.name,
        initials: m.initials || makeInitials(m.name),
        role: m.role || "",
      }));
    }

    if (Array.isArray(remote.channels)) {
      state.channels = remote.channels.map((c) => ({
        id: c.id,
        type: "channel",
        name: c.name,
        topic: c.topic || "",
        createdBy: c.created_by || "",
        memberIds: Array.isArray(c.member_ids) ? c.member_ids : [],
      }));
    }

    if (Array.isArray(remote.messages)) {
      const topLevel = [];
      const repliesByParent = {};

      remote.messages.forEach((m) => {
        const formatted = {
          id: m.id,
          chatId: m.chat_id,
          authorId: m.author_id,
          authorName: m.author_name || "",
          text: m.text,
          timestamp: formatIsoTime(m.created_at),
          createdAtIso: m.created_at,
          pinned: Boolean(m.pinned),
          attachmentFileId: m.attachment_id || null,
          attachmentLabel: m.attachment_label || null,
          parentId: m.parent_id || null,
          replies: [],
        };
        if (formatted.parentId) {
          repliesByParent[formatted.parentId] = repliesByParent[formatted.parentId] || [];
          repliesByParent[formatted.parentId].push(formatted);
        } else {
          topLevel.push(formatted);
        }
      });

      topLevel.forEach((msg) => {
        msg.replies = repliesByParent[msg.id] || [];
      });

      state.messages = topLevel;
    }

    if (Array.isArray(remote.tasks)) {
      state.tasks = remote.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        description: t.description || "",
        status: t.status || "todo",
        priority: t.priority || "medium",
        assigneeId: t.assignee_id || "",
        dueDate: t.due_date || "",
      }));
    }

    if (Array.isArray(remote.notes)) {
      state.docs = remote.notes.map((n) => ({
        id: n.id,
        title: n.title || "Untitled Note",
        content: n.content || "",
        updatedBy: n.updated_by || "",
        updatedAt: formatIsoTime(n.updated_at),
      }));
    }
  }

  function makeInitials(name) {
    return (name || "U")
      .trim()
      .split(/\s+/)
      .map((p) => p[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  }

  function generateUserId() {
    return `USR-${Math.floor(1000 + Math.random() * 9000)}`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatUtcNow() {
    const now = new Date();
    const hh = String(now.getUTCHours()).padStart(2, "0");
    const mm = String(now.getUTCMinutes()).padStart(2, "0");
    return `${hh}:${mm} UTC`;
  }

  function formatIsoTime(iso) {
    if (!iso) return formatUtcNow();
    try {
      const d = new Date(iso);
      const hh = String(d.getUTCHours()).padStart(2, "0");
      const mm = String(d.getUTCMinutes()).padStart(2, "0");
      return `${hh}:${mm} UTC`;
    } catch (err) {
      return formatUtcNow();
    }
  }

  function getMember(id) {
    return (
      state.members.find((m) => m.id === id) || {
        id: id || "USR-0000",
        name: id || "Unknown",
        initials: makeInitials(id || "U"),
        role: "",
      }
    );
  }

  function showToast(message) {
    const container = document.getElementById("toastContainer");
    if (!container) return;
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3000);
  }

  global.TeamOrbit = {
    getState: () => {
      state.currentUserId = getSessionUserId();
      return state;
    },
    getSessionUserId,
    setSessionUserId,
    saveState,
    markLocalWrite,
    hasRecentLocalWrite,
    reloadFromLocalStorage,
    mergeRemoteData,
    makeInitials,
    generateUserId,
    escapeHtml,
    formatBytes,
    formatUtcNow,
    getMember,
    showToast,
    uid: (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  };
})(window);
