(() => {
  "use strict";

  const VERSION = 3;
  const RELATION_TYPES = Object.freeze(["decomposition", "sequence", "blocking"]);
  const RELATION_TYPE_SET = new Set(RELATION_TYPES);
  const RELATION_SEMANTICS = Object.freeze({
    decomposition: "from contains to",
    sequence: "from precedes to",
    blocking: "from blocks to"
  });

  function uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function numberOr(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  const SIBLING_HUE_OFFSETS = Object.freeze([0, 12, -12, 24, -24, 36, -36]);

  function hexToHsl(hex) {
    const value = String(hex || "#6e5ce6").replace("#", "");
    const red = parseInt(value.slice(0, 2), 16) / 255;
    const green = parseInt(value.slice(2, 4), 16) / 255;
    const blue = parseInt(value.slice(4, 6), 16) / 255;
    const maximum = Math.max(red, green, blue);
    const minimum = Math.min(red, green, blue);
    const delta = maximum - minimum;
    let hue = 0;

    if (delta) {
      if (maximum === red) hue = 60 * (((green - blue) / delta) % 6);
      else if (maximum === green) hue = 60 * ((blue - red) / delta + 2);
      else hue = 60 * ((red - green) / delta + 4);
    }
    if (hue < 0) hue += 360;

    const lightness = (maximum + minimum) / 2;
    const saturation = delta
      ? delta / (1 - Math.abs(2 * lightness - 1))
      : 0;

    return { hue, saturation: saturation * 100, lightness: lightness * 100 };
  }

  function hslToHex(hue, saturation, lightness) {
    const normalizedSaturation = saturation / 100;
    const normalizedLightness = lightness / 100;
    const chroma = (1 - Math.abs(2 * normalizedLightness - 1)) * normalizedSaturation;
    const section = hue / 60;
    const second = chroma * (1 - Math.abs(section % 2 - 1));
    const offset = normalizedLightness - chroma / 2;
    let red = 0;
    let green = 0;
    let blue = 0;

    if (section < 1) [red, green] = [chroma, second];
    else if (section < 2) [red, green] = [second, chroma];
    else if (section < 3) [green, blue] = [chroma, second];
    else if (section < 4) [green, blue] = [second, chroma];
    else if (section < 5) [red, blue] = [second, chroma];
    else [red, blue] = [chroma, second];

    const channel = value => Math.round((value + offset) * 255)
      .toString(16)
      .padStart(2, "0");
    return `#${channel(red)}${channel(green)}${channel(blue)}`;
  }

  function deriveChildColor(parentColor, siblingIndex, depth = 1) {
    const { hue, saturation, lightness } = hexToHsl(parentColor);
    const safeIndex = Math.max(0, Number(siblingIndex) || 0);
    const safeDepth = Math.max(1, Number(depth) || 1);
    const offsetIndex = safeIndex % SIBLING_HUE_OFFSETS.length;
    const group = Math.floor(safeIndex / SIBLING_HUE_OFFSETS.length);
    const nextHue = hue + SIBLING_HUE_OFFSETS[offsetIndex] + group * 7;

    return hslToHex(
      (nextHue + 360) % 360,
      clamp(saturation - safeDepth * 4, 42, 76),
      clamp(lightness + 7 + safeDepth * 2 + group * 3, 38, 78)
    );
  }

  function clone(value, fallback) {
    if (value == null) return fallback;
    try { return JSON.parse(JSON.stringify(value)); }
    catch (_) { return fallback; }
  }

  function normalizeAction(source = {}) {
    const safe = source && typeof source === "object" ? source : {};
    return {
      id: String(safe.id || uid("action")),
      name: String(safe.name || "Новий екшен"),
      color: /^#[0-9a-f]{6}$/i.test(safe.color || "") ? safe.color : "#6e5ce6",
      status: ["planned", "active", "completed", "paused"].includes(safe.status) ? safe.status : "active",
      progress: clamp(numberOr(safe.progress, 0), 0, 100),
      next: String(safe.next || ""),
      result: String(safe.result || ""),
      due: String(safe.due || ""),
      notes: String(safe.notes || safe.note || ""),
      collapsed: Boolean(safe.collapsed),
      meta: clone(safe.meta, {})
    };
  }

  function normalizeRelation(source = {}) {
    const safe = source && typeof source === "object" ? source : {};
    if (!RELATION_TYPE_SET.has(safe.type)) throw new Error(`Unknown relation type: ${safe.type}`);
    return {
      id: String(safe.id || uid("relation")),
      type: safe.type,
      from: String(safe.from || ""),
      to: String(safe.to || ""),
      weight: safe.type === "decomposition" ? Math.max(.001, numberOr(safe.weight, 1)) : null,
      order: numberOr(safe.order, 0),
      meta: clone(safe.meta, {})
    };
  }

  function normalizeWorkspace(source = {}) {
    const safe = source && typeof source === "object" ? source : {};
    const actions = [];
    const actionIds = new Set();
    (Array.isArray(safe.actions) ? safe.actions : []).forEach(raw => {
      const action = normalizeAction(raw);
      if (actionIds.has(action.id)) return;
      actionIds.add(action.id);
      actions.push(action);
    });

    const relations = [];
    const relationKeys = new Set();
    (Array.isArray(safe.relations) ? safe.relations : []).forEach(raw => {
      let relation;
      try { relation = normalizeRelation(raw); }
      catch (_) { return; }
      if (!actionIds.has(relation.from) || !actionIds.has(relation.to) || relation.from === relation.to) return;
      const key = `${relation.type}:${relation.from}:${relation.to}`;
      if (relationKeys.has(key)) return;
      relationKeys.add(key);
      relations.push(relation);
    });

    return {
      version: VERSION,
      name: String(safe.name || "Мій простір"),
      actions,
      relations,
      viewState: clone(safe.viewState, {})
    };
  }

  function actionById(workspace, actionId) {
    return workspace.actions.find(action => action.id === actionId) || null;
  }

  function relationsFrom(workspace, actionId, type = null) {
    return workspace.relations.filter(relation => relation.from === actionId && (!type || relation.type === type));
  }

  function relationsTo(workspace, actionId, type = null) {
    return workspace.relations.filter(relation => relation.to === actionId && (!type || relation.type === type));
  }

  function blockersOf(workspace, actionId, options = {}) {
    const activeOnly = options.activeOnly !== false;
    return relationsTo(workspace, actionId, "blocking")
      .map(relation => actionById(workspace, relation.from))
      .filter(action => action && (!activeOnly || action.status !== "completed"));
  }

  function isBlocked(workspace, actionId) {
    return blockersOf(workspace, actionId).length > 0;
  }

  function addAction(workspace, input = {}) {
    const action = normalizeAction(input);
    while (actionById(workspace, action.id)) action.id = uid("action");
    workspace.actions.push(action);
    return action;
  }

  function updateAction(workspace, actionId, patch = {}) {
    const index = workspace.actions.findIndex(action => action.id === actionId);
    if (index < 0) return null;
    workspace.actions[index] = normalizeAction({ ...workspace.actions[index], ...patch, id: actionId });
    return workspace.actions[index];
  }

  function removeAction(workspace, actionId) {
    workspace.actions = workspace.actions.filter(action => action.id !== actionId);
    workspace.relations = workspace.relations.filter(relation => relation.from !== actionId && relation.to !== actionId);
    const branches = workspace.viewState?.branches;
    if (branches?.positions) delete branches.positions[actionId];
    if (branches?.steps) {
      delete branches.steps[actionId];
      Object.keys(branches.steps).forEach(parentId => {
        branches.steps[parentId] = branches.steps[parentId].filter(step => step.actionId !== actionId);
      });
    }
  }

  function wouldCreateCycle(workspace, candidate) {
    const stack = [candidate.to];
    const visited = new Set();
    while (stack.length) {
      const current = stack.pop();
      if (current === candidate.from) return true;
      if (visited.has(current)) continue;
      visited.add(current);
      workspace.relations.forEach(relation => {
        if (relation.type === candidate.type && relation.from === current) stack.push(relation.to);
      });
    }
    return false;
  }

  function addRelation(workspace, input) {
    const relation = normalizeRelation(input);
    if (!actionById(workspace, relation.from) || !actionById(workspace, relation.to)) {
      throw new Error("Relation endpoints must exist");
    }
    if (relation.from === relation.to) throw new Error("Action cannot relate to itself");
    const duplicate = workspace.relations.find(existing => existing.type === relation.type && existing.from === relation.from && existing.to === relation.to);
    if (duplicate) return duplicate;
    if (wouldCreateCycle(workspace, relation)) throw new Error("Relation creates a cycle");
    workspace.relations.push(relation);
    return relation;
  }

  function updateRelation(workspace, relationId, patch = {}) {
    const index = workspace.relations.findIndex(relation => relation.id === relationId);
    if (index < 0) return null;
    const previous = workspace.relations[index];
    workspace.relations.splice(index, 1);
    try {
      const next = addRelation(workspace, { ...previous, ...patch, id: relationId });
      return next;
    } catch (error) {
      workspace.relations.splice(index, 0, previous);
      throw error;
    }
  }

  function removeRelation(workspace, relationId) {
    workspace.relations = workspace.relations.filter(relation => relation.id !== relationId);
  }

  window.ActionGraph = {
    VERSION,
    RELATION_TYPES,
    RELATION_SEMANTICS,
    normalizeAction,
    normalizeRelation,
    normalizeWorkspace,
    actionById,
    relationsFrom,
    relationsTo,
    blockersOf,
    isBlocked,
    deriveChildColor,
    addAction,
    updateAction,
    removeAction,
    addRelation,
    updateRelation,
    removeRelation,
    wouldCreateCycle
  };
})();
