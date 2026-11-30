import { childElements, readUnsigned } from "./ebml.js";
import { CUE_CLUSTER_POSITION_ID, CUE_POINT_ID, CUE_RELATIVE_POSITION_ID, CUE_TRACK_ID, CUE_TRACK_POSITIONS_ID } from "./elementIds.js";

export interface CueIndex {
  referencesByCluster: Map<number, Map<number, number>>;
  clusterPositions: number[];
  hasUnpositionedWantedCue: boolean;
}

export function parseCueIndex(body: Uint8Array, wantedTracks: ReadonlyMap<number, unknown>): CueIndex {
  const referencesByCluster = new Map<number, Map<number, number>>();
  const clusterPositions = new Set<number>();
  let hasUnpositionedWantedCue = false;
  for (const point of childElements(body)) {
    if (point.id !== CUE_POINT_ID) continue;
    for (const positions of childElements(point.data)) {
      if (positions.id !== CUE_TRACK_POSITIONS_ID) continue;
      let track = 0;
      let clusterPosition: number | null = null;
      let relativePosition: number | null = null;
      for (const { id, data } of childElements(positions.data)) {
        if (id === CUE_TRACK_ID) track = readUnsigned(data);
        else if (id === CUE_CLUSTER_POSITION_ID) clusterPosition = readUnsigned(data);
        else if (id === CUE_RELATIVE_POSITION_ID) relativePosition = readUnsigned(data);
      }
      if (clusterPosition === null) continue;
      clusterPositions.add(clusterPosition);
      if (!wantedTracks.has(track)) continue;
      if (relativePosition === null) {
        hasUnpositionedWantedCue = true;
        continue;
      }
      let references = referencesByCluster.get(clusterPosition);
      if (!references) referencesByCluster.set(clusterPosition, (references = new Map()));
      references.set(relativePosition, track);
    }
  }
  return { referencesByCluster, clusterPositions: [...clusterPositions].sort((a, b) => a - b), hasUnpositionedWantedCue };
}
