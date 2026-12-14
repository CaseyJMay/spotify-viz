export type FunAssetKind = "dance" | "bass" | "high-energy" | "cute";

export interface FunAsset {
  src: string;
  label: string;
}

export const FUN_ASSETS: Record<FunAssetKind, readonly FunAsset[]> = {
  dance: [
    { src: "/fun-mode/dance/club-kid.gif", label: "Club kid" },
    { src: "/fun-mode/dance/dancing-cat.webp", label: "Dancing cat" },
    { src: "/fun-mode/dance/dancing-pug.gif", label: "Dancing pug" },
    { src: "/fun-mode/dance/dj-khaled.gif", label: "DJ Khaled dancing" },
    { src: "/fun-mode/dance/dog-dance.gif", label: "Dancing dog" },
    { src: "/fun-mode/dance/kermit.gif", label: "Kermit dancing" },
    { src: "/fun-mode/dance/napoleon-dynamite.gif", label: "Napoleon Dynamite dancing" },
    { src: "/fun-mode/dance/other-cat-dance.gif", label: "Cat dancing" },
    { src: "/fun-mode/dance/sesame-street.gif", label: "Sesame Street dancing" },
    { src: "/fun-mode/dance/shaq.gif", label: "Shaq dancing" },
    { src: "/fun-mode/dance/swing.gif", label: "Swing dancing" },
  ],
  bass: [
    { src: "/fun-mode/bass/dj-diesel.gif", label: "DJ Diesel" },
    { src: "/fun-mode/bass/headspin.gif", label: "Headspin" },
    { src: "/fun-mode/bass/mario-banger.gif", label: "Mario headbanging" },
    { src: "/fun-mode/bass/metal-parrot.gif", label: "Metal parrot" },
    { src: "/fun-mode/bass/muppets-rock.gif", label: "Muppets rocking" },
    { src: "/fun-mode/bass/shaq-surprise.gif", label: "Shaq surprise" },
    { src: "/fun-mode/bass/yes-rock.gif", label: "Headbanging" },
  ],
  "high-energy": [
    { src: "/fun-mode/high-energy/dubstep-shark.gif", label: "Dubstep shark" },
    { src: "/fun-mode/high-energy/excited.gif", label: "Excited" },
    { src: "/fun-mode/high-energy/go-crazy.gif", label: "Going crazy" },
    { src: "/fun-mode/high-energy/hyper-reverse.gif", label: "Hyper reverse" },
    { src: "/fun-mode/high-energy/pepe-hyper.gif", label: "Hyper Pepe" },
  ],
  cute: [
    { src: "/fun-mode/cute/cute-cat.gif", label: "Cute cat" },
    { src: "/fun-mode/cute/cute-stick-figure.gif", label: "Cute stick figure" },
    { src: "/fun-mode/cute/love-happy.gif", label: "Happy love" },
    { src: "/fun-mode/cute/rat-cute-cry.gif", label: "Cute crying rat" },
  ],
};
