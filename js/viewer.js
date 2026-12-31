import {dimensions} from './dimensions.js'

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const viewKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', '+', '-', '=']
const zoomKeys = ['+', '-', '=']

export function viewKey(event) {
  return !event.ctrlKey && !event.metaKey && !event.altKey && viewKeys.includes(event.key)
    ? event.key : null
}

export function afterPageLoad(callback, doc = document, win = window) {
  if (doc.readyState === 'complete') {
    setTimeout(callback, 0)
    return
  }
  function run() {
    clearTimeout(timer)
    win.removeEventListener('load', run)
    callback()
  }
  const timer = setTimeout(run, 4000)
  win.addEventListener('load', run, {once: true})
}

const decodedBytes = {
  model: 1467172,
  library: 1069272,
  lighting: 63963
}

export async function retry(task, signal, {retryPermanent = false} = {}) {
  const delays = [0, 400, 1200]
  for (const [attempt, delay] of delays.entries()) {
    if (delay) await wait(delay)
    signal?.throwIfAborted()
    try {
      return await task(attempt)
    } catch (error) {
      if ((!retryPermanent && error.permanent) || signal?.aborted || attempt === delays.length - 1) throw error
      console.warn('Retrying', error)
    }
  }
}

async function timed(task, ms = 8000) {
  let timer
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), ms)
  })
  try {
    return await Promise.race([task, timeout])
  } finally {
    clearTimeout(timer)
  }
}

async function library(progress, signal) {
  if (!customElements.get('model-viewer')) {
    const path = new URL('../lib/model-viewer.min.js', import.meta.url)
    await retry(async attempt => {
      const file = await download(path, value => progress(value * .99), signal, attempt, decodedBytes.library)
      signal.throwIfAborted()
      const url = URL.createObjectURL(new Blob([file], {type: 'text/javascript'}))
      try {
        await import(url)
      } finally {
        URL.revokeObjectURL(url)
      }
    }, signal)
  }
  progress(1)
}

export async function download(path, progress = () => {}, signal, attempt = 0, expectedBytes = 0) {
  signal?.throwIfAborted()
  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal?.addEventListener('abort', cancel, {once: true})
  let timer
  function restart() {
    clearTimeout(timer)
    timer = setTimeout(() => controller.abort(), 8000)
  }
  restart()
  progress(0)
  try {
    const response = await fetch(path, {signal: controller.signal, cache: attempt ? 'reload' : 'default'})
    if (!response.ok) {
      const error = new Error(path + ' returned ' + response.status)
      error.permanent = response.status < 500 && response.status !== 408 && response.status !== 429
      throw error
    }
    const encoding = response.headers.get('content-encoding')
    const contentLength = !encoding || encoding === 'identity' ? Number(response.headers.get('content-length')) : 0
    const total = contentLength || expectedBytes
    const reader = response.body.getReader()
    const chunks = []
    let loaded = 0
    while (true) {
      const {done, value} = await reader.read()
      if (done) break
      if (!value.length) continue
      restart()
      chunks.push(value)
      loaded += value.length
      if (total) progress(Math.min(.99, loaded / total))
    }
    if (!loaded) throw new Error('Empty file: ' + path)
    progress(1)
    return new Blob(chunks)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

export function loadJSON(path, parse) {
  return retry(async attempt => {
    const file = await download(path, undefined, undefined, attempt)
    return parse(JSON.parse(await file.text()))
  }, undefined, {retryPermanent: true})
}

async function assets(percent, bar, signal, lookReady) {
  const weights = [.72, .25, .03]
  const parts = [0, 0, 0]
  function progress(index, value) {
    if (signal.aborted) return
    parts[index] = Math.max(parts[index], value)
    const next = Math.floor(100 * parts.reduce((sum, part, i) => sum + part * weights[i], 0))
    if (bar.value !== next) {
      percent.textContent = next + '%'
      bar.value = next
    }
  }
  const file = (path, index, expectedBytes) => retry(attempt =>
    download(path, value => progress(index, value), signal, attempt, expectedBytes), signal)
  const [model, hdr, look] = await Promise.all([
    file('models/chair.glb', 0, decodedBytes.model),
    file('models/studio.hdr', 2, decodedBytes.lighting).catch(error => {
      console.warn('Using default lighting', error)
      progress(2, 1)
      return null
    }),
    lookReady,
    library(value => progress(1, value), signal)
  ])
  return {model, hdr, look}
}

export function materials(viewer, look, signal) {
  const get = name => viewer.model.getMaterialByName(name)
  const frame = get('frame')?.pbrMetallicRoughness
  const wood = get('wood-face')?.pbrMetallicRoughness.baseColorTexture
  const cushion = get('cushion')
  const cushionShadow = get('cushion-shadow')?.pbrMetallicRoughness
  const missing = ['frame', 'wood-face', 'wood-edge', 'cushion', 'cushion-shadow', 'steel', 'black-pp', 'floor-shadow']
    .filter(name => !get(name))
  if (missing.length) console.warn('Missing materials:', missing.join(', '))
  cushion?.setAlphaMode('MASK')
  const textures = new Map(wood?.texture ? [['birch', wood.texture]] : [])
  const pending = new Map()
  async function loadTexture(path, attempt) {
    const file = await download(path, undefined, signal, attempt)
    signal.throwIfAborted()
    const url = URL.createObjectURL(new Blob([file], {type: 'image/webp'}))
    try {
      const texture = await timed(viewer.createTexture(url, 'image/webp'))
      signal.throwIfAborted()
      if (!texture) throw new Error('Missing texture: ' + path)
      texture.name = path
      signal.addEventListener('abort', () => URL.revokeObjectURL(url), {once: true})
      return texture
    } catch (error) {
      URL.revokeObjectURL(url)
      throw error
    }
  }
  async function prepare(seat, idle = false) {
    if (!wood || textures.has(seat)) return
    const existing = pending.get(seat)
    if (existing) {
      try {
        await existing.task
        return
      } catch (error) {
        if (!existing.idle || idle || signal.aborted) throw error
        return prepare(seat)
      }
    }
    const path = look.seat[seat].texture
    if (!/^models\/wood-[a-z]+\.webp$/.test(path)) throw new Error('Invalid wood texture')
    const task = (idle ? loadTexture(path, 0) : retry(attempt => loadTexture(path, attempt), signal))
      .then(texture => textures.set(seat, texture))
      .finally(() => pending.delete(seat))
    pending.set(seat, {task, idle})
    await task
  }
  let preloadScheduled = false
  let revision = 0
  return async selection => {
    const current = ++revision
    const {seat} = selection
    const finish = look.frame[selection.frame]
    frame?.setBaseColorFactor(finish.hex)
    frame?.setRoughnessFactor(finish.roughness)
    const fabric = look.cushion[selection.cushion]
    if (cushion) {
      const pbr = cushion.pbrMetallicRoughness
      pbr.setBaseColorFactor(fabric ? [1, 1, 1, 1] : [1, 1, 1, 0])
      if (fabric) pbr.setBaseColorFactor(fabric.hex)
    }
    if (cushionShadow) {
      const [red, green, blue] = cushionShadow.baseColorFactor
      cushionShadow.setBaseColorFactor([red, green, blue, fabric ? 1 : 0])
    }
    await timed(prepare(seat), 12000)
    if (current !== revision || signal.aborted) return
    if (wood) wood.setTexture(textures.get(seat))
    if (!preloadScheduled && !navigator.connection?.saveData) {
      preloadScheduled = true
      const preload = () => {
        if (signal.aborted) return
        for (const seat of Object.keys(look.seat)) prepare(seat, true).catch(() => {})
      }
      if (window.requestIdleCallback) window.requestIdleCallback(preload)
      else setTimeout(preload, 0)
    }
  }
}

function arControls(viewer, button, message, selection, overlay, signal) {
  // 4.4.0 exposes material factors but not mesh visibility.
  const scene = internal(viewer, 'scene')
  const hidden = new Set()
  let presenting = false
  let camera
  function restoreCamera() {
    if (!camera) return
    const {target, orbit, fov} = camera
    camera = null
    const controls = internal(viewer, 'controls')
    controls.changeSource = 'none'
    scene.setTarget(target.x, target.y, target.z)
    controls.setOrbit(orbit.theta, orbit.phi, orbit.radius)
    controls.setFieldOfView(fov)
    viewer.jumpCameraToGoal()
  }
  function failed() {
    restore()
    restoreCamera()
    message.textContent = 'AR did not start. Allow the camera and reload the page.'
  }
  function restore() {
    for (const mesh of hidden) mesh.visible = true
    hidden.clear()
    overlay.ar(false)
  }
  function hide() {
    overlay.ar(true)
    scene.traverse(mesh => {
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      if (mesh.visible && list.some(material => material?.name === 'floor-shadow' ||
          (selection().cushion === 'none' && ['cushion', 'cushion-shadow'].includes(material?.name)))) {
        hidden.add(mesh)
        mesh.visible = false
      }
    })
  }
  const exportModel = viewer.prepareUSDZ.bind(viewer)
  viewer.prepareUSDZ = async () => {
    hide()
    try {
      return await exportModel()
    } finally {
      if (!presenting) restore()
    }
  }
  viewer.addEventListener('ar-status', event => {
    const status = event.detail.status
    presenting = status === 'session-started' || status === 'object-placed'
    if (presenting) hide()
    else if (status === 'failed') failed()
    else if (status === 'not-presenting') {
      restore()
      restoreCamera()
    }
  }, {signal})
  const observer = new MutationObserver(() => { button.hidden = !viewer.canActivateAR })
  observer.observe(viewer.shadowRoot.querySelector('.ar-button'), {attributes: true})
  button.hidden = !viewer.canActivateAR
  button.onclick = () => {
    camera = {target: scene.getTarget(), orbit: viewer.getCameraOrbit(), fov: viewer.getFieldOfView()}
    hide()
    viewer.activateAR().then(() => {
      if (!presenting) {
        restore()
        camera = null
      }
    }).catch(error => {
      if (!signal.aborted) failed()
      console.warn(error)
    })
  }
  signal.addEventListener('abort', () => {
    observer.disconnect()
    button.onclick = null
    restore()
  })
}

function internalKey(viewer, name) {
  for (let target = viewer; target; target = Object.getPrototypeOf(target)) {
    const key = Object.getOwnPropertySymbols(target).find(symbol => symbol.description === name)
    if (key) return key
  }
  throw new Error('Missing model-viewer field: ' + name)
}

function internal(viewer, name) {
  return viewer[internalKey(viewer, name)]
}

function makeViewer(look, model, hdr, alt) {
  const viewer = document.createElement('model-viewer')
  // The library's updated() calls this async method without handling its rejection.
  const environmentKey = internalKey(viewer, 'updateEnvironment')
  const updateEnvironment = viewer[environmentKey].bind(viewer)
  viewer[environmentKey] = () => updateEnvironment().catch(error => {
    console.warn('Could not load environment', error)
  })
  const camera = look.camera
  const attributes = {
    'camera-controls': '', 'disable-pan': '', 'disable-tap': '', 'disable-zoom': '',
    'touch-action': 'pan-y', 'interaction-prompt': 'none', 'shadow-intensity': '0', 'zoom-sensitivity': '0.6',
    'tone-mapping': look.toneMapping, exposure: look.exposure,
    'camera-orbit': camera.orbit, 'camera-target': camera.target,
    'min-camera-orbit': camera.minOrbit, 'max-camera-orbit': camera.maxOrbit,
    'field-of-view': camera.fov, 'max-field-of-view': camera.maxFov, 'min-field-of-view': camera.minFov,
    ar: '', 'ar-modes': 'webxr quick-look', 'ar-scale': 'fixed', 'ar-placement': 'floor',
    loading: 'eager', alt, src: model
  }
  if (hdr) attributes['environment-image'] = hdr + '#.hdr'
  for (const [name, value] of Object.entries(attributes)) viewer.setAttribute(name, value)
  return viewer
}

function interaction(scene, viewer, hint, signal) {
  const controls = internal(viewer, 'controls')
  const zoom = enabled => {
    viewer.toggleAttribute('disable-zoom', !enabled)
    // Install or remove the native wheel listener before the next input event.
    controls.disableZoom = !enabled
  }
  let pressed = false
  let origin
  function zoomOnce(amount) {
    const disabled = controls.disableZoom
    controls.disableZoom = false
    try {
      viewer.zoom(amount)
    } finally {
      controls.disableZoom = disabled
    }
  }
  scene.addEventListener('pointerdown', event => {
    pressed = true
    origin = [event.clientX, event.clientY]
    zoom(true)
  }, {signal})
  scene.addEventListener('pointerup', () => { origin = null }, {signal})
  scene.addEventListener('pointermove', event => {
    if (origin && event.buttons && Math.hypot(event.clientX - origin[0], event.clientY - origin[1]) > 4) {
      hint.hidden = true
    }
  }, {signal})
  scene.addEventListener('focusin', () => zoom(true), {signal})
  scene.addEventListener('focusout', () => { if (!pressed) zoom(false) }, {signal})
  scene.addEventListener('pointerleave', () => {
    pressed = false
    origin = null
    zoom(false)
  }, {signal})
  scene.addEventListener('wheel', event => {
    if (controls.disableZoom && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      zoomOnce(-event.deltaY * (event.deltaMode === 1 ? 18 : 1) / 30)
    }
  }, {capture: true, passive: false, signal})
  scene.addEventListener('keydown', event => {
    if (zoomKeys.includes(viewKey(event))) {
      event.preventDefault()
      zoomOnce((event.key === '-' ? -1 : 1) / viewer.zoomSensitivity)
    }
  }, {signal})
}

export function stage() {
  const id = name => document.getElementById(name)
  const root = id('stage')
  const scene = id('scene')
  const hint = id('hint')
  const sizes = id('sizes')
  const reset = id('reset')
  const ar = id('ar')
  const arMessage = id('ar-message')
  const retryButton = id('retry')
  const percent = id('percent')
  const bar = id('progress')
  let selection, alt, viewer, paint, overlay, session
  let state = 'poster'
  let recovery = false
  let resetRenderer
  let shown = false
  let dragged = false
  let urls = []
  let queuedKey
  let look
  function updateHeight() {
    if (look && selection) {
      const type = selection.cushion === 'none' ? 'none' : 'cushion'
      id('height').textContent = look.seatHeight[type]
    }
  }
  async function loadLook() {
    look = await loadJSON('models/look.json', data => {
      if (!data?.camera?.orbit || !data.frame || !data.seat || !data.cushion || !data.seatHeight) {
        throw new Error('Invalid look')
      }
      return data
    })
    updateHeight()
    return look
  }
  function requestLook() {
    const result = loadLook()
    result.catch(console.warn)
    return result
  }
  let lookReady = requestLook()
  function setSizes(next) {
    shown = next
    sizes.setAttribute('aria-pressed', String(shown))
    sizes.querySelector('span').textContent = shown ? 'Hide sizes' : 'Show sizes'
    overlay?.update(selection, shown)
  }
  function focusScene() {
    scene.focus({preventScroll: true})
  }
  function status(next) {
    state = root.dataset.state = next
    for (const name of ['loading', 'error', 'unsupported']) id(name).hidden = name !== next
    const active = document.activeElement
    const unavailable = next === 'unsupported' || next === 'error'
    if ((unavailable && active === sizes) ||
        (next !== 'error' && active === retryButton) ||
        (next !== 'ready' && (active === reset || active === ar))) focusScene()
    retryButton.hidden = next !== 'error'
    sizes.hidden = unavailable
    if (unavailable) {
      setSizes(false)
      queuedKey = null
    }
    if (next !== 'ready') {
      reset.hidden = ar.hidden = true
      arMessage.textContent = ''
    }
    hint.hidden = dragged || next === 'unsupported' || next === 'error'
  }

  function cleanup() {
    dragged = hint.hidden && state === 'ready'
    session?.abort()
    scene.tabIndex = 0
    if (viewer && document.activeElement === viewer) focusScene()
    scene.replaceChildren()
    for (const url of urls) URL.revokeObjectURL(url)
    urls = []
    viewer = paint = overlay = null
  }

  function fail(error) {
    console.warn(error)
    cleanup()
    status('error')
  }

  function lost() {
    const old = viewer
    cleanup()
    resetRenderer = () => internal(old, 'renderer').constructor.resetSingleton()
    if (recovery) return fail(new Error('WebGL context lost again'))
    recovery = true
    status('poster')
    start()
  }

  async function update() {
    if (!paint) return
    const current = session
    const chosen = selection
    try {
      if (state === 'ready') overlay.update(chosen, shown)
      await paint(chosen)
      if (current.signal.aborted || selection !== chosen) return
      if (state === 'ready') {
        ar.hidden = !viewer.canActivateAR
        return
      }
      overlay.update(chosen, shown)
      status('ready')
      arControls(viewer, ar, arMessage, () => selection, overlay, current.signal)
      if (queuedKey) {
        viewer.shadowRoot.querySelector('.userInput').dispatchEvent(new KeyboardEvent('keydown', {
          key: queuedKey, bubbles: true, composed: true, cancelable: true
        }))
        queuedKey = null
      }
    } catch (error) {
      if (!current.signal.aborted && selection === chosen) fail(error)
    }
  }

  async function start() {
    if (state !== 'poster') return
    percent.textContent = '0%'
    bar.value = 0
    status('loading')
    session = new AbortController()
    const {signal} = session
    try {
      resetRenderer?.()
      resetRenderer = null
      if (!document.createElement('canvas').getContext('webgl2')) {
        status('unsupported')
        return
      }
      const {model, hdr, look} = await assets(percent, bar, signal, lookReady)
      urls = [URL.createObjectURL(model)]
      if (hdr) urls.push(URL.createObjectURL(hdr))
      viewer = makeViewer(look, urls[0], urls[1], alt)
      const loaded = new Promise((resolve, reject) => {
        viewer.addEventListener('load', resolve, {once: true, signal})
        viewer.addEventListener('error', event => {
          if (event.detail.type === 'webglcontextlost') {
            reject(new Error('WebGL context lost'))
            lost()
          } else if (state === 'ready') fail(event.detail.sourceError)
          else reject(event.detail.sourceError)
        }, {signal})
      })
      const focused = document.activeElement === scene
      scene.removeAttribute('tabindex')
      scene.append(viewer)
      const loading = timed(loaded, 30000)
      loading.catch(() => {})
      interaction(scene, viewer, hint, signal)
      if (focused) viewer.shadowRoot.querySelector('.userInput').focus()
      await loading
      if (signal.aborted) return
      paint = materials(viewer, look, signal)
      overlay = dimensions(viewer, internal(viewer, 'controls'), look, signal)
      viewer.addEventListener('camera-change', event => {
        if (state === 'ready' && event.detail.source === 'user-interaction') {
          arMessage.textContent = ''
          reset.hidden = false
        }
      }, {signal})
      reset.onclick = () => {
        const sceneModel = internal(viewer, 'scene')
        overlay.resetZoom(parseFloat(look.camera.orbit.split(' ')[2]), sceneModel.adjustedFoV(parseFloat(look.camera.fov)))
        viewer.cameraOrbit = look.camera.orbit
        viewer.fieldOfView = look.camera.fov
        viewer.cameraTarget = look.camera.target
        // Orbiting changes the live camera, but leaves these attributes at their original values.
        viewer.requestUpdate('cameraOrbit')
        viewer.requestUpdate('fieldOfView')
        viewer.requestUpdate('cameraTarget')
        viewer.jumpCameraToGoal()
        sizes.focus({preventScroll: true})
        reset.hidden = true
      }
      await update()
    } catch (error) {
      if (!signal.aborted) fail(error)
    }
  }

  scene.addEventListener('pointerdown', start)
  scene.addEventListener('keydown', event => {
    const key = viewKey(event)
    const enter = event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey
    if (!key && !enter) return
    start()
    if (!viewer && state === 'loading' && key) {
      event.preventDefault()
      queuedKey = key
    }
  })
  sizes.onclick = () => {
    setSizes(!shown)
    start()
  }
  retryButton.onclick = () => {
    recovery = false
    if (!look) lookReady = requestLook()
    status('poster')
    start()
  }
  function auto() {
    if (navigator.connection?.saveData) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        start()
      }
    })
    observer.observe(root)
  }
  afterPageLoad(auto)
  return {
    select(next, description) {
      selection = next
      arMessage.textContent = ''
      updateHeight()
      alt = description
      scene.setAttribute('aria-label', alt)
      if (viewer) viewer.alt = alt
      ar.hidden = true
      update()
    },
    start() {
      if (!navigator.connection?.saveData) start()
    }
  }
}
