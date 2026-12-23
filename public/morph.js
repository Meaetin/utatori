let worker
let next = 0
const pending = new Map()

function startWorker() {
  const instance = new Worker(new URL('./morph/worker.js', import.meta.url), {type:'module'})
  function failed() {
    if (worker !== instance) return
    instance.terminate()
    worker = undefined
    for (const job of pending.values()) job.reject(Error('Japanese dictionary unavailable'))
    pending.clear()
  }
  instance.onerror = instance.onmessageerror = failed
  instance.onmessage = ({data:{id, tokens, error}}) => {
    if (error === 'load') return failed()
    const job = pending.get(id)
    if (!job) return
    pending.delete(id)
    if (error) job.reject(Error('Could not segment this line'))
    else job.resolve(tokens)
  }
  return instance
}

export async function tokenize(text) {
  if (typeof text !== 'string') throw TypeError('Expected a lyric line')
  if (!text.length) return []
  worker ??= startWorker()
  const id = ++next
  return new Promise((resolve, reject) => {
    pending.set(id, {resolve, reject})
    worker.postMessage({id, text})
  })
}
