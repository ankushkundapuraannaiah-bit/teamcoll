/**
 * Supabase Storage Service
 * Pure fetch-based integration with Supabase Storage REST API.
 * Handles uploading, listing, retrieving, and deleting shared team files.
 */
(function (global) {
  "use strict";

  const CONFIG_STORAGE_KEY = "teamorbit_supabase_config_v1";
  const FOLDERS = ["Docs", "Design", "Engineering", "Media"];

  function getConfig() {
    const defaults = global.SUPABASE_DEFAULTS || { url: "", anonKey: "", bucket: "team-files" };
    try {
      const saved = JSON.parse(localStorage.getItem(CONFIG_STORAGE_KEY) || "{}");
      return {
        url: (saved.url || defaults.url || "").trim().replace(/\/+$/, ""),
        anonKey: (saved.anonKey || defaults.anonKey || "").trim(),
        bucket: (saved.bucket || defaults.bucket || "team-files").trim(),
      };
    } catch (err) {
      return {
        url: (defaults.url || "").trim().replace(/\/+$/, ""),
        anonKey: (defaults.anonKey || "").trim(),
        bucket: (defaults.bucket || "team-files").trim(),
      };
    }
  }

  function saveConfig(cfg) {
    const clean = {
      url: (cfg.url || "").trim().replace(/\/+$/, ""),
      anonKey: (cfg.anonKey || "").trim(),
      bucket: (cfg.bucket || "team-files").trim() || "team-files",
    };
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(clean));
    return clean;
  }

  function isConfigured() {
    const cfg = getConfig();
    return Boolean(cfg.url && cfg.anonKey && cfg.bucket);
  }

  function buildHeaders(cfg, extra) {
    return Object.assign(
      {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
      },
      extra || {}
    );
  }

  function encodeObjectPath(path) {
    return path
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
  }

  function stripTimestampPrefix(filename) {
    const match = filename.match(/^\d{10,14}_(.+)$/);
    return match ? match[1] : filename;
  }

  function formatIsoShort(isoString) {
    if (!isoString) return "Recently";
    try {
      const d = new Date(isoString);
      return d.toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch (err) {
      return "Recently";
    }
  }

  async function listFolder(cfg, prefix) {
    const endpoint = `${cfg.url}/storage/v1/object/list/${encodeURIComponent(cfg.bucket)}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: buildHeaders(cfg, { "Content-Type": "application/json" }),
      body: JSON.stringify({
        prefix: prefix ? `${prefix}/` : "",
        limit: 100,
        offset: 0,
        sortBy: { column: "created_at", order: "desc" },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Supabase list error (${res.status}): ${errText}`);
    }

    const items = await res.json();
    if (!Array.isArray(items)) return [];

    // Items with id === null are subfolders in Supabase Storage list responses
    return items
      .filter((item) => item && item.id !== null && item.name && item.name !== ".emptyFolderPlaceholder")
      .map((item) => {
        const objectPath = prefix ? `${prefix}/${item.name}` : item.name;
        return {
          id: `sb-${objectPath}`,
          storagePath: objectPath,
          name: stripTimestampPrefix(item.name),
          category: prefix || "Docs",
          size: (item.metadata && item.metadata.size) || 0,
          type: (item.metadata && item.metadata.mimetype) || "application/octet-stream",
          uploaderId: "u1",
          uploadedAt: formatIsoShort(item.created_at || item.updated_at),
          createdAtMs: item.created_at ? new Date(item.created_at).getTime() : Date.now(),
          starred: false,
          source: "supabase",
        };
      });
  }

  async function listFiles() {
    const cfg = getConfig();
    if (!isConfigured()) return [];

    const prefixesToCheck = ["", ...FOLDERS];
    const results = await Promise.all(prefixesToCheck.map((p) => listFolder(cfg, p)));
    const merged = results.flat();
    merged.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    return merged;
  }

  async function uploadFile(file, category) {
    const cfg = getConfig();
    if (!isConfigured()) {
      throw new Error("Supabase is not configured yet.");
    }

    const safeName = file.name.replace(/[^\w.\-() ]+/g, "_");
    const folder = FOLDERS.includes(category) ? category : "Docs";
    const objectPath = `${folder}/${Date.now()}_${safeName}`;
    const endpoint = `${cfg.url}/storage/v1/object/${encodeURIComponent(cfg.bucket)}/${encodeObjectPath(objectPath)}`;

    const res = await fetch(endpoint, {
      method: "POST",
      headers: buildHeaders(cfg, {
        "Content-Type": file.type || "application/octet-stream",
        "x-upsert": "true",
      }),
      body: file,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Upload failed (${res.status}): ${errText}`);
    }

    return {
      id: `sb-${objectPath}`,
      storagePath: objectPath,
      name: file.name,
      category: folder,
      size: file.size,
      type: file.type || "application/octet-stream",
      uploaderId: global.TeamOrbit.getState().currentUserId,
      uploadedAt: "Just now",
      createdAtMs: Date.now(),
      starred: false,
      source: "supabase",
    };
  }

  async function fetchFileBlob(storagePath) {
    const cfg = getConfig();
    if (!isConfigured()) {
      throw new Error("Supabase is not configured.");
    }

    // Authenticated object endpoint works for both public and private buckets with RLS
    const endpoint = `${cfg.url}/storage/v1/object/${encodeURIComponent(cfg.bucket)}/${encodeObjectPath(storagePath)}`;
    const res = await fetch(endpoint, {
      method: "GET",
      headers: buildHeaders(cfg),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Download failed (${res.status}): ${errText}`);
    }

    return await res.blob();
  }

  function getPublicUrl(storagePath) {
    const cfg = getConfig();
    if (!isConfigured() || !storagePath) return "";
    return `${cfg.url}/storage/v1/object/public/${encodeURIComponent(cfg.bucket)}/${encodeObjectPath(storagePath)}`;
  }

  async function deleteFile(storagePath) {
    const cfg = getConfig();
    if (!isConfigured()) {
      throw new Error("Supabase is not configured.");
    }

    const endpoint = `${cfg.url}/storage/v1/object/${encodeURIComponent(cfg.bucket)}`;
    const res = await fetch(endpoint, {
      method: "DELETE",
      headers: buildHeaders(cfg, { "Content-Type": "application/json" }),
      body: JSON.stringify({ prefixes: [storagePath] }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Delete failed (${res.status}): ${errText}`);
    }
  }

  async function testConnection() {
    const cfg = getConfig();
    if (!cfg.url || !cfg.anonKey || !cfg.bucket) {
      throw new Error("Please enter Project URL, Anon Key, and Bucket Name.");
    }
    await listFolder(cfg, "");
    return true;
  }

  global.SupabaseStorage = {
    getConfig,
    saveConfig,
    isConfigured,
    listFiles,
    uploadFile,
    fetchFileBlob,
    getPublicUrl,
    deleteFile,
    testConnection,
  };
})(window);
