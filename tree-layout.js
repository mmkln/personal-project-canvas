(() => {
  "use strict";

  const TAU = Math.PI * 2;
  const measureCanvas = document.createElement("canvas");
  const measureContext = measureCanvas.getContext("2d");

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function cardSize(node, compact, depth) {
    const label = String(node?.name || "").trim() || "Нова сутність";
    const fontSize = depth === 1 ? (compact ? 13 : 15) : depth === 2 ? 13 : 12;
    const fontWeight = depth === 1 ? 700 : depth === 2 ? 620 : 560;
    if (measureContext) measureContext.font = `${fontWeight} ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif`;
    const measured = measureContext
      ? measureContext.measureText(label).width
      : label.length * fontSize * .56;
    const grip = depth <= 2 ? 18 : 15;
    const padding = depth === 1 ? 30 : depth === 2 ? 25 : 22;
    const maxWidth = compact ? (depth === 1 ? 148 : 128) : depth === 1 ? 196 : 168;

    return {
      width: clamp(Math.ceil(measured + grip + padding), compact ? 82 : 94, maxWidth),
      height: depth === 1 ? (compact ? 38 : 44) : depth === 2 ? 34 : 30
    };
  }

  function createItem(node, parent, depth, compact) {
    const item = {
      node,
      parent,
      depth,
      children: [],
      size: cardSize(node, compact, depth),
      span: 0,
      localS: 0,
      sectorStart: 0,
      sectorEnd: 0,
      requiredAngle: 0,
      axisAngle: 0,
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

  function tangentialSize(item, angle) {
    return Math.abs(Math.sin(angle)) * item.size.width
      + Math.abs(Math.cos(angle)) * item.size.height;
  }

  function radialSize(item, angle) {
    return Math.abs(Math.cos(angle)) * item.size.width
      + Math.abs(Math.sin(angle)) * item.size.height;
  }

  function measureSubtree(item, axisAngle, compact) {
    const siblingGap = compact ? 16 : 22;
    const ownSpan = tangentialSize(item, axisAngle);

    if (!item.children.length) {
      item.span = ownSpan;
      return item.span;
    }

    const childrenSpan = item.children.reduce(
      (sum, child) => sum + measureSubtree(child, axisAngle, compact),
      0
    ) + siblingGap * Math.max(0, item.children.length - 1);

    item.span = Math.max(ownSpan, childrenSpan);
    return item.span;
  }

  function assignLocalOffsets(item, center, compact) {
    const siblingGap = compact ? 16 : 22;
    item.localS = center;
    if (!item.children.length) return;

    const total = item.children.reduce(
      (sum, child) => sum + child.span,
      0
    ) + siblingGap * Math.max(0, item.children.length - 1);
    let cursor = center - total / 2;

    item.children.forEach(child => {
      const childCenter = cursor + child.span / 2;
      assignLocalOffsets(child, childCenter, compact);
      cursor += child.span + siblingGap;
    });
  }

  function collectLevelSizes(item, axisAngle, result = []) {
    result[item.depth] = Math.max(
      result[item.depth] || 0,
      radialSize(item, axisAngle)
    );
    item.children.forEach(child => collectLevelSizes(child, axisAngle, result));
    return result;
  }

  function buildLevelRadii(root, innerRadius, axisAngle, compact) {
    const levelSizes = collectLevelSizes(root, axisAngle);
    const connectorGap = compact ? 28 : 38;
    const minimumStep = compact ? 104 : 132;
    const radii = [];
    radii[root.depth] = innerRadius;

    for (let depth = root.depth + 1; depth < levelSizes.length; depth += 1) {
      const naturalStep = (levelSizes[depth - 1] || 0) / 2
        + (levelSizes[depth] || 0) / 2
        + connectorGap;
      radii[depth] = radii[depth - 1] + Math.max(minimumStep, naturalStep);
    }

    return radii;
  }

  function bendSubtree(item, axisAngle, radii) {
    item.axisAngle = axisAngle;
    item.radius = radii[item.depth];
    item.angle = axisAngle + item.localS / Math.max(1, item.radius);
    item.x = Math.cos(item.angle) * item.radius;
    item.y = Math.sin(item.angle) * item.radius;
    item.children.forEach(child => bendSubtree(child, axisAngle, radii));
  }

  function angleDelta(from, to) {
    return Math.atan2(Math.sin(to - from), Math.cos(to - from));
  }

  function requiredSectorAngle(root, compact) {
    const padding = compact ? 6 : 9;
    let halfAngle = 0;

    function visit(item) {
      const halfWidth = item.size.width / 2;
      const halfHeight = item.size.height / 2;
      const angularPadding = padding / Math.max(1, item.radius);
      [-halfWidth, halfWidth].forEach(offsetX => {
        [-halfHeight, halfHeight].forEach(offsetY => {
          const cornerAngle = Math.atan2(item.y + offsetY, item.x + offsetX);
          halfAngle = Math.max(
            halfAngle,
            Math.abs(angleDelta(root.axisAngle, cornerAngle)) + angularPadding
          );
        });
      });
      item.children.forEach(visit);
    }

    visit(root);
    return Math.max(compact ? .08 : .06, halfAngle * 2);
  }

  function layoutSubtree(root, axisAngle, innerRadius, compact) {
    measureSubtree(root, axisAngle, compact);
    assignLocalOffsets(root, 0, compact);
    const radii = buildLevelRadii(root, innerRadius, axisAngle, compact);
    bendSubtree(root, axisAngle, radii);
    root.requiredAngle = requiredSectorAngle(root, compact);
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
    });

    const roots = virtualRoot.children;
    const count = roots.length;
    if (!count) {
      return {
        width,
        height,
        compact,
        innerRadius: 0,
        forest: virtualRoot,
        nodes: [],
        bounds: calculateBounds([])
      };
    }

    const startAngle = -Math.PI / 2 + rotation;
    let innerRadius = compact ? 112 : 224;
    let angles = roots.map((_, index) => startAngle + TAU * (index + .5) / count);

    for (let pass = 0; pass < 5; pass += 1) {
      roots.forEach((item, index) => {
        layoutSubtree(item, angles[index], innerRadius, compact);
      });

      const required = roots.map(item => item.requiredAngle);
      const requiredTotal = required.reduce((sum, value) => sum + value, 0);
      const reserved = TAU * .92;

      if (requiredTotal > reserved) {
        innerRadius *= requiredTotal / reserved;
        continue;
      }

      const gap = (TAU - requiredTotal) / count;
      let cursor = startAngle;
      angles = required.map(span => {
        const center = cursor + gap / 2 + span / 2;
        cursor += gap + span;
        return center;
      });
    }

    roots.forEach((item, index) => {
      layoutSubtree(item, angles[index], innerRadius, compact);
      item.sectorStart = angles[index] - item.requiredAngle / 2;
      item.sectorEnd = angles[index] + item.requiredAngle / 2;
    });

    const nodes = [];
    roots.forEach(child => flatten(child, nodes));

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
