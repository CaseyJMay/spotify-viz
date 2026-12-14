export interface PlayerLayout {
  artX: number;
  artY: number;
  artSize: number;
  textX: number;
  textY: number;
  textWidth: number;
  textHeight: number;
}

export interface ArtRegion {
  id: "center" | "large-left" | "large-right" | "compact-bottom-left";
  x: number;
  y: number;
  size: number;
}

export function getPlayerLayout(width: number, height: number): PlayerLayout {
  const portraitPlayer = width / height < 0.9;
  // Spotify's fullscreen/Now Playing view centers a large square cover. The
  // portrait player uses nearly the full width; desktop uses a smaller stage.
  const artSize = Math.round(Math.min(
    width * (portraitPlayer ? 0.87 : 0.36),
    height * (portraitPlayer ? 0.62 : 0.575)
  ));
  const artX = Math.round((width - artSize) / 2);
  const artY = Math.round(
    (height - artSize) / 2 - height * (portraitPlayer ? 0.01 : 0.02)
  );

  // Once the shared Spotify tab loses focus, Now Playing drops the compact
  // player thumbnail and leaves a persistent two-line label at bottom-left.
  // Target that stable layout instead of the short-lived focused controls.
  const textX = portraitPlayer
    ? Math.max(20, Math.round(width * 0.05))
    : Math.max(12, Math.round(width * 0.012));
  const textHeight = portraitPlayer
    ? Math.max(64, Math.round(height * 0.085))
    : Math.max(72, Math.round(height * 0.1));

  return {
    artX,
    artY,
    artSize,
    textX,
    textY: Math.max(
      0,
      height - Math.round(height * (portraitPlayer ? 0.095 : 0.115))
    ),
    textWidth: portraitPlayer
      ? Math.max(220, Math.round(width * 0.32))
      : Math.max(300, Math.round(width * 0.42)),
    textHeight,
  };
}

export function getArtRegions(layout: PlayerLayout, width: number, height: number): ArtRegion[] {
  const compactSize = Math.max(64, Math.min(layout.textHeight, Math.round(height * 0.12)));
  const center: ArtRegion = {
    id: "center",
    x: layout.artX,
    y: layout.artY,
    size: layout.artSize,
  };
  const compact: ArtRegion = {
    id: "compact-bottom-left",
    x: layout.textX,
    y: layout.textY,
    size: Math.min(compactSize, width - layout.textX),
  };

  // Portrait Now Playing keeps the large cover visible. Its bottom-left area
  // is text-only, so treating that square as a thumbnail turns the song title
  // into fake album art on dark covers.
  if (width / height < 0.9) return [center];

  const alternateSize = Math.round(Math.min(width * 0.32, height * 0.62));
  const alternateY = Math.max(0, Math.round((height - alternateSize) / 2 - height * 0.015));
  const sideInset = Math.round(width * 0.055);
  return [
    center,
    {
      id: "large-left",
      x: sideInset,
      y: alternateY,
      size: alternateSize,
    },
    {
      id: "large-right",
      x: Math.max(0, width - sideInset - alternateSize),
      y: alternateY,
      size: alternateSize,
    },
    compact,
  ];
}
