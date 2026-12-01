(() => {
  "use strict";

  const STORAGE_KEY = "personal-action-graph-v3";
  const BRIDGE_SCOPE = "personal-workspace-storage";
  let bridgePromise = null;
  let requestSequence = 0;
  let graphCache = null;

  function readLocal(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function storageBridge() {
    if (bridgePromise) return bridgePromise;
    bridgePromise = new Promise((resolve, reject) => {
      const iframe = document.createElement("iframe");
      iframe.hidden = true;
      iframe.setAttribute("aria-hidden", "true");
      iframe.src = "workspace-storage.html";
      const pending = new Map();
      const timeout = setTimeout(() => reject(new Error("Storage bridge timeout")), 1600);

      iframe.addEventListener("load", () => {
        clearTimeout(timeout);
        resolve({
          request(action, payload) {
            return new Promise((resolveRequest, rejectRequest) => {
              const id = `storage-${Date.now().toString(36)}-${++requestSequence}`;
              pending.set(id, { resolve: resolveRequest, reject: rejectRequest });
              iframe.contentWindow.postMessage({ scope: BRIDGE_SCOPE, id, action, payload }, "*");
            });
          }
        });
      }, { once: true });

      window.addEventListener("message", event => {
        if (event.source !== iframe.contentWindow || event.data?.scope !== BRIDGE_SCOPE || !event.data.id) return;
        const entry = pending.get(event.data.id);
        if (!entry) return;
        pending.delete(event.data.id);
        if (event.data.error) entry.reject(new Error(event.data.error));
        else entry.resolve(event.data.value);
      });

      document.body.appendChild(iframe);
    });
    return bridgePromise;
  }

  async function readShared(key) {
    try {
      const bridge = await storageBridge();
      const raw = await bridge.request("get", { key });
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return readLocal(key);
    }
  }

  async function writeShared(key, value) {
    const raw = JSON.stringify(value);
    try { localStorage.setItem(key, raw); } catch (_) {}
    try {
      const bridge = await storageBridge();
      await bridge.request("set", { key, value: raw });
    } catch (_) {}
  }

  function emptyGraph() {
    return ActionGraph.normalizeWorkspace({
      name: "Мій простір",
      actions: [],
      relations: [],
      viewState: {
        relationRulesVersion: 1,
        actionOnlyModel: 1,
        branches: { duration: 12, timelineLabel: "Мій простір", positions: {} }
      }
    });
  }

  function normalizeActionOnly(graphSource) {
    const graph = ActionGraph.normalizeWorkspace(graphSource);
    const branchView = graph.viewState?.branches || {};
    const repaired = ActionGraph.repairGraph({
      ...graph,
      viewState: {
        ...(graph.viewState || {}),
        relationRulesVersion: 1,
        actionOnlyModel: 1,
        branches: {
          duration: Number(branchView.duration) || 12,
          timelineLabel: branchView.timelineLabel || graph.name,
          positions: { ...(branchView.positions || {}) }
        }
      }
    });
    return repaired.graph;
  }

  async function saveGraph(graphSource) {
    if (!window.ActionGraph) throw new Error("ActionGraph must be loaded before WorkspaceStore");
    const normalized = ActionGraph.normalizeWorkspace(graphSource);
    const issues = ActionGraph.validateGraph(normalized);
    if (issues.length) {
      const error = new Error(issues[0].reason);
      error.code = "invalid_graph";
      error.issues = issues;
      throw error;
    }
    const branchView = normalized.viewState?.branches || {};
    normalized.viewState = {
      ...(normalized.viewState || {}),
      relationRulesVersion: 1,
      actionOnlyModel: 1,
      branches: {
        duration: Number(branchView.duration) || 12,
        timelineLabel: branchView.timelineLabel || normalized.name,
        positions: { ...(branchView.positions || {}) }
      }
    };
    graphCache = normalized;
    await writeShared(STORAGE_KEY, normalized);
    return normalized;
  }

  async function loadGraph() {
    if (graphCache) return graphCache;
    const stored = await readShared(STORAGE_KEY) || readLocal(STORAGE_KEY);
    graphCache = normalizeActionOnly(stored?.actions ? stored : emptyGraph());
    if (!stored) await writeShared(STORAGE_KEY, graphCache);
    return graphCache;
  }

  window.WorkspaceStore = { STORAGE_KEY, loadGraph, saveGraph };
})();
