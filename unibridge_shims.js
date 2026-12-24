(function(){ if (!document.querySelector("link[rel~=icon]")) { var l = document.createElement("link"); l.rel = "icon"; l.href = "data:,"; document.head.appendChild(l); } })();
// UniBridge runtime shims, learned from CATS / CF / MSM ports. Injected into every web build.
(function () {
  // Stable virtual Android ID (MSM: empty ID => "Too Many Accounts Created").
  var k = "unibridge.androidId";
  var id = localStorage.getItem(k);
  if (!id) { var a = new Uint8Array(8); crypto.getRandomValues(a); id = Array.from(a, b => b.toString(16).padStart(2, "0")).join(""); localStorage.setItem(k, id); }
  window.UNIBRIDGE_ANDROID_ID = id; window.ARC_JNI_getAndroidID = function () { return id; };
  // Unlock Web Audio on first interaction (CF: music and PCM effects use Web Audio).
  function unlock() { (window.__audioCtxs || []).forEach(c => c.state === "suspended" && c.resume()); }
  ["pointerdown", "keydown", "touchstart"].forEach(e => addEventListener(e, unlock, { once: false, passive: true }));
  // Fit canvas to the tab, keep aspect (CF: 16:9 preserved).
  function fit() { if (window.UB_ASPECT) return; var c = document.querySelector("canvas"); if (!c) return; var w = c.width, h = c.height; if (!w || !h) return;
    var s = Math.min(innerWidth / w, innerHeight / h); c.style.width = w * s + "px"; c.style.height = h * s + "px"; }
  addEventListener("resize", fit); setInterval(fit, 1000);
  // Fixed-shape games (portrait phone games): window.UB_ASPECT = [min, max] width/height. A window inside that range is filled;
  // a wider one (a desktop tab) gets a centred box of the widest allowed shape with black bars, never a stretched picture.
  (function () {
    var A = window.UB_ASPECT; if (!A) return;
    var st = document.createElement("style");
    st.textContent = "html,body{background:#000!important;overflow:hidden!important}canvas{position:fixed!important;margin:0!important;max-width:none!important;max-height:none!important;flex:none!important}";
    (document.head || document.documentElement).appendChild(st);
    var last = "";
    function lay() {
      var c = document.querySelector("canvas"); if (!c) return;
      var iw = innerWidth, ih = innerHeight, r = iw / ih, w = iw, h = ih;
      if (r < A[0]) h = iw / A[0]; else if (r > A[1]) w = ih * A[1];
      w = Math.floor(w); h = Math.floor(h);
      var key = w + "x" + h; if (key === last) return; last = key;
      c.style.width = w + "px"; c.style.height = h + "px"; c.style.left = Math.floor((iw - w) / 2) + "px"; c.style.top = Math.floor((ih - h) / 2) + "px";
      dispatchEvent(new Event("resize"));            // the engine page re-reads the canvas size and tells the game
    }
    addEventListener("resize", lay); setInterval(lay, 500); lay();
  })();
  // Block outbound network except same-origin; games talk to the local guest/relay only.
  // ---- GitHub Pages: no COOP/COEP headers, and big files must be split. (1) register coi-sw.js, which adds the headers that
  // WebAssembly threads need, and reload once; (2) rebuild files that were split into <name>.000, <name>.001... (chunks.json)
  var coiTries = +(sessionStorage.getItem("ub-coi") || 0);
  if (!window.crossOriginIsolated && "serviceWorker" in navigator && window.isSecureContext && coiTries < 4) {
    sessionStorage.setItem("ub-coi", String(coiTries + 1)); window.__ubWaitReload = true;   // hold the big downloads until the reload
    var reloaded = false, go = function () { if (!reloaded) { reloaded = true; location.reload(); } };
    navigator.serviceWorker.register("coi-sw.js").then(function () {
      if (navigator.serviceWorker.controller) return go();                  // controlled but not isolated: this load predates the worker
      navigator.serviceWorker.addEventListener("controllerchange", go);     // clients.claim() in the worker fires this
      setTimeout(go, 2500);                                                 // never stall: try again (bounded by coiTries)
    }).catch(function () { window.__ubWaitReload = false; });
  }
  var f = window.fetch, chunkMap = null;
  function loadChunkMap() {
    if (!chunkMap) chunkMap = f.call(window, "chunks.json" + (window.UB_FILES ? "?v=" + window.UB_FILES : "")).then(function (r) { return r.ok ? r.json() : { files: {} }; }).catch(function () { return { files: {} }; });
    return chunkMap;
  }
  async function chunked(url, o) {
    var m = await loadChunkMap(), name = url.split("?")[0].split("/").pop(), e = m.files && m.files[name];
    if (!e) return f.call(window, url, o);
    if (!window.__ubProg) { var t = 0; for (var k in m.files) t += m.files[k].size; window.__ubProg = { done: 0, total: t }; }
    var base = url.split("?")[0].replace(/[^\/]*$/, ""), i = 0;
    async function part(n) {                                            // one part, tried again if the connection drops
      for (var go = 1; ; go++) try {
        var r = await f.call(window, base + n); if (!r.ok) throw new Error("HTTP " + r.status); return new Uint8Array(await r.arrayBuffer());
      } catch (x) { if (go === 5) throw new Error("could not download " + n + " (" + x.message + ")"); await new Promise(function (ok) { setTimeout(ok, 1000 * go); }); }
    }
    var stream = new ReadableStream({ async pull(c) {
      if (i === e.parts.length) return c.close();
      try { var b = await part(e.parts[i++]); c.enqueue(b); window.__ubProg.done += b.length; } catch (x) { window.__ubProg.error = x.message; c.error(x); }
    } }, { highWaterMark: 1 });
    return new Response(stream, { status: 200, headers: { "Content-Type": e.type || "application/octet-stream", "Content-Length": String(e.size) } });
  }
  window.fetch = function (u, o) {
    var su = typeof u === "string" ? u : (u && u.url) || "";
    if (/(^|\/)index\.(data|wasm)(\?|$)/.test(su)) return window.__ubWaitReload ? new Promise(function () {}) : chunked(su, o); try { var x = new URL(u, location.href); if (x.origin !== location.origin) return Promise.reject(new TypeError("blocked by UniBridge: " + x.origin)); } catch (e) {} return f.call(this, u, o); };
  // NativeActivity input bridge: route the page's pointer/key events to the nativeactivity mod's exports.
  var bt = setInterval(function () {
    var M = window.Module; if (!M || !M._unibridge_pointer) return; clearInterval(bt);
    var kc = { 27: 4, 13: 66, 32: 62, 37: 21, 38: 19, 39: 22, 40: 20 };   // Esc->BACK, Enter, Space, arrows
    M._arecomp_input_pointer = function (a, x, y, id) { M._unibridge_pointer(a === 3 ? 2 : a, x, y, id | 0); };
    M._arecomp_input_key = function (down, code) { M._unibridge_key(down, kc[code] || code); };
  }, 200);
  // Hide the engine log pane (it covers a fifth of the screen); F2 toggles it for debugging.
  var st = document.createElement("style"); st.id = "ub-hide-log"; st.textContent = "pre#log{display:none!important}";
  (document.head || document.documentElement).appendChild(st);
  addEventListener("keydown", function (e) { if (e.key === "F2") { var x = document.getElementById("ub-hide-log"); x.disabled = !x.disabled; e.preventDefault(); } });
  // ---- audio: PCM from the AudioTrack emulation (mods/audio.c) -> WebAudio, gapless scheduling
  var actx, anext = 0;
  window.UB_audio_play = function (f, rate, ch) {
    if (!actx) { actx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: rate, latencyHint: "interactive" });
                 (window.__audioCtxs = window.__audioCtxs || []).push(actx); }
    if (actx.state !== "running") return;                       // before the first click: drop, do not pile up
    var frames = (f.length / ch) | 0, buf = actx.createBuffer(ch, frames, rate);
    for (var c = 0; c < ch; c++) { var d = buf.getChannelData(c); for (var i = 0, j = c; i < frames; i++, j += ch) d[i] = f[j]; }
    var t = actx.currentTime;
    if (anext < t + 0.02) anext = t + 0.04;                      // underrun: re-sync with a small lead
    if (anext - t > 0.5) return;                                 // too far ahead: drop to bound latency
    var s = actx.createBufferSource(); s.buffer = buf; s.connect(actx.destination); s.start(anext); anext += buf.duration;
  };
  // ---- microphone: getUserMedia -> AudioWorklet -> cb(Float32Array mono); the game encodes and sends it over its own WebSocket
  var mic = null, micGen = 0;
  window.UB_mic = async function (on, rate, cb) {
    var g = ++micGen, stop = function (m) { m.st.getTracks().forEach(function (t) { t.stop(); }); m.cx.close(); };
    if (mic) { stop(mic); mic = null; }
    if (!on) return;
    var st = null, cx = null;
    try {
      st = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      cx = new AudioContext({ sampleRate: rate });
      var u = URL.createObjectURL(new Blob(["registerProcessor('ub-mic',class extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(480);this.n=0}process(i){const c=i[0][0];if(c)for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n==480){this.port.postMessage(this.b,[this.b.buffer]);this.b=new Float32Array(480);this.n=0}}return true}})"], { type: "text/javascript" }));
      await cx.audioWorklet.addModule(u); URL.revokeObjectURL(u);
      if (g !== micGen) { stop({ st: st, cx: cx }); return; }           // stopped while the permission prompt was open
      var node = new AudioWorkletNode(cx, "ub-mic", { numberOfOutputs: 0 }); node.port.onmessage = function (e) { if (g === micGen) cb(e.data); };
      cx.createMediaStreamSource(st).connect(node); mic = { st: st, cx: cx, node: node };
      if (cx.state !== "running") cx.resume();
      console.log("[mic] recording at " + cx.sampleRate + " Hz");
    } catch (e) { if (st) st.getTracks().forEach(function (t) { t.stop(); }); if (cx) cx.close(); console.warn("[mic] not available: " + (e && e.message || e)); }
  };
  // ---- saves: flush IndexedDB-backed /persist every few seconds and when the tab is hidden/closed
  var syncing = false;
  function flush() { var M = window.Module; if (syncing || !M || !M.FS || !M.FS.syncfs) return; syncing = true;
    try { M.FS.syncfs(false, function () { syncing = false; }); } catch (e) { syncing = false; } }
  setInterval(flush, 4000);
  addEventListener("visibilitychange", function () { if (document.hidden) flush(); });
  addEventListener("pagehide", flush);
  // ---- picture: full retina size, 4x smoothed edges, sharp textures at an angle. If the graphics chip falls behind, UB_gpu steps down.
  // ?scale=N pixel ratio, ?msaa=0|2|4 edge smoothing, ?aniso=N texture sharpness, ?adapt=0 never step down
  (function () {
    var qs = new URLSearchParams(location.search), num = function (k, d) { var v = parseFloat(qs.get(k)); return v >= 0 ? v : d; };
    var real = window.devicePixelRatio || 1, want = num("scale", 0) || Math.min(real, 2), forced = num("scale", 0) > 0;
    Object.defineProperty(window, "devicePixelRatio", { get: function () { return want; }, configurable: true });
    var P = window.UB_pic = { samples: num("msaa", 4), aniso: num("aniso", 8), steps: 0 };
    // the game draws into this surface; emscripten's own has no smoothing, only 16-bit depth, no stencil, and is not resized with the canvas
    function build(cx) {
      var gl = cx.GLctx, w = gl.canvas.width, h = gl.canvas.height, n = Math.min(P.samples, gl.getParameter(gl.MAX_SAMPLES)) | 0;
      var rb = gl.getParameter(gl.RENDERBUFFER_BINDING), tx = gl.getParameter(gl.TEXTURE_BINDING_2D);
      var fr = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), fd = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
      if (!cx.ubColor) { cx.ubColor = gl.createRenderbuffer(); cx.ubResolve = gl.createFramebuffer(); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, cx.ubResolve);
      gl.bindTexture(gl.TEXTURE_2D, cx.defaultColorTarget);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cx.defaultColorTarget, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, cx.defaultFbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, null);
      gl.bindRenderbuffer(gl.RENDERBUFFER, cx.ubColor);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.RGBA8, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, cx.ubColor);
      gl.bindRenderbuffer(gl.RENDERBUFFER, cx.defaultDepthTarget);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.DEPTH24_STENCIL8, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, cx.defaultDepthTarget);
      var st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.bindTexture(gl.TEXTURE_2D, tx);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fr); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fd);
      cx.ubW = w; cx.ubH = h; cx.ubN = P.samples;
      console.log("[pic] surface " + w + "x" + h + " smoothing " + n + "x" + (st === gl.FRAMEBUFFER_COMPLETE ? "" : " INCOMPLETE 0x" + st.toString(16)));
      if (st !== gl.FRAMEBUFFER_COMPLETE && P.samples) { P.samples = 0; build(cx); }
    }
    function present(cx) {
      var gl = cx.GLctx, sc = gl.isEnabled(gl.SCISSOR_TEST), fr = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING), fd = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
      if (sc) gl.disable(gl.SCISSOR_TEST);
      var w = Math.min(cx.ubW, gl.canvas.width), h = Math.min(cx.ubH, gl.canvas.height), blit = function (a, b, ww, hh) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, a); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, b); gl.blitFramebuffer(0, 0, ww, hh, 0, 0, ww, hh, gl.COLOR_BUFFER_BIT, gl.NEAREST); };
      blit(cx.defaultFbo, cx.ubResolve, cx.ubW, cx.ubH); blit(cx.ubResolve, null, w, h);   // smooth, then show (the page's own buffer has no alpha: two steps)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fr); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fd);
      if (sc) gl.enable(gl.SCISSOR_TEST);
      if (cx.ubW !== gl.canvas.width || cx.ubH !== gl.canvas.height || cx.ubN !== P.samples) build(cx);
    }
    var tries = setInterval(function () {
      if (typeof GL === "undefined" || !GL.currentContext || !GL.currentContext.defaultFbo) return;
      clearInterval(tries);
      var cx = GL.currentContext, gl = cx.GLctx, ext = gl.getExtension("EXT_texture_filter_anisotropic");
      GL.resizeOffscreenFramebuffer = build; GL.blitOffscreenFramebuffer = present; build(cx);
      if (ext && P.aniso > 1) {
        var top = Math.min(P.aniso, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)), A = ext.TEXTURE_MAX_ANISOTROPY_EXT;
        ["texParameteri", "texParameterf"].forEach(function (f) { var o = gl[f].bind(gl);
          gl[f] = function (t, p, v) { if (p === A) v = Math.max(v, t === gl.TEXTURE_2D ? top : 1); o(t, p, v); if (p === gl.TEXTURE_MIN_FILTER && t === gl.TEXTURE_2D && v >= 0x2700) o(t, A, top); }; });
      }
    }, 5);
    // called every 120 frames by mods/gldefer.c. When the game stays slow, try one step less; keep it only if that really is faster (a slow
    // processor gains nothing from fewer pixels), else put the sharp picture back. After ~2 minutes of smooth play try one step up again.
    var L = [[2, 4], [1.5, 4], [1.5, 2], [1.25, 2], [1, 2], [1, 0]].filter(function (l) { return l[0] <= Math.max(1, want) && l[1] <= P.samples; }), top = [want, P.samples];
    L = [top].concat(L.filter(function (l) { return l[0] < top[0] || (l[0] === top[0] && l[1] < top[1]); }));
    var at = 0, low = 0, high = 0, rest = 0, pause = 60e3, trial = 0, base = 0, sum = 0, noUp = 0, down = 0, on = num("adapt", 1) !== 0 && !forced;
    function go(i) { at = i; P.steps = i; P.samples = L[i][1]; if (want !== L[i][0]) { want = L[i][0]; dispatchEvent(new Event("resize")); } }
    window.UB_gpu = function (wait, fps) {
      P.wait = wait; P.fps = fps; var t = performance.now();
      if (!on || document.hidden) { low = high = 0; if (trial) { if (at === down) go(at - 1); trial = 0; } return; }
      if (trial) {        // reports 1-2: settling, 3-4: measured one step down, 5-6: back up and settling, 7-8: measured again (rules out "it had just finished loading")
        trial++; if (trial === 4) sum = fps; else if (trial === 5) { sum = (sum + fps) / 2; if (sum > base * 1.15) go(at - 1); else trial = 9; }
        else if (trial === 8) base = fps; else if (trial === 9) base = (base + fps) / 2;
        if (trial < 9) return; var back = P.steps < down, ok = back && sum > base * 1.15; trial = 0; low = 0;
        console.log("[pic] " + base.toFixed(0) + " fps, one step down " + sum.toFixed(0) + ": " + (ok ? "kept" : "no real gain, sharp picture stays"));
        if (ok) go(down); else { if (!back) go(at - 1); rest = t + pause; pause = Math.min(pause * 2, 960e3); } return;
      }
      if (t < 60e3) return;                                          // still loading
      if (fps < 45) { base = low ? (base * low + fps) / (low + 1) : fps; low++; high = 0; } else { low = 0; high++; }
      if (noUp === 1 && low >= 2) { noUp = 2; go(at + 1); low = 0; return; }           // the step up was too much: back down for good
      if (low >= 4 && t > rest && at < L.length - 1) { trial = 1; down = at + 1; go(down); }
      else if (high >= 50 && at > 0 && noUp !== 2) { noUp = 1; high = 0; go(at - 1); }
    };
  })();
  // ---- music: the game writes an mp3 into /persist and asks its Java MusicPlayer to play it (mods/audio.c)
  var mus = null, musPath = "", musVol = 1, musUrl = null;
  window.UB_music = function (cmd, path, vol) {
    var FS = window.Module && Module.FS;
    if (cmd === 4) { var q = parseFloat(new URLSearchParams(location.search).get("music")); musVol = q >= 0 ? Math.min(1, q) : Math.max(0, Math.min(1, vol)); if (mus) mus.volume = musVol; return; }
    if (cmd === 0) { musPath = path; return; }
    if (cmd === 1) {
      if (!mus) { mus = new Audio(); mus.loop = true; }
      try {
        var data = FS.readFile(musPath), url = URL.createObjectURL(new Blob([data], { type: "audio/mpeg" }));
        if (musUrl) URL.revokeObjectURL(musUrl); musUrl = url; mus.src = url;
      } catch (e) { if (!mus.src) return; }
      window.__mus = mus; mus.volume = musVol; var p = mus.play(); if (p && p.catch) p.catch(function () { window.__musicPending = true; });
    } else if (cmd === 2 && mus) mus.pause();
    else if (cmd === 3 && mus) { mus.pause(); mus.currentTime = 0; }
  };
  ["pointerdown", "keydown", "touchstart"].forEach(function (e) { addEventListener(e, function () {
    if (window.__musicPending && mus) { window.__musicPending = false; mus.play().catch(function () {}); } }, { passive: true }); });
  // ---- loading text, bottom centre: preparing -> downloading (MB and %) -> starting -> gone once frames are drawn
  (function () {
    var el = document.createElement("div"), bar = document.createElement("div"), fill = document.createElement("div"), txt = document.createElement("div");
    el.id = "game-loader";
    el.setAttribute("role", "status");
    el.style.cssText = "width:min(340px,78vw);margin:22px auto 0;pointer-events:none;color:#b5bdd3;" +
      "font:400 11px/1.6 ui-monospace,monospace;text-align:center;letter-spacing:.08em;transition:opacity .6s";
    bar.style.cssText = "margin-top:14px;height:2px;border-radius:2px;background:rgba(185,205,255,.13);overflow:hidden";
    fill.style.cssText = "height:100%;width:0;background:linear-gradient(90deg,#9dbaff,#eef3ff,#c7adff);box-shadow:0 0 12px #b9cdff80;border-radius:2px;transition:width .3s ease";
    bar.appendChild(fill); el.appendChild(txt); el.appendChild(bar); txt.textContent = "Loading\u2026";
    function mountLoader() {
      var intro = document.querySelector(".loading-intro");
      if (intro) intro.appendChild(el);
      else (document.body || document.documentElement).appendChild(el);
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { setTimeout(mountLoader, 0); }, { once: true });
    else mountLoader();
    var gone = false, frames = 0;
    function mb(n) { return (n / 1048576).toFixed(0); }
    setInterval(function () {
      if (gone) return;
      var M = window.Module, fc = 0; try { fc = Math.max(Number(M && M._unibridge_frames ? M._unibridge_frames() : 0), Number(M && M._arecomp_frame_count ? M._arecomp_frame_count() : 0)); } catch (e) {}
      if (fc > 60) { window.dispatchEvent(new Event("game-ready")); gone = true; el.style.opacity = "0"; setTimeout(function () { el.remove(); }, 900); return; }
      var p = window.__ubProg;
      if (window.__ubWaitReload) { txt.textContent = "Preparing\u2026"; fill.style.width = "5%"; }
      else if (p && p.done < p.total) { var pc = p.done / p.total * 100; txt.textContent = "Downloading game files\u2026 " + mb(p.done) + " / " + mb(p.total) + " MB (" + pc.toFixed(0) + "%)"; fill.style.width = pc + "%"; }
      else {   // files are here; the engine still unpacks data and compiles shaders: creep the bar, say so honestly
        if (!window.__ubT0) window.__ubT0 = Date.now();
        var t = (Date.now() - window.__ubT0) / 1000;
        txt.textContent = fc > 0 ? "Starting the game\u2026" : "Loading game data\u2026";
        fill.style.width = (fc > 0 ? 96 : 40 + 54 * (1 - Math.exp(-t / 9))) + "%";
      }
    }, 150);
  })();
})();

// Tab title: the engine page rewrites it every second ("androidrecomp · frame N"); a game that has a name keeps it.
(function () {
  var t = window.UB_TITLE; if (!t) return;
  try { Object.defineProperty(document, "title", { get: function () { return t; }, set: function () {}, configurable: true }); } catch (e) {}
  function put() { var el = document.querySelector("title"); if (el && el.textContent !== t) el.textContent = t; }
  put(); document.addEventListener("DOMContentLoaded", put); setInterval(put, 1000);
})();
