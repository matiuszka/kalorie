// Safari nie ma wbudowanego czytnika kodów, więc używamy ZXing.
// Wersja jest przypięta, a przeglądarka sprawdza sumy kontrolne obu plików.
const BASE = 'https://cdn.jsdelivr.net/npm/zxing-wasm@3.1.9/dist';
const JS_SRI = 'sha256-RWonoQnPxgGWlfGd5jToqsnpKwuYR1cDbeRno8TzEFc=';
const WASM_SRI = 'sha256-mDVM1lPKRd2HVnPDSrSw6ZVnLz7adY1qt5oe2Ld4EfE=';
const OPTIONS = {
  formats: ['EAN13', 'EAN8', 'UPCA', 'QRCode', 'DataMatrix'],
  tryHarder: true,
  maxNumberOfSymbols: 4,
};

let ready;
export function loadReader() {
  ready ||= (async () => {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      Object.assign(s, { src: `${BASE}/iife/reader/index.js`, integrity: JS_SRI, crossOrigin: 'anonymous' });
      s.onload = resolve;
      s.onerror = () => { s.remove(); reject(new Error('load')); };
      document.head.append(s);
    });
    const res = await fetch(`${BASE}/reader/zxing_reader.wasm`, { integrity: WASM_SRI, credentials: 'omit' });
    if (!res.ok) throw new Error('load');
    const wasmBinary = await res.arrayBuffer();
    await window.ZXingWASM.prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true });
    return window.ZXingWASM;
  })().catch(() => {
    ready = null; // pozwala spróbować ponownie po powrocie internetu
    throw new Error('Nie udało się wczytać skanera. Sprawdź internet albo wpisz kod ręcznie.');
  });
  return ready;
}

export async function readImage(source) {
  const zxing = await loadReader();
  const results = await zxing.readBarcodes(source, OPTIONS);
  return results.filter((r) => r.isValid !== false && r.text).map((r) => r.text);
}

/** Uruchamia kamerę i woła onCodes(teksty). Zwraca { stop, torch }. */
export async function startCamera(video, onCodes, onError) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Kamera działa tylko na stronie z HTTPS.');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
  } catch (e) {
    throw new Error(e.name === 'NotAllowedError'
      ? 'Brak zgody na kamerę. Włącz ją w ustawieniach Safari albo wpisz kod ręcznie.'
      : 'Nie udało się uruchomić kamery. Możesz wpisać kod ręcznie.');
  }
  let running = true;
  let timer;
  const stop = () => {
    running = false;
    clearTimeout(timer);
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const tick = async () => {
    if (!running) return;
    try {
      if (video.readyState >= 2 && video.videoWidth) {
        const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const codes = await readImage(ctx.getImageData(0, 0, canvas.width, canvas.height));
        if (running && codes.length) onCodes(codes);
      }
    } catch (e) {
      if (running) onError(e);
      return;
    }
    if (running) timer = setTimeout(tick, 120);
  };
  try {
    video.srcObject = stream;
    await video.play();
  } catch {
    stop();
    throw new Error('Nie udało się uruchomić podglądu kamery.');
  }
  tick();
  const track = stream.getVideoTracks()[0];
  const torch = track.getCapabilities?.().torch
    ? (on) => track.applyConstraints({ advanced: [{ torch: on }] }) : null;
  return { stop, torch };
}
