/**
 * Tasks Checklist & Notes
 */
(function (global) {
  "use strict";

  let noteTimer = null;

  function renderBoard() {
    const state = global.TeamOrbit.getState();
    const { escapeHtml } = global.TeamOrbit;
    const listEl = document.getElementById("taskChecklist");
    const countEl = document.getElementById("totalTasksCount");
    if (countEl) countEl.textContent = state.tasks.filter((t) => t.status !== "done").length;
    if (!listEl) return;

    if (!state.tasks.length) {
      listEl.innerHTML = `<div class="muted">No tasks yet. Add one above.</div>`;
      return;
    }

    listEl.innerHTML = state.tasks
      .map((t) => {
        const done = t.status === "done";
        return `
        <div class="check-item">
          <label class="check-label ${done ? "done" : ""}">
            <input type="checkbox" data-toggle-task="${escapeHtml(t.id)}" ${done ? "checked" : ""} />
            <span>${escapeHtml(t.title)}</span>
          </label>
          <button class="btn-link" data-del-task="${escapeHtml(t.id)}">Delete</button>
        </div>`;
      })
      .join("");
  }

  function getActiveDoc() {
    const state = global.TeamOrbit.getState();
    const doc = state.docs.find((d) => d.id === state.activeDocId) || state.docs[0] || null;
    if (doc && state.activeDocId !== doc.id) {
      state.activeDocId = doc.id;
    }
    return doc;
  }

  function renderDocs() {
    const state = global.TeamOrbit.getState();
    const { escapeHtml } = global.TeamOrbit;
    const listEl = document.getElementById("docsList");
    const titleEl = document.getElementById("docTitleInput");
    const contentEl = document.getElementById("docContentInput");
    const metaEl = document.getElementById("docMetaInfo");
    if (!listEl) return;

    const active = getActiveDoc();

    listEl.innerHTML = state.docs.length
      ? state.docs
          .map(
            (d) =>
              `<button class="note-btn ${d.id === state.activeDocId ? "active" : ""}" data-doc-id="${escapeHtml(d.id)}">${escapeHtml(d.title || "Untitled")}</button>`
          )
          .join("")
      : `<div class="muted">No notes yet.</div>`;

    if (!active) {
      if (document.activeElement !== titleEl) titleEl.value = "";
      if (document.activeElement !== contentEl) contentEl.value = "";
      metaEl.textContent = "";
      return;
    }

    if (document.activeElement !== titleEl) titleEl.value = active.title;
    if (document.activeElement !== contentEl) contentEl.value = active.content;
    metaEl.textContent = `Saved (${active.updatedAt || "Now"})`;
  }

  function ensureActiveDoc() {
    const state = global.TeamOrbit.getState();
    let doc = getActiveDoc();
    if (!doc) {
      doc = {
        id: global.TeamOrbit.uid("doc"),
        title: "New Note",
        content: "",
        updatedBy: state.currentUserId,
        updatedAt: global.TeamOrbit.formatUtcNow(),
      };
      state.docs.unshift(doc);
      state.activeDocId = doc.id;
    }
    return doc;
  }

  function updateDoc(fields) {
    const state = global.TeamOrbit.getState();
    const doc = ensureActiveDoc();
    global.TeamOrbit.markLocalWrite();
    Object.assign(doc, fields, {
      updatedBy: state.currentUserId,
      updatedAt: global.TeamOrbit.formatUtcNow(),
    });
    global.TeamOrbit.saveState();
    if (global.SupabaseLive && global.SupabaseLive.isReady()) {
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => {
        noteTimer = null;
        global.SupabaseLive.upsertNote(doc).catch((err) => global.TeamOrbit.showToast(err.message));
      }, 300);
    }
  }

  function init() {
    /* Tasks Checklist */
    document.getElementById("addTaskForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = document.getElementById("newTaskInput");
      const title = input.value.trim();
      if (!title) return;
      const state = global.TeamOrbit.getState();
      const task = {
        id: global.TeamOrbit.uid("t"),
        title,
        description: "",
        status: "todo",
        priority: "medium",
        assigneeId: state.currentUserId,
        dueDate: "",
      };
      global.TeamOrbit.markLocalWrite();
      state.tasks.unshift(task);
      input.value = "";
      global.TeamOrbit.saveState();
      renderBoard();
      if (global.SupabaseLive && global.SupabaseLive.isReady()) {
        global.SupabaseLive.upsertTask(task).catch((err) => global.TeamOrbit.showToast(err.message));
      }
    });

    document.getElementById("taskChecklist").addEventListener("change", async (e) => {
      const chk = e.target.closest("[data-toggle-task]");
      if (!chk) return;
      const state = global.TeamOrbit.getState();
      const task = state.tasks.find((t) => t.id === chk.dataset.toggleTask);
      if (!task) return;
      global.TeamOrbit.markLocalWrite();
      task.status = chk.checked ? "done" : "todo";
      global.TeamOrbit.saveState();
      renderBoard();
      if (global.SupabaseLive && global.SupabaseLive.isReady()) {
        global.SupabaseLive.upsertTask(task).catch((err) => global.TeamOrbit.showToast(err.message));
      }
    });

    document.getElementById("taskChecklist").addEventListener("click", async (e) => {
      const del = e.target.closest("[data-del-task]");
      if (!del) return;
      const id = del.dataset.delTask;
      const state = global.TeamOrbit.getState();
      global.TeamOrbit.markLocalWrite();
      state.tasks = state.tasks.filter((t) => t.id !== id);
      global.TeamOrbit.saveState();
      renderBoard();
      if (global.SupabaseLive && global.SupabaseLive.isReady()) {
        global.SupabaseLive.deleteTask(id).catch((err) => global.TeamOrbit.showToast(err.message));
      }
    });

    /* Notes */
    document.getElementById("docsList").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-doc-id]");
      if (!btn) return;
      const state = global.TeamOrbit.getState();
      state.activeDocId = btn.dataset.docId;
      global.TeamOrbit.saveState();
      renderDocs();
    });

    document.getElementById("newDocBtn").addEventListener("click", async () => {
      const state = global.TeamOrbit.getState();
      const doc = {
        id: global.TeamOrbit.uid("doc"),
        title: "New Note",
        content: "",
        updatedBy: state.currentUserId,
        updatedAt: global.TeamOrbit.formatUtcNow(),
      };
      global.TeamOrbit.markLocalWrite();
      state.docs.unshift(doc);
      state.activeDocId = doc.id;
      global.TeamOrbit.saveState();
      renderDocs();
      if (global.SupabaseLive && global.SupabaseLive.isReady()) {
        global.SupabaseLive.upsertNote(doc).catch((err) => global.TeamOrbit.showToast(err.message));
      }
    });

    document.getElementById("docTitleInput").addEventListener("input", (e) => {
      updateDoc({ title: e.target.value });
      renderDocs();
    });

    document.getElementById("docContentInput").addEventListener("input", (e) => {
      updateDoc({ content: e.target.value });
      renderDocs();
      document.getElementById("docMetaInfo").textContent = "Saved";
    });

    document.getElementById("deleteDocBtn").addEventListener("click", async () => {
      const state = global.TeamOrbit.getState();
      const doc = getActiveDoc();
      if (!doc) return;
      const id = doc.id;
      global.TeamOrbit.markLocalWrite();
      state.docs = state.docs.filter((d) => d.id !== id);
      state.activeDocId = state.docs[0] ? state.docs[0].id : "";
      global.TeamOrbit.saveState();
      renderDocs();
      if (global.SupabaseLive && global.SupabaseLive.isReady()) {
        global.SupabaseLive.deleteNote(id).catch((err) => global.TeamOrbit.showToast(err.message));
      }
    });

    renderBoard();
    renderDocs();
  }

  global.TeamOrbitWorkspace = {
    init,
    isEditingNote: () => Boolean(noteTimer),
    render: () => {
      renderBoard();
      renderDocs();
    },
  };
})(window);
