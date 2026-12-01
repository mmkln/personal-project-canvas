(() => {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const ROW_HEIGHT = 34;
  const LANE_GAP = 24;
  const LANE_PADDING = 22;

  const ui = {
    workspace: document.getElementById("workspace"),
    shell: document.getElementById("logShell"),
    table: document.getElementById("logTable"),
    body: document.getElementById("logBody"),
    rows: document.getElementById("rows"),
    svg: document.getElementById("graphSvg"),
    empty: document.getElementById("emptyState"),
    addRoot: document.getElementById("addRootBtn"),
    addChild: document.getElementById("addChildBtn"),
    addNext: document.getElementById("addNextBtn"),
    floating: document.getElementById("floatingTools"),
    floatChild: document.getElementById("floatChildBtn"),
    floatNext: document.getElementById("floatNextBtn"),
    floatDetails: document.getElementById("floatDetailsBtn"),
    closeInspector: document.getElementById("closeInspectorBtn"),
    name: document.getElementById("actionName"),
    result: document.getElementById("actionResult"),
    notes: document.getElementById("actionNotes"),
    meta: document.getElementById("actionMeta"),
    remove: document.getElementById("deleteActionBtn"),
    toast: document.getElementById("toast")
  };

  const palette = ["#20a4f3", "#7659e8", "#d426b5", "#ef4146", "#e4b326", "#29b68d", "#5c8ff0"];
  const layout = {
    orderedActions: [],
    rowByAction: new Map(),
    branchByAction: new Map(),
    branchById: new Map(),
    spanByBranch: new Map(),
    laneByBranch: new Map(),
    pointByAction: new Map(),
    maxLane: 0,
    graphWidth: 240
  };

  let graph = null;
  let branchState = null;
  let selectedActionId = null;
  let inspectorOpen = false;
  let draggedActionId = null;
  let saveTimer = null;
  let toastTimer = null;

  function svgNode(tag, attributes = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, String(value)));
    return node;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function actionById(actionId) {
    return ActionGraph.actionById(graph, actionId);
  }

  function selectedAction() {
    return selectedActionId ? actionById(selectedActionId) : null;
  }

  function hasDirectBlocker(actionId) {
    return ActionGraph.relationsTo(graph, actionId, "blocking")
      .some(relation => actionById(relation.from)?.status !== "completed");
  }

  function ensurePositions() {
    graph.viewState ||= {};
    graph.viewState.branches ||= {};
    graph.viewState.branches.duration = Number(graph.viewState.branches.duration) || 12;
    graph.viewState.branches.timelineLabel ||= graph.name || "Мій простір";
    graph.viewState.branches.positions ||= {};
    return graph.viewState.branches.positions;
  }

  function positionFor(actionId) {
    return ensurePositions()[actionId] || { start: 0, end: null, lane: 0, mergeTargetId: null };
  }

  function showToast(message) {
    if (!message) return;
    ui.toast.textContent = message;
    ui.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ui.toast.classList.remove("show"), 1800);
  }

  function relationLabel(actionId) {
    const parentId = ActionGraph.parentIdOf(graph, actionId);
    const parent = parentId ? actionById(parentId) : null;
    const branch = layout.branchByAction.get(actionId);
    const index = branch?.actions.findIndex(action => action.id === actionId) ?? -1;
    const parts = [parent ? `вкладено в «${parent.name}»` : "перший рівень"];
    if (branch?.actions.length > 1) parts.push(`${index + 1} із ${branch.actions.length} у sequence`);
    if (hasDirectBlocker(actionId)) parts.push("заблоковано");
    return parts.join(" · ");
  }

  function selectAction(actionId, options = {}) {
    selectedActionId = actionId && actionById(actionId) ? actionId : null;
    if (!selectedActionId) inspectorOpen = false;
    if (options.openInspector && selectedActionId) inspectorOpen = true;
    render();
  }

  function refreshInspector() {
    const action = selectedAction();
    ui.workspace.classList.toggle("has-inspector", Boolean(action && inspectorOpen));
    ui.addChild.disabled = !action;
    ui.addNext.disabled = !action;
    if (!action) return;
    ui.name.value = action.name;
    ui.result.value = action.result || "";
    ui.notes.value = action.notes || "";
    ui.meta.textContent = relationLabel(action.id);
  }

  async function persist(message = "") {
    clearTimeout(saveTimer);
    try {
      graph = await WorkspaceStore.saveGraph(graph);
      branchState = GraphProjections.branches(graph);
      render();
      showToast(message);
    } catch (error) {
      graph = await WorkspaceStore.loadGraph();
      branchState = GraphProjections.branches(graph);
      render();
      showToast(error.message || "Не вдалося зберегти");
    }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => persist(), 150);
  }

  function topologicalActions() {
    const actions = [...graph.actions];
    const byId = new Map(actions.map(action => [action.id, action]));
    const incoming = new Map(actions.map(action => [action.id, 0]));
    const outgoing = new Map(actions.map(action => [action.id, []]));
    const typePriority = { decomposition: 0, sequence: 1, blocking: 2 };

    [...graph.relations]
      .sort((a, b) => typePriority[a.type] - typePriority[b.type] || a.order - b.order)
      .forEach(relation => {
        if (!byId.has(relation.from) || !byId.has(relation.to)) return;
        outgoing.get(relation.from).push(relation.to);
        incoming.set(relation.to, incoming.get(relation.to) + 1);
      });

    const compare = (a, b) => {
      const startA = Number(positionFor(a.id).start) || 0;
      const startB = Number(positionFor(b.id).start) || 0;
      return startA - startB || a.name.localeCompare(b.name, "uk");
    };
    const queue = actions.filter(action => incoming.get(action.id) === 0).sort(compare);
    const ordered = [];
    while (queue.length) {
      const action = queue.shift();
      ordered.push(action);
      outgoing.get(action.id).forEach(nextId => {
        incoming.set(nextId, incoming.get(nextId) - 1);
        if (incoming.get(nextId) === 0) {
          queue.push(byId.get(nextId));
          queue.sort(compare);
        }
      });
    }
    const included = new Set(ordered.map(action => action.id));
    actions.filter(action => !included.has(action.id)).sort(compare).forEach(action => ordered.push(action));
    return ordered;
  }

  function intervalsOverlap(a, b) {
    return a.start <= b.end && a.end >= b.start;
  }

  function buildLayout() {
    layout.orderedActions = topologicalActions();
    layout.rowByAction = new Map(layout.orderedActions.map((action, index) => [action.id, index]));
    layout.branchByAction.clear();
    layout.branchById.clear();
    branchState.branches.forEach(branch => {
      layout.branchById.set(branch.id, branch);
      branch.actions.forEach(action => layout.branchByAction.set(action.id, branch));
    });

    const spans = branchState.branches.map(branch => {
      const rows = branch.actions.map(action => layout.rowByAction.get(action.id)).filter(Number.isFinite);
      return {
        branch,
        start: Math.min(...rows),
        // An open branch is active through "now". Its rail must leave the
        // visible graph at the bottom instead of ending at its latest Action.
        end: branch.end == null ? layout.orderedActions.length : Math.max(...rows)
      };
    });
    const spanById = new Map(spans.map(span => [span.branch.id, span]));
    // A Git lane only lives as long as it carries real structure. Extend the
    // parent rail to a child's fork row, but do not extend every open branch
    // to the bottom of the viewport.
    for (let pass = 0; pass < spans.length; pass += 1) {
      let changed = false;
      spans.forEach(span => {
        if (!span.branch.parentId) return;
        const parent = spanById.get(span.branch.parentId);
        if (parent && parent.end < span.start) {
          parent.end = span.start;
          changed = true;
        }
      });
      if (!changed) break;
    }
    spans.sort((a, b) => a.start - b.start || a.end - b.end);
    layout.spanByBranch = spanById;

    layout.laneByBranch.clear();
    const occupied = new Map();
    spans.forEach(span => {
      const parentBranch = span.branch.parentId ? layout.branchById.get(span.branch.parentId) : null;
      const parentLane = parentBranch ? layout.laneByBranch.get(parentBranch.id) : null;
      let lane = parentLane == null ? 0 : parentLane + 1;
      while ((occupied.get(lane) || []).some(other => intervalsOverlap(span, other))) lane += 1;
      layout.laneByBranch.set(span.branch.id, lane);
      if (!occupied.has(lane)) occupied.set(lane, []);
      occupied.get(lane).push(span);
    });
    layout.maxLane = Math.max(0, ...layout.laneByBranch.values());
    layout.graphWidth = Math.max(184, LANE_PADDING * 2 + (layout.maxLane + 1) * LANE_GAP);
    ui.table.style.setProperty("--graph-width", `${layout.graphWidth}px`);
  }

  function rowY(actionId) {
    return (layout.rowByAction.get(actionId) + .5) * ROW_HEIGHT;
  }

  function laneX(branchId) {
    return LANE_PADDING + (layout.laneByBranch.get(branchId) || 0) * LANE_GAP;
  }

  function initials(name) {
    const words = String(name || "A").trim().split(/\s+/).filter(Boolean);
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }

  function branchRef(branch) {
    return `
      <span class="branch-ref" style="--branch-color:${branch.color}" title="${escapeHtml(branch.name)}">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
          <circle cx="5" cy="3" r="1.5"/><circle cx="11" cy="12.5" r="1.5"/><path d="M5 4.5v4c0 2.2 1.5 4 4 4h.5M5 7.5h3c2 0 3-1.2 3-3V3"/>
        </svg>
        <span>${escapeHtml(branch.name)}</span>
      </span>`;
  }

  function renderRows() {
    ui.empty.hidden = layout.orderedActions.length > 0;
    ui.rows.innerHTML = layout.orderedActions.map(action => {
      const branch = layout.branchByAction.get(action.id);
      // Like a Git ref, the label points to the current tip of its chain.
      const isTip = branch?.actions.at(-1)?.id === action.id;
      const blocked = hasDirectBlocker(action.id);
      const stateLabel = blocked ? '<span class="blocked">blocked</span>' : action.status !== "active" ? escapeHtml(action.status) : "";
      return `
        <div class="action-row${action.id === selectedActionId ? " selected" : ""}" data-action-id="${action.id}">
          <div class="refs-cell">${isTip ? branchRef(branch) : ""}</div>
          <div class="graph-cell"></div>
          <div class="action-cell">
            <button class="action-button" type="button" draggable="true" data-action-id="${action.id}">
              <span class="action-name">${escapeHtml(action.name)}</span>
              <span class="action-result">${escapeHtml(action.result || "")}</span>
              <span class="action-meta">${stateLabel} <span class="drag-grip">⠿</span></span>
            </button>
          </div>
        </div>`;
    }).join("");

    ui.rows.querySelectorAll(".action-button").forEach(button => {
      button.addEventListener("click", () => selectAction(button.dataset.actionId));
      button.addEventListener("dblclick", () => selectAction(button.dataset.actionId, { openInspector: true }));
      button.addEventListener("dragstart", event => {
        draggedActionId = button.dataset.actionId;
        button.closest(".action-row").classList.add("dragging");
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", draggedActionId);
      });
      button.addEventListener("dragend", () => {
        draggedActionId = null;
        ui.rows.querySelectorAll(".action-row").forEach(row => row.classList.remove("dragging", "drop-before"));
      });
    });
    ui.rows.querySelectorAll(".action-row").forEach(row => {
      row.addEventListener("dragover", event => {
        if (!draggedActionId || draggedActionId === row.dataset.actionId) return;
        event.preventDefault();
        row.classList.add("drop-before");
      });
      row.addEventListener("dragleave", () => row.classList.remove("drop-before"));
      row.addEventListener("drop", event => {
        event.preventDefault();
        row.classList.remove("drop-before");
        reorderBefore(event.dataTransfer.getData("text/plain") || draggedActionId, row.dataset.actionId);
      });
    });
  }

  function curvePath(from, to) {
    const vertical = Math.max(7, (to.y - from.y) * .48);
    return `M ${from.x} ${from.y} C ${from.x} ${from.y + vertical}, ${to.x} ${to.y - vertical}, ${to.x} ${to.y}`;
  }

  function appendPath(d, stroke, width = 2.4, options = {}) {
    const path = svgNode("path", {
      d,
      fill: "none",
      stroke,
      "stroke-width": width,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      opacity: options.opacity ?? 1
    });
    ui.svg.appendChild(path);
    return path;
  }

  function renderGraph() {
    const viewportHeight = Math.max(0, ui.shell.clientHeight - 32);
    const height = Math.max(ROW_HEIGHT, layout.orderedActions.length * ROW_HEIGHT, viewportHeight);
    ui.body.style.minHeight = `${height}px`;
    ui.rows.style.height = `${height}px`;
    ui.svg.style.left = getComputedStyle(ui.table).getPropertyValue("--refs-width").trim() || "260px";
    ui.svg.setAttribute("width", layout.graphWidth);
    ui.svg.setAttribute("height", height);
    ui.svg.setAttribute("viewBox", `0 0 ${layout.graphWidth} ${height}`);
    ui.svg.replaceChildren();
    layout.pointByAction.clear();

    branchState.branches.forEach(branch => {
      const actionRows = branch.actions.map(action => layout.rowByAction.get(action.id)).filter(Number.isFinite);
      if (!actionRows.length) return;
      const x = laneX(branch.id);
      const firstAction = branch.actions[0];
      const firstY = rowY(firstAction.id);
      const span = layout.spanByBranch.get(branch.id);
      const lastY = branch.end == null
        ? height + 2
        : ((span?.end ?? layout.rowByAction.get(branch.actions.at(-1).id)) + .5) * ROW_HEIGHT;
      const startPoint = { x, y: firstY };

      if (branch.parentActionId && layout.rowByAction.has(branch.parentActionId)) {
        const parentBranch = layout.branchByAction.get(branch.parentActionId);
        const parentPoint = {
          x: laneX(parentBranch.id),
          y: Math.max(rowY(branch.parentActionId), firstY - ROW_HEIGHT * .72)
        };
        appendPath(curvePath(parentPoint, startPoint), branch.color, 2.5);
      }
      if (lastY > firstY) appendPath(`M ${x} ${firstY} L ${x} ${lastY}`, branch.color, 2.5);
      if (branch.end != null && branch.mergeTargetId && layout.branchById.has(branch.mergeTargetId)) {
        const target = { x: laneX(branch.mergeTargetId), y: Math.min(height - 5, lastY + ROW_HEIGHT * .65) };
        appendPath(curvePath({ x, y: lastY }, target), branch.color, 2.5);
      }

      branch.actions.forEach(action => {
        layout.pointByAction.set(action.id, { x, y: rowY(action.id), branch });
      });
    });

    graph.relations.filter(relation => relation.type === "blocking").forEach(relation => {
      const from = layout.pointByAction.get(relation.from);
      const to = layout.pointByAction.get(relation.to);
      if (!from || !to) return;
      const path = appendPath(curvePath(from, to), "#9aa1a8", 1.2, { opacity: .58 });
      path.setAttribute("stroke-dasharray", "4 5");
    });

    layout.orderedActions.forEach(action => {
      const point = layout.pointByAction.get(action.id);
      if (!point) return;
      const color = action.color || point.branch.color;
      const group = svgNode("g", { transform: `translate(${point.x} ${point.y})` });
      if (action.id === selectedActionId) {
        group.appendChild(svgNode("circle", { r: 14, fill: `${color}33`, stroke: color, "stroke-width": 1 }));
      }
      group.appendChild(svgNode("circle", { r: 9.5, fill: color, stroke: "#151719", "stroke-width": 2 }));
      const text = svgNode("text", {
        x: 0, y: .5, fill: "#fff", "font-size": 7.5, "font-weight": 750,
        "text-anchor": "middle", "dominant-baseline": "middle", "pointer-events": "none"
      });
      text.textContent = initials(action.name);
      group.appendChild(text);
      const hit = svgNode("circle", { class: "graph-hit", r: 17, fill: "transparent", "data-action-id": action.id });
      hit.addEventListener("click", () => selectAction(action.id));
      hit.addEventListener("dblclick", () => selectAction(action.id, { openInspector: true }));
      group.appendChild(hit);
      ui.svg.appendChild(group);
    });
  }

  function positionFloatingTools() {
    const action = selectedAction();
    const row = action ? ui.rows.querySelector(`[data-action-id="${CSS.escape(action.id)}"]`) : null;
    if (!row || inspectorOpen) {
      ui.floating.hidden = true;
      return;
    }
    const graphCell = row.querySelector(".graph-cell").getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    ui.floating.hidden = false;
    ui.floating.style.left = `${graphCell.right - 8}px`;
    ui.floating.style.top = `${rowRect.top + rowRect.height / 2}px`;
  }

  function render() {
    if (!graph || !branchState) return;
    buildLayout();
    renderRows();
    renderGraph();
    refreshInspector();
    requestAnimationFrame(positionFloatingTools);
  }

  async function reorderBefore(actionId, targetId) {
    if (!actionId || !targetId || actionId === targetId) return;
    const currentOrder = layout.orderedActions.map(action => action.id).filter(id => id !== actionId);
    const targetIndex = currentOrder.indexOf(targetId);
    if (targetIndex < 0) return;
    const previousId = currentOrder[targetIndex - 1] || null;
    const targetStart = Number(positionFor(targetId).start) || 0;
    const previousStart = previousId ? Number(positionFor(previousId).start) || 0 : 0;
    const nextStart = previousId ? (previousStart + targetStart) / 2 : Math.max(0, targetStart - .25);
    ensurePositions()[actionId] = { ...positionFor(actionId), start: nextStart };
    await persist("Порядок оновлено");
  }

  function decompositionDepth(actionId) {
    let depth = 0;
    let currentId = actionId;
    const visited = new Set();
    while (currentId && !visited.has(currentId)) {
      visited.add(currentId);
      currentId = ActionGraph.parentIdOf(graph, currentId);
      if (currentId) depth += 1;
    }
    return depth;
  }

  async function addRootAction() {
    const positions = ensurePositions();
    const starts = graph.actions.map(action => Number(positionFor(action.id).start) || 0);
    const action = ActionGraph.addAction(graph, {
      id: uid("action"), name: "Новий Action", color: palette[graph.actions.length % palette.length],
      status: "active", progress: 0, meta: { entityType: "Action" }
    });
    positions[action.id] = { start: clamp((starts.length ? Math.max(...starts) : 0) + .75, 0, 12), end: null, lane: 0, mergeTargetId: null };
    selectedActionId = action.id;
    await persist("Action додано");
  }

  async function addChildAction() {
    const parent = selectedAction();
    if (!parent) return;
    const siblings = ActionGraph.relationsFrom(graph, parent.id, "decomposition").length;
    const action = ActionGraph.addAction(graph, {
      id: uid("action"), name: "Нове відгалуження",
      color: ActionGraph.deriveChildColor(parent.color, siblings, decompositionDepth(parent.id) + 1),
      status: "active", progress: 0, meta: { entityType: "Action" }
    });
    try {
      ActionGraph.addRelation(graph, { type: "decomposition", from: parent.id, to: action.id, order: siblings, weight: 1 });
      ensurePositions()[action.id] = { start: (Number(positionFor(parent.id).start) || 0) + .75, end: null, lane: 0, mergeTargetId: null };
      selectedActionId = action.id;
      await persist("Відгалуження додано");
    } catch (error) {
      ActionGraph.removeAction(graph, action.id);
      showToast(error.message);
    }
  }

  async function addNextAction() {
    const current = selectedAction();
    if (!current) return;
    const parentId = ActionGraph.parentIdOf(graph, current.id);
    const outgoing = ActionGraph.relationsFrom(graph, current.id, "sequence")[0] || null;
    const following = outgoing ? actionById(outgoing.to) : null;
    const currentStart = Number(positionFor(current.id).start) || 0;
    const followingStart = following ? Number(positionFor(following.id).start) || currentStart + 1 : null;
    const action = ActionGraph.addAction(graph, {
      id: uid("action"), name: "Наступний Action", color: current.color,
      status: "active", progress: 0, meta: { entityType: "Action" }
    });
    try {
      if (parentId) {
        ActionGraph.addRelation(graph, {
          type: "decomposition", from: parentId, to: action.id,
          order: ActionGraph.relationsFrom(graph, parentId, "decomposition").length, weight: 1
        });
      }
      if (outgoing) ActionGraph.removeRelation(graph, outgoing.id);
      ActionGraph.addRelation(graph, { type: "sequence", from: current.id, to: action.id, order: 0 });
      if (following) ActionGraph.addRelation(graph, { type: "sequence", from: action.id, to: following.id, order: 0 });
      ensurePositions()[action.id] = {
        start: following ? (currentStart + followingStart) / 2 : currentStart + .75,
        end: null, lane: 0, mergeTargetId: null
      };
      selectedActionId = action.id;
      await persist("Наступний Action додано");
    } catch (error) {
      ActionGraph.removeAction(graph, action.id);
      if (outgoing && !graph.relations.some(relation => relation.id === outgoing.id)) graph.relations.push(outgoing);
      showToast(error.message);
    }
  }

  async function removeSelectedAction() {
    const action = selectedAction();
    if (!action) return;
    const incoming = ActionGraph.relationsTo(graph, action.id, "sequence")[0] || null;
    const outgoing = ActionGraph.relationsFrom(graph, action.id, "sequence")[0] || null;
    ActionGraph.removeAction(graph, action.id);
    if (incoming && outgoing && actionById(incoming.from) && actionById(outgoing.to)) {
      try { ActionGraph.addRelation(graph, { type: "sequence", from: incoming.from, to: outgoing.to, order: incoming.order }); }
      catch (_) { /* Keep two valid chains when reconnecting would violate graph rules. */ }
    }
    selectedActionId = null;
    inspectorOpen = false;
    await persist("Action видалено");
  }

  function updateSelected(patch) {
    const action = selectedAction();
    if (!action) return;
    ActionGraph.updateAction(graph, action.id, patch);
    branchState = GraphProjections.branches(graph);
    render();
    scheduleSave();
  }

  ui.addRoot.addEventListener("click", addRootAction);
  ui.addChild.addEventListener("click", addChildAction);
  ui.addNext.addEventListener("click", addNextAction);
  ui.floatChild.addEventListener("click", addChildAction);
  ui.floatNext.addEventListener("click", addNextAction);
  ui.floatDetails.addEventListener("click", () => {
    if (!selectedAction()) return;
    inspectorOpen = true;
    render();
  });
  ui.closeInspector.addEventListener("click", () => { inspectorOpen = false; render(); });
  ui.remove.addEventListener("click", removeSelectedAction);
  ui.name.addEventListener("input", () => updateSelected({ name: ui.name.value || "Без назви" }));
  ui.result.addEventListener("input", () => updateSelected({ result: ui.result.value }));
  ui.notes.addEventListener("input", () => updateSelected({ notes: ui.notes.value }));
  ui.shell.addEventListener("scroll", positionFloatingTools, { passive: true });
  window.addEventListener("resize", () => {
    render();
    positionFloatingTools();
  });
  window.addEventListener("keydown", event => {
    const editing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
    if (!editing && (event.key === "Delete" || event.key === "Backspace") && selectedAction()) {
      event.preventDefault();
      removeSelectedAction();
    }
    if (!editing && event.key === "Escape") selectAction(null);
    if (!editing && event.key.toLowerCase() === "n" && !event.ctrlKey && !event.metaKey) addRootAction();
  });

  (async () => {
    graph = await WorkspaceStore.loadGraph();
    branchState = GraphProjections.branches(graph);
    render();
  })();
})();
