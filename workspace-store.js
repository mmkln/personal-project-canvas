(() => {
  "use strict";

  const STORAGE_KEY = "personal-action-graph-v3";
  const LEGACY_WORKSPACE_KEY = "personal-workspace-v1";
  const LEGACY_RADIAL_KEY = "personal-radial-map-v1";
  const LEGACY_BRANCH_KEY = "personal-branches-v2";
  const LEGACY_BRANCH_KEY_V1 = "personal-project-branches-v1";
  const DEFAULT_COLOR = "#6e5ce6";
  const BRIDGE_SCOPE = "personal-workspace-storage";
  const DEFAULT_WORKSPACE = {
    version: 2,
    duration: 12,
    timelineLabel: "Мій простір",
    root: {
      id: "root",
      name: "Мій простір",
      color: "#46566f",
      weight: 100,
      children: [
        {
          id: "digital",
          name: "Цифрові продукти",
          color: "#7357e8",
          weight: 34,
          progress: 33,
          next: "Обрати наступний реліз",
          children: [
            { id: "workspace", name: "Персональний простір", color: "#7357e8", weight: 58, progress: 46, children: [] },
            { id: "ai-tool", name: "AI-інструмент", color: "#8e6bef", weight: 42, progress: 22, children: [] }
          ]
        },
        {
          id: "opportunities",
          name: "Нові можливості",
          color: "#13ad9f",
          weight: 24,
          progress: 28,
          children: [
            { id: "partnership", name: "Партнерство", color: "#13ad9f", weight: 54, progress: 34, children: [] },
            { id: "market", name: "Новий ринок", color: "#39bcae", weight: 46, progress: 18, children: [] }
          ]
        },
        {
          id: "growth",
          name: "Професійний розвиток",
          color: "#3e8fe6",
          weight: 25,
          progress: 41,
          children: [
            { id: "systems", name: "Системне мислення", color: "#3e8fe6", weight: 57, progress: 52, children: [] },
            { id: "design", name: "Product design", color: "#65a7ef", weight: 43, progress: 27, children: [] }
          ]
        },
        {
          id: "creative",
          name: "Творчість",
          color: "#ee6683",
          weight: 17,
          progress: 37,
          children: [
            { id: "concepts", name: "Візуальні концепції", color: "#ee6683", weight: 100, progress: 37, children: [] }
          ]
        },
        { id: "health", name: "Здоров’я", color: "#ff6b5f", weight: 8, progress: 42, next: "Обрати наступну практику", children: [] },
        { id: "relationships", name: "Стосунки", color: "#ff8a65", weight: 8, progress: 36, next: "Визначити важливу розмову", children: [] },
        { id: "finance", name: "Фінанси", color: "#e5a331", weight: 8, progress: 31, next: "Оновити фінансову картину", children: [] },
        { id: "learning", name: "Навчання", color: "#c2a52f", weight: 8, progress: 47, next: "Обрати тему для занурення", children: [] },
        { id: "home", name: "Дім", color: "#58b874", weight: 8, progress: 55, next: "Покращити одну зону", children: [] },
        { id: "travel", name: "Подорожі", color: "#32a6c4", weight: 8, progress: 18, next: "Обрати наступне місце", children: [] },
        { id: "community", name: "Спільнота", color: "#667bd9", weight: 8, progress: 29, next: "Зробити один внесок", children: [] },
        { id: "experiments", name: "Експерименти", color: "#bd6ed8", weight: 8, progress: 24, next: "Запустити малий тест", children: [] }
      ]
    }
  };
  const RING_EXPANSION_IDS = new Set([
    "health", "relationships", "finance", "learning",
    "home", "travel", "community", "experiments"
  ]);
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
      const timeout = setTimeout(() => reject(new Error("Workspace storage did not respond")), 4000);

      function request(action, payload = {}) {
        return new Promise((requestResolve, requestReject) => {
          const id = `workspace-${Date.now().toString(36)}-${++requestSequence}`;
          const requestTimeout = setTimeout(() => {
            pending.delete(id);
            requestReject(new Error("Workspace storage request timed out"));
          }, 4000);
          pending.set(id, { resolve: requestResolve, reject: requestReject, timeout: requestTimeout });
          iframe.contentWindow.postMessage({ scope: BRIDGE_SCOPE, id, action, payload }, "*");
        });
      }

      window.addEventListener("message", event => {
        if (event.source !== iframe.contentWindow || event.data?.scope !== BRIDGE_SCOPE) return;
        if (event.data.type === "ready") {
          clearTimeout(timeout);
          resolve({ request });
          return;
        }
        const entry = pending.get(event.data.id);
        if (!entry) return;
        clearTimeout(entry.timeout);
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

  function numberOr(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function cloneTasks(tasks) {
    return Array.isArray(tasks)
      ? tasks.map((task, index) => ({
          id: task?.id || `action-${Date.now().toString(36)}-${index}`,
          label: String(task?.label || "Новий екшен"),
          at: clamp(numberOr(task?.at, .5), 0, 1)
        }))
      : [];
  }

  function normalizeTimeline(source) {
    if (!source || typeof source !== "object") return null;
    return {
      start: Math.max(0, numberOr(source.start, 0)),
      end: source.end == null || source.end === "" ? null : Math.max(0, numberOr(source.end, 0)),
      lane: numberOr(source.lane, 0),
      mergeTargetId: source.mergeTargetId || null,
      tasks: cloneTasks(source.tasks)
    };
  }

  function normalizeNode(source, index = 0) {
    const safe = source && typeof source === "object" ? source : {};
    return {
      id: safe.id || `node-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name: String(safe.name || "Новий екшен"),
      color: /^#[0-9a-f]{6}$/i.test(safe.color || "") ? safe.color : DEFAULT_COLOR,
      weight: clamp(numberOr(safe.weight, 1), 0.001, 100),
      progress: clamp(numberOr(safe.progress, 0), 0, 100),
      next: String(safe.next || ""),
      result: String(safe.result || ""),
      due: String(safe.due || ""),
      notes: String(safe.notes || ""),
      collapsed: Boolean(safe.collapsed),
      timeline: normalizeTimeline(safe.timeline),
      children: Array.isArray(safe.children)
        ? safe.children.map((child, childIndex) => normalizeNode(child, childIndex))
        : []
    };
  }

  function normalizeWeights(parent) {
    const children = parent.children || [];
    if (!children.length) return;
    const total = children.reduce((sum, child) => sum + Math.max(.001, numberOr(child.weight, 1)), 0) || 1;
    children.forEach(child => {
      child.weight = Math.round((Math.max(.001, numberOr(child.weight, 1)) / total * 100) * 1000) / 1000;
      normalizeWeights(child);
    });
    const drift = 100 - children.reduce((sum, child) => sum + child.weight, 0);
    children[children.length - 1].weight = Math.round((children[children.length - 1].weight + drift) * 1000) / 1000;
  }

  function walk(root, callback, parent = null, depth = 0) {
    callback(root, parent, depth);
    root.children.forEach(child => walk(child, callback, root, depth + 1));
  }

  function ensureUniqueNodeIds(root) {
    const used = new Set();
    walk(root, node => {
      const base = String(node.id || "node");
      let next = base;
      let suffix = 2;
      while (used.has(next)) next = `${base}-${suffix++}`;
      node.id = next;
      used.add(next);
    });
  }

  function treeFromBranches(branches, rootName = "Мій простір") {
    const root = normalizeNode({ id: "root", name: rootName, color: "#46566f", weight: 100, children: [] });
    const source = Array.isArray(branches) ? branches : [];
    const map = new Map();

    source.forEach((branch, index) => {
      const node = normalizeNode({
        id: branch?.id,
        name: branch?.name || `Гілка ${index + 1}`,
        color: branch?.color,
        weight: 1,
        result: branch?.result,
        next: "",
        timeline: {
          start: branch?.start,
          end: branch?.end,
          lane: branch?.lane,
          mergeTargetId: branch?.mergeTargetId,
          tasks: branch?.tasks
        },
        children: []
      }, index);
      map.set(node.id, node);
    });

    source.forEach(branch => {
      const node = map.get(branch?.id);
      if (!node) return;
      const parent = branch?.parentId && branch.parentId !== branch.id ? map.get(branch.parentId) : null;
      (parent || root).children.push(node);
    });

    normalizeWeights(root);
    return root;
  }

  function attachLegacyTimelines(root, legacyBranchState) {
    const branches = Array.isArray(legacyBranchState?.branches)
      ? legacyBranchState.branches
      : Array.isArray(legacyBranchState?.projects)
        ? legacyBranchState.projects
        : [];

    const byId = new Map(branches.map(branch => [branch.id, branch]));
    const byName = new Map(branches.map(branch => [String(branch.name || "").trim().toLocaleLowerCase("uk"), branch]));

    walk(root, (node, parent) => {
      if (!parent || node.timeline) return;
      const match = byId.get(node.id) || byName.get(node.name.trim().toLocaleLowerCase("uk"));
      if (!match) return;
      node.result = node.result || String(match.result || "");
      node.timeline = normalizeTimeline({
        start: match.start,
        end: match.end,
        lane: match.lane,
        mergeTargetId: match.mergeTargetId,
        tasks: match.tasks
      });
    });
  }

  function normalizeWorkspace(source) {
    const safe = source && typeof source === "object" ? source : {};
    const root = normalizeNode(safe.root || { id: "root", name: "Мій простір", color: "#46566f", weight: 100, children: [] });
    ensureUniqueNodeIds(root);
    root.weight = 100;
    normalizeWeights(root);

    const ids = new Set();
    walk(root, node => ids.add(node.id));
    walk(root, node => {
      if (node.timeline?.mergeTargetId && !ids.has(node.timeline.mergeTargetId)) node.timeline.mergeTargetId = null;
    });

    return {
      version: Math.max(2, numberOr(safe.version, 2)),
      duration: Math.max(1, numberOr(safe.duration, 12)),
      timelineLabel: String(safe.timelineLabel || "Мій час — main"),
      root
    };
  }

  function relationKey(type, from, to) {
    return `${type}:${from}:${to}`;
  }

  function legacyWorkspaceToGraph(workspaceSource, baseGraphSource = null) {
    if (!window.ActionGraph) throw new Error("ActionGraph must be loaded before WorkspaceStore");
    const workspace = normalizeWorkspace(workspaceSource);
    const baseGraph = baseGraphSource ? ActionGraph.normalizeWorkspace(baseGraphSource) : ActionGraph.normalizeWorkspace({ name: workspace.root.name });
    const baseActions = new Map(baseGraph.actions.map(action => [action.id, action]));
    const baseRelations = new Map(baseGraph.relations.map(relation => [relationKey(relation.type, relation.from, relation.to), relation]));
    const actions = [];
    const relations = baseGraph.relations.filter(relation => relation.type === "blocking" || (relation.type === "sequence" && relation.meta?.source !== "legacy-task"));
    const actionIds = new Set();
    const positions = {};
    const steps = {};

    function pushAction(input) {
      if (actionIds.has(input.id)) return baseActions.get(input.id) || input;
      const previous = baseActions.get(input.id) || {};
      const action = ActionGraph.normalizeAction({ ...previous, ...input, id: input.id, meta: { ...(previous.meta || {}), ...(input.meta || {}) } });
      actionIds.add(action.id);
      actions.push(action);
      return action;
    }

    function pushRelation(input) {
      const previous = baseRelations.get(relationKey(input.type, input.from, input.to));
      const relation = ActionGraph.normalizeRelation({ ...previous, ...input, id: previous?.id || input.id });
      return ActionGraph.addRelation({ actions, relations }, relation);
    }

    function visit(node, parentId = null, order = 0) {
      pushAction({
        id: node.id,
        name: node.name,
        color: node.color,
        status: node.timeline?.end == null ? "active" : "completed",
        progress: node.progress,
        next: node.next,
        result: node.result,
        due: node.due,
        notes: node.notes,
        collapsed: node.collapsed
      });

      if (parentId) {
        pushRelation({
          type: "decomposition",
          from: parentId,
          to: node.id,
          weight: node.weight,
          order,
          meta: { presentation: "branch" }
        });
      }

      const timeline = normalizeTimeline(node.timeline) || {};
      positions[node.id] = {
        start: Math.max(0, numberOr(timeline.start, 0)),
        end: timeline.end == null ? null : Math.max(0, numberOr(timeline.end, 0)),
        lane: numberOr(timeline.lane, 0),
        mergeTargetId: timeline.mergeTargetId || null
      };

      const tasks = cloneTasks(timeline.tasks);
      if (tasks.length) {
        steps[node.id] = tasks.map(task => ({ actionId: task.id, at: task.at }));
        tasks.forEach((task, taskIndex) => {
          const previousStep = baseActions.get(task.id);
          pushAction({
            id: task.id,
            name: task.label,
            color: node.color,
            status: previousStep?.status || "planned",
            progress: previousStep?.progress || 0,
            meta: { ...(previousStep?.meta || {}), legacyStep: true }
          });
          pushRelation({
            type: "decomposition",
            from: node.id,
            to: task.id,
            weight: 1,
            order: taskIndex,
            meta: { presentation: "step", source: "legacy-task" }
          });
          if (taskIndex > 0) {
            pushRelation({
              type: "sequence",
              from: tasks[taskIndex - 1].id,
              to: task.id,
              order: taskIndex - 1,
              meta: { source: "legacy-task", parentActionId: node.id }
            });
          }
        });
      }

      node.children.forEach((child, childIndex) => visit(child, node.id, childIndex));
    }

    workspace.root.children.forEach((child, index) => visit(child, null, index));
    const retainedRelations = relations.filter(relation => actionIds.has(relation.from) && actionIds.has(relation.to));
    return ActionGraph.normalizeWorkspace({
      version: 3,
      name: workspace.root.name,
      actions,
      relations: retainedRelations,
      viewState: {
        ...(baseGraph.viewState || {}),
        branches: {
          ...(baseGraph.viewState?.branches || {}),
          duration: workspace.duration,
          timelineLabel: workspace.timelineLabel,
          positions,
          steps
        }
      }
    });
  }

  function graphToLegacyWorkspace(graphSource) {
    if (!window.ActionGraph) throw new Error("ActionGraph must be loaded before WorkspaceStore");
    const graph = ActionGraph.normalizeWorkspace(graphSource);
    const branchesView = graph.viewState?.branches || {};
    const stepIds = new Set(Object.values(branchesView.steps || {}).flat().map(step => step.actionId));
    graph.relations.forEach(relation => {
      if (relation.type === "decomposition" && relation.meta?.presentation === "step") stepIds.add(relation.to);
    });
    const decompositionRelations = graph.relations
      .filter(relation => relation.type === "decomposition" && relation.meta?.presentation !== "step" && !stepIds.has(relation.from) && !stepIds.has(relation.to))
      .sort((a, b) => a.order - b.order);
    const parentByChild = new Map();
    const childrenByParent = new Map();
    decompositionRelations.forEach(relation => {
      if (parentByChild.has(relation.to)) return;
      parentByChild.set(relation.to, relation.from);
      if (!childrenByParent.has(relation.from)) childrenByParent.set(relation.from, []);
      childrenByParent.get(relation.from).push(relation.to);
    });
    const colorCache = new Map();
    const depthCache = new Map();

    function displayColor(actionId) {
      if (colorCache.has(actionId)) return colorCache.get(actionId);
      const action = ActionGraph.actionById(graph, actionId);
      const parentId = parentByChild.get(actionId);
      if (!action || !parentId) {
        const color = action?.color || "#6e5ce6";
        colorCache.set(actionId, color);
        depthCache.set(actionId, 0);
        return color;
      }

      const parentAction = ActionGraph.actionById(graph, parentId);
      if (!parentAction) {
        colorCache.set(actionId, action.color);
        depthCache.set(actionId, 0);
        return action.color;
      }

      const parentDisplayColor = displayColor(parentId);
      const siblings = childrenByParent.get(parentId) || [];
      const siblingIndex = Math.max(0, siblings.indexOf(actionId));
      const depth = (depthCache.get(parentId) || 0) + 1;
      const automatic = action.meta?.colorMode === "auto"
        || action.color.toLowerCase() === parentAction.color.toLowerCase();
      const color = automatic
        ? ActionGraph.deriveChildColor(parentDisplayColor, siblingIndex, depth)
        : action.color;
      colorCache.set(actionId, color);
      depthCache.set(actionId, depth);
      return color;
    }
    const nodes = new Map();

    graph.actions.forEach(action => {
      if (stepIds.has(action.id)) return;
      const position = branchesView.positions?.[action.id] || {};
      const tasks = (branchesView.steps?.[action.id] || [])
        .map(step => {
          const stepAction = ActionGraph.actionById(graph, step.actionId);
          return stepAction ? { id: stepAction.id, label: stepAction.name, at: clamp(numberOr(step.at, .5), 0, 1) } : null;
        })
        .filter(Boolean)
        .sort((a, b) => a.at - b.at);
      nodes.set(action.id, normalizeNode({
        id: action.id,
        name: action.name,
        color: displayColor(action.id),
        weight: 1,
        progress: action.progress,
        next: action.next,
        result: action.result,
        due: action.due,
        notes: action.notes,
        collapsed: action.collapsed,
        timeline: {
          start: position.start,
          end: position.end,
          lane: position.lane,
          mergeTargetId: position.mergeTargetId,
          tasks
        },
        children: []
      }));
    });

    decompositionRelations.forEach(relation => {
      if (parentByChild.get(relation.to) !== relation.from) return;
      const child = nodes.get(relation.to);
      const parent = nodes.get(relation.from);
      if (!child || !parent) return;
      child.weight = relation.weight || 1;
      parent.children.push(child);
    });

    const root = normalizeNode({ id: "root", name: graph.name, color: "#46566f", weight: 100, children: [] });
    nodes.forEach((node, id) => {
      if (!parentByChild.has(id)) root.children.push(node);
    });
    normalizeWeights(root);

    const workspace = normalizeWorkspace({
      version: 3,
      duration: branchesView.duration || 12,
      timelineLabel: branchesView.timelineLabel || graph.name,
      root
    });
    Object.defineProperty(workspace, "__graph", { value: graph, configurable: true, enumerable: false, writable: true });
    return workspace;
  }

  function migrateRelationRules(graphSource) {
    const graph = ActionGraph.normalizeWorkspace(graphSource);
    const rulesVersion = numberOr(graph.viewState?.relationRulesVersion, 0);
    if (rulesVersion >= 1) return { graph, removed: [], changed: false };

    const repaired = ActionGraph.repairGraph(graph);
    repaired.graph.viewState = {
      ...(repaired.graph.viewState || {}),
      relationRulesVersion: 1
    };
    return { graph: repaired.graph, removed: repaired.removed, changed: true };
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
    graphCache = normalized;
    await writeShared(STORAGE_KEY, normalized);
    return normalized;
  }

  async function loadGraph(options = {}) {
    if (graphCache) return graphCache;
    const storedGraph = await readShared(STORAGE_KEY) || readLocal(STORAGE_KEY);
    if (storedGraph?.version === 3 && Array.isArray(storedGraph.actions)) {
      const migration = migrateRelationRules(storedGraph);
      graphCache = migration.graph;
      if (migration.changed) await writeShared(STORAGE_KEY, graphCache);
      return graphCache;
    }

    const unified = await readShared(LEGACY_WORKSPACE_KEY) || readLocal(LEGACY_WORKSPACE_KEY);
    const radial = readLocal(LEGACY_RADIAL_KEY);
    const legacyBranches = readLocal(LEGACY_BRANCH_KEY) || readLocal(LEGACY_BRANCH_KEY_V1);

    let rootSource = unified?.root || radial?.root || null;
    const migratedBranches = legacyBranches?.branches || legacyBranches?.projects || [];
    if (!rootSource && migratedBranches.length) rootSource = treeFromBranches(migratedBranches, options.rootName);
    if (!rootSource) rootSource = DEFAULT_WORKSPACE.root;

    const workspace = normalizeWorkspace({
      version: unified?.version ?? 1,
      duration: unified?.duration ?? legacyBranches?.duration ?? DEFAULT_WORKSPACE.duration ?? options.duration ?? 12,
      timelineLabel: unified?.timelineLabel || legacyBranches?.timelineLabel || DEFAULT_WORKSPACE.timelineLabel || options.timelineLabel || "Мій час — main",
      root: rootSource
    });

    if (!unified || numberOr(unified.version, 1) < 2) {
      const existingIds = new Set(workspace.root.children.map(node => node.id));
      DEFAULT_WORKSPACE.root.children.forEach((node, index) => {
        if (!RING_EXPANSION_IDS.has(node.id) || existingIds.has(node.id)) return;
        workspace.root.children.push(normalizeNode(node, workspace.root.children.length + index));
      });
      normalizeWeights(workspace.root);
      workspace.version = 2;
    }

    attachLegacyTimelines(workspace.root, legacyBranches);
    graphCache = migrateRelationRules(legacyWorkspaceToGraph(workspace)).graph;
    await writeShared(STORAGE_KEY, graphCache);
    return graphCache;
  }

  async function save(workspaceSource) {
    if (workspaceSource?.version === 3 && Array.isArray(workspaceSource.actions)) return saveGraph(workspaceSource);
    const baseGraph = workspaceSource?.__graph || graphCache || await loadGraph();
    const graph = legacyWorkspaceToGraph(workspaceSource, baseGraph);
    await saveGraph(graph);
    return graphToLegacyWorkspace(graph);
  }

  async function load(options = {}) {
    return graphToLegacyWorkspace(await loadGraph(options));
  }

  function toBranchState(workspaceSource) {
    const workspace = normalizeWorkspace(workspaceSource);
    const branches = [];
    const branchMap = new Map();
    let rootIndex = 0;

    function visit(node, parentId = null, depth = 0) {
      const parent = parentId ? branchMap.get(parentId) : null;
      const timeline = node.timeline || {};
      const defaultStart = parent
        ? Math.min(workspace.duration - .25, parent.start + .75)
        : Math.min(workspace.duration - .5, .7 + rootIndex++ * 1.4);
      const start = clamp(numberOr(timeline.start, defaultStart), 0, Math.max(0, workspace.duration - .25));
      const defaultLane = parent
        ? parent.lane + (parent.lane < 0 ? -1 : 1)
        : (rootIndex % 2 ? -Math.ceil(rootIndex / 2) : Math.ceil(rootIndex / 2));

      const branch = {
        id: node.id,
        name: node.name,
        result: node.result || node.next || "Результат",
        color: node.color,
        lane: numberOr(timeline.lane, defaultLane) || defaultLane || -1,
        parentId,
        mergeTargetId: timeline.mergeTargetId || null,
        start,
        end: timeline.end == null || timeline.end === "" ? null : clamp(numberOr(timeline.end, start), start, workspace.duration),
        tasks: cloneTasks(timeline.tasks)
      };

      branches.push(branch);
      branchMap.set(branch.id, branch);
      node.children.forEach(child => visit(child, node.id, depth + 1));
    }

    workspace.root.children.forEach(child => visit(child));
    return {
      duration: workspace.duration,
      timelineLabel: workspace.timelineLabel,
      branches
    };
  }

  function applyBranchState(workspaceSource, branchState) {
    const workspace = normalizeWorkspace(workspaceSource);
    const existing = new Map();
    const oldParent = new Map();
    walk(workspace.root, (node, parent) => {
      existing.set(node.id, node);
      oldParent.set(node.id, parent?.id || null);
    });

    const branchList = Array.isArray(branchState?.branches)
      ? branchState.branches
      : Array.isArray(branchState?.projects)
        ? branchState.projects
        : [];
    const branchIds = new Set(branchList.map(branch => branch.id));
    const nodes = new Map();

    branchList.forEach((branch, index) => {
      const base = existing.get(branch.id) || {};
      const node = normalizeNode({
        ...base,
        id: branch.id,
        name: branch.name,
        result: branch.result,
        color: branch.color,
        weight: base.weight || 1,
        timeline: {
          start: branch.start,
          end: branch.end,
          lane: branch.lane,
          mergeTargetId: branchIds.has(branch.mergeTargetId) ? branch.mergeTargetId : null,
          tasks: branch.tasks
        },
        children: []
      }, index);
      node.__newInParent = !existing.has(node.id) || oldParent.get(node.id) !== (branch.parentId || workspace.root.id);
      nodes.set(node.id, node);
    });

    const root = normalizeNode({ ...workspace.root, children: [] });
    root.weight = 100;
    branchList.forEach(branch => {
      const node = nodes.get(branch.id);
      if (!node) return;
      const parent = branch.parentId && branch.parentId !== branch.id ? nodes.get(branch.parentId) : null;
      (parent || root).children.push(node);
    });

    function rebalance(parent) {
      const children = parent.children;
      if (!children.length) return;
      const newcomers = children.filter(child => child.__newInParent);
      const existingChildren = children.filter(child => !child.__newInParent);

      if (newcomers.length && existingChildren.length) {
        const newShare = 100 / children.length;
        const remaining = 100 - newShare * newcomers.length;
        const existingTotal = existingChildren.reduce((sum, child) => sum + Math.max(.001, child.weight), 0) || 1;
        newcomers.forEach(child => { child.weight = newShare; });
        existingChildren.forEach(child => { child.weight = child.weight / existingTotal * remaining; });
      }

      children.forEach(child => {
        delete child.__newInParent;
        rebalance(child);
      });
      normalizeWeights(parent);
    }

    rebalance(root);
    return normalizeWorkspace({
      version: 1,
      duration: branchState?.duration || workspace.duration,
      timelineLabel: branchState?.timelineLabel || workspace.timelineLabel,
      root
    });
  }

  window.WorkspaceStore = {
    STORAGE_KEY,
    LEGACY_WORKSPACE_KEY,
    load,
    save,
    loadGraph,
    saveGraph,
    normalizeWorkspace,
    legacyWorkspaceToGraph,
    graphToLegacyWorkspace,
    toBranchState,
    applyBranchState
  };
})();
