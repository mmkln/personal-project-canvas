(() => {
  "use strict";

  const TAU = Math.PI * 2;

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function cardSize(node, compact) {
    const length = String(node?.name || "").trim().length;
    return {
      width: compact
        ? clamp(70 + length * 3.2, 88, 122)
        : clamp(76 + length * 3.8, 104, 146),
      height: compact ? 34 : 40
    };
  }

  function createItem(node, parent, depth, compact) {
    const size = cardSize(node, compact);
    if (depth === 1) {
      size.width += compact ? 6 : 10;
      size.height += 2;
    }
    const item = {
      node,
      parent,
      depth,
      children: [],
      size,
      breadth: 0,
      sectorStart: 0,
      sectorEnd: 0,
      angle: 0,
      radius: 0,
      x: 0,
      y: 0
    };

    item.children = (node.children || []).map(child =>
      createItem(child, item, depth + 1, compact)
    );

    return item;
  }

  function computeBreadth(item, compact) {
    const siblingGap = compact ? 18 : 24;
    const ownBreadth = item.size.width + siblingGap;

    if (!item.children.length) {
      item.breadth = ownBreadth;
      return item.breadth;
    }

    const childrenBreadth = item.children.reduce(
      (sum, child) => sum + computeBreadth(child, compact),
      0
    ) + siblingGap * Math.max(0, item.children.length - 1);

    item.breadth = Math.max(ownBreadth, childrenBreadth);
    return item.breadth;
  }

  function assignAngles(item, start, end) {
    item.sectorStart = start;
    item.sectorEnd = end;

    if (!item.children.length) {
      item.angle = (start + end) / 2;
      return;
    }

    const span = end - start;
    const padding = item.children.length > 1
      ? Math.min(0.065, Math.max(0.012, span * 0.055))
      : 0;
    const usableStart = start + padding;
    const usableEnd = end - padding;
    const usableSpan = Math.max(0.001, usableEnd - usableStart);
    const total = item.children.reduce((sum, child) => sum + child.breadth, 0) || 1;
    let cursor = usableStart;

    item.children.forEach((child, index) => {
      const childSpan = usableSpan * child.breadth / total;
      const childEnd = index === item.children.length - 1
        ? usableEnd
        : cursor + childSpan;
      assignAngles(child, cursor, childEnd);
      cursor = childEnd;
    });

    const first = item.children[0];
    const last = item.children[item.children.length - 1];
    item.angle = item.depth === 1
      ? (start + end) / 2
      : (first.angle + last.angle) / 2;
  }

  function radialExtent(item) {
    const cosine = Math.abs(Math.cos(item.angle));
    const sine = Math.abs(Math.sin(item.angle));
    return cosine * item.size.width / 2 + sine * item.size.height / 2;
  }

  function assignRadii(item, innerRadius, compact) {
    if (!item.parent || item.parent.isVirtual) {
      item.radius = innerRadius;
    } else {
      const connectorGap = compact ? 28 : 36;
      item.radius = item.parent.radius
        + radialExtent(item.parent)
        + radialExtent(item)
        + connectorGap;
    }

    item.x = Math.cos(item.angle) * item.radius;
    item.y = Math.sin(item.angle) * item.radius;
    item.children.forEach(child => assignRadii(child, innerRadius, compact));
  }

  function flatten(item, result) {
    result.push(item);
    item.children.forEach(child => flatten(child, result));
  }

  function calculateBounds(nodes) {
    if (!nodes.length) {
      return { left: -1, right: 1, top: -1, bottom: 1, width: 2, height: 2, centerX: 0, centerY: 0 };
    }

    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;

    nodes.forEach(item => {
      left = Math.min(left, item.x - item.size.width / 2);
      right = Math.max(right, item.x + item.size.width / 2);
      top = Math.min(top, item.y - item.size.height / 2);
      bottom = Math.max(bottom, item.y + item.size.height / 2);
    });

    return {
      left,
      right,
      top,
      bottom,
      width: Math.max(1, right - left),
      height: Math.max(1, bottom - top),
      centerX: (left + right) / 2,
      centerY: (top + bottom) / 2
    };
  }

  function build(root, width, height, options = {}) {
    const compact = Math.min(width, height) < 560;
    const rotation = Number(options.rotation) || 0;
    const virtualRoot = {
      node: root,
      parent: null,
      depth: 0,
      children: (root.children || []).map(child => createItem(child, null, 1, compact)),
      isVirtual: true
    };

    virtualRoot.children.forEach(child => {
      child.parent = virtualRoot;
      computeBreadth(child, compact);
    });

    const requiredCircumference = virtualRoot.children.reduce(
      (sum, child) => sum + child.size.width + (compact ? 18 : 26),
      0
    );
    const innerRadius = Math.max(
      compact ? 88 : 124,
      requiredCircumference / (TAU * .80)
    );
    const totalBreadth = virtualRoot.children.reduce(
      (sum, child) => sum + child.breadth,
      0
    ) || 1;
    const startAngle = -Math.PI / 2 + rotation;
    let cursor = startAngle;

    virtualRoot.children.forEach((child, index) => {
      const sector = TAU * child.breadth / totalBreadth;
      const end = index === virtualRoot.children.length - 1
        ? startAngle + TAU
        : cursor + sector;
      assignAngles(child, cursor, end);
      cursor = end;
    });

    virtualRoot.children.forEach(child => assignRadii(child, innerRadius, compact));

    const nodes = [];
    virtualRoot.children.forEach(child => flatten(child, nodes));

    return {
      width,
      height,
      compact,
      innerRadius,
      forest: virtualRoot,
      nodes,
      bounds: calculateBounds(nodes)
    };
  }

  window.RadialForestLayout = { build };
})();
