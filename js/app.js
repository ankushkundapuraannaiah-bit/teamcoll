/**
 * Main App Controller
 */
(function (global) {
  "use strict";

  const TITLES = { chat: "Messages", files: "Files", board: "Tasks", docs: "Notes", team: "Members" };
  const $ = (id) => document.getElementById(id);
  let initialized = false;

  const isLive = () => Boolean(global.SupabaseLive && global.SupabaseLive.isReady());

  function refreshLiveBadges() {
    const b = $("loginLiveBadge");
    if (!b) return;
    b.textContent = isLive() ? "Cloud Connected" : "Local Mode";
    b.classList.toggle("connected", isLive());
  }

  async function syncFromSupabase() {
    if (!isLive() || global.TeamOrbit.hasRecentLocalWrite(1800)) return;
    try {
      const remote = await global.SupabaseLive.fetchAllWorkspaceData();
      if (global.TeamOrbitWorkspace && global.TeamOrbitWorkspace.isEditingNote()) {
        remote.notes = null;
      }
      global.TeamOrbit.mergeRemoteData(remote);
      renderAllViews();
      if (global.TeamOrbit.getState().activeView === "files" && global.TeamOrbitFiles) {
        global.TeamOrbitFiles.refreshFromCloud(true);
      }
    } catch (err) {}
  }

  function renderMembers() {
    const state = global.TeamOrbit.getState();
    const { escapeHtml } = global.TeamOrbit;
    $("totalMembersCount").textContent = state.members.length;
    $("teamDirectoryGrid").innerHTML = state.members.length
      ? state.members
          .map(
            (m) => `
          <div class="card row-between" style="margin:0;">
            <div>
              <strong>${escapeHtml(m.name)}</strong>${m.id === state.currentUserId ? " (You)" : ""}
              <div class="muted">${escapeHtml(m.role || "Member")} · ID: ${escapeHtml(m.id)}</div>
            </div>
          </div>`
          )
          .join("")
      : `<div class="card muted">No members yet.</div>`;
  }

  function renderAllViews() {
    const state = global.TeamOrbit.getState();
    const me = global.TeamOrbit.getMember(state.currentUserId);
    $("currentUserName").textContent = me.name;
    $("currentUserIdBadge").textContent = `ID: ${me.id}`;
    renderMembers();
    if (global.TeamOrbitChat) global.TeamOrbitChat.render();
    if (global.TeamOrbitWorkspace) global.TeamOrbitWorkspace.render();
  }

  function switchView(viewKey) {
    const state = global.TeamOrbit.getState();
    state.activeView = TITLES[viewKey] ? viewKey : "chat";
    global.TeamOrbit.saveState();
    document.querySelectorAll(".menu-item[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === state.activeView));
    document.querySelectorAll(".view").forEach((s) => s.classList.toggle("active", s.id === `view-${state.activeView}`));
    $("pageTitle").textContent = TITLES[state.activeView];
    if (state.activeView === "team") renderMembers();
    if (state.activeView === "chat" && global.TeamOrbitChat) global.TeamOrbitChat.render();
    if (state.activeView === "files" && global.TeamOrbitFiles) global.TeamOrbitFiles.refreshFromCloud();
    if ((state.activeView === "board" || state.activeView === "docs") && global.TeamOrbitWorkspace) global.TeamOrbitWorkspace.render();
  }

  function openModal(title, html) {
    $("modalTitle").textContent = title;
    $("modalBody").innerHTML = html;
    $("modalBackdrop").hidden = false;
  }

  function closeModal() {
    $("modalBackdrop").hidden = true;
    $("modalBody").innerHTML = "";
  }

  async function upsertMemberRecord(name, role, id) {
    global.TeamOrbit.markLocalWrite();
    const member = { id, name, initials: global.TeamOrbit.makeInitials(name), role };
    const state = global.TeamOrbit.getState();
    const idx = state.members.findIndex((m) => m.id === id);
    if (idx >= 0) state.members[idx] = member;
    else state.members.push(member);
    global.TeamOrbit.saveState();
    if (isLive()) {
      try {
        await global.SupabaseLive.upsertMember(member);
      } catch (err) {
        global.TeamOrbit.showToast(err.message);
      }
    }
    return member;
  }

  function showLoginScreen() {
    $("loginScreen").hidden = false;
    $("appLayout").hidden = true;
    $("joinCustomIdInput").value = global.TeamOrbit.generateUserId();
    $("signInErrorText").hidden = true;
    refreshLiveBadges();
  }

  function enterWorkspace(userId) {
    global.TeamOrbit.setSessionUserId(userId);
    $("loginScreen").hidden = true;
    $("appLayout").hidden = false;
    if (!initialized) {
      initApp();
      initialized = true;
    } else {
      renderAllViews();
    }
    if (isLive()) {
      syncFromSupabase();
      global.SupabaseLive.startLiveSync(syncFromSupabase);
    }
  }

  function bindLogin() {
    const setTab = (isNew) => {
      $("tabJoinNew").classList.toggle("active", isNew);
      $("tabSignInExisting").classList.toggle("active", !isNew);
      $("joinWorkspaceForm").hidden = !isNew;
      $("signInIdForm").hidden = isNew;
    };
    $("tabJoinNew").onclick = () => setTab(true);
    $("tabSignInExisting").onclick = () => setTab(false);
    $("loginCloudBtn").onclick = () => global.TeamOrbitFiles && global.TeamOrbitFiles.openCloudSettingsModal();

    $("joinWorkspaceForm").onsubmit = async (e) => {
      e.preventDefault();
      const name = $("joinNameInput").value.trim();
      const id = $("joinCustomIdInput").value.trim().toUpperCase();
      if (!name || !id) return;
      await upsertMemberRecord(name, $("joinRoleInput").value.trim(), id);
      $("joinWorkspaceForm").reset();
      enterWorkspace(id);
    };

    $("signInIdForm").onsubmit = async (e) => {
      e.preventDefault();
      const errEl = $("signInErrorText");
      errEl.hidden = true;
      const entered = $("signInUserIdInput").value.trim();
      const state = global.TeamOrbit.getState();
      let found = state.members.find((m) => m.id.toLowerCase() === entered.toLowerCase());
      if (!found && isLive()) {
        try {
          found = await global.SupabaseLive.fetchMemberById(entered);
          if (found) {
            state.members.push(found);
            global.TeamOrbit.saveState();
          }
        } catch (err) {}
      }
      if (!found) {
        errEl.hidden = false;
        errEl.textContent = isLive()
          ? `User ID "${entered}" not found in Cloud.`
          : `User ID "${entered}" not found on this device. Connect Cloud Settings to access users from other devices.`;
        return;
      }
      $("signInUserIdInput").value = "";
      enterWorkspace(found.id);
    };
  }

  function initApp() {
    document.querySelectorAll(".menu-item[data-view]").forEach((b) => (b.onclick = () => switchView(b.dataset.view)));
    $("copyMyIdBtn").onclick = () => {
      const id = global.TeamOrbit.getSessionUserId();
      navigator.clipboard.writeText(id).catch(() => {});
      global.TeamOrbit.showToast(`Copied ${id}`);
    };
    $("copyInviteLinkBtn").onclick = () => {
      const url = global.SupabaseLive ? global.SupabaseLive.getInviteUrl() : window.location.href;
      navigator.clipboard.writeText(url).catch(() => {});
      global.TeamOrbit.showToast(
        isLive()
          ? "Share URL copied (auto-connects other devices)"
          : "URL copied — connect Cloud Settings first for cross-device sync"
      );
    };
    $("cloudSettingsBtn").onclick = () => global.TeamOrbitFiles && global.TeamOrbitFiles.openCloudSettingsModal();
    $("signOutBtn").onclick = () => {
      global.TeamOrbit.setSessionUserId("");
      if (global.SupabaseLive) global.SupabaseLive.stopLiveSync();
      showLoginScreen();
    };
    $("inviteMemberBtn").onclick = () => {
      openModal(
        "Add Member",
        `<form id="addMemberForm" class="stack">
          <input id="mId" class="input" value="${global.TeamOrbit.generateUserId()}" placeholder="User ID (e.g. USR-1234)" required />
          <input id="mName" class="input" placeholder="Name (leave blank to add existing ID)" />
          <input id="mRole" class="input" placeholder="Role (optional)" />
          <div id="addMemberErr" class="error-text" hidden></div>
          <button type="submit" class="btn btn-primary">Add</button>
        </form>`
      );
      $("addMemberForm").onsubmit = async (e) => {
        e.preventDefault();
        const errEl = $("addMemberErr");
        errEl.hidden = true;
        const id = $("mId").value.trim().toUpperCase();
        const name = $("mName").value.trim();
        if (!id) return;

        if (!name) {
          const state = global.TeamOrbit.getState();
          let existing = state.members.find((m) => m.id.toUpperCase() === id);
          if (!existing && isLive()) {
            try {
              existing = await global.SupabaseLive.fetchMemberById(id);
              if (existing) {
                state.members.push({
                  id: existing.id,
                  name: existing.name,
                  initials: existing.initials || global.TeamOrbit.makeInitials(existing.name),
                  role: existing.role || "",
                });
                global.TeamOrbit.saveState();
              }
            } catch (err) {}
          }
          if (!existing) {
            errEl.hidden = false;
            errEl.textContent = isLive()
              ? `User ID "${id}" not found in Cloud. Enter a Name to create a new member.`
              : `User ID "${id}" not found on this device. Connect Cloud Settings on both devices to add users across devices.`;
            return;
          }
          closeModal();
          renderMembers();
          global.TeamOrbit.showToast(`Added ${existing.name} (${existing.id})`);
          return;
        }

        await upsertMemberRecord(name, $("mRole").value.trim(), id);
        closeModal();
        renderMembers();
        global.TeamOrbit.showToast(`Added ${name} (${id})`);
      };
    };

    renderAllViews();
    if (global.TeamOrbitChat) global.TeamOrbitChat.init();
    if (global.TeamOrbitFiles) global.TeamOrbitFiles.init();
    if (global.TeamOrbitWorkspace) global.TeamOrbitWorkspace.init();
    switchView(global.TeamOrbit.getState().activeView);
  }

  function boot() {
    const syncLocal = () => {
      if (!isLive()) {
        global.TeamOrbit.reloadFromLocalStorage();
        renderAllViews();
      }
    };
    if (global.SupabaseLive) {
      global.SupabaseLive.hydrateConfigFromUrlHash();
      global.SupabaseLive.startLiveSync(() => (isLive() ? syncFromSupabase() : syncLocal()));
    }
    $("closeModalBtn").onclick = closeModal;
    $("modalBackdrop").onclick = (e) => e.target.id === "modalBackdrop" && closeModal();
    window.addEventListener("storage", syncLocal);
    bindLogin();
    refreshLiveBadges();
    const existingId = global.TeamOrbit.getSessionUserId();
    if (existingId) enterWorkspace(existingId);
    else showLoginScreen();
  }

  global.TeamOrbitApp = {
    switchView,
    openModal,
    closeModal,
    refreshLiveBadges,
    onSupabaseConnected: async () => {
      refreshLiveBadges();
      const state = global.TeamOrbit.getState();
      for (const m of state.members) await global.SupabaseLive.upsertMember(m).catch(() => {});
      for (const msg of state.messages) await global.SupabaseLive.insertMessage(msg).catch(() => {});
      for (const t of state.tasks) await global.SupabaseLive.upsertTask(t).catch(() => {});
      for (const d of state.docs) await global.SupabaseLive.upsertNote(d).catch(() => {});
      await syncFromSupabase();
      global.SupabaseLive.startLiveSync(syncFromSupabase);
      if (global.TeamOrbitFiles) await global.TeamOrbitFiles.refreshFromCloud();
    },
  };

  document.addEventListener("DOMContentLoaded", boot);
})(window);
