(() => {
  "use strict";

  function clone(value, fallback) {
    try { return structuredClone(value); }
    catch (_) {
      try { return JSON.parse(JSON.stringify(value)); }
      catch (_) { return fallback; }
    }
  }

  function parentRelation(graph, actionId) {
    return graph.relations.find(relation => relation.type === "decomposition" && relation.to === actionId) || null;
  }

  function parentId(graph, actionId) {
    return parentRelation(graph, actionId)?.from || null;
  }

  function childEntries(graph, actionId) {
    return graph.relations
      .filter(relation => relation.type === "decomposition" && relation.from === actionId)
      .sort((a, b) => a.order - b.order)
      .map(relation => ({ action: ActionGraph.actionById(graph, relation.to), relation }))
      .filter(entry => entry.action);
  }

  function roots(graph) {
    return graph.actions.filter(action => !parentId(graph, action.id));
  }

  function sequenceChains(graph, actionIds) {
    const allowed = new Set(actionIds);
    const next = new Map();
    const incoming = new Set();
    graph.relations
      .filter(relation => relation.type === "sequence" && allowed.has(relation.from) && allowed.has(relation.to))
      .sort((a, b) => a.order - b.order)
      .forEach(relation => {
        next.set(relation.from, relation.to);
        incoming.add(relation.to);
      });
    const visited = new Set();
    const chains = [];
    actionIds.filter(id => !incoming.has(id)).forEach(headId => {
      const chain = [];
      let currentId = headId;
      while (currentId && allowed.has(currentId) && !visited.has(currentId)) {
        visited.add(currentId);
        chain.push(currentId);
        currentId = next.get(currentId);
      }
      if (chain.length) chains.push(chain);
    });
    actionIds.filter(id => !visited.has(id)).forEach(id => chains.push([id]));
    return chains;
  }

  function hierarchy(graph) {
    const positions = graph.viewState?.branches?.positions || {};
    function convert(action) {
      const relation = parentRelation(graph, action.id);
      const position = positions[action.id] || {};
      return {
        id: action.id,
        name: action.name,
        color: action.color,
        weight: relation?.weight || 1,
        progress: action.progress,
        status: action.status,
        next: action.next,
        result: action.result,
        due: action.due,
        notes: action.notes,
        collapsed: action.collapsed,
        timeline: {
          start: Number(position.start) || 0,
          end: position.end ?? null,
          lane: Number(position.lane) || 0,
          mergeTargetId: position.mergeTargetId || null
        },
        children: childEntries(graph, action.id).map(entry => convert(entry.action))
      };
    }
    return {
      id: "root",
      name: graph.name,
      color: "#46566f",
      weight: 100,
      progress: 0,
      status: "active",
      next: "",
      result: "",
      due: "",
      notes: "",
      collapsed: false,
      children: roots(graph).map(convert)
    };
  }

  function workspace(graph) {
    const branches = graph.viewState?.branches || {};
    return {
      version: graph.version,
      duration: Number(branches.duration) || 12,
      timelineLabel: branches.timelineLabel || graph.name,
      root: hierarchy(graph)
    };
  }

  function branches(graph) {
    const branchView = graph.viewState?.branches || {};
    const positions = branchView.positions || {};
    const groups = new Map();
    graph.actions.forEach(action => {
      const key = parentId(graph, action.id) || "__root__";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(action.id);
    });
    const chains = [...groups.values()].flatMap(ids => sequenceChains(graph, ids));
    const actionToBranch = new Map();
    chains.forEach(chain => chain.forEach(actionId => actionToBranch.set(actionId, chain[0])));
    const projected = chains.map(chain => {
      const actionItems = chain.map(actionId => {
        const action = ActionGraph.actionById(graph, actionId);
        const position = positions[actionId] || {};
        return {
          id: action.id,
          name: action.name,
          result: action.result,
          color: action.color,
          progress: action.progress,
          status: action.status,
          parentActionId: parentId(graph, action.id),
          start: Number(position.start) || 0,
          end: position.end ?? null,
          lane: Number(position.lane) || 0,
          mergeTargetId: position.mergeTargetId || null
        };
      });
      const head = actionItems[0];
      const tail = actionItems[actionItems.length - 1];
      return {
        id: head.id,
        name: head.name,
        result: head.result,
        color: head.color,
        progress: head.progress,
        status: head.status,
        parentActionId: head.parentActionId,
        parentId: head.parentActionId ? actionToBranch.get(head.parentActionId) || null : null,
        mergeTargetId: tail.mergeTargetId ? actionToBranch.get(tail.mergeTargetId) || null : null,
        start: head.start,
        end: tail.end,
        lane: head.lane,
        actions: actionItems
      };
    });
    return {
      duration: Number(branchView.duration) || 12,
      timelineLabel: branchView.timelineLabel || graph.name,
      branches: projected
    };
  }

  function branchIndex(branchState) {
    const index = new Map();
    (branchState?.branches || []).forEach(branch => {
      const actions = Array.isArray(branch.actions) && branch.actions.length ? branch.actions : [branch];
      actions.forEach(action => index.set(action.id, {
        ...branch,
        ...action,
        id: action.id,
        branchId: branch.id,
        actions
      }));
    });
    return index;
  }

  function applyHierarchy(graphSource, workspaceSource) {
    const graph = ActionGraph.normalizeWorkspace(graphSource);
    const source = workspaceSource?.root ? workspaceSource : { root: workspaceSource };
    const root = source.root;
    const previousActions = new Map(graph.actions.map(action => [action.id, action]));
    const previousTemporal = graph.relations.filter(relation => relation.type !== "decomposition");
    const actions = [];
    const decomposition = [];
    const positions = {};
    const ids = new Set();

    function visit(node, parent = null, order = 0) {
      if (!node?.id || ids.has(node.id)) return;
      ids.add(node.id);
      const previous = previousActions.get(node.id) || {};
      actions.push(ActionGraph.normalizeAction({
        ...previous,
        id: node.id,
        name: node.name,
        color: node.color,
        progress: node.progress,
        status: node.status,
        next: node.next,
        result: node.result,
        due: node.due,
        notes: node.notes,
        collapsed: node.collapsed,
        meta: { ...(previous.meta || {}), entityType: "Action" }
      }));
      const timeline = node.timeline || {};
      positions[node.id] = {
        start: Number(timeline.start) || 0,
        end: timeline.end ?? null,
        lane: Number(timeline.lane) || 0,
        mergeTargetId: timeline.mergeTargetId || null
      };
      if (parent) {
        decomposition.push(ActionGraph.normalizeRelation({
          type: "decomposition",
          from: parent.id,
          to: node.id,
          order,
          weight: Math.max(.001, Number(node.weight) || 1)
        }));
      }
      (node.children || []).forEach((child, index) => visit(child, node, index));
    }

    (root?.children || []).forEach((child, index) => visit(child, null, index));
    const next = ActionGraph.normalizeWorkspace({
      ...graph,
      name: root?.name || graph.name,
      actions,
      relations: decomposition,
      viewState: {
        ...(graph.viewState || {}),
        branches: {
          duration: Number(source.duration) || graph.viewState?.branches?.duration || 12,
          timelineLabel: source.timelineLabel || graph.viewState?.branches?.timelineLabel || graph.name,
          positions
        }
      }
    });
    previousTemporal
      .filter(relation => ids.has(relation.from) && ids.has(relation.to))
      .sort((a, b) => (a.type === "sequence" ? 0 : 1) - (b.type === "sequence" ? 0 : 1) || a.order - b.order)
      .forEach(relation => ActionGraph.addRelation(next, relation));
    return next;
  }

  function applyBranches(graphSource, branchState) {
    const graph = ActionGraph.normalizeWorkspace(graphSource);
    const previousActions = new Map(graph.actions.map(action => [action.id, action]));
    const previousBlocking = graph.relations.filter(relation => relation.type === "blocking");
    const entries = branchState.branches.flatMap(branch => {
      const items = Array.isArray(branch.actions) && branch.actions.length ? branch.actions : [branch];
      return items.map((action, index) => ({
        ...action,
        parentActionId: Object.prototype.hasOwnProperty.call(action, "parentActionId")
          ? action.parentActionId
          : index === 0 ? branch.parentActionId || null : items[0]?.parentActionId || null,
        lane: Number.isFinite(Number(action.lane)) ? Number(action.lane) : Number(branch.lane) || 0,
        start: Number.isFinite(Number(action.start)) ? Number(action.start) : Number(branch.start) || 0,
        end: Object.prototype.hasOwnProperty.call(action, "end") ? action.end : index === items.length - 1 ? branch.end : null,
        mergeTargetId: Object.prototype.hasOwnProperty.call(action, "mergeTargetId") ? action.mergeTargetId : null
      }));
    });
    const ids = new Set(entries.map(action => action.id));
    const actions = entries.map(action => ActionGraph.normalizeAction({
      ...(previousActions.get(action.id) || {}),
      id: action.id,
      name: action.name,
      result: action.result,
      color: action.color,
      progress: action.progress,
      status: action.status,
      meta: { ...(previousActions.get(action.id)?.meta || {}), entityType: "Action" }
    }));
    const positions = Object.fromEntries(entries.map(action => [action.id, {
      start: Number(action.start) || 0,
      end: action.end ?? null,
      lane: Number(action.lane) || 0,
      mergeTargetId: action.mergeTargetId || null
    }]));
    const next = ActionGraph.normalizeWorkspace({
      ...graph,
      actions,
      relations: [],
      viewState: {
        ...(graph.viewState || {}),
        branches: {
          duration: Number(branchState.duration) || 12,
          timelineLabel: branchState.timelineLabel || graph.name,
          positions
        }
      }
    });
    entries.forEach((action, index) => {
      if (!action.parentActionId || !ids.has(action.parentActionId)) return;
      ActionGraph.addRelation(next, {
        type: "decomposition",
        from: action.parentActionId,
        to: action.id,
        order: index,
        weight: graph.relations.find(relation => relation.type === "decomposition" && relation.from === action.parentActionId && relation.to === action.id)?.weight || 1
      });
    });
    branchState.branches.forEach(branch => {
      const items = Array.isArray(branch.actions) && branch.actions.length ? branch.actions : [branch];
      for (let index = 0; index < items.length - 1; index += 1) {
        ActionGraph.addRelation(next, { type: "sequence", from: items[index].id, to: items[index + 1].id, order: index });
      }
    });
    previousBlocking
      .filter(relation => ids.has(relation.from) && ids.has(relation.to))
      .forEach(relation => ActionGraph.addRelation(next, relation));
    return next;
  }

  window.GraphProjections = {
    parentRelation,
    parentId,
    childEntries,
    roots,
    sequenceChains,
    hierarchy,
    workspace,
    branches,
    branchIndex,
    applyHierarchy,
    applyBranches
  };
})();
