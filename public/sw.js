// Answers /_play/<signature> range requests with bytes the page is still
// reading from the chain, so <video> and <audio> can play before the end.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const { pathname, origin } = new URL(event.request.url)
  if (origin === self.location.origin && pathname.startsWith('/_play/')) {
    event.respondWith(play(event, pathname.slice(7)))
  }
})

async function play(event, id) {
  const client = await self.clients.get(event.clientId)
  if (!client) return new Response('No page', { status: 404 })
  const range = /bytes=(\d+)-(\d*)/.exec(event.request.headers.get('range') ?? '')
  const start = range ? Number(range[1]) : 0
  const end = range?.[2] ? Number(range[2]) + 1 : Infinity
  const reply = await new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = (m) => resolve(m.data)
    client.postMessage({ play: id, start, end }, [port2])
  })
  if (reply.error) return new Response(reply.error, { status: reply.status ?? 500 })
  return new Response(reply.bytes, {
    status: 206,
    headers: {
      'content-type': reply.mime,
      'accept-ranges': 'bytes',
      'content-length': String(reply.bytes.byteLength),
      'content-range': `bytes ${start}-${start + reply.bytes.byteLength - 1}/${reply.total}`,
      'cache-control': 'no-store',
    },
  })
}
