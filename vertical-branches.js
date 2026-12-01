(() => {
  "use strict";

  const canvas = document.getElementById("verticalCanvas");
  const stage = document.getElementById("verticalStage");
  const ctx = canvas.getContext("2d");
  const workspace = document.getElementById("workspace");
  const toast = document.getElementById("toast");

  const ui = {
    addRoot: document.getElementById("addRootBtn"),
    addChild: document.getElementById("addChildBtn"),
    addNext: document.getElementById("addNextBtn"),
    canvasToolbar: document.getElementById("canvasToolbar"),
    canvasChild: document.getElementById("canvasChildBtn"),
    canvasNext: document.getElementById("canvasNextBtn"),
    canvasDetails: document.getElementById("canvasDetailsBtn"),
    closeInspector: document.getElementById("closeInspectorBtn"),
    name: document.getElementById("actionName"),
    result: document.getElementById("actionResult"),
    notes: document.getElementById("actionNotes"),
    meta: document.getElementById("actionMeta"),
    remove: document.getElementById("deleteActionBtn")
  };

  const palette = ["#7357d8", "#0e9f8f", "#2f86d8", "#df5979", "#d79a1f", "#8b5bd1"];
  const geometry = {
    width: 0,
    height: 0,
    top: 62,
    bottom: 0,
    mainX: 154,
    laneGap: 30,
    maxLane: 1,
    graphRight: 220,
    labelX: 260,
    hits: [],
    actionPoints: new Map(),
    rendered: new Map(),
    lanes: new Map()
  };

  let graph = null;
  let state = null;
  let selectedActionId = null;
  let inspectorOpen = false;
  let drag = null;
  let dpr = 1;
  let saveTimer = null;
  let toastTimer = null;
  let resizeFrame = 0;

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function roundQuarter(value) {
    return Math.round(value * 4) / 4;
  }

  function uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function branchEnd(branch) {
    return branch.end == null ? state.duration : Number(branch.end);
  }

  function actionById(actionId) {
    return ActionGraph.actionById(graph, actionId);
  }

  function branchById(branchId) {
    return state.branches.find(branch => branch.id === branchId) || null;
  }

  function branchForAction(actionId) {
    return state.branches.find(branch => branch.actions.some(action => action.id === actionId)) || null;
  }

  function positionFor(actionId) {
    const positions = graph.viewState?.branches?.positions || {};
    return positions[actionId] || { start: 0, end: null, lane: 0, mergeTargetId: null };
  }

  function ensurePositions() {
    graph.viewState ||= {};
    graph.viewState.branches ||= {};
    graph.viewState.branches.duration = Number(graph.viewState.branches.duration) || 12;
    graph.viewState.branches.timelineLabel ||= graph.name || "Мій час — main";
    graph.viewState.branches.positions ||= {};
    return graph.viewState.branches.positions;
  }

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 1800);
  }

  function selectedAction() {
    return selectedActionId ? actionById(selectedActionId) : null;
  }

  function selectAction(actionId, options = {}) {
    selectedActionId = actionId && actionById(actionId) ? actionId : null;
    if (!selectedActionId) inspectorOpen = false;
    if (options.openInspector) inspectorOpen = true;
    refreshInspector();
    draw();
  }

  function refreshInspector() {
    const action = selectedAction();
    workspace.classList.toggle("has-inspector", Boolean(action && inspectorOpen));
    ui.addChild.disabled = !action;
    ui.addNext.disabled = !action;
    ui.canvasToolbar.hidden = !action || inspectorOpen;
    if (!action) return;

    ui.name.value = action.name;
    ui.result.value = action.result || "";
    ui.notes.value = action.notes || "";

    const parentId = ActionGraph.parentIdOf(graph, action.id);
    const parent = parentId ? actionById(parentId) : null;
    const branch = branchForAction(action.id);
    const index = branch?.actions.findIndex(item => item.id === action.id) ?? -1;
    const parts = [parent ? `вкладено в «${parent.name}»` : "перший рівень"];
    if (branch?.actions.length > 1) parts.push(`${index + 1} із ${branch.actions.length} у послідовності`);
    if (ActionGraph.isBlocked(graph, action.id)) parts.push("заблоковано залежністю");
    ui.meta.textContent = parts.join(" · ");
  }

  async function persistGraph(message = "Збережено") {
    try {
      graph = await WorkspaceStore.saveGraph(graph);
      state = GraphProjections.branches(graph);
      refreshInspector();
      resizeCanvas();
      if (message) showToast(message);
    } catch (error) {
      graph = await WorkspaceStore.loadGraph();
      state = GraphProjections.branches(graph);
      refreshInspector();
      resizeCanvas();
      showToast(error.message || "Не вдалося зберегти");
    }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => persistGraph(""), 140);
  }

  function rootStart() {
    const roots = graph.actions.filter(action => !ActionGraph.parentIdOf(graph, action.id));
    const starts = roots.map(action => Number(positionFor(action.id).start) || 0);
    return clamp((starts.length ? Math.max(...starts) : 0) + .75, 0, Math.max(0, state.duration - .25));
  }

  async function addRootAction() {
    const color = palette[graph.actions.length % palette.length];
    const action = ActionGraph.addAction(graph, {
      id: uid("action"),
      name: "Новий Action",
      color,
      status: "active",
      progress: 0,
      meta: { entityType: "Action" }
    });
    ensurePositions()[action.id] = { start: rootStart(), end: null, lane: 0, mergeTargetId: null };
    selectedActionId = action.id;
    await persistGraph("Action додано");
  }

  async function addChildAction() {
    const parent = selectedAction();
    if (!parent) return;
    const siblingCount = ActionGraph.relationsFrom(graph, parent.id, "decomposition").length;
    const depth = decompositionDepth(parent.id) + 1;
    const color = ActionGraph.deriveChildColor(parent.color, siblingCount, depth);
    const parentPosition = positionFor(parent.id);
    const action = ActionGraph.addAction(graph, {
      id: uid("action"),
      name: "Новий дочірній Action",
      color,
      status: "active",
      progress: 0,
      meta: { entityType: "Action" }
    });
    try {
      ActionGraph.addRelation(graph, {
        type: "decomposition",
        from: parent.id,
        to: action.id,
        order: siblingCount,
        weight: 1
      });
      ensurePositions()[action.id] = {
        start: clamp((Number(parentPosition.start) || 0) + .75, 0, Math.max(0, state.duration - .25)),
        end: null,
        lane: 0,
        mergeTargetId: null
      };
      selectedActionId = action.id;
      await persistGraph("Дочірній Action додано");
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
    const currentPosition = positionFor(current.id);
    const followingPosition = following ? positionFor(following.id) : null;
    const start = followingPosition
      ? roundQuarter((Number(currentPosition.start) + Number(followingPosition.start)) / 2)
      : clamp(roundQuarter((Number(currentPosition.start) || 0) + 1), 0, Math.max(0, state.duration - .25));
    const action = ActionGraph.addAction(graph, {
      id: uid("action"),
      name: "Наступний Action",
      color: current.color,
      status: "active",
      progress: 0,
      meta: { entityType: "Action" }
    });

    try {
      if (parentId) {
        const order = ActionGraph.relationsFrom(graph, parentId, "decomposition").length;
        ActionGraph.addRelation(graph, { type: "decomposition", from: parentId, to: action.id, order, weight: 1 });
      }
      if (outgoing) ActionGraph.removeRelation(graph, outgoing.id);
      ActionGraph.addRelation(graph, { type: "sequence", from: current.id, to: action.id, order: 0 });
      if (following) ActionGraph.addRelation(graph, { type: "sequence", from: action.id, to: following.id, order: 0 });
      ensurePositions()[action.id] = { start, end: null, lane: 0, mergeTargetId: null };
      selectedActionId = action.id;
      await persistGraph("Наступний Action додано");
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
      try {
        ActionGraph.addRelation(graph, {
          type: "sequence",
          from: incoming.from,
          to: outgoing.to,
          order: Math.min(incoming.order, outgoing.order)
        });
      } catch (_) {
        // If reconnecting violates graph rules, keep the two valid remaining chains separate.
      }
    }
    selectedActionId = null;
    inspectorOpen = false;
    await persistGraph("Action видалено");
  }

  function decompositionDepth(actionId) {
    let depth = 0;
    let currentId = actionId;
    const seen = new Set();
    while (currentId && !seen.has(currentId)) {
      seen.add(currentId);
      currentId = ActionGraph.parentIdOf(graph, currentId);
      if (currentId) depth += 1;
    }
    return depth;
  }

  function branchDepth(branch) {
    let depth = 0;
    let current = branch;
    const seen = new Set();
    while (current?.parentId && !seen.has(current.id)) {
      seen.add(current.id);
      current = branchById(current.parentId);
      if (current) depth += 1;
    }
    return depth;
  }

  function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
    return aStart < bEnd - .001 && aEnd > bStart + .001;
  }

  function assignLanes() {
    const lanes = new Map();
    const occupied = new Map();
    const ordered = [...state.branches].sort((a, b) =>
      a.start - b.start || branchDepth(a) - branchDepth(b) || a.name.localeCompare(b.name, "uk")
    );

    ordered.forEach(branch => {
      const parentLane = branch.parentId ? lanes.get(branch.parentId) : 0;
      const preferred = Math.max(1, (parentLane || 0) + (branch.parentId ? 1 : 0));
      const end = branchEnd(branch);
      let lane = preferred;
      while ((occupied.get(lane) || []).some(interval =>
        intervalsOverlap(branch.start, end, interval.start, interval.end)
      )) lane += 1;
      lanes.set(branch.id, lane);
      if (!occupied.has(lane)) occupied.set(lane, []);
      occupied.get(lane).push({ start: branch.start, end });
    });

    geometry.lanes = lanes;
    geometry.maxLane = Math.max(1, ...lanes.values());
  }

  function calculateCanvasSize() {
    assignLanes();
    const actionCount = Math.max(1, graph.actions.length);
    const minimumWidth = 610 + geometry.maxLane * 30;
    geometry.width = Math.max(stage.clientWidth, minimumWidth, 920);
    geometry.height = Math.max(stage.clientHeight, actionCount * 38 + 180, state.duration * 72 + 150, 720);
    geometry.top = 70;
    geometry.bottom = geometry.height - 70;
    geometry.mainX = 162;
    const availableGraphWidth = Math.min(geometry.width * .48, geometry.width - 520);
    geometry.laneGap = clamp(availableGraphWidth / Math.max(1, geometry.maxLane), 18, 38);
    geometry.graphRight = geometry.mainX + geometry.maxLane * geometry.laneGap;
    geometry.labelX = Math.max(geometry.graphRight + 34, geometry.width * .61);
  }

  function timeY(time) {
    const duration = Math.max(.001, Number(state.duration) || 12);
    return geometry.top + clamp(Number(time) || 0, 0, duration) / duration * (geometry.bottom - geometry.top);
  }

  function yTime(y) {
    const ratio = (y - geometry.top) / Math.max(1, geometry.bottom - geometry.top);
    return clamp(ratio * state.duration, 0, state.duration);
  }

  function laneX(lane) {
    return geometry.mainX + lane * geometry.laneGap;
  }

  function roundedRect(x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }

  function trace(commands) {
    ctx.beginPath();
    commands.forEach(command => {
      if (command.op === "M") ctx.moveTo(command.x, command.y);
      if (command.op === "L") ctx.lineTo(command.x, command.y);
      if (command.op === "C") ctx.bezierCurveTo(command.c1x, command.c1y, command.c2x, command.c2y, command.x, command.y);
    });
  }

  function buildBranchGeometry(branch) {
    const lane = geometry.lanes.get(branch.id) || 1;
    const sourceLane = branch.parentId ? geometry.lanes.get(branch.parentId) || 0 : 0;
    const targetLane = branch.mergeTargetId ? geometry.lanes.get(branch.mergeTargetId) || 0 : 0;
    const startY = timeY(branch.start);
    const endY = timeY(branchEnd(branch));
    const sourceX = laneX(sourceLane);
    const railX = laneX(lane);
    const targetX = laneX(targetLane);
    const span = Math.max(1, endY - startY);
    const bend = clamp(span * .16, 16, 42);
    const commands = [{ op: "M", x: sourceX, y: startY }];
    commands.push({
      op: "C",
      c1x: sourceX, c1y: startY + bend * .38,
      c2x: railX, c2y: startY + bend * .62,
      x: railX, y: startY + bend
    });
    const open = branch.end == null;
    const railEnd = open ? endY : Math.max(startY + bend, endY - bend);
    commands.push({ op: "L", x: railX, y: railEnd });
    if (!open) {
      commands.push({
        op: "C",
        c1x: railX, c1y: railEnd + bend * .38,
        c2x: targetX, c2y: endY - bend * .38,
        x: targetX, y: endY
      });
    }
    return {
      branch,
      commands,
      railX,
      startPoint: { x: sourceX, y: startY },
      endPoint: { x: open ? railX : targetX, y: endY },
      open
    };
  }

  function cubicValue(p0, p1, p2, p3, t) {
    const mt = 1 - t;
    return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
  }

  function pointOnPathAtY(rendered, y) {
    let previous = null;
    for (const command of rendered.commands) {
      if (command.op === "M") {
        previous = { x: command.x, y: command.y };
        continue;
      }
      if (!previous) continue;
      const end = { x: command.x, y: command.y };
      if (y >= previous.y - .001 && y <= end.y + .001) {
        if (command.op === "L" || Math.abs(end.y - previous.y) < .001) {
          const t = Math.abs(end.y - previous.y) < .001 ? 1 : clamp((y - previous.y) / (end.y - previous.y), 0, 1);
          return { x: previous.x + (end.x - previous.x) * t, y };
        }
        let low = 0;
        let high = 1;
        for (let index = 0; index < 14; index += 1) {
          const middle = (low + high) / 2;
          const curveY = cubicValue(previous.y, command.c1y, command.c2y, end.y, middle);
          if (curveY < y) low = middle;
          else high = middle;
        }
        const t = (low + high) / 2;
        return { x: cubicValue(previous.x, command.c1x, command.c2x, end.x, t), y };
      }
      previous = end;
    }
    return previous;
  }

  function drawBackground() {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, geometry.width, geometry.height);
    ctx.save();
    ctx.strokeStyle = "#f1f1f3";
    ctx.lineWidth = 1;
    const ticks = Math.max(4, Math.round(state.duration));
    for (let index = 0; index <= ticks; index += 1) {
      const y = timeY(index / ticks * state.duration);
      ctx.beginPath();
      ctx.moveTo(24, y);
      ctx.lineTo(geometry.width - 24, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawMainTimeline() {
    const x = geometry.mainX;
    ctx.save();
    ctx.strokeStyle = "#1d1d1f";
    ctx.fillStyle = "#1d1d1f";
    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x, geometry.top - 18);
    ctx.lineTo(x, geometry.bottom - 12);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, geometry.bottom + 5);
    ctx.lineTo(x - 9, geometry.bottom - 12);
    ctx.lineTo(x + 9, geometry.bottom - 12);
    ctx.closePath();
    ctx.fill();
    ctx.font = "650 12px Inter, system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.fillText(state.timelineLabel || "Мій час — main", 24, geometry.top - 20);
    ctx.font = "600 10px Inter, system-ui, sans-serif";
    ctx.fillStyle = "#8a8a90";
    ctx.textBaseline = "top";
    ctx.fillText("ПОЧАТОК", 24, geometry.top - 8);
    ctx.fillText("ЗАРАЗ", 24, geometry.bottom - 10);
    ctx.restore();
  }

  function strokeBranch(rendered) {
    const selected = rendered.branch.actions.some(action => action.id === selectedActionId);
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (selected) {
      trace(rendered.commands);
      ctx.strokeStyle = `${rendered.branch.color}20`;
      ctx.lineWidth = 11;
      ctx.stroke();
    }
    trace(rendered.commands);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 6.5;
    ctx.stroke();
    trace(rendered.commands);
    ctx.strokeStyle = rendered.branch.color;
    ctx.lineWidth = selected ? 4 : 3;
    ctx.stroke();
    if (rendered.open) {
      ctx.beginPath();
      ctx.arc(rendered.endPoint.x, rendered.endPoint.y - 2, 6, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = rendered.branch.color;
      ctx.stroke();
    }
    ctx.restore();
  }

  function truncate(text, maxWidth, font) {
    ctx.font = font;
    if (ctx.measureText(text).width <= maxWidth) return text;
    let value = text;
    while (value.length > 1 && ctx.measureText(`${value}…`).width > maxWidth) value = value.slice(0, -1);
    return `${value}…`;
  }

  function distributeLabels(items, top, bottom, gap) {
    const sorted = [...items].sort((a, b) => a.desiredY - b.desiredY || a.name.localeCompare(b.name, "uk"));
    let previous = top - gap;
    sorted.forEach(item => {
      item.labelY = Math.max(item.desiredY, previous + gap);
      previous = item.labelY;
    });
    const overflow = sorted.length ? Math.max(0, sorted.at(-1).labelY - bottom) : 0;
    if (overflow) sorted.forEach(item => { item.labelY -= overflow; });
    for (let index = sorted.length - 2; index >= 0; index -= 1) {
      sorted[index].labelY = Math.min(sorted[index].labelY, sorted[index + 1].labelY - gap);
    }
    const underflow = sorted.length ? Math.max(0, top - sorted[0].labelY) : 0;
    if (underflow) sorted.forEach(item => { item.labelY += underflow; });
    return sorted;
  }

  function actionLayout() {
    const items = [];
    geometry.actionPoints.clear();
    geometry.rendered.forEach(rendered => {
      rendered.branch.actions.forEach(action => {
        const point = pointOnPathAtY(rendered, timeY(action.start)) || { x: rendered.railX, y: timeY(action.start) };
        geometry.actionPoints.set(action.id, point);
        items.push({
          action,
          branch: rendered.branch,
          point,
          desiredY: point.y,
          name: action.name
        });
      });
    });
    return distributeLabels(items, geometry.top, geometry.bottom, 27);
  }

  function branchLabelLayout() {
    const items = [...geometry.rendered.values()].map(rendered => ({
      rendered,
      name: rendered.branch.name,
      desiredY: rendered.startPoint.y
    }));
    return distributeLabels(items, geometry.top, geometry.bottom, 25);
  }

  function drawBlockingRelations() {
    ctx.save();
    ctx.strokeStyle = "rgba(82,82,88,.45)";
    ctx.fillStyle = "rgba(82,82,88,.65)";
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 5]);
    graph.relations.filter(relation => relation.type === "blocking").forEach(relation => {
      const from = geometry.actionPoints.get(relation.from);
      const to = geometry.actionPoints.get(relation.to);
      if (!from || !to) return;
      const middleY = (from.y + to.y) / 2;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.bezierCurveTo(from.x + 18, middleY, to.x - 18, middleY, to.x, to.y);
      ctx.stroke();
      const angle = Math.atan2(to.y - middleY, to.x - (to.x - 18));
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(to.x, to.y);
      ctx.lineTo(to.x - Math.cos(angle - .55) * 7, to.y - Math.sin(angle - .55) * 7);
      ctx.lineTo(to.x - Math.cos(angle + .55) * 7, to.y - Math.sin(angle + .55) * 7);
      ctx.closePath();
      ctx.fill();
      ctx.setLineDash([4, 5]);
    });
    ctx.restore();
  }

  function drawBranchLabels(items) {
    const font = "600 11px Inter, system-ui, sans-serif";
    items.forEach(item => {
      const color = item.rendered.branch.color;
      const text = truncate(item.name, 114, font);
      ctx.font = font;
      const width = Math.min(130, ctx.measureText(text).width + 18);
      const x = geometry.mainX - width - 18;
      const y = item.labelY - 11;
      ctx.save();
      if (Math.abs(item.labelY - item.desiredY) > 2) {
        ctx.strokeStyle = "#d6d6da";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + width, item.labelY);
        ctx.lineTo(geometry.mainX - 7, item.desiredY);
        ctx.stroke();
      }
      roundedRect(x, y, width, 22, 6);
      ctx.fillStyle = `${color}12`;
      ctx.fill();
      ctx.strokeStyle = `${color}55`;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, x + 9, item.labelY);
      ctx.restore();
    });
  }

  function drawActions(items) {
    const font = "600 12px Inter, system-ui, sans-serif";
    items.forEach(item => {
      const { action, branch, point, labelY } = item;
      const selected = action.id === selectedActionId;
      const blocked = ActionGraph.isBlocked(graph, action.id);
      const color = action.color || branch.color;
      const label = truncate(action.name, geometry.width - geometry.labelX - 32, font);
      ctx.save();
      if (Math.abs(labelY - point.y) > 2 || geometry.labelX - point.x > 20) {
        ctx.strokeStyle = selected ? `${color}88` : "#d8d8dc";
        ctx.lineWidth = selected ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(point.x + 7, point.y);
        ctx.bezierCurveTo(point.x + 20, point.y, geometry.labelX - 16, labelY, geometry.labelX - 6, labelY);
        ctx.stroke();
      }
      if (selected) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, 11, 0, Math.PI * 2);
        ctx.fillStyle = `${color}20`;
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(point.x, point.y, selected ? 6.2 : 5.2, 0, Math.PI * 2);
      ctx.fillStyle = blocked ? "#fff" : color;
      ctx.fill();
      ctx.lineWidth = blocked ? 2.4 : 1.4;
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.font = font;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = selected ? "#111113" : "#303034";
      ctx.fillText(label, geometry.labelX, labelY);
      const measured = ctx.measureText(label).width;
      geometry.hits.push({
        type: "action",
        actionId: action.id,
        projectId: branch.id,
        x: point.x,
        y: point.y,
        radius: 15,
        rect: { x: geometry.labelX - 8, y: labelY - 13, w: measured + 16, h: 26 }
      });
      ctx.restore();
    });
  }

  function positionToolbar() {
    const point = geometry.actionPoints.get(selectedActionId);
    if (!point || inspectorOpen) {
      ui.canvasToolbar.hidden = true;
      return;
    }
    ui.canvasToolbar.hidden = false;
    const toolbarWidth = ui.canvasToolbar.offsetWidth || 108;
    ui.canvasToolbar.style.left = `${clamp(point.x, toolbarWidth / 2 + 8, geometry.width - toolbarWidth / 2 - 8)}px`;
    ui.canvasToolbar.style.top = `${Math.max(48, point.y - 13)}px`;
  }

  function draw() {
    if (!state || !geometry.width || !geometry.height) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, geometry.width, geometry.height);
    geometry.hits = [];
    geometry.rendered.clear();
    drawBackground();
    drawMainTimeline();
    [...state.branches]
      .sort((a, b) => branchDepth(a) - branchDepth(b) || a.start - b.start)
      .forEach(branch => {
        const rendered = buildBranchGeometry(branch);
        geometry.rendered.set(branch.id, rendered);
        strokeBranch(rendered);
      });
    const actions = actionLayout();
    drawBlockingRelations();
    drawBranchLabels(branchLabelLayout());
    drawActions(actions);
    positionToolbar();
  }

  function resizeCanvas() {
    if (!state || !graph) return;
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      calculateCanvasSize();
      dpr = clamp(window.devicePixelRatio || 1, 1, 2);
      canvas.width = Math.round(geometry.width * dpr);
      canvas.height = Math.round(geometry.height * dpr);
      canvas.style.width = `${geometry.width}px`;
      canvas.style.height = `${geometry.height}px`;
      draw();
    });
  }

  function pointFromEvent(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function hitTest(point) {
    for (let index = geometry.hits.length - 1; index >= 0; index -= 1) {
      const hit = geometry.hits[index];
      if (hit.rect && point.x >= hit.rect.x && point.x <= hit.rect.x + hit.rect.w && point.y >= hit.rect.y && point.y <= hit.rect.y + hit.rect.h) return hit;
      if (Math.hypot(point.x - hit.x, point.y - hit.y) <= hit.radius) return hit;
    }
    return null;
  }

  function sequenceBounds(actionId) {
    const branch = branchForAction(actionId);
    if (!branch) return { min: 0, max: state.duration };
    const index = branch.actions.findIndex(action => action.id === actionId);
    const previous = branch.actions[index - 1];
    const next = branch.actions[index + 1];
    return {
      min: previous ? previous.start + .25 : 0,
      max: next ? next.start - .25 : state.duration
    };
  }

  canvas.addEventListener("pointerdown", event => {
    const point = pointFromEvent(event);
    const hit = hitTest(point);
    if (!hit) {
      selectAction(null);
      return;
    }
    selectAction(hit.actionId);
    drag = { actionId: hit.actionId, pointerId: event.pointerId, moved: false, startY: point.y };
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = "grabbing";
  });

  canvas.addEventListener("pointermove", event => {
    const point = pointFromEvent(event);
    if (!drag) {
      canvas.style.cursor = hitTest(point) ? "grab" : "default";
      return;
    }
    if (Math.abs(point.y - drag.startY) > 3) drag.moved = true;
    const bounds = sequenceBounds(drag.actionId);
    const start = clamp(roundQuarter(yTime(point.y)), bounds.min, Math.max(bounds.min, bounds.max));
    const positions = ensurePositions();
    positions[drag.actionId] ||= { start: 0, end: null, lane: 0, mergeTargetId: null };
    positions[drag.actionId].start = start;
    const branch = branchForAction(drag.actionId);
    const projected = branch?.actions.find(action => action.id === drag.actionId);
    if (projected) projected.start = start;
    if (branch && branch.actions[0]?.id === drag.actionId) branch.start = start;
    draw();
  });

  async function finishDrag(event) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const moved = drag.moved;
    drag = null;
    canvas.style.cursor = "default";
    if (moved) await persistGraph("Позицію оновлено");
  }

  canvas.addEventListener("pointerup", finishDrag);
  canvas.addEventListener("pointercancel", finishDrag);
  canvas.addEventListener("dblclick", event => {
    const hit = hitTest(pointFromEvent(event));
    if (hit) selectAction(hit.actionId, { openInspector: true });
  });

  ui.addRoot.addEventListener("click", addRootAction);
  ui.addChild.addEventListener("click", addChildAction);
  ui.addNext.addEventListener("click", addNextAction);
  ui.canvasChild.addEventListener("click", addChildAction);
  ui.canvasNext.addEventListener("click", addNextAction);
  ui.canvasDetails.addEventListener("click", () => {
    if (!selectedAction()) return;
    inspectorOpen = true;
    refreshInspector();
    resizeCanvas();
  });
  ui.closeInspector.addEventListener("click", () => {
    inspectorOpen = false;
    refreshInspector();
    resizeCanvas();
  });
  ui.remove.addEventListener("click", removeSelectedAction);

  function updateSelected(patch) {
    const action = selectedAction();
    if (!action) return;
    ActionGraph.updateAction(graph, action.id, patch);
    state = GraphProjections.branches(graph);
    scheduleSave();
    draw();
  }

  ui.name.addEventListener("input", () => updateSelected({ name: ui.name.value || "Без назви" }));
  ui.result.addEventListener("input", () => updateSelected({ result: ui.result.value }));
  ui.notes.addEventListener("input", () => updateSelected({ notes: ui.notes.value }));

  window.addEventListener("keydown", event => {
    const editing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
    if (!editing && (event.key === "Delete" || event.key === "Backspace") && selectedAction()) {
      event.preventDefault();
      removeSelectedAction();
    }
    if (!editing && event.key === "Escape") selectAction(null);
    if (!editing && event.key.toLowerCase() === "n" && !event.ctrlKey && !event.metaKey) addRootAction();
  });

  const observer = new ResizeObserver(resizeCanvas);
  observer.observe(stage);

  (async () => {
    graph = await WorkspaceStore.loadGraph();
    state = GraphProjections.branches(graph);
    refreshInspector();
    resizeCanvas();
  })();
})();
