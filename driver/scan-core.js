/* Kabina: сканер документов (CMR, чеки) на OpenCV.js.
   loadCV()                 — загрузить OpenCV один раз (≈10 МБ, потом из кеша телефона)
   detectCorners(canvas)    — 4 угла листа [{x,y}×4] по часовой от левого верхнего, или null
   warpDoc(canvas, pts, mode, aspect) — выровненный лист: mode 'bw' (ч/б документ), 'gray', 'color';
                              aspect — высота/ширина (√2 для A4) или 0 — как снято */
(function () {
  let cvReady = null;
  function loadCV(src = 'vendor/opencv.js') {
    if (cvReady) return cvReady;
    cvReady = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onerror = () => { cvReady = null; rej(new Error('OpenCV не загрузился')); };
      s.onload = () => {
        // модуль Emscripten сам «thenable»: убираем then, иначе промис будет ждать его бесконечно
        const done = cv => { if (cv && typeof cv.then === 'function') delete cv.then; window.cv = cv; res(cv); };
        const c = window.cv;
        if (c && typeof c.then === 'function') c.then(done);          // сборка-промис
        else if (c && c.Mat) done(c);
        else if (c) c.onRuntimeInitialized = () => done(window.cv);
        else rej(new Error('OpenCV не найден'));
      };
      document.head.appendChild(s);
    });
    return cvReady;
  }

  // порядок углов: левый верхний, правый верхний, правый нижний, левый нижний
  function order(pts) {
    const s = pts.map(p => p.x + p.y), d = pts.map(p => p.x - p.y);
    const tl = pts[s.indexOf(Math.min(...s))], br = pts[s.indexOf(Math.max(...s))];
    const tr = pts[d.indexOf(Math.max(...d))], bl = pts[d.indexOf(Math.min(...d))];
    return [tl, tr, br, bl];
  }

  function detectCorners(canvas) {
    const cv = window.cv, W = canvas.width, H = canvas.height;
    const k = Math.min(1, 800 / Math.max(W, H));                          // ищем края на уменьшенной копии
    const src = cv.imread(canvas), small = new cv.Mat(), gray = new cv.Mat(), edges = new cv.Mat();
    const contours = new cv.MatVector(), hier = new cv.Mat();
    let best = null, bestArea = 0;
    try {
      cv.resize(src, small, new cv.Size(Math.round(W * k), Math.round(H * k)), 0, 0, cv.INTER_AREA);
      cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
      cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
      cv.Canny(gray, edges, 50, 150);
      const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
      cv.dilate(edges, edges, kernel); kernel.delete();
      cv.findContours(edges, contours, hier, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
      const minArea = small.cols * small.rows * 0.15;
      for (let i = 0; i < contours.size(); i++) {
        const c = contours.get(i), approx = new cv.Mat();
        const peri = cv.arcLength(c, true);
        cv.approxPolyDP(c, approx, 0.02 * peri, true);
        const area = Math.abs(cv.contourArea(approx));
        if (approx.rows === 4 && area > minArea && area > bestArea && cv.isContourConvex(approx)) {
          bestArea = area;
          best = [0, 1, 2, 3].map(j => ({ x: approx.data32S[j * 2] / k, y: approx.data32S[j * 2 + 1] / k }));
        }
        approx.delete(); c.delete();
      }
    } finally { [src, small, gray, edges, contours, hier].forEach(m => m.delete()); }
    return best ? order(best) : null;
  }

  function warpDoc(canvas, pts, mode = 'bw', aspect = 0, maxW = 1654) {
    const cv = window.cv, [tl, tr, br, bl] = order(pts);
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    let w = Math.max(dist(tl, tr), dist(bl, br)), h = Math.max(dist(tl, bl), dist(tr, br));
    if (aspect) {                                    // перспектива искажает пропорции — для A4 задаём их явно
      const portrait = h >= w * 0.8;
      if (portrait) h = w * aspect; else w = h * aspect;
    }
    const k = Math.min(1, maxW / w); w = Math.round(w * k); h = Math.round(h * k);   // ширина до A4 при 200 dpi
    const src = cv.imread(canvas), dst = new cv.Mat();
    const from = cv.matFromArray(4, 1, cv.CV_32FC2, [tl.x, tl.y, tr.x, tr.y, br.x, br.y, bl.x, bl.y]);
    const m = Math.round(w * 0.006);                // чуть обрезаем края, чтобы не попал фон за листом
    const to = cv.matFromArray(4, 1, cv.CV_32FC2, [-m, -m, w + m, -m, w + m, h + m, -m, h + m]);
    const M = cv.getPerspectiveTransform(from, to);
    try {
      cv.warpPerspective(src, dst, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
      if (mode !== 'color') {
        cv.cvtColor(dst, dst, cv.COLOR_RGBA2GRAY);
        if (mode === 'bw') {
          // адаптивный порог убирает тени и неровный свет в кабине
          const block = Math.max(15, (Math.round(w / 40) | 1));
          cv.adaptiveThreshold(dst, dst, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, block, 12);
        }
      }
      const out = document.createElement('canvas');
      cv.imshow(out, dst);
      return out;
    } finally { [src, dst, from, to, M].forEach(m => m.delete()); }
  }

  window.KabinaScan = { loadCV, detectCorners, warpDoc, order };
})();
