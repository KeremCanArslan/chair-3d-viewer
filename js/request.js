import {requestLink} from './options.js'

export function request() {
  const form = document.getElementById('form')
  const result = document.getElementById('result')
  const name = document.getElementById('name')
  const email = document.getElementById('email')
  const note = document.getElementById('note')
  const mail = document.getElementById('mail')
  const [mailHeader, mailBody] = mail.children
  let chair

  function validate(field) {
    const valid = !!field.value.trim() && !field.validity.typeMismatch
    document.getElementById(field.id + '-error').hidden = valid
    field.setAttribute('aria-invalid', String(!valid))
    return valid
  }

  function preview() {
    const {labels, summary, price, url} = chair
    mailHeader.textContent = [
      `From: ${name.value} <${email.value}>`,
      'Subject: Chair request: ' + summary
    ].join('\n') + '\n'
    mailBody.textContent = [
      'Frame: ' + labels.frame,
      'Seat and back: ' + labels.seat,
      'Cushion: ' + labels.cushion,
      'Size: 480 × 530 × 800 mm',
      'Price: ' + (price ? price + ' (sample)' : ''),
      'See it: ' + requestLink(url).href,
      'Note: ' + note.value
    ].join('\n')
  }

  name.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return
    event.preventDefault()
    email.focus()
  }
  form.onsubmit = event => {
    event.preventDefault()
    if (form.hidden) return
    name.value = name.value.trim()
    email.value = email.value.trim()
    const invalid = [name, email].filter(field => !validate(field))
    if (invalid.length) {
      invalid[0].focus()
      return
    }
    document.activeElement.blur()
    form.hidden = true
    result.hidden = false
    preview()
    result.querySelector('h3').focus()
  }
  form.querySelector('button').disabled = false
  form.oninput = event => {
    if (event.target.getAttribute('aria-invalid') === 'true') validate(event.target)
  }
  document.getElementById('edit').onclick = () => {
    result.hidden = true
    form.hidden = false
    name.focus()
  }
  document.addEventListener('pointerdown', event => {
    if (form.contains(document.activeElement) && !event.target.closest('input, textarea, label, button, a')) {
      document.activeElement.blur()
    }
  })
  return data => {
    chair = data
    document.getElementById('summary').src = data.poster
    document.getElementById('total').textContent = data.price
    if (!result.hidden) preview()
  }
}
