/**
 * Single-Stream Team Messages
 */
(function (global) {
  "use strict";

  function render() {
    const state = global.TeamOrbit.getState();
    const { escapeHtml, getMember } = global.TeamOrbit;
    const listEl = document.getElementById("chatMessages");
    if (!listEl) return;

    if (!state.messages.length) {
      listEl.innerHTML = `<div class="muted">No messages yet. Send the first message below.</div>`;
      return;
    }

    listEl.innerHTML = state.messages
      .map((m) => {
        const author = getMember(m.authorId);
        const name = m.authorName || author.name;
        return `
        <div class="msg-row">
          <div class="msg-meta">
            <strong>${escapeHtml(name)}</strong> (${escapeHtml(m.authorId)}) · ${escapeHtml(m.timestamp)}
          </div>
          <div>${escapeHtml(m.text)}</div>
        </div>`;
      })
      .join("");

    listEl.scrollTop = listEl.scrollHeight;
  }

  async function sendMessage(text) {
    const clean = text.trim();
    if (!clean) return;
    const state = global.TeamOrbit.getState();
    const me = global.TeamOrbit.getMember(state.currentUserId);

    const msg = {
      id: global.TeamOrbit.uid("m"),
      chatId: "all",
      authorId: me.id,
      authorName: me.name,
      text: clean,
      timestamp: global.TeamOrbit.formatUtcNow(),
      createdAtIso: new Date().toISOString(),
    };

    global.TeamOrbit.markLocalWrite();
    state.messages.push(msg);
    global.TeamOrbit.saveState();
    render();

    if (global.SupabaseLive && global.SupabaseLive.isReady()) {
      try {
        await global.SupabaseLive.insertMessage(msg);
      } catch (err) {
        global.TeamOrbit.showToast(err.message);
      }
    }
  }

  function init() {
    const form = document.getElementById("chatComposer");
    const input = document.getElementById("chatMessageInput");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      sendMessage(input.value);
      input.value = "";
    });
    render();
  }

  global.TeamOrbitChat = { init, render };
})(window);
