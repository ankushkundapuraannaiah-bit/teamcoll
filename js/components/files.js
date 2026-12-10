/**
 * Shared Files (Upload + All Files List)
 */
(function (global) {
  "use strict";

  let cloudFiles = [];
  let isLoading = false;

  function getAllFiles() {
    if (global.SupabaseStorage && global.SupabaseStorage.isConfigured()) {
      return cloudFiles;
    }
    return global.TeamOrbit.getState().files;
  }

  function updateStatusBar() {
    const badge = document.getElementById("storageModeBadge");
    const text = document.getElementById("storageModeText");
    if (!badge || !text) return;

    const connected = global.SupabaseStorage && global.SupabaseStorage.isConfigured();
    badge.textContent = connected ? "Cloud Connected" : "Local Mode";
    badge.classList.toggle("connected", Boolean(connected));
    text.textContent = connected ? "Files synced with Cloud Storage." : "Files saved locally.";
  }

  async function refreshFromCloud(silent) {
    if (!global.SupabaseStorage || !global.SupabaseStorage.isConfigured()) {
      cloudFiles = [];
      updateStatusBar();
      render();
      return;
    }

    if (!silent) {
      isLoading = true;
      render();
    }
    try {
      const prevSig = cloudFiles.map((x) => x.id).join("|");
      const next = await global.SupabaseStorage.listFiles();
      const nextSig = next.map((x) => x.id).join("|");
      cloudFiles = next;
      if (!silent || prevSig !== nextSig) {
        isLoading = false;
        updateStatusBar();
        render();
      }
    } catch (err) {
      isLoading = false;
      if (!silent) global.TeamOrbit.showToast(err.message);
      updateStatusBar();
      render();
    }
  }

  function render() {
    const container = document.getElementById("filesContainer");
    const countEl = document.getElementById("totalFilesCount");
    const { escapeHtml, formatBytes } = global.TeamOrbit;
    const files = getAllFiles();

    if (countEl) countEl.textContent = files.length;
    updateStatusBar();
    if (!container) return;

    if (isLoading) {
      container.innerHTML = `<div class="muted">Loading files...</div>`;
      return;
    }
    if (!files.length) {
      container.innerHTML = `<div class="muted">No files uploaded yet.</div>`;
      return;
    }

    container.innerHTML = files
      .map(
        (f) => `
      <div class="file-row">
        <div>
          <strong>${escapeHtml(f.name)}</strong>
          <div class="muted">${formatBytes(f.size)} · ${escapeHtml(f.uploadedAt || "Today")}</div>
        </div>
        <div class="actions-row">
          <button class="btn btn-outline btn-sm" data-open-file="${escapeHtml(f.id)}">Open</button>
          <button class="btn btn-outline btn-sm" data-dl-file="${escapeHtml(f.id)}">Download</button>
          <button class="btn btn-danger btn-sm" data-del-file="${escapeHtml(f.id)}">Delete</button>
        </div>
      </div>`
      )
      .join("");
  }

  async function uploadFiles(fileList) {
    const progressEl = document.getElementById("uploadProgressText");
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;

    if (global.SupabaseStorage && global.SupabaseStorage.isConfigured()) {
      progressEl.hidden = false;
      try {
        for (const f of incoming) {
          await global.SupabaseStorage.uploadFile(f, "Docs");
        }
        global.TeamOrbit.showToast(`Uploaded ${incoming.length} file(s)`);
        await refreshFromCloud();
      } catch (err) {
        global.TeamOrbit.showToast(err.message);
      } finally {
        progressEl.hidden = true;
      }
      return;
    }

    const state = global.TeamOrbit.getState();
    incoming.forEach((raw) => {
      const reader = new FileReader();
      const isImage = raw.type.startsWith("image/");
      const isText = raw.type.startsWith("text/") || /\.(md|json|js|css|html|txt|csv)$/i.test(raw.name);

      const saveEntry = (previewDataUrl, previewText) => {
        state.files.unshift({
          id: global.TeamOrbit.uid("f"),
          name: raw.name,
          size: raw.size,
          type: raw.type,
          uploadedAt: global.TeamOrbit.formatUtcNow(),
          previewDataUrl,
          previewText,
          source: "local",
        });
        global.TeamOrbit.saveState();
        render();
        global.TeamOrbit.showToast(`Uploaded ${raw.name}`);
      };

      if (isImage) {
        reader.onload = () => saveEntry(String(reader.result), null);
        reader.readAsDataURL(raw);
      } else if (isText && raw.size < 250000) {
        reader.onload = () => saveEntry(null, String(reader.result).slice(0, 6000));
        reader.readAsText(raw);
      } else {
        saveEntry(null, null);
      }
    });
  }

  function triggerBrowserDownload(href, filename) {
    const a = document.createElement("a");
    a.href = href;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function downloadFile(file) {
    if (file.source === "supabase" && file.storagePath) {
      try {
        global.TeamOrbit.showToast(`Downloading ${file.name}...`);
        const blob = await global.SupabaseStorage.fetchFileBlob(file.storagePath);
        const url = URL.createObjectURL(blob);
        triggerBrowserDownload(url, file.name);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch (err) {
        const pubUrl = global.SupabaseStorage.getPublicUrl(file.storagePath);
        if (pubUrl) {
          window.open(pubUrl, "_blank", "noopener");
        } else {
          global.TeamOrbit.showToast(err.message || "Download failed");
        }
      }
      return;
    }
    const href =
      file.previewDataUrl ||
      "data:text/plain;charset=utf-8," + encodeURIComponent(file.previewText || file.name);
    triggerBrowserDownload(href, file.name);
  }

  async function previewFile(fileId) {
    const file = getAllFiles().find((f) => f.id === fileId);
    if (!file) return;
    const { escapeHtml } = global.TeamOrbit;
    global.TeamOrbitApp.openModal(file.name, `<p class="muted">Loading...</p>`);

    let html = `<p class="muted">Preview unavailable for this file type. Click Download below to open it.</p>`;
    if (file.source === "supabase" && file.storagePath) {
      try {
        const blob = await global.SupabaseStorage.fetchFileBlob(file.storagePath);
        const mime = blob.type || file.type || "";
        const objUrl = URL.createObjectURL(blob);
        if (mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg)$/i.test(file.name)) {
          html = `<img src="${objUrl}" alt="${escapeHtml(file.name)}" style="max-width:100%;border-radius:6px;" />`;
        } else if (mime === "application/pdf" || /\.pdf$/i.test(file.name)) {
          html = `<iframe src="${objUrl}" style="width:100%;height:420px;border:1px solid var(--gray-200);border-radius:6px;"></iframe>`;
        } else if (mime.startsWith("video/")) {
          html = `<video src="${objUrl}" controls style="max-width:100%;border-radius:6px;"></video>`;
        } else if (mime.startsWith("audio/")) {
          html = `<audio src="${objUrl}" controls style="width:100%;"></audio>`;
        } else if (mime.startsWith("text/") || /\.(md|json|js|css|html|txt|csv|log)$/i.test(file.name)) {
          html = `<pre>${escapeHtml((await blob.text()).slice(0, 8000))}</pre>`;
        }
      } catch (err) {
        html = `<p class="error-text">${escapeHtml(err.message)}</p>`;
      }
    } else if (file.previewDataUrl) {
      html = `<img src="${file.previewDataUrl}" alt="${escapeHtml(file.name)}" style="max-width:100%;" />`;
    } else if (file.previewText) {
      html = `<pre>${escapeHtml(file.previewText)}</pre>`;
    }

    const body = document.getElementById("modalBody");
    if (body) {
      body.innerHTML = `
        ${html}
        <div style="margin-top:12px;display:flex;justify-content:flex-end;">
          <button type="button" class="btn btn-primary btn-sm" id="modalDlFileBtn">Download</button>
        </div>`;
      document.getElementById("modalDlFileBtn").onclick = () => downloadFile(file);
    }
  }

  const SETUP_SQL = `create table if not exists public.team_members (id text primary key, name text, initials text, role text, city text, timezone text, status text default 'online', created_at timestamptz default now(), updated_at timestamptz default now());
create table if not exists public.team_channels (id text primary key, name text, topic text, created_by text, member_ids jsonb default '[]'::jsonb, created_at timestamptz default now());
create table if not exists public.team_messages (id text primary key, chat_id text, author_id text, author_name text, author_city text, text text, attachment_id text, attachment_label text, pinned boolean default false, parent_id text, created_at timestamptz default now());
create table if not exists public.team_tasks (id text primary key, title text, description text, status text default 'todo', priority text default 'medium', assignee_id text, due_date text, created_at timestamptz default now());
create table if not exists public.team_notes (id text primary key, title text, content text, updated_by text, updated_at timestamptz default now());
alter table public.team_members enable row level security;
alter table public.team_channels enable row level security;
alter table public.team_messages enable row level security;
alter table public.team_tasks enable row level security;
alter table public.team_notes enable row level security;
create policy "open_m" on public.team_members for all using (true) with check (true);
create policy "open_c" on public.team_channels for all using (true) with check (true);
create policy "open_msg" on public.team_messages for all using (true) with check (true);
create policy "open_t" on public.team_tasks for all using (true) with check (true);
create policy "open_n" on public.team_notes for all using (true) with check (true);
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.team_members, public.team_channels, public.team_messages, public.team_tasks, public.team_notes to anon, authenticated;
insert into storage.buckets (id, name, public) values ('team-files', 'team-files', true) on conflict do nothing;
create policy "open_files" on storage.objects for all using (bucket_id = 'team-files') with check (bucket_id = 'team-files');`;

  function openCloudSettingsModal() {
    const cfg = global.SupabaseStorage.getConfig();
    const { escapeHtml } = global.TeamOrbit;

    global.TeamOrbitApp.openModal(
      "Cloud Settings",
      `
      <div class="stack">
        <div class="row-between">
          <strong class="muted">1. Run SQL once in your cloud SQL Editor:</strong>
          <button type="button" class="btn btn-outline btn-sm" id="copySqlBtn">Copy SQL</button>
        </div>
        <pre style="max-height:110px;">${escapeHtml(SETUP_SQL)}</pre>
        <form id="cloudConfigForm" class="stack">
          <input id="sbUrlInput" class="input" type="url" placeholder="Project URL" value="${escapeHtml(cfg.url)}" required />
          <input id="sbKeyInput" class="input" type="text" placeholder="Anon Public Key" value="${escapeHtml(cfg.anonKey)}" required />
          <input id="sbBucketInput" class="input" type="text" placeholder="Bucket Name (team-files)" value="${escapeHtml(cfg.bucket || "team-files")}" required />
          <div id="sbTestResult" class="muted"></div>
          <div class="row-between">
            <button type="button" class="btn btn-outline btn-sm" id="clearSbBtn">Use Local Mode</button>
            <button type="submit" class="btn btn-primary btn-sm">Save &amp; Connect</button>
          </div>
        </form>
      </div>`
    );

    document.getElementById("copySqlBtn").onclick = () => {
      navigator.clipboard.writeText(SETUP_SQL).catch(() => {});
      global.TeamOrbit.showToast("SQL copied");
    };

    document.getElementById("clearSbBtn").onclick = () => {
      global.SupabaseStorage.saveConfig({ url: "", anonKey: "", bucket: "team-files" });
      if (global.SupabaseLive) global.SupabaseLive.stopLiveSync();
      global.TeamOrbitApp.closeModal();
      global.TeamOrbitApp.refreshLiveBadges();
      refreshFromCloud();
    };

    document.getElementById("cloudConfigForm").onsubmit = async (e) => {
      e.preventDefault();
      const resEl = document.getElementById("sbTestResult");
      resEl.textContent = "Connecting...";
      global.SupabaseStorage.saveConfig({
        url: document.getElementById("sbUrlInput").value,
        anonKey: document.getElementById("sbKeyInput").value,
        bucket: document.getElementById("sbBucketInput").value,
      });
      try {
        await global.SupabaseStorage.testConnection();
        if (global.SupabaseLive) await global.SupabaseLive.verifyDatabaseTables();
        global.TeamOrbitApp.closeModal();
        global.TeamOrbit.showToast("Cloud connected");
        if (global.TeamOrbitApp.onSupabaseConnected) await global.TeamOrbitApp.onSupabaseConnected();
        await refreshFromCloud();
      } catch (err) {
        resEl.textContent = err.message;
      }
    };
  }

  function init() {
    const input = document.getElementById("fileUploadInput");
    document.getElementById("chooseFileBtn").addEventListener("click", () => input.click());
    input.addEventListener("change", (e) => {
      uploadFiles(e.target.files);
      input.value = "";
    });
    document.getElementById("refreshFilesBtn").addEventListener("click", () => refreshFromCloud(false));
    const sbBtn = document.getElementById("openSupabaseSettingsBtn");
    if (sbBtn) sbBtn.addEventListener("click", openCloudSettingsModal);

    document.getElementById("filesContainer").addEventListener("click", async (e) => {
      const openBtn = e.target.closest("[data-open-file]");
      if (openBtn) return previewFile(openBtn.dataset.openFile);

      const dlBtn = e.target.closest("[data-dl-file]");
      if (dlBtn) {
        const f = getAllFiles().find((x) => x.id === dlBtn.dataset.dlFile);
        if (f) downloadFile(f);
        return;
      }

      const delBtn = e.target.closest("[data-del-file]");
      if (delBtn) {
        const f = getAllFiles().find((x) => x.id === delBtn.dataset.delFile);
        if (!f) return;
        if (f.source === "supabase" && f.storagePath) {
          const prev = cloudFiles;
          cloudFiles = cloudFiles.filter((x) => x.id !== f.id);
          render();
          try {
            await global.SupabaseStorage.deleteFile(f.storagePath);
            global.TeamOrbit.showToast("File deleted");
          } catch (err) {
            cloudFiles = prev;
            render();
            global.TeamOrbit.showToast(err.message || "Delete failed");
          }
        } else {
          const state = global.TeamOrbit.getState();
          state.files = state.files.filter((x) => x.id !== f.id);
          global.TeamOrbit.saveState();
          render();
          global.TeamOrbit.showToast("File deleted");
        }
      }
    });

    if (global.SupabaseStorage && global.SupabaseStorage.isConfigured()) {
      refreshFromCloud();
    } else {
      render();
    }
  }

  global.TeamOrbitFiles = { init, render, refreshFromCloud, openCloudSettingsModal };
})(window);
