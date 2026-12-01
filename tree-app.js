(async () => {
  "use strict";

  const stage = document.getElementById("stage");
  const viewport = document.getElementById("treeViewport");
  const canvas = document.getElementById("treeCanvas");
  const ctx = canvas.getContext("2d");
  const nodesLayer = document.getElementById("treeNodes");
  const inspector = document.getElementById("inspector");
  const empty = document.getElementById("empty");

  let graph = await WorkspaceStore.loadGraph({ duration: 12, timelineLabel: "Мій простір" });
  let workspace = WorkspaceStore.graphToLegacyWorkspace(graph);
  let branchState = WorkspaceStore.toBranchState(workspace);
  let branchById = new Map(branchState.branches.map(branch => [branch.id, branch]));
  let layout = null;
  let itemById = new Map();
  let nodeById = new Map();
  let parentById = new Map();
  let selectedId = null;
  let saveTimer = null;
  let resizeFrame = null;
  let hasFitted = false;
  let dragState = null;
  let panState = null;
  const view = { zoom: 1, panX: 0, panY: 0 };

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function walk(node, callback, parent = null, depth = 0) {
    callback(node, parent, depth);
    (node.children || []).forEach(child => walk(child, callback, node, depth + 1));
  }

  function rebuildMaps() {
    nodeById = new Map();
    parentById = new Map();
    walk(workspace.root, (node, parent) => {
      nodeById.set(node.id, node);
      if (parent) parentById.set(node.id, parent);
    });
  }

  function nodeProgress(node) {
    if (!node.children.length) return clamp(Number(node.progress) || 0, 0, 100);
    const total = node.children.reduce((sum, child) => sum + Math.max(.001, child.weight), 0) || 1;
    return node.children.reduce(
      (sum, child) => sum + nodeProgress(child) * Math.max(.001, child.weight),
      0
    ) / total;
  }

  function stageCenter() {
    return {
      x: stage.clientWidth / 2 + view.panX,
      y: stage.clientHeight / 2 + view.panY
    };
  }

  function screenPoint(item) {
    const center = stageCenter();
    return {
      x: center.x + item.x * view.zoom,
      y: center.y + item.y * view.zoom
    };
  }

  function prepareCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, viewport.clientWidth);
    const height = Math.max(1, viewport.clientHeight);
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);

    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
  }

  function rectangleEdge(from, toward, width, height) {
    const dx = toward.x - from.x;
    const dy = toward.y - from.y;
    if (!dx && !dy) return { ...from };
    const scale = 1 / Math.max(
      Math.abs(dx) / Math.max(1, width / 2),
      Math.abs(dy) / Math.max(1, height / 2)
    );
    return { x: from.x + dx * scale, y: from.y + dy * scale };
  }

  function relatedIds(id) {
    if (!id) return null;
    const ids = new Set([id]);
    let parent = parentById.get(id);
    while (parent && parent.id !== workspace.root.id) {
      ids.add(parent.id);
      parent = parentById.get(parent.id);
    }
    const selected = nodeById.get(id);
    if (selected) walk(selected, node => ids.add(node.id));
    graph.relations.forEach(relation => {
      if (relation.from === id) ids.add(relation.to);
      if (relation.to === id) ids.add(relation.from);
    });
    return ids;
  }

  function vector(angle) {
    return { x: Math.cos(angle), y: Math.sin(angle) };
  }

  function pointOffset(point, direction, distance) {
    return {
      x: point.x + direction.x * distance,
      y: point.y + direction.y * distance
    };
  }

  function pointDistance(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  function curveGeometry(fromItem, toItem, bend = 0) {
    const fromCenter = screenPoint(fromItem);
    const toCenter = screenPoint(toItem);
    const start = rectangleEdge(
      fromCenter,
      toCenter,
      fromItem.size.width * view.zoom,
      fromItem.size.height * view.zoom
    );
    const end = rectangleEdge(
      toCenter,
      fromCenter,
      toItem.size.width * view.zoom,
      toItem.size.height * view.zoom
    );
    const distance = pointDistance(start, end);
    const handle = Math.max(24, distance * .38);
    const c1 = pointOffset(start, vector(fromItem.angle), handle);
    const c2 = pointOffset(end, vector(toItem.angle), -handle);

    if (bend) {
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const length = Math.max(1, Math.hypot(dx, dy));
      const normal = { x: -dy / length, y: dx / length };
      c1.x += normal.x * bend;
      c1.y += normal.y * bend;
      c2.x += normal.x * bend;
      c2.y += normal.y * bend;
    }

    return { start, c1, c2, end };
  }

  function curvePath(curve) {
    const path = new Path2D();
    path.moveTo(curve.start.x, curve.start.y);
    path.bezierCurveTo(
      curve.c1.x,
      curve.c1.y,
      curve.c2.x,
      curve.c2.y,
      curve.end.x,
      curve.end.y
    );
    return path;
  }

  function drawArrow(curve, color) {
    const angle = Math.atan2(curve.end.y - curve.c2.y, curve.end.x - curve.c2.x);
    const size = 6;
    ctx.beginPath();
    ctx.moveTo(curve.end.x, curve.end.y);
    ctx.lineTo(
      curve.end.x - Math.cos(angle - .55) * size,
      curve.end.y - Math.sin(angle - .55) * size
    );
    ctx.moveTo(curve.end.x, curve.end.y);
    ctx.lineTo(
      curve.end.x - Math.cos(angle + .55) * size,
      curve.end.y - Math.sin(angle + .55) * size
    );
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function drawBlockMarker(curve, color) {
    const angle = Math.atan2(curve.end.y - curve.c2.y, curve.end.x - curve.c2.x);
    const normal = angle + Math.PI / 2;
    const size = 5;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(
      curve.end.x + Math.cos(normal) * size,
      curve.end.y + Math.sin(normal) * size
    );
    ctx.lineTo(
      curve.end.x - Math.cos(normal) * size,
      curve.end.y - Math.sin(normal) * size
    );
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  function drawDecomposition() {
    const related = relatedIds(selectedId);
    layout.nodes.forEach(parentItem => {
      parentItem.children.forEach(childItem => {
        const isRelated = !related
          || related.has(parentItem.node.id)
          || related.has(childItem.node.id);
        ctx.save();
        ctx.strokeStyle = "rgba(60,60,67,.48)";
        ctx.lineWidth = isRelated ? 1.6 : 1.2;
        ctx.globalAlpha = isRelated ? 1 : .11;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke(curvePath(curveGeometry(parentItem, childItem)));
        ctx.restore();
      });
    });
  }

  function drawGraphRelations(type) {
    const color = type === "sequence" ? "#3478f6" : "#ff453a";
    const bend = type === "sequence" ? 9 : -9;

    graph.relations
      .filter(relation => relation.type === type)
      .forEach(relation => {
        const fromItem = itemById.get(relation.from);
        const toItem = itemById.get(relation.to);
        if (!fromItem || !toItem) return;

        const involved = selectedId === relation.from || selectedId === relation.to;
        const curve = curveGeometry(fromItem, toItem, bend);
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = involved ? 2.2 : 1.4;
        ctx.globalAlpha = selectedId
          ? involved ? .95 : .055
          : type === "sequence" ? .38 : .24;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        if (type === "blocking") ctx.setLineDash([6, 5]);
        ctx.stroke(curvePath(curve));
        if (type === "sequence") drawArrow(curve, color);
        else drawBlockMarker(curve, color);
        ctx.restore();
      });
  }

  function renderLinks() {
    prepareCanvas();
    if (!layout) return;
    drawDecomposition();
    drawGraphRelations("sequence");
    drawGraphRelations("blocking");
  }

  function createNodeElement(item) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tree-node";
    button.dataset.nodeId = item.node.id;
    button.setAttribute("aria-label", item.node.name);
    button.innerHTML = '<span class="tree-grip" aria-hidden="true"></span><span class="tree-label"></span>';
    return button;
  }

  function renderNodes() {
    if (!layout) return;
    const related = relatedIds(selectedId);
    const existing = new Map(
      [...nodesLayer.querySelectorAll(".tree-node")].map(element => [element.dataset.nodeId, element])
    );
    const active = new Set();

    layout.nodes.forEach(item => {
      const id = item.node.id;
      active.add(id);
      let element = existing.get(id);
      if (!element) {
        element = createNodeElement(item);
        nodesLayer.appendChild(element);
      }

      const point = screenPoint(item);
      element.querySelector(".tree-label").textContent = item.node.name;
      element.title = item.node.name;
      element.style.left = `${point.x}px`;
      element.style.top = `${point.y}px`;
      element.style.width = `${item.size.width}px`;
      element.style.height = `${item.size.height}px`;
      element.style.setProperty("--node-scale", view.zoom);
      element.dataset.depth = item.depth;
      element.classList.toggle("is-leaf", item.children.length === 0);
      element.classList.remove("depth-1", "depth-2", "depth-3");
      element.classList.add(`depth-${Math.min(item.depth, 3)}`);
      const naturalFontSize = item.depth === 1 ? (layout.compact ? 13 : 15) : item.depth === 2 ? 13 : 12;
      const screenFontSize = clamp(naturalFontSize * view.zoom, 10, naturalFontSize);
      element.style.setProperty("--label-size", `${screenFontSize / view.zoom}px`);
      element.classList.toggle("is-root", item.depth === 1);
      element.classList.toggle("is-selected", selectedId === id);
      element.classList.toggle("is-muted", Boolean(related) && !related.has(id));
    });

    existing.forEach((element, id) => {
      if (!active.has(id)) element.remove();
    });
  }

  function renderAll() {
    renderLinks();
    renderNodes();
  }

  function fitView(animate = true) {
    if (!layout) return;
    viewport.classList.toggle("without-motion", !animate);
    const padding = layout.compact ? 34 : 76;
    const usableWidth = Math.max(120, stage.clientWidth - padding * 2);
    const usableHeight = Math.max(120, stage.clientHeight - padding * 2);
    view.zoom = clamp(
      Math.min(usableWidth / layout.bounds.width, usableHeight / layout.bounds.height),
      .34,
      1.08
    );
    view.panX = -layout.bounds.centerX * view.zoom;
    view.panY = -layout.bounds.centerY * view.zoom;
    renderAll();
    requestAnimationFrame(() => viewport.classList.remove("without-motion"));
  }

  function rebuildScene({ fit = false } = {}) {
    rebuildMaps();
    layout = RadialForestLayout.build(
      workspace.root,
      Math.max(1, stage.clientWidth),
      Math.max(1, stage.clientHeight)
    );
    itemById = new Map(layout.nodes.map(item => [item.node.id, item]));
    empty.hidden = layout.nodes.length > 0;
    if (fit || !hasFitted) {
      hasFitted = true;
      fitView(false);
    } else {
      renderAll();
    }
  }

  function pathFor(node) {
    const names = [];
    let current = node;
    while (current && current.id !== workspace.root.id) {
      names.unshift(current.name);
      current = parentById.get(current.id);
    }
    names.unshift(workspace.root.name);
    return names.length > 2 ? `${names[0]} · ${names[names.length - 2]}` : names[0];
  }

  function updateInspector() {
    const node = nodeById.get(selectedId);
    inspector.hidden = !node;
    if (!node) return;
    const parent = parentById.get(node.id);
    const branch = branchById.get(node.id);
    const progress = Math.round(nodeProgress(node));
    document.getElementById("inspectorDot").style.background = "#8e8e93";
    document.getElementById("inspectorName").textContent = node.name;
    document.getElementById("inspectorPath").textContent = pathFor(node);
    document.getElementById("inspectorState").textContent = branch?.end == null ? "відкрита" : "завершена";
    document.getElementById("inspectorNext").textContent = node.next ? `Далі: ${node.next}` : "";
    document.getElementById("inspectorNext").hidden = !node.next;

    const importance = Math.round(node.weight || 0);
    const importanceRange = document.getElementById("importanceRange");
    importanceRange.value = importance;
    importanceRange.disabled = !parent || parent.children.length < 2;
    document.getElementById("importanceValue").value = `${importance}%`;

    const progressRange = document.getElementById("progressRange");
    progressRange.value = progress;
    progressRange.disabled = node.children.length > 0;
    document.getElementById("progressValue").value = `${progress}%`;
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        workspace = await WorkspaceStore.save(workspace);
        graph = await WorkspaceStore.loadGraph();
      } catch (error) {
        graph = await WorkspaceStore.loadGraph();
        workspace = WorkspaceStore.graphToLegacyWorkspace(graph);
        console.warn(error.message || "Нелогічний зв’язок");
      }
      branchState = WorkspaceStore.toBranchState(workspace);
      branchById = new Map(branchState.branches.map(branch => [branch.id, branch]));
      if (selectedId && !branchById.has(selectedId)) selectedId = null;
      rebuildScene();
      updateInspector();
    }, 160);
  }

  function setImportance(node, nextValue) {
    const parent = parentById.get(node.id);
    if (!parent || parent.children.length < 2) return;
    const siblings = parent.children.filter(child => child.id !== node.id);
    const value = clamp(nextValue, 1, 95);
    const remaining = 100 - value;
    const total = siblings.reduce((sum, sibling) => sum + Math.max(.001, sibling.weight), 0) || siblings.length;
    node.weight = value;
    siblings.forEach(sibling => {
      sibling.weight = Math.max(.001, sibling.weight) / total * remaining;
    });
    scheduleSave();
  }

  function containsNode(root, candidateId) {
    let found = false;
    walk(root, node => {
      if (node.id === candidateId) found = true;
    });
    return found;
  }

  function validDropTarget(sourceId, targetId) {
    if (!sourceId || !targetId || sourceId === targetId) return false;
    const source = nodeById.get(sourceId);
    return Boolean(source) && !containsNode(source, targetId);
  }

  function rebalanceChildren(parent) {
    if (!parent?.children?.length) return;
    const total = parent.children.reduce(
      (sum, child) => sum + Math.max(.001, Number(child.weight) || 0),
      0
    );
    if (total <= .001) {
      const equal = 100 / parent.children.length;
      parent.children.forEach(child => { child.weight = equal; });
      return;
    }
    parent.children.forEach(child => {
      child.weight = Math.max(.001, Number(child.weight) || 0) / total * 100;
    });
  }

  function moveNode(sourceId, targetId = null) {
    const source = nodeById.get(sourceId);
    const oldParent = parentById.get(sourceId);
    const nextParent = targetId ? nodeById.get(targetId) : workspace.root;
    if (!source || !oldParent || !nextParent || oldParent.id === nextParent.id) return false;
    if (targetId && !validDropTarget(sourceId, targetId)) return false;
    const oldIndex = oldParent.children.findIndex(child => child.id === sourceId);
    if (oldIndex < 0) return false;
    oldParent.children.splice(oldIndex, 1);
    nextParent.children.push(source);
    rebalanceChildren(oldParent);
    rebalanceChildren(nextParent);
    rebuildScene();
    scheduleSave();
    return true;
  }

  function clearDropTarget() {
    nodesLayer.querySelectorAll(".is-drop-target").forEach(element => {
      element.classList.remove("is-drop-target");
    });
  }

  nodesLayer.addEventListener("pointerdown", event => {
    const element = event.target.closest(".tree-node");
    if (!element || event.button !== 0) return;
    event.preventDefault();
    const sourceId = element.dataset.nodeId;
    const item = itemById.get(sourceId);
    if (!item) return;
    const point = screenPoint(item);
    dragState = {
      pointerId: event.pointerId,
      sourceId,
      element,
      startX: event.clientX,
      startY: event.clientY,
      nodeX: point.x,
      nodeY: point.y,
      sourceBounds: element.getBoundingClientRect(),
      moved: false,
      overNode: false,
      targetId: null
    };
    element.setPointerCapture(event.pointerId);
  });

  viewport.addEventListener("pointerdown", event => {
    if (event.target.closest(".tree-node") || event.button !== 0) return;
    panState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      panX: view.panX,
      panY: view.panY
    };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add("is-panning");
  });

  viewport.addEventListener("pointermove", event => {
    if (dragState && dragState.pointerId === event.pointerId) {
      const dx = event.clientX - dragState.startX;
      const dy = event.clientY - dragState.startY;
      if (Math.hypot(dx, dy) > 4) dragState.moved = true;
      if (!dragState.moved) return;
      dragState.element.classList.add("is-dragging");
      dragState.element.style.left = `${dragState.nodeX + dx}px`;
      dragState.element.style.top = `${dragState.nodeY + dy}px`;
      clearDropTarget();
      const hovered = document.elementFromPoint(event.clientX, event.clientY)?.closest(".tree-node");
      const candidateId = hovered?.dataset.nodeId || null;
      const bounds = dragState.sourceBounds;
      const overSourceOrigin = event.clientX >= bounds.left
        && event.clientX <= bounds.right
        && event.clientY >= bounds.top
        && event.clientY <= bounds.bottom;
      dragState.overNode = Boolean(candidateId) || overSourceOrigin;
      dragState.targetId = validDropTarget(dragState.sourceId, candidateId) ? candidateId : null;
      if (dragState.targetId) hovered.classList.add("is-drop-target");
      return;
    }

    if (panState && panState.pointerId === event.pointerId) {
      view.panX = panState.panX + event.clientX - panState.startX;
      view.panY = panState.panY + event.clientY - panState.startY;
      renderAll();
    }
  });

  viewport.addEventListener("pointerup", event => {
    if (dragState && dragState.pointerId === event.pointerId) {
      const { sourceId, targetId, moved, overNode, element } = dragState;
      element.classList.remove("is-dragging");
      clearDropTarget();
      dragState = null;
      selectedId = sourceId;

      if (moved) {
        if (targetId) {
          moveNode(sourceId, targetId);
        } else if (!overNode && parentById.get(sourceId)?.id !== workspace.root.id) {
          moveNode(sourceId, null);
        } else {
          renderAll();
        }
      } else {
        renderAll();
      }

      updateInspector();
      return;
    }

    if (panState && panState.pointerId === event.pointerId) {
      panState = null;
      viewport.classList.remove("is-panning");
    }
  });

  viewport.addEventListener("pointercancel", () => {
    if (dragState) dragState.element.classList.remove("is-dragging");
    dragState = null;
    panState = null;
    clearDropTarget();
    viewport.classList.remove("is-panning");
    renderAll();
  });

  viewport.addEventListener("wheel", event => {
    event.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const pointerX = event.clientX - rect.left - stage.clientWidth / 2;
    const pointerY = event.clientY - rect.top - stage.clientHeight / 2;
    const worldX = (pointerX - view.panX) / view.zoom;
    const worldY = (pointerY - view.panY) / view.zoom;
    const nextZoom = clamp(view.zoom * (event.deltaY > 0 ? .9 : 1.1), .30, 1.70);
    view.panX = pointerX - worldX * nextZoom;
    view.panY = pointerY - worldY * nextZoom;
    view.zoom = nextZoom;
    renderAll();
  }, { passive: false });

  viewport.addEventListener("dblclick", event => {
    if (!event.target.closest(".tree-node")) fitView();
  });

  viewport.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    selectedId = null;
    updateInspector();
    renderAll();
  });

  document.getElementById("fitButton").addEventListener("click", () => fitView());
  document.getElementById("inspectorClose").addEventListener("click", () => {
    selectedId = null;
    updateInspector();
    renderAll();
  });

  document.getElementById("importanceRange").addEventListener("input", event => {
    const node = nodeById.get(selectedId);
    if (!node) return;
    document.getElementById("importanceValue").value = `${Math.round(event.target.value)}%`;
    setImportance(node, Number(event.target.value));
  });

  document.getElementById("progressRange").addEventListener("input", event => {
    const node = nodeById.get(selectedId);
    if (!node || node.children.length) return;
    node.progress = clamp(Number(event.target.value), 0, 100);
    document.getElementById("progressValue").value = `${Math.round(node.progress)}%`;
    scheduleSave();
  });

  new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => rebuildScene({ fit: true }));
  }).observe(stage);

  rebuildScene({ fit: true });
})();
