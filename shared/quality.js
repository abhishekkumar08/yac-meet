/*
 * Capacity guard. The media server's network link is the first thing to run out
 * (Breakscale: about 40 people on one Wi-Fi link). Every viewer receives every other
 * camera, so egress grows with n × (n − 1). The server caps the simulcast layer it
 * forwards by room size, then lowers it further until the room fits the egress budget.
 */
export const LAYERS = [
  { rid: "r0", maxBitrate: 150_000, scaleResolutionDownBy: 4, label: "180p" },
  { rid: "r1", maxBitrate: 500_000, scaleResolutionDownBy: 2, label: "360p" },
  { rid: "r2", maxBitrate: 1_200_000, scaleResolutionDownBy: 1, label: "720p" },
];
export const AUDIO_BPS = 40_000;
export const DEFAULT_EGRESS_MBPS = 300;

const bySize = (n) => (n <= 4 ? 2 : n <= 9 ? 1 : 0);

export function egressBps(n, layer) {
  const others = Math.max(0, n - 1);
  return n * others * (LAYERS[layer].maxBitrate + AUDIO_BPS);
}

export function qualityCap(n, egressMbps = DEFAULT_EGRESS_MBPS) {
  const budget = egressMbps * 1_000_000;
  let layer = bySize(n);
  while (layer > 0 && egressBps(n, layer) > budget) layer -= 1;
  return { layer, label: LAYERS[layer].label, limited: layer < 2, overBudget: egressBps(n, layer) > budget };
}
