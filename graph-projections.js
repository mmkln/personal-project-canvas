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
    return {
      duration: Number(branchView.duration) || 12,
      timelineLabel: branchView.timelineLabel || graph.name,
      branches: graph.actions.map(action => {
        const position = positions[action.id] || {};
        return {
          id: action.id,
          name: action.name,
          result: action.result,
          color: action.color,
          progress: action.progress,
          status: action.status,
          parentId: parentId(graph, action.id),
          mergeTargetId: position.mergeTargetId || null,
          start: Number(position.start) || 0,
          end: position.end ?? null,
          lane: Number(position.lane) || 0
        };
      })
    };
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
    const previousTemporal = graph.relations.filter(relation => relation.type !== "decomposition");
    const ids = new Set(branchState.branches.map(branch => branch.id));
    const actions = branchState.branches.map(branch => ActionGraph.normalizeAction({
      ...(previousActions.get(branch.id) || {}),
      id: branch.id,
      name: branch.name,
      result: branch.result,
      color: branch.color,
      progress: branch.progress,
      status: branch.status,
      meta: { ...(previousActions.get(branch.id)?.meta || {}), entityType: "Action" }
    }));
    const positions = Object.fromEntries(branchState.branches.map(branch => [branch.id, {
      start: Number(branch.start) || 0,
      end: branch.end ?? null,
      lane: Number(branch.lane) || 0,
      mergeTargetId: branch.mergeTargetId || null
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
    branchState.branches.forEach((branch, index) => {
      if (!branch.parentId || !ids.has(branch.parentId)) return;
      ActionGraph.addRelation(next, {
        type: "decomposition",
        from: branch.parentId,
        to: branch.id,
        order: index,
        weight: graph.relations.find(relation => relation.type === "decomposition" && relation.from === branch.parentId && relation.to === branch.id)?.weight || 1
      });
    });
    previousTemporal
      .filter(relation => ids.has(relation.from) && ids.has(relation.to))
      .sort((a, b) => (a.type === "sequence" ? 0 : 1) - (b.type === "sequence" ? 0 : 1) || a.order - b.order)
      .forEach(relation => ActionGraph.addRelation(next, relation));
    return next;
  }

  window.GraphProjections = {
    parentRelation,
    parentId,
    childEntries,
    roots,
    hierarchy,
    workspace,
    branches,
    applyHierarchy,
    applyBranches
  };
})();
