(async () => {
  "use strict";

  const viewport = document.getElementById("boardViewport");
  const canvas = document.getElementById("boardCanvas");
  const cardsLayer = document.getElementById("boardCards");
  const inspector = document.getElementById("inspector");
  const empty = document.getElementById("empty");
  const fitButtons = [document.getElementById("fitButton"), document.getElementById("topFit")];
  const context = canvas.getContext("2d");

  const STATUS_LABELS = { planned: "Заплановано", active: "Активний", completed: "Завершено", paused: "Призупинено" };
  const view = { zoom: 1, panX: 0, panY: 0 };
  const cardElements = new Map();
  let graph = await WorkspaceStore.loadGraph();
  let layout = BoardLayout.build(graph);
  let selectedId = null;
  let hoveredId = null;
  let pan = null;
  let saveTimer = null;

  function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(maximum, value));
  }

  function action(id) {
    return ActionGraph.actionById(graph, id);
  }

  function screenPoint(item) {
    return { x: item.x * view.zoom + view.panX, y: item.y * view.zoom + view.panY };
  }

  function screenRect(item) {
    const center = screenPoint(item);
    const width = item.width * view.zoom;
    const height = item.height * view.zoom;
    return {
      x: center.x, y: center.y, width, height,
      left: center.x - width / 2, right: center.x + width / 2,
      top: center.y - height / 2, bottom: center.y + height / 2
    };
  }

  function prepareCanvas() {
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    return { width, height };
  }

  function selectedNeighborhood() {
    if (!selectedId) return null;
    const ids = new Set([selectedId]);
    graph.relations.forEach(relation => {
      if (relation.from === selectedId) ids.add(relation.to);
      if (relation.to === selectedId) ids.add(relation.from);
    });
    let parentId = GraphProjections.parentId(graph, selectedId);
    while (parentId) {
      ids.add(parentId);
      parentId = GraphProjections.parentId(graph, parentId);
    }
    return ids;
  }

  function relationIsHot(relation) {
    const focusId = hoveredId || selectedId;
    return Boolean(focusId && (relation.from === focusId || relation.to === focusId));
  }

  function traceHorizontalCurve(start, end) {
    const distance = Math.max(34, Math.abs(end.x - start.x) * .46);
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.bezierCurveTo(start.x + distance, start.y, end.x - distance, end.y, end.x, end.y);
  }

  function traceVerticalCurve(start, end) {
    const distance = Math.max(28, Math.abs(end.y - start.y) * .48);
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.bezierCurveTo(start.x, start.y + distance, end.x, end.y - distance, end.x, end.y);
  }

  function arrowHead(point, color, angle = 0) {
    context.save();
    context.translate(point.x, point.y);
    context.rotate(angle);
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(-7, -4);
    context.lineTo(-7, 4);
    context.closePath();
    context.fill();
    context.restore();
  }

  function blockMarker(point, color) {
    context.save();
    context.strokeStyle = color;
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(point.x, point.y - 7);
    context.lineTo(point.x, point.y + 7);
    context.stroke();
    context.restore();
  }

  function drawGuides(size) {
    const xValues = [...new Set(layout.nodes.map(item => item.x))];
    const yValues = [...new Set(layout.nodes.map(item => item.y))];
    context.save();
    context.strokeStyle = "rgba(42,42,46,.065)";
    context.lineWidth = 1;
    context.setLineDash([2, 6]);
    xValues.forEach(value => {
      const x = value * view.zoom + view.panX;
      if (x < -20 || x > size.width + 20) return;
      context.beginPath(); context.moveTo(x, 0); context.lineTo(x, size.height); context.stroke();
    });
    yValues.forEach(value => {
      const y = value * view.zoom + view.panY;
      if (y < -20 || y > size.height + 20) return;
      context.beginPath(); context.moveTo(0, y); context.lineTo(size.width, y); context.stroke();
    });
    context.restore();
  }

  function drawDecomposition(relation, fromRect, toRect, hot) {
    const start = { x: fromRect.x, y: fromRect.bottom };
    const end = { x: toRect.x, y: toRect.top };
    context.save();
    context.strokeStyle = hot ? "rgba(70,70,76,.72)" : "rgba(90,90,98,.24)";
    context.lineWidth = hot ? 2.2 : 1.35;
    traceVerticalCurve(start, end);
    context.stroke();
    context.restore();
  }

  function drawSequence(relation, fromRect, toRect, hot) {
    const source = action(relation.from);
    const forward = toRect.x >= fromRect.x;
    const start = { x: forward ? fromRect.right : fromRect.left, y: fromRect.y };
    const end = { x: forward ? toRect.left : toRect.right, y: toRect.y };
    const color = source?.color || "#6e5ce6";
    context.save();
    context.strokeStyle = color;
    context.globalAlpha = hot ? .96 : .58;
    context.lineWidth = hot ? 2.5 : 1.8;
    traceHorizontalCurve(start, end);
    context.stroke();
    arrowHead(end, color, forward ? 0 : Math.PI);
    context.restore();
  }

  function drawBlocking(relation, fromRect, toRect, hot) {
    const forward = toRect.x >= fromRect.x;
    const start = { x: forward ? fromRect.right : fromRect.left, y: fromRect.y };
    const end = { x: forward ? toRect.left : toRect.right, y: toRect.y };
    const color = "#e5484d";
    const bend = clamp(Math.abs(end.x - start.x) * .28, 36, 110);
    context.save();
    context.strokeStyle = color;
    context.globalAlpha = hot ? .95 : .55;
    context.lineWidth = hot ? 2.4 : 1.7;
    context.setLineDash([6, 5]);
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.bezierCurveTo(start.x + (forward ? bend : -bend), start.y, end.x - (forward ? bend : -bend), end.y, end.x, end.y);
    context.stroke();
    context.setLineDash([]);
    blockMarker(end, color);
    context.restore();
  }

  function drawRelations() {
    const size = prepareCanvas();
    drawGuides(size);
    const relations = [...graph.relations].sort((a, b) => {
      const priority = { decomposition: 0, sequence: 1, blocking: 2 };
      return priority[a.type] - priority[b.type];
    });
    relations.forEach(relation => {
      const fromItem = layout.itemById.get(relation.from);
      const toItem = layout.itemById.get(relation.to);
      if (!fromItem || !toItem) return;
      const fromRect = screenRect(fromItem);
      const toRect = screenRect(toItem);
      const hot = relationIsHot(relation);
      if (relation.type === "decomposition") drawDecomposition(relation, fromRect, toRect, hot);
      else if (relation.type === "sequence") drawSequence(relation, fromRect, toRect, hot);
      else drawBlocking(relation, fromRect, toRect, hot);
    });
  }

  function createCard(item) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "board-card";
    element.dataset.actionId = item.id;
    element.innerHTML = '<span class="node-dot"></span><span class="node-name"></span><span class="node-progress"></span>';
    element.addEventListener("click", event => {
      event.stopPropagation();
      selectedId = selectedId === item.id ? null : item.id;
      render();
    });
    element.addEventListener("pointerenter", () => { hoveredId = item.id; drawRelations(); });
    element.addEventListener("pointerleave", () => { if (hoveredId === item.id) hoveredId = null; drawRelations(); });
    cardsLayer.appendChild(element);
    cardElements.set(item.id, element);
    return element;
  }

  function renderCards() {
    const validIds = new Set(layout.nodes.map(item => item.id));
    cardElements.forEach((element, id) => {
      if (!validIds.has(id)) { element.remove(); cardElements.delete(id); }
    });
    const neighborhood = selectedNeighborhood();
    layout.nodes.forEach(item => {
      const current = action(item.id);
      if (!current) return;
      const element = cardElements.get(item.id) || createCard(item);
      const point = screenPoint(item);
      element.style.left = `${point.x}px`;
      element.style.top = `${point.y}px`;
      element.style.setProperty("--node-scale", view.zoom);
      element.style.setProperty("--node-color", current.color);
      element.classList.toggle("root", item.depth === 0);
      element.classList.toggle("selected", selectedId === item.id);
      element.classList.toggle("muted", Boolean(neighborhood && !neighborhood.has(item.id)));
      element.querySelector(".node-name").textContent = current.name;
      element.querySelector(".node-progress").textContent = `${Math.round(current.progress)}%`;
      element.title = current.name;
      element.setAttribute("aria-pressed", String(selectedId === item.id));
    });
  }

  function pathFor(actionId) {
    const names = [];
    let currentId = actionId;
    while (currentId) {
      const current = action(currentId);
      if (!current) break;
      names.unshift(current.name);
      currentId = GraphProjections.parentId(graph, currentId);
    }
    return names.join("  /  ");
  }

  function renderInspector() {
    const current = selectedId ? action(selectedId) : null;
    inspector.hidden = !current;
    if (!current) return;
    inspector.style.setProperty("--selected-color", current.color);
    document.getElementById("inspectorTitle").textContent = current.name;
    document.getElementById("inspectorPath").textContent = pathFor(current.id);
    document.getElementById("inspectorStatus").textContent = STATUS_LABELS[current.status] || current.status;
    const counts = { decomposition: 0, sequence: 0, blocking: 0 };
    graph.relations.forEach(relation => {
      if (relation.from === current.id || relation.to === current.id) counts[relation.type] += 1;
    });
    document.getElementById("inspectorRelations").textContent = `↓ ${counts.decomposition}  ·  → ${counts.sequence}  ·  ⊣ ${counts.blocking}`;
    document.getElementById("inspectorProgress").value = current.progress;
    document.getElementById("inspectorProgressValue").textContent = `${Math.round(current.progress)}%`;
  }

  function render() {
    empty.hidden = layout.nodes.length > 0;
    drawRelations();
    renderCards();
    renderInspector();
  }

  function fitView() {
    if (!layout.nodes.length) { view.zoom = 1; view.panX = 0; view.panY = 0; render(); return; }
    const bounds = layout.bounds;
    const paddingX = Math.min(120, viewport.clientWidth * .1);
    const paddingY = Math.min(90, viewport.clientHeight * .11);
    const usableWidth = Math.max(120, viewport.clientWidth - paddingX * 2);
    const usableHeight = Math.max(120, viewport.clientHeight - paddingY * 2);
    view.zoom = clamp(Math.min(usableWidth / bounds.width, usableHeight / bounds.height), .3, 1.12);
    view.panX = viewport.clientWidth / 2 - bounds.centerX * view.zoom;
    view.panY = viewport.clientHeight / 2 - bounds.centerY * view.zoom;
    render();
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        graph = await WorkspaceStore.saveGraph(graph);
      } catch (error) {
        console.warn(error.message || "Не вдалося зберегти зміни");
        graph = await WorkspaceStore.loadGraph();
      }
      layout = BoardLayout.build(graph);
      if (selectedId && !action(selectedId)) selectedId = null;
      render();
    }, 160);
  }

  viewport.addEventListener("pointerdown", event => {
    if (event.button !== 0 || event.target.closest(".board-card")) return;
    selectedId = null;
    pan = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, panX: view.panX, panY: view.panY };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add("is-panning");
    render();
  });
  viewport.addEventListener("pointermove", event => {
    if (!pan || pan.pointerId !== event.pointerId) return;
    view.panX = pan.panX + event.clientX - pan.startX;
    view.panY = pan.panY + event.clientY - pan.startY;
    render();
  });
  function endPan(event) {
    if (!pan || pan.pointerId !== event.pointerId) return;
    pan = null;
    viewport.classList.remove("is-panning");
  }
  viewport.addEventListener("pointerup", endPan);
  viewport.addEventListener("pointercancel", endPan);
  viewport.addEventListener("dblclick", event => { if (!event.target.closest(".board-card")) fitView(); });
  viewport.addEventListener("wheel", event => {
    event.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const pointerX = event.clientX - rect.left;
    const pointerY = event.clientY - rect.top;
    const worldX = (pointerX - view.panX) / view.zoom;
    const worldY = (pointerY - view.panY) / view.zoom;
    const factor = Math.exp(-event.deltaY * .00135);
    view.zoom = clamp(view.zoom * factor, .24, 1.8);
    view.panX = pointerX - worldX * view.zoom;
    view.panY = pointerY - worldY * view.zoom;
    render();
  }, { passive: false });

  fitButtons.forEach(button => button.addEventListener("click", fitView));
  document.getElementById("inspectorClose").addEventListener("click", () => { selectedId = null; render(); });
  document.getElementById("inspectorProgress").addEventListener("input", event => {
    if (!selectedId) return;
    const progress = Number(event.target.value);
    ActionGraph.updateAction(graph, selectedId, { progress });
    document.getElementById("inspectorProgressValue").textContent = `${progress}%`;
    const element = cardElements.get(selectedId);
    if (element) element.querySelector(".node-progress").textContent = `${progress}%`;
    scheduleSave();
  });
  window.addEventListener("keydown", event => {
    if (event.key === "Escape" && selectedId) { selectedId = null; render(); }
    if (event.key === "0" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); fitView(); }
  });

  const resizeObserver = new ResizeObserver(() => fitView());
  resizeObserver.observe(viewport);
  requestAnimationFrame(fitView);
})();
