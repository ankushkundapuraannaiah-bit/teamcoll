/**
 * Supabase Live Database & Realtime Sync Service
 * Enables real multi-user login, team member registration, channel membership by User ID,
 * and live communication across browsers/devices using Supabase REST + Realtime WebSocket.
 */
(function (global) {
  "use strict";

  const POLL_INTERVAL_MS = 3000;
  let pollTimer = null;
  let ws = null;
  let wsHeartbeatTimer = null;
  let onRemoteUpdateCb = null;
  let broadcast = null;

  function getCfg() {
    return global.SupabaseStorage ? global.SupabaseStorage.getConfig() : { url: "", anonKey: "", bucket: "team-files" };
  }

  function isReady() {
    const cfg = getCfg();
    return Boolean(cfg.url && cfg.anonKey);
  }

  function headers(extra) {
    const cfg = getCfg();
    return Object.assign(
      {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
        "Content-Type": "application/json",
      },
      extra || {}
    );
  }

  async function restGet(table, query) {
    const cfg = getCfg();
    const res = await fetch(`${cfg.url}/rest/v1/${table}${query || "?select=*"}`, {
      method: "GET",
      headers: headers(),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`${table} fetch failed (${res.status}): ${txt}`);
    }
    return await res.json();
  }

  async function restUpsert(table, row) {
    const cfg = getCfg();
    const res = await fetch(`${cfg.url}/rest/v1/${table}?on_conflict=id`, {
      method: "POST",
      headers: headers({
        Prefer: "return=representation,resolution=merge-duplicates",
      }),
      body: JSON.stringify(row),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`${table} save failed (${res.status}): ${txt}`);
    }
    return await res.json();
  }

  async function restPatch(table, id, fields) {
    const cfg = getCfg();
    const res = await fetch(`${cfg.url}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: headers({ Prefer: "return=representation" }),
      body: JSON.stringify(fields),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`${table} update failed (${res.status}): ${txt}`);
    }
    return await res.json();
  }

  async function restDelete(table, id) {
    const cfg = getCfg();
    const res = await fetch(`${cfg.url}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: headers(),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`${table} delete failed (${res.status}): ${txt}`);
    }
  }

  /* ==================== Domain Operations ==================== */

  async function fetchAllWorkspaceData() {
    const [mRes, cRes, msgRes, tRes, nRes] = await Promise.allSettled([
      restGet("team_members", "?select=*&order=created_at.asc"),
      restGet("team_channels", "?select=*&order=created_at.asc"),
      restGet("team_messages", "?select=*&order=created_at.asc&limit=300"),
      restGet("team_tasks", "?select=*&order=created_at.desc"),
      restGet("team_notes", "?select=*&order=updated_at.desc"),
    ]);
    return {
      members: mRes.status === "fulfilled" ? mRes.value : null,
      channels: cRes.status === "fulfilled" ? cRes.value : null,
      messages: msgRes.status === "fulfilled" ? msgRes.value : null,
      tasks: tRes.status === "fulfilled" ? tRes.value : null,
      notes: nRes.status === "fulfilled" ? nRes.value : null,
    };
  }

  async function upsertMember(member) {
    return await restUpsert("team_members", {
      id: member.id,
      name: member.name,
      initials: member.initials,
      role: member.role || "",
      city: member.city || "Remote",
      timezone: member.timezone || "UTC",
      status: member.status || "online",
      updated_at: new Date().toISOString(),
    });
  }

  async function fetchMemberById(userId) {
    const cleanId = String(userId || "").trim();
    if (!cleanId) return null;
    const rows = await restGet("team_members", `?id=ilike.${encodeURIComponent(cleanId)}&select=*`);
    return rows && rows[0] ? rows[0] : null;
  }

  async function upsertChannel(channel) {
    return await restUpsert("team_channels", {
      id: channel.id,
      name: channel.name,
      topic: channel.topic || "",
      created_by: channel.createdBy || "",
      member_ids: channel.memberIds || [],
    });
  }

  async function insertMessage(msg) {
    return await restUpsert("team_messages", {
      id: msg.id,
      chat_id: msg.chatId,
      author_id: msg.authorId,
      author_name: msg.authorName || "",
      author_city: msg.authorCity || "",
      text: msg.text,
      attachment_id: msg.attachmentFileId || null,
      attachment_label: msg.attachmentLabel || null,
      pinned: Boolean(msg.pinned),
      parent_id: msg.parentId || null,
      created_at: msg.createdAtIso || new Date().toISOString(),
    });
  }

  async function updateMessagePin(msgId, pinned) {
    return await restPatch("team_messages", msgId, { pinned: Boolean(pinned) });
  }

  async function upsertTask(task) {
    return await restUpsert("team_tasks", {
      id: task.id,
      title: task.title,
      description: task.description || "",
      status: task.status || "todo",
      priority: task.priority || "medium",
      assignee_id: task.assigneeId || "",
      due_date: task.dueDate || "TBD",
    });
  }

  async function deleteTask(taskId) {
    return await restDelete("team_tasks", taskId);
  }

  async function upsertNote(note) {
    return await restUpsert("team_notes", {
      id: note.id,
      title: note.title || "Untitled Note",
      content: note.content || "",
      updated_by: note.updatedBy || "",
      updated_at: new Date().toISOString(),
    });
  }

  async function deleteNote(noteId) {
    return await restDelete("team_notes", noteId);
  }

  async function verifyDatabaseTables() {
    await restGet("team_members", "?select=id&limit=1");
    await restGet("team_channels", "?select=id&limit=1");
    await restGet("team_messages", "?select=id&limit=1");
    await restGet("team_tasks", "?select=id&limit=1");
    await restGet("team_notes", "?select=id&limit=1");
    return true;
  }

  /* ==================== Live Sync (WebSocket + Polling + Same-Browser Broadcast) ==================== */

  function notifyLocalTabs(reason) {
    if (broadcast) {
      try {
        broadcast.postMessage({ type: "sync", reason: reason || "update", at: Date.now() });
      } catch (err) {
        // ignore
      }
    }
  }

  function connectRealtimeWebSocket() {
    if (!isReady()) return;
    disconnectRealtimeWebSocket();

    const cfg = getCfg();
    const wsUrl = cfg.url.replace(/^http/, "ws") + `/realtime/v1/websocket?apikey=${encodeURIComponent(cfg.anonKey)}&vsn=1.0.0`;

    try {
      ws = new WebSocket(wsUrl);
      let refCounter = 1;

      ws.onopen = () => {
        // Subscribe to postgres_changes on all public workspace tables
        const joinPayload = {
          topic: "realtime:public",
          event: "phx_join",
          payload: {
            config: {
              broadcast: { self: false },
              presence: { key: "" },
              postgres_changes: [
                { event: "*", schema: "public", table: "team_members" },
                { event: "*", schema: "public", table: "team_channels" },
                { event: "*", schema: "public", table: "team_messages" },
                { event: "*", schema: "public", table: "team_tasks" },
                { event: "*", schema: "public", table: "team_notes" },
              ],
            },
          },
          ref: String(refCounter++),
        };
        ws.send(JSON.stringify(joinPayload));

        wsHeartbeatTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                topic: "phoenix",
                event: "heartbeat",
                payload: {},
                ref: String(refCounter++),
              })
            );
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg && msg.event === "postgres_changes" && onRemoteUpdateCb) {
            onRemoteUpdateCb();
          }
        } catch (err) {
          // ignore malformed frames
        }
      };

      ws.onerror = () => {
        // Polling fallback handles sync cleanly if WebSocket is unavailable
      };
    } catch (err) {
      // Fallback to polling
    }
  }

  function disconnectRealtimeWebSocket() {
    if (wsHeartbeatTimer) {
      clearInterval(wsHeartbeatTimer);
      wsHeartbeatTimer = null;
    }
    if (ws) {
      try {
        ws.close();
      } catch (err) {
        // ignore
      }
      ws = null;
    }
  }

  function startLiveSync(callback) {
    onRemoteUpdateCb = callback;

    if (!broadcast && typeof BroadcastChannel !== "undefined") {
      broadcast = new BroadcastChannel("teamorbit_live_sync");
      broadcast.onmessage = () => {
        if (onRemoteUpdateCb) onRemoteUpdateCb();
      };
    }

    if (pollTimer) clearInterval(pollTimer);
    if (isReady()) {
      connectRealtimeWebSocket();
      pollTimer = setInterval(() => {
        if (onRemoteUpdateCb) onRemoteUpdateCb();
      }, POLL_INTERVAL_MS);
    }
  }

  function stopLiveSync() {
    disconnectRealtimeWebSocket();
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function getInviteUrl() {
    const cfg = getCfg();
    const base = window.location.origin + window.location.pathname;
    if (!cfg.url || !cfg.anonKey) return base;
    const params = new URLSearchParams({
      sb_url: cfg.url,
      sb_key: cfg.anonKey,
      sb_bucket: cfg.bucket || "team-files",
    });
    return `${base}#connect=${params.toString()}`;
  }

  function hydrateConfigFromUrlHash() {
    const hash = window.location.hash || "";
    if (!hash.startsWith("#connect=")) return false;
    try {
      const params = new URLSearchParams(hash.slice("#connect=".length));
      const url = params.get("sb_url");
      const anonKey = params.get("sb_key");
      const bucket = params.get("sb_bucket") || "team-files";
      if (url && anonKey && global.SupabaseStorage) {
        global.SupabaseStorage.saveConfig({ url, anonKey, bucket });
        history.replaceState(null, "", window.location.pathname + window.location.search);
        return true;
      }
    } catch (err) {
      return false;
    }
    return false;
  }

  function getDmChatId(userA, userB) {
    const pair = [String(userA || ""), String(userB || "")].sort();
    return `dm:${pair[0]}:${pair[1]}`;
  }

  global.SupabaseLive = {
    isReady,
    fetchAllWorkspaceData,
    upsertMember,
    fetchMemberById,
    upsertChannel,
    insertMessage,
    updateMessagePin,
    upsertTask,
    deleteTask,
    upsertNote,
    deleteNote,
    verifyDatabaseTables,
    startLiveSync,
    stopLiveSync,
    notifyLocalTabs,
    getInviteUrl,
    hydrateConfigFromUrlHash,
    getDmChatId,
  };
})(window);
