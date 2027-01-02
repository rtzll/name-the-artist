// Routes the host's clip through an analyser so the orb can follow the music.

type Graph = {
  context: AudioContext;
  analyser: AnalyserNode;
  bins: Uint8Array<ArrayBuffer>;
};

let graph: Graph | undefined;
const routed = new WeakSet<HTMLMediaElement>();

/**
 * Call from the click that starts a round, before the clip plays. A media
 * element routed into a suspended context goes silent, so the element is only
 * routed once the context is running; until then the orb idles and the clip
 * plays as before.
 */
export function attachOrbAudio(element: HTMLMediaElement) {
  try {
    if (!graph) {
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.55;
      analyser.minDecibels = -95;
      analyser.maxDecibels = -20;
      analyser.connect(context.destination);
      graph = {
        context,
        analyser,
        bins: new Uint8Array(analyser.frequencyBinCount),
      };
    }
    const { context, analyser } = graph;
    void context
      .resume()
      .then(() => {
        if (context.state !== "running" || routed.has(element)) return;
        context.createMediaElementSource(element).connect(analyser);
        routed.add(element);
      })
      .catch(() => {});
  } catch {
    // No Web Audio: the orb idles and the clip plays untouched.
  }
}

export type Levels = { bass: number; mid: number; high: number };

/** Raw band energies (0 to 1) of what is playing now, or null while not routed. */
export function readLevels(): Levels | null {
  if (!graph || graph.context.state !== "running") return null;
  const { context, analyser, bins } = graph;
  analyser.getByteFrequencyData(bins);
  const nyquist = context.sampleRate / 2;
  const band = (low: number, high: number) => {
    const from = Math.max(1, Math.floor((low / nyquist) * bins.length));
    const to = Math.min(bins.length, Math.ceil((high / nyquist) * bins.length));
    let sum = 0;
    for (let i = from; i < to; i++) sum += bins[i] ?? 0;
    return sum / ((to - from) * 255);
  };
  return { bass: band(30, 140), mid: band(250, 3000), high: band(5000, 14000) };
}
