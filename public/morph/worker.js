import { createAnalyzer } from './engine.js'

let ready
self.onmessage = async ({data:{id, text}}) => {
  ready ??= fetch('./ipadic.bin', {signal: AbortSignal.timeout(45000)}).then(createAnalyzer)
  let analyze
  try { analyze = await ready }
  catch { return self.postMessage({id, error:'load'}) }
  try { self.postMessage({id, tokens: analyze(text)}) }
  catch { self.postMessage({id, error:'line'}) }
}
