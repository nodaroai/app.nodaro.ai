// Track the center of a reveal back onto the surface it came from. This is
// image motion, not a claim about which object moved or how it was filmed.
type Point = { x: number; y: number }
type Pair = Point & { u: number; v: number }

function match(a: Uint8Array, b: Uint8Array, w: number, x: number, y: number) {
  let best = Infinity,
    u = x,
    v = y
  for (let j = y - 7; j <= y + 7; j++)
    for (let i = x - 7; i <= x + 7; i++) {
      let cost = 0
      for (let row = -3; row <= 3 && cost < best; row++) {
        const p = (y + row) * w + x,
          q = (j + row) * w + i
        for (let k = -3; k <= 3; k++) cost += Math.abs(a[p + k]! - b[q + k]!)
      }
      if (cost < best) {
        best = cost
        u = i
        v = j
      }
    }
  return { u, v, best }
}

function pairs(a: Uint8Array, b: Uint8Array, w: number, h: number, center: Point) {
  const points: Pair[] = []
  for (let j = -30; j <= 30; j += 6)
    for (let i = -30; i <= 30; i += 6) {
      const x = Math.round(center.x) + i,
        y = Math.round(center.y) + j
      if (x < 17 || x >= w - 17 || y < 17 || y >= h - 17) continue
      const p = y * w + x
      if (Math.abs(a[p - 3]! - a[p + 3]!) + Math.abs(a[p - 3 * w]! - a[p + 3 * w]!) < 14) continue
      const { u, v, best } = match(a, b, w, x, y)
      if (best > 49 * 16) continue
      const back = match(b, a, w, u, v)
      if (Math.hypot(back.u - x, back.v - y) <= 1.1) points.push({ x, y, u, v })
    }
  return points
}

// Robust local similarity fit. Reject isolated features, cuts, and competing
// surfaces instead of continuing with the last known velocity.
function fit(points: Pair[], center: Point) {
  let best: Pair[] = []
  for (const p of points.filter((_, i) => i % Math.ceil(points.length / 8) === 0))
    for (const q of points) {
      const x = q.x - p.x,
        y = q.y - p.y,
        d = x * x + y * y
      if (d < 625) continue
      const a = ((q.u - p.u) * x + (q.v - p.v) * y) / d,
        b = ((q.v - p.v) * x - (q.u - p.u) * y) / d
      const good = points.filter(
        (r) =>
          Math.hypot(
            r.u - p.u - a * (r.x - p.x) + b * (r.y - p.y),
            r.v - p.v - b * (r.x - p.x) - a * (r.y - p.y)
          ) < 1.65
      )
      if (good.length > best.length) best = good
    }
  if (best.length < 6 || best.length < points.length * 0.65) return
  const mean = (key: keyof Pair) => best.reduce((n, p) => n + p[key], 0) / best.length
  const x = mean("x"),
    y = mean("y"),
    u = mean("u"),
    v = mean("v")
  if (Math.hypot(x - center.x, y - center.y) > 21) return
  let a = 0,
    b = 0,
    d = 0
  for (const p of best) {
    a += (p.u - u) * (p.x - x) + (p.v - v) * (p.y - y)
    b += (p.v - v) * (p.x - x) - (p.u - u) * (p.y - y)
    d += (p.x - x) ** 2 + (p.y - y) ** 2
  }
  a /= d
  b /= d
  const scale = Math.hypot(a, b)
  if (scale < 0.78 || scale > 1.08) return
  return {
    x: u + a * (center.x - x) - b * (center.y - y),
    y: v + b * (center.x - x) + a * (center.y - y),
    scale,
    angle: Math.atan2(b, a),
  }
}

export function trackReveal(frames: Uint8Array[], w: number, h: number) {
  let point = { x: w / 2, y: h / 2 },
    angle = 0,
    peak = 0,
    scale = 1,
    steps = 0
  let excursion = 0
  for (let i = frames.length - 1; i > 0; i--) {
    const next = fit(pairs(frames[i]!, frames[i - 1]!, w, h, point), point)
    if (!next) break
    excursion = Math.max(excursion, Math.abs(next.x / w - 0.5))
    point = next
    scale *= next.scale
    angle -= next.angle
    peak = Math.max(peak, Math.abs(angle))
    steps++
  }
  if (steps < 12 || scale > 0.8) return
  return {
    staysNearHorizontalCenter: excursion <= 0.06,
    secondsBeforeSample: steps / 30,
    xPercent: Math.round((point.x / w) * 100),
    yPercent: Math.round((point.y / h) * 100),
    localRotation: peak < 0.09 ? "stable" : "variable",
  }
}

export type Probe = { i: number; from: number; until: number }
export type Anchor = NonNullable<ReturnType<typeof trackReveal>> & { i: number; sampleSourceSec: number }

// FFmpeg emits one P5 header per frame. Preserve aspect ratio for angles,
// without letterbox edges that would vote for a stationary background.
export function measureReveal(bytes: Buffer) {
  const header = /^P5\n(\d+) (\d+)\n255\n/.exec(bytes.toString("ascii", 0, 24))
  if (!header) return
  const w = Number(header[1]),
    h = Number(header[2])
  if (Math.min(w, h) < 60 || Math.max(w, h) > 256) return
  const frames: Uint8Array[] = []
  for (let pos = 0; pos < bytes.length; pos += header[0].length + w * h) {
    if (frames.length >= 61 || bytes.toString("ascii", pos, pos + header[0].length) !== header[0]) return
    const start = pos + header[0].length
    if (start + w * h > bytes.length) return
    frames.push(bytes.subarray(start, start + w * h))
  }
  const motion = trackReveal(frames, w, h)
  if (motion) return { motion, lastOffset: (frames.length - 1) / 30 }
}
