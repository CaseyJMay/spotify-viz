// Fun Mode's animations. Fun Mode only fires at climaxes, so every one of
// these is a payoff. Each loop is played in time with the song (see
// beatSync.ts); `beatAt` says where in its loop the motion "hits" (0..1), so
// that point lands on the beat. They're animated WebP (converted from GIF:
// same frames and timing, about a quarter of the size).
//
// These come from GIPHY and many show real people or characters; swap them
// for original or licensed animations before VizJam is shared widely.

export type FunAssetKind = "dance" | "bass" | "high-energy" | "cute";

export interface FunAsset {
  src: string;
  label: string;
  /** Where in the loop the motion hits (0..1). Defaults to 0, the first frame. */
  beatAt?: number;
}

export const FUN_ASSETS: Record<FunAssetKind, readonly FunAsset[]> = {
  // The drop itself: big reactions and things going off.
  "high-energy": [
    { src: "/fun-mode/drop/drop-reaction-1.webp", label: "Wait for it" },
    { src: "/fun-mode/drop/drop-reaction-2.webp", label: "Bass drop reaction" },
    { src: "/fun-mode/drop/crowd-jump.webp", label: "Crowd jumping" },
    { src: "/fun-mode/drop/shaq-surprise.webp", label: "Shaq surprised" },
    { src: "/fun-mode/drop/excited.webp", label: "Excited" },
    { src: "/fun-mode/drop/go-crazy.webp", label: "Going crazy" },
    { src: "/fun-mode/drop/dubstep-shark.webp", label: "Dubstep shark" },
    { src: "/fun-mode/drop/hyper-reverse.webp", label: "Hyper" },
    { src: "/fun-mode/drop/pepe-hyper.webp", label: "Hyper Pepe" },
    { src: "/fun-mode/drop/dj-khaled.webp", label: "DJ Khaled" },
    { src: "/fun-mode/drop/mario-banger.webp", label: "Mario banger" },
    { src: "/fun-mode/drop/headspin.webp", label: "Headspin" },
    { src: "/fun-mode/drop/dj-diesel.webp", label: "DJ Diesel" },
    { src: "/fun-mode/drop/shaq-tnt.webp", label: "Shaq on TNT" },
    { src: "/fun-mode/drop/crab-rave.webp", label: "Crab rave" },
    { src: "/fun-mode/drop/party-parrot.webp", label: "Party parrot" },
    { src: "/fun-mode/drop/minions-party.webp", label: "Minions party" },
    { src: "/fun-mode/drop/old-man-dance.webp", label: "Old man dancing" },
    { src: "/fun-mode/drop/office-dance-1.webp", label: "The Office dance" },
    { src: "/fun-mode/drop/dancing-dogs.webp", label: "Dancing dogs" },
    { src: "/fun-mode/drop/napoleon-3.webp", label: "Napoleon dancing" },
  ],
  // Keeping a drop going (a fresh one every 2 bars): steady grooves and loops.
  bass: [
    { src: "/fun-mode/groove/metal-headbang.webp", label: "Headbanging" },
    { src: "/fun-mode/groove/head-bob-1.webp", label: "Head bob" },
    { src: "/fun-mode/groove/head-bob-2.webp", label: "Bobbing frogs" },
    { src: "/fun-mode/groove/dance-loop.webp", label: "Little dancer" },
    { src: "/fun-mode/groove/shaq.webp", label: "Shaq dancing" },
    { src: "/fun-mode/groove/napoleon-1.webp", label: "Napoleon Dynamite" },
    { src: "/fun-mode/groove/kermit.webp", label: "Kermit" },
    { src: "/fun-mode/groove/sesame-street.webp", label: "Sesame Street" },
    { src: "/fun-mode/groove/dancing-pug.webp", label: "Dancing pug" },
    { src: "/fun-mode/groove/swing.webp", label: "Swing" },
    { src: "/fun-mode/groove/club-kid.webp", label: "Club kid" },
    { src: "/fun-mode/groove/dog-dance.webp", label: "Dog dance" },
    { src: "/fun-mode/groove/dancing-cat.webp", label: "Dancing cat" },
    { src: "/fun-mode/groove/cat-dance.webp", label: "Cat dance" },
    { src: "/fun-mode/groove/metal-parrot.webp", label: "Metal parrot" },
    { src: "/fun-mode/groove/muppets-rock.webp", label: "Muppets rocking" },
    { src: "/fun-mode/groove/shaq-shimmy.webp", label: "Shaq shimmy" },
    { src: "/fun-mode/groove/gandalf-dance.webp", label: "Gandalf dancing" },
    { src: "/fun-mode/groove/gandalf-sax-1.webp", label: "Gandalf sax" },
    { src: "/fun-mode/groove/gandalf-sax-2.webp", label: "Gandalf sax" },
    { src: "/fun-mode/groove/snoop-1.webp", label: "Snoop" },
    { src: "/fun-mode/groove/snoop-2.webp", label: "Snoop" },
    { src: "/fun-mode/groove/snoop-3.webp", label: "Snoop" },
    { src: "/fun-mode/groove/snoop-4.webp", label: "Snoop" },
    { src: "/fun-mode/groove/snoop-5.webp", label: "Snoop" },
    { src: "/fun-mode/groove/napoleon-2.webp", label: "Napoleon Dynamite" },
    { src: "/fun-mode/groove/abuelo-cumbia.webp", label: "Abuelo cumbia" },
    { src: "/fun-mode/groove/funny-dance.webp", label: "Funny dancing" },
    { src: "/fun-mode/groove/office-dance-2.webp", label: "The Office dance" },
    { src: "/fun-mode/groove/office-dance-3.webp", label: "The Office dance" },
    { src: "/fun-mode/groove/vader-dance.webp", label: "Vader dancing" },
    { src: "/fun-mode/groove/star-wars-dance.webp", label: "Star Wars dance" },
    { src: "/fun-mode/groove/stormtrooper-dance.webp", label: "Stormtrooper dancing" },
    { src: "/fun-mode/groove/boba-fett-dance.webp", label: "Boba Fett dancing" },
    { src: "/fun-mode/groove/groot-dance.webp", label: "Groot dancing" },
    { src: "/fun-mode/groove/robot-dance.webp", label: "Robot dance" },
    { src: "/fun-mode/groove/vibing-cat-1.webp", label: "Vibing cat" },
    { src: "/fun-mode/groove/vibing-cat-2.webp", label: "Vibing cat" },
    { src: "/fun-mode/groove/vibing-cat-3.webp", label: "Vibing cat" },
    { src: "/fun-mode/groove/pedro-raccoon.webp", label: "Pedro the raccoon" },
    { src: "/fun-mode/groove/pigeon-1.webp", label: "Pigeon head bob" },
    { src: "/fun-mode/groove/pigeon-2.webp", label: "Pigeon head bob" },
    { src: "/fun-mode/groove/spongebob-dance.webp", label: "SpongeBob dancing" },
    { src: "/fun-mode/groove/skeleton-1.webp", label: "Skeleton dance" },
    { src: "/fun-mode/groove/skeleton-2.webp", label: "Skeleton dance" },
    { src: "/fun-mode/groove/skeleton-3.webp", label: "Skeleton dance" },
    { src: "/fun-mode/groove/dancing-banana.webp", label: "Dancing banana" },
    { src: "/fun-mode/groove/dancing-baby.webp", label: "Dancing baby" },
    { src: "/fun-mode/groove/pepe-head-bop.webp", label: "Pepe head bop" },
  ],
  // Not used while Fun Mode is climax-only.
  dance: [],
  cute: [],
};
