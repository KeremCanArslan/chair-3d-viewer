export const groups = {
  frame: {graphite: 'Graphite', white: 'White', olive: 'Olive', brick: 'Brick red'},
  seat: {birch: 'Natural birch', walnut: 'Walnut stain', black: 'Black stain'},
  cushion: {none: 'None', oat: 'Oat felt', charcoal: 'Charcoal felt'}
}

export const keys = Object.keys(groups)
export const defaults = Object.fromEntries(keys.map(key => [key, Object.keys(groups[key])[0]]))

export function read(params) {
  const selection = {}
  for (const key of keys) {
    const value = params.get(key)
    selection[key] = Object.hasOwn(groups[key], value) ? value : defaults[key]
  }
  return selection
}

export function address(selection, url = new URL(location.href)) {
  const params = url.searchParams
  for (const key of keys) {
    if (selection[key] === defaults[key]) params.delete(key)
    else params.set(key, selection[key])
  }
  return url
}

export function requestLink(url) {
  const link = new URL(url)
  if (link.hash === '#request') link.hash = ''
  return link
}

export function addressWriter(win = window) {
  let timer
  function write(url) {
    clearTimeout(timer)
    timer = undefined
    if (url.href === win.location.href) return
    try {
      win.history.replaceState(win.history.state, '', url)
    } catch (error) {
      if (error.name !== 'SecurityError') throw error
      timer = setTimeout(() => write(url), 1000)
    }
  }
  return {write, get pending() { return timer !== undefined }}
}

export function poster(selection) {
  return 'posters/' + keys.map(key => selection[key]).join('-') + '.webp'
}

export function describe(selection) {
  const labels = {}
  for (const key of keys) labels[key] = groups[key][selection[key]]
  const cushion = selection.cushion === 'none' ? 'no cushion' : labels.cushion + ' cushion'
  const summary = (labels.frame + ' frame, ' + labels.seat + ', ' + cushion).toLowerCase()
  return {labels, summary}
}

export function priceTable(table) {
  const values = [table.base]
  for (const key of keys) {
    for (const value of Object.keys(groups[key])) values.push(table[key]?.[value])
  }
  if (!values.every(Number.isFinite) || typeof table.currency !== 'string') {
    throw new Error('Invalid prices')
  }
  const format = maximumFractionDigits => new Intl.NumberFormat('en-US', {
    style: 'currency', currency: table.currency, maximumFractionDigits, minimumFractionDigits: 0
  })
  const whole = format(0)
  const fractional = format(2)
  return selection => {
    const total = keys.reduce((sum, key) => sum + table[key][selection[key]], table.base)
    return (Number.isInteger(total) ? whole : fractional).format(total)
  }
}
