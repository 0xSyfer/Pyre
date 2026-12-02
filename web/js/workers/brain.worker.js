// Brain worker: retrains the personal model on your triage choices without freezing the UI.
import { makeExamples, train, predict } from '../../shared/brain.js';

let F = null, cols = null, n = 0, w0 = null;

self.onmessage = ({ data }) => {
  if (data.type === 'init') {
    F = data.F; cols = data.cols; n = data.n; w0 = data.w;
    self.postMessage({ type: 'ready' });
    return;
  }
  if (data.type === 'train') {
    const t0 = performance.now();
    const labels = new Map(data.labels); // rowIndex → 0|1
    const { ex, nPos, nNeg, nUser, reliable } = makeExamples(cols, n, labels);
    // warm start from the archive model: a few epochs adapt it to your choices
    const w = train(F, ex, { epochs: 3, init: w0 });
    const pn = predict(F, w, n);
    self.postMessage({ type: 'trained', w, pn, stats: { nPos, nNeg, nUser, reliable, ms: Math.round(performance.now() - t0), trainedAt: Date.now() } }, [w.buffer, pn.buffer]);
  }
};
