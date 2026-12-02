/**
 * Flickctx extension service worker — polls the local Electron bridge.
 */
const BRIDGE = "http://127.0.0.1:19234";
const POLL_MS = 700;

let pollTimer = null;

async function bridge(path, opts = {}) {
  const res = await fetch(`${BRIDGE}${path}`, {
    method: opts.method || "GET",
    headers: {
      "content-type": "application/json",
      "x-flickctx-bridge": "extension",
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) throw new Error(`bridge ${path} → ${res.status}`);
  if (res.status === 204) return {};
  return res.json();
}

async function activeTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs[0] || null;
}

async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // Content script may not be injected yet (e.g. fresh navigation)
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["content.js"],
      });
      return await chrome.tabs.sendMessage(tabId, message);
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  }
}

function summarizeTab(tab) {
  return {
    tabId: tab.id,
    windowId: tab.windowId,
    url: tab.url || "",
    title: tab.title || "",
    active: Boolean(tab.active),
    favIconUrl: tab.favIconUrl || "",
  };
}

async function waitTabComplete(tabId, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.status === "complete") return tab;
    } catch {
      return null;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  try {
    return await chrome.tabs.get(tabId);
  } catch {
    return null;
  }
}

async function listTabs() {
  const tabs = await chrome.tabs.query({});
  return {
    ok: true,
    tabs: tabs
      .filter((t) => t.id != null && !String(t.url || "").startsWith("chrome"))
      .map(summarizeTab),
  };
}

function tabMatches(tab, { urlIncludes, titleIncludes, url }) {
  const tabUrl = String(tab.url || "").toLowerCase();
  const tabTitle = String(tab.title || "").toLowerCase();
  const needles = [];
  if (urlIncludes) needles.push(String(urlIncludes).toLowerCase());
  if (url) {
    try {
      needles.push(new URL(url).hostname.toLowerCase());
    } catch {
      needles.push(String(url).toLowerCase());
    }
  }
  if (needles.some((n) => n && tabUrl.includes(n))) return true;
  if (titleIncludes && tabTitle.includes(String(titleIncludes).toLowerCase())) {
    return true;
  }
  return false;
}

async function ensureTab(payload = {}) {
  const url = String(payload.url || "").trim();
  const urlIncludes = String(payload.urlIncludes || "").trim();
  const titleIncludes = String(payload.titleIncludes || "").trim();
  const openIfMissing = payload.openIfMissing !== false;

  if (!url && !urlIncludes && !titleIncludes) {
    return { ok: false, error: "ensure_tab needs url, urlIncludes, or titleIncludes" };
  }

  const tabs = await chrome.tabs.query({});
  const found = tabs.find((t) =>
    tabMatches(t, { url, urlIncludes, titleIncludes })
  );

  if (found?.id != null) {
    await chrome.tabs.update(found.id, { active: true });
    try {
      await chrome.windows.update(found.windowId, { focused: true });
    } catch {
      /* ignore */
    }
    const ready = await waitTabComplete(found.id, 8000);
    return {
      ok: true,
      created: false,
      switched: true,
      ...(summarizeTab(ready || found)),
    };
  }

  if (!openIfMissing || !url) {
    return { ok: false, error: "matching tab not found", created: false };
  }

  const created = await chrome.tabs.create({ url, active: true });
  try {
    if (created.windowId != null) {
      await chrome.windows.update(created.windowId, { focused: true });
    }
  } catch {
    /* ignore */
  }
  const ready = await waitTabComplete(created.id, 15000);
  return {
    ok: true,
    created: true,
    switched: true,
    ...(summarizeTab(ready || created)),
  };
}

async function pushContext() {
  const tab = await activeTab();
  if (!tab?.id) return;
  const snap = await sendToTab(tab.id, { type: "snapshot" });
  await bridge("/v1/context", {
    method: "POST",
    body: {
      tabId: tab.id,
      url: snap?.url || tab.url || "",
      title: snap?.title || tab.title || "",
      favIconUrl: tab.favIconUrl || "",
      userAgent: self.navigator?.userAgent || "flickctx-extension",
    },
  });
}

async function handleCommand(cmd) {
  let result = { ok: false, error: "unknown" };

  if (cmd.type === "list_tabs") {
    result = await listTabs();
  } else if (cmd.type === "ensure_tab") {
    result = await ensureTab(cmd.payload || {});
    if (result.ok) {
      try {
        await pushContext();
      } catch {
        /* ignore */
      }
    }
  } else {
    const tab = await activeTab();
    if (!tab?.id) {
      await bridge("/v1/result", {
        method: "POST",
        body: { id: cmd.id, ok: false, error: "no active tab" },
      });
      return;
    }

    if (cmd.type === "inspect") {
      result = await sendToTab(tab.id, {
        type: "inspect",
        screenRect: cmd.payload?.screenRect,
      });
    } else if (cmd.type === "highlight") {
      result = await sendToTab(tab.id, {
        type: "highlight",
        targets: cmd.payload?.targets || [],
      });
    } else if (cmd.type === "som") {
      result = await sendToTab(tab.id, {
        type: "som",
        screenRect: cmd.payload?.screenRect,
        showBadges: cmd.payload?.showBadges === true,
      });
    } else if (cmd.type === "click") {
      result = await sendToTab(tab.id, {
        type: "click",
        ref: cmd.payload?.ref,
        selector: cmd.payload?.selector,
      });
    } else if (cmd.type === "clear") {
      result = await sendToTab(tab.id, { type: "clear" });
    }
  }

  await bridge("/v1/result", {
    method: "POST",
    body: { id: cmd.id, ...(result || {}) },
  });
}

async function tick() {
  try {
    await bridge("/v1/hello", {
      method: "POST",
      body: { userAgent: self.navigator?.userAgent || "flickctx-extension" },
    });
    await pushContext();
    const poll = await bridge("/v1/poll");
    for (const cmd of poll.commands || []) {
      await handleCommand(cmd);
    }
    await chrome.action.setBadgeText({ text: "on" });
    await chrome.action.setBadgeBackgroundColor({ color: "#c2410c" });
  } catch {
    try {
      await chrome.action.setBadgeText({ text: "off" });
      await chrome.action.setBadgeBackgroundColor({ color: "#666" });
    } catch {
      /* ignore */
    }
  }
}

function startPolling() {
  if (pollTimer) return;
  tick();
  pollTimer = setInterval(tick, POLL_MS);
}

chrome.runtime.onInstalled.addListener(startPolling);
chrome.runtime.onStartup.addListener(startPolling);
startPolling();

chrome.tabs.onActivated.addListener(() => {
  pushContext().catch(() => {});
});
chrome.tabs.onUpdated.addListener((_id, change) => {
  if (change.status === "complete" || change.url) {
    pushContext().catch(() => {});
  }
});
