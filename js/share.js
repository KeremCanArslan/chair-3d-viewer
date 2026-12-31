import {address} from './options.js'

export function embedCode(url) {
  const src = url.href.replaceAll('&', '&amp;')
  return `<iframe src="${src}" title="Plywood chair in 3D" width="100%" height="640" style="border:0" loading="lazy" allow="xr-spatial-tracking; fullscreen"></iframe>`
}

export function share() {
  const code = document.getElementById('code')
  const copy = document.getElementById('copy')
  const link = document.getElementById('open')
  let timer
  copy.onclick = async () => {
    clearTimeout(timer)
    try {
      await navigator.clipboard.writeText(code.value)
    } catch (error) {
      console.warn('Clipboard unavailable', error)
      code.focus()
      code.select()
      try {
        if (!document.execCommand('copy')) throw new Error('Copy unavailable')
      } catch (failure) {
        console.warn(failure)
        copy.textContent = 'Select and copy'
        return
      }
    }
    copy.textContent = 'Copied'
    timer = setTimeout(() => { copy.textContent = 'Copy code' }, 2000)
  }
  return selection => {
    const url = address(selection, new URL('embed.html', location.href))
    link.href = url.href
    code.value = embedCode(url)
    clearTimeout(timer)
    copy.textContent = 'Copy code'
  }
}
