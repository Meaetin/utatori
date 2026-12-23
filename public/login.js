const form = document.querySelector('#unlock')
const input = form.querySelector('input')
const message = form.querySelector('[role=status]')
const submit = form.querySelector('#enter')
const toggle = form.querySelector('#show')
toggle.onclick = () => {
  const show = input.type === 'password'
  input.type = show ? 'text' : 'password'
  toggle.setAttribute('aria-label', show ? 'Hide passphrase' : 'Show passphrase')
  toggle.setAttribute('aria-pressed', String(show))
}
async function unlock(event) {
  event?.preventDefault()
  message.textContent = ''
  submit.disabled = true
  try {
    const response = event ? await fetch('/api/login', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({passphrase:input.value})
    }) : await fetch('/api/session')
    const result = await response.json()
    if (!response.ok) { message.textContent = result.error; return }
    if (!result.authorized && !result.ok) return
    input.value = ''
    const { start } = await import('./app.js')
    start()
    document.querySelector('#access').remove()
    document.querySelector('#app').hidden = false
  } catch {
    message.textContent = 'Could not open UtaTori. Check your connection and retry.'
  } finally { submit.disabled = false }
}
form.onsubmit = unlock
unlock()
