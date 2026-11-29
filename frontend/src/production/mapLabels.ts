export type MapPoint = [number, number]

export function polygonParts(value: unknown): MapPoint[][][] {
  const geometry = value as { type?: string; coordinates?: MapPoint[][] | MapPoint[][][] } | null
  if (geometry?.type === 'Polygon') return [geometry.coordinates as MapPoint[][]]
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates as MapPoint[][][]
  return []
}

export function ringArea(ring: MapPoint[]) {
  return Math.abs(ring.reduce((sum, [x, y], index) => {
    const next = ring[(index + 1) % ring.length]
    return sum + x * next[1] - next[0] * y
  }, 0)) / 2
}

function inside([x, y]: MapPoint, ring: MapPoint[]) {
  let hit = false
  ring.forEach(([ax, ay], index) => {
    const [bx, by] = ring[(index + 1) % ring.length]
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) hit = !hit
  })
  return hit
}

export function clearance(point: MapPoint, polygon: MapPoint[][]) {
  let nearest = Infinity
  polygon.forEach(ring => ring.forEach(([ax, ay], index) => {
    const [bx, by] = ring[(index + 1) % ring.length]
    const dx = bx - ax, dy = by - ay
    const t = Math.max(0, Math.min(1, ((point[0] - ax) * dx + (point[1] - ay) * dy) / (dx * dx + dy * dy || 1)))
    nearest = Math.min(nearest, Math.hypot(point[0] - ax - t * dx, point[1] - ay - t * dy))
  }))
  return inside(point, polygon[0]) && !polygon.slice(1).some(ring => inside(point, ring)) ? nearest : -nearest
}

export function interiorLabelPoint(polygon: MapPoint[][]): MapPoint {
  const xs = polygon[0].map(p => p[0]), ys = polygon[0].map(p => p[1])
  const minY = Math.min(...ys), maxY = Math.max(...ys)
  let best: MapPoint = polygon[0][0], distance = -1
  // Scanlines find an interior point even for very narrow, concave polygons and holes.
  for (let row = 1; row <= 30; row++) {
    const y = minY + (maxY - minY) * row / 31
    const intersections: number[] = []
    polygon.forEach(ring => ring.forEach(([ax, ay], index) => {
      const [bx, by] = ring[(index + 1) % ring.length]
      if ((ay > y) !== (by > y)) intersections.push(ax + (y - ay) * (bx - ax) / (by - ay))
    }))
    intersections.sort((a, b) => a - b)
    for (let i = 0; i + 1 < intersections.length; i += 2) {
      const candidate: MapPoint = [(intersections[i] + intersections[i + 1]) / 2, y]
      const score = clearance(candidate, polygon)
      if (score > distance) { best = candidate; distance = score }
    }
  }
  let step = Math.max(Math.max(...xs) - Math.min(...xs), maxY - minY) / 10
  while (step > 0.5) {
    for (const [dx, dy] of [[0, 0], [-step, 0], [step, 0], [0, -step], [0, step]]) {
      const candidate: MapPoint = [best[0] + dx, best[1] + dy]
      const score = clearance(candidate, polygon)
      if (score > distance) { best = candidate; distance = score }
    }
    step /= 2
  }
  return best
}
