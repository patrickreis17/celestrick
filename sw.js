const C="celestrick-v31";
const ASSETS=["./","index.html","manifest.webmanifest","icon-180.webp","icon-192.webp","icon-512.webp"];
self.addEventListener("install",e=>e.waitUntil(caches.open(C).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("celestrick-")&&k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",e=>{if(e.request.method!=="GET"||new URL(e.request.url).origin!==self.location.origin)return;e.respondWith(fetch(e.request).then(async r=>{if(r.ok){const c=await caches.open(C);await c.put(e.request,r.clone()).catch(()=>{});}return r;}).catch(async()=>{const r=await caches.match(e.request);return r||(e.request.mode==="navigate"?await caches.match("index.html"):null)||Response.error();}));});
