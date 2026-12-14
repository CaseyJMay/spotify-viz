export function shouldStageArtwork(
  hasCommittedArtwork: boolean,
  confirmedMetadataKey: string
): boolean {
  return hasCommittedArtwork || confirmedMetadataKey.length > 0;
}
