(() => {
  "use strict";

  const CARD_WIDTH = 188;
  const CARD_HEIGHT = 44;
  const COLUMN_GAP = 92;
  const ROW_GAP = 50;
  const GROUP_GAP = 72;
  const BOARD_LEFT = 170;
  const BOARD_TOP = 96;

  function decompositionChildren(graph, parentId) {
    return graph.relations
      .filter(relation => relation.type === "decomposition" && relation.from === parentId)
      .sort((a, b) => a.order - b.order)
      .map(relation => relation.to)
      .filter(actionId => ActionGraph.actionById(graph, actionId));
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
    actionIds.filter(actionId => !incoming.has(actionId)).forEach(headId => {
      const chain = [];
      let currentId = headId;
      while (currentId && allowed.has(currentId) && !visited.has(currentId)) {
        visited.add(currentId);
        chain.push(currentId);
        currentId = next.get(currentId);
      }
      if (chain.length) chains.push(chain);
    });
    actionIds.filter(actionId => !visited.has(actionId)).forEach(actionId => chains.push([actionId]));
    return chains;
  }

  function calculateBounds(nodes) {
    if (!nodes.length) return { left: 0, right: 1, top: 0, bottom: 1, width: 1, height: 1, centerX: .5, centerY: .5 };
    const left = Math.min(...nodes.map(node => node.x - node.width / 2));
    const right = Math.max(...nodes.map(node => node.x + node.width / 2));
    const top = Math.min(...nodes.map(node => node.y - node.height / 2));
    const bottom = Math.max(...nodes.map(node => node.y + node.height / 2));
    return { left, right, top, bottom, width: right - left, height: bottom - top, centerX: (left + right) / 2, centerY: (top + bottom) / 2 };
  }

  function build(graphSource) {
    const graph = ActionGraph.normalizeWorkspace(graphSource);
    const itemById = new Map();
    const groups = [];
    const columnStep = CARD_WIDTH + COLUMN_GAP;
    const rowStep = CARD_HEIGHT + ROW_GAP;

    function childChains(actionId) {
      return sequenceChains(graph, decompositionChildren(graph, actionId));
    }

    function measureChain(chain) {
      let rows = 1;
      chain.forEach(actionId => childChains(actionId).forEach(childChain => { rows += measureChain(childChain); }));
      return rows;
    }

    function placeChain(chain, baseX, y, depth, rootId) {
      chain.forEach((actionId, index) => {
        itemById.set(actionId, {
          id: actionId,
          x: baseX + index * columnStep,
          y,
          width: CARD_WIDTH,
          height: CARD_HEIGHT,
          depth,
          rootId,
          sequenceIndex: index,
          parentId: GraphProjections.parentId(graph, actionId)
        });
      });

      let cursorY = y + rowStep;
      chain.forEach((actionId, index) => {
        const childBaseX = baseX + index * columnStep;
        childChains(actionId).forEach(childChain => {
          placeChain(childChain, childBaseX, cursorY, depth + 1, rootId);
          cursorY += measureChain(childChain) * rowStep;
        });
      });
      return Math.max(y + rowStep, cursorY);
    }

    let cursorY = BOARD_TOP;
    GraphProjections.roots(graph).forEach(root => {
      const top = cursorY - CARD_HEIGHT / 2;
      const bottom = placeChain([root.id], BOARD_LEFT, cursorY, 0, root.id);
      groups.push({ rootId: root.id, top, bottom: bottom - ROW_GAP / 2 });
      cursorY = bottom + GROUP_GAP;
    });

    const nodes = [...itemById.values()];
    return {
      nodes,
      itemById,
      groups,
      bounds: calculateBounds(nodes),
      metrics: { cardWidth: CARD_WIDTH, cardHeight: CARD_HEIGHT, columnStep, rowStep }
    };
  }

  window.BoardLayout = { build };
})();
