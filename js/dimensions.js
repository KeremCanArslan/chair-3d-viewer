const ns = 'http://www.w3.org/2000/svg'
const offset = 0.06
const halfWidth = 0.24
const halfDepth = 0.265
const threshold = Math.sin(4 * Math.PI / 180)
const sweepRadius = 0.44
const labelMargin = 34
const transitionTime = 250

function measure(viewer, svg, name) {
  const group = document.createElementNS(ns, 'g')
  group.dataset.measure = name
  const line = document.createElementNS(ns, 'path')
  const extension = document.createElementNS(ns, 'path')
  extension.setAttribute('class', 'extension')
  const label = document.createElementNS(ns, 'text')
  group.append(extension, line, label)
  svg.append(group)
  const slots = [0, 1, 2, 3].map(index => {
    const point = document.createElement('span')
    point.slot = 'hotspot-' + name + index
    point.dataset.position = '0m 0m 0m'
    point.setAttribute('aria-hidden', 'true')
    viewer.append(point)
    return point.slot
  })

  function set(value, points) {
    label.textContent = value + ' mm'
    points.forEach((point, index) => {
      const position = point.map(n => n + 'm').join(' ')
      viewer.updateHotspot({name: slots[index], position})
    })
  }

  function draw(width, height, placed) {
    const points = slots.map(slot => viewer.queryHotspot(slot)?.canvasPosition)
    if (points.some(point => !point)) return
    const [a, b, c, d] = points
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1
    const dx = (b.y - a.y) * 5 / length
    const dy = (a.x - b.x) * 5 / length
    const tick = p => `M${p.x - dx} ${p.y - dy}l${2 * dx} ${2 * dy}`
    line.setAttribute('d', `M${a.x} ${a.y}L${b.x} ${b.y}` + tick(a) + tick(b))
    extension.setAttribute('d', `M${c.x} ${c.y}L${a.x} ${a.y}M${d.x} ${d.y}L${b.x} ${b.y}`)
    const x = Math.max(labelMargin, Math.min(width - labelMargin, (a.x + b.x) / 2))
    let y = Math.max(10, Math.min(height - 32, (a.y + b.y) / 2))
    const start = y
    const overlaps = () => placed.some(p => Math.abs(x - p.x) < 68 && Math.abs(y - p.y) < 18)
    while (overlaps() && y < height - 50) y += 18
    if (overlaps()) {
      y = start
      while (overlaps() && y > 28) y -= 18
    }
    placed.push({x, y})
    label.setAttribute('x', x)
    label.setAttribute('y', y)
  }
  return {set, draw}
}

export function dimensions(viewer, controls, look, signal) {
  const svg = document.getElementById('dimensions')
  const measures = ['width', 'depth', 'height', 'seat'].map(name => measure(viewer, svg, name))
  let xSide = 1, zSide = 1, seat, visible = false, presenting = false
  let frame, width, limit, dirty = true
  let previous, transition
  const decay = viewer.interpolationDecay
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')

  function position() {
    dirty = false
    const x = xSide * halfWidth
    const z = zSide * halfDepth
    const outerX = xSide * (halfWidth + offset)
    const outerZ = zSide * (halfDepth + offset)
    measures[0].set(480, [
      [-halfWidth, 0, outerZ], [halfWidth, 0, outerZ], [-halfWidth, 0, z], [halfWidth, 0, z]
    ])
    measures[1].set(530, [
      [outerX, 0, -halfDepth], [outerX, 0, halfDepth], [x, 0, -halfDepth], [x, 0, halfDepth]
    ])
    function vertical(index, side, depth, mm) {
      const edge = side * halfWidth
      const outside = side * (halfWidth + offset)
      const top = mm / 1000
      measures[index].set(mm, [
        [outside, 0, depth], [outside, top, depth], [edge, 0, depth], [edge, top, depth]
      ])
    }
    vertical(2, xSide * zSide, -halfDepth, 800)
    vertical(3, -xSide * zSide, halfDepth, seat)
  }

  function draw() {
    frame = undefined
    const {theta} = viewer.getCameraOrbit()
    const x = Math.sin(theta)
    const z = Math.cos(theta)
    if (dirty || x * xSide < -threshold || z * zSide < -threshold) {
      if (x * xSide < -threshold) xSide *= -1
      if (z * zSide < -threshold) zSide *= -1
      position()
      // Project the new hotspot positions after the viewer updates their world matrices.
      schedule()
      return
    }
    const placed = []
    for (const item of measures) item.draw(width, limit, placed)
  }

  function schedule() {
    if (visible && !presenting && frame === undefined) frame = requestAnimationFrame(draw)
  }

  function fit() {
    width = viewer.clientWidth
    limit = viewer.clientHeight
    if (!visible || presenting || !width || !limit) return
    const aspect = width / limit
    const angle = parseFloat(look.camera.fov) * Math.PI / 360
    const vertical = Math.tan(angle) * Math.max(1, viewer.getIdealAspect() / aspect)
    const horizontal = vertical * aspect
    const usable = size => Math.max(1, size - 2 * labelMargin) / size
    // Leave room for labels even on the near side of the rotating chair.
    const radius = sweepRadius + Math.max(
      sweepRadius / (horizontal * usable(width)),
      sweepRadius / (vertical * usable(limit))
    )
    controls.applyOptions({
      minimumRadius: Math.max(previous.bounds.minimumRadius, radius),
      maximumRadius: Math.max(previous.bounds.maximumRadius, radius),
      minimumFieldOfView: viewer.getMaximumFieldOfView()
    })
    schedule()
  }

  function animateCamera() {
    clearTimeout(transition)
    if (reduceMotion.matches) {
      viewer.interpolationDecay = decay
      viewer.jumpCameraToGoal()
    } else {
      viewer.interpolationDecay = 25
      transition = setTimeout(() => { viewer.interpolationDecay = decay }, transitionTime)
    }
  }

  function refresh() {
    cancelAnimationFrame(frame)
    frame = undefined
    svg.toggleAttribute('hidden', !visible || presenting)
    if (svg.hasAttribute('hidden')) return
    // The viewer registers new hotspot slots in a mutation observer.
    dirty = true
    fit()
  }
  const resize = new ResizeObserver(fit)
  resize.observe(viewer)
  viewer.addEventListener('camera-change', schedule, {signal})
  signal.addEventListener('abort', () => {
    resize.disconnect()
    cancelAnimationFrame(frame)
    clearTimeout(transition)
    svg.setAttribute('hidden', '')
    svg.replaceChildren()
  })
  return {
    resetZoom(radius, fov) {
      if (previous) Object.assign(previous, {radius, fov})
    },
    update(selection, shown) {
      const next = look.seatHeight[selection.cushion === 'none' ? 'none' : 'cushion']
      if (seat !== next) {
        seat = next
        dirty = true
      }
      if (shown !== visible) {
        if (shown) {
          const {minimumRadius, maximumRadius, minimumFieldOfView} = controls.options
          previous = {
            radius: viewer.getCameraOrbit().radius, fov: viewer.getFieldOfView(),
            bounds: {minimumRadius, maximumRadius, minimumFieldOfView}
          }
        }
        visible = shown
        // These public limit setters jump immediately in model-viewer 4.4.
        controls.changeSource = 'none'
        if (!shown) {
          controls.applyOptions(previous.bounds)
          controls.setRadius(previous.radius)
          controls.setFieldOfView(previous.fov)
          previous = undefined
        }
        refresh()
        animateCamera()
      } else if (dirty) schedule()
    },
    ar(active) {
      if (presenting === active) return
      presenting = active
      refresh()
    }
  }
}
