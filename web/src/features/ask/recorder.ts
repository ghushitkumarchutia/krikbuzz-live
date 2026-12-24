export function recordingType() {
  if (
    !isSecureContext ||
    !navigator.mediaDevices?.getUserMedia ||
    !window.MediaRecorder?.isTypeSupported
  )
    return;
  return ["audio/webm;codecs=opus", "audio/mp4"].find((type) =>
    MediaRecorder.isTypeSupported(type),
  );
}

export async function record(
  signal: AbortSignal,
  tick: (elapsed: number) => void,
  ready: (stop: () => void) => void,
) {
  const mimeType = recordingType();
  if (!mimeType)
    throw new Error("Voice recording is unavailable. Type your question.");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  let cutoff: number | undefined;
  let timer: number | undefined;
  let context: AudioContext | undefined;
  try {
    signal.throwIfAborted();
    const recorder = new MediaRecorder(stream, {
      mimeType,
      audioBitsPerSecond: 64000,
    });
    const chunks: Blob[] = [];
    let size = 0;
    let audible = false;
    context = new AudioContext();
    const meter = context.createAnalyser();
    context.createMediaStreamSource(stream).connect(meter);
    const samples = new Float32Array(meter.fftSize);
    const start = performance.now();
    return await new Promise<Blob>((resolve, reject) => {
      function stop() {
        if (recorder.state !== "inactive") recorder.stop();
      }
      signal.addEventListener(
        "abort",
        () => {
          stop();
          reject(signal.reason);
        },
        { once: true },
      );
      recorder.onerror = () =>
        reject(new Error("Recording interrupted. Try again."));
      recorder.ondataavailable = (event) => {
        size += event.data.size;
        if (size > 1048576) {
          stop();
          reject(new Error("Recording too large. Try a shorter question."));
          return;
        }
        chunks.push(event.data);
      };
      recorder.onstop = () => {
        if (!size || (!audible && context?.state === "running"))
          return reject(
            new Error("No speech detected. Try again or type a question."),
          );
        resolve(new Blob(chunks, { type: mimeType.split(";")[0] }));
      };
      recorder.start(250);
      cutoff = window.setTimeout(stop, 12000);
      ready(stop);
      timer = window.setInterval(() => {
        const elapsed = performance.now() - start;
        tick(Math.floor(elapsed / 1000));
        meter.getFloatTimeDomainData(samples);
        if (samples.some((value) => Math.abs(value) > 0.008)) audible = true;
      }, 50);
    });
  } finally {
    window.clearInterval(timer);
    window.clearTimeout(cutoff);
    for (const track of stream.getTracks()) track.stop();
    void context?.close();
  }
}
