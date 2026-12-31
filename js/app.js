import {address, addressWriter, describe, keys, poster, priceTable, read} from './options.js'
import {request} from './request.js'
import {share} from './share.js'
import {loadJSON, stage} from './viewer.js'

const options = document.getElementById('options')
const picture = document.getElementById('poster')
const price = document.getElementById('price')
const updateRequest = document.getElementById('form') && request()
const updateShare = document.getElementById('share') && share()
const view = stage()
const addressBar = addressWriter()
let selection
let calculate
price.setAttribute('aria-live', 'off')

function render(next) {
  addressBar.write(address(next))
  for (const key of keys) options.elements[key].value = next[key]
  if (selection && keys.every(key => next[key] === selection[key])) return
  selection = next
  const info = describe(selection)
  for (const label of document.querySelectorAll('[data-choice]')) {
    label.textContent = info.labels[label.dataset.choice]
  }
  const path = poster(selection)
  if (picture.getAttribute('src') !== path) picture.src = path
  picture.alt = 'Plywood chair, ' + info.summary
  view.select(selection, picture.alt)
  updatePrice()
  updateShare?.(selection)
}

function updatePrice() {
  const amount = calculate?.(selection) ?? ''
  if (price.textContent !== amount) price.textContent = amount
  updateRequest?.({...describe(selection), poster: poster(selection), price: amount, url: address(selection)})
}

function restore(event) {
  if (event?.type === 'pageshow' && addressBar.pending) return
  render(read(new URLSearchParams(location.search)))
  requestAnimationFrame(() => {
    for (const key of keys) options.elements[key].value = selection[key]
  })
}
options.onchange = () => {
  render(read(new FormData(options)))
  view.start()
}
window.addEventListener('pageshow', restore)
window.addEventListener('popstate', restore)
restore()
document.dispatchEvent(new Event('app-ready'))
loadJSON('prices.json', priceTable).then(table => {
  calculate = table
  updatePrice()
  // Let the initially silent price reach the accessibility tree before announcing changes.
  requestAnimationFrame(() => requestAnimationFrame(() => price.setAttribute('aria-live', 'polite')))
}).catch(error => {
  console.warn(error)
  price.setAttribute('data-unavailable', '')
  calculate = () => 'Price on request'
  updatePrice()
})
