#!/usr/bin/env bash
# Downloads the character sources used by tools/pack-characters.mjs into assets/characters-src/ (git-ignored, ~1.5 GB):
#   Microsoft Rocketbox avatars (MIT, github.com/microsoft/Microsoft-Rocketbox): FBX + *_color.tga per avatar,
#   Rocketbox idle / talk animation FBX (Biped rig), three.js r172 example Xbot.glb (Mixamo-derived walk / run clips).
# Data only: nothing downloaded is ever executed. Re-running skips files that already exist.
set -u
cd "$(dirname "$0")/.."
OUT=assets/characters-src
RB=https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/master
mkdir -p "$OUT/rocketbox" "$OUT/anims" "$OUT/three"
get() { [ -s "$2" ] || curl -sSfL -m 600 --retry 3 -o "$2" "$1" || { echo "FAILED $1"; rm -f "$2"; }; }
AVATARS="Adults/Male_Adult_01 Adults/Male_Adult_02 Adults/Male_Adult_03 Adults/Male_Adult_04 Adults/Male_Adult_05 Adults/Male_Adult_06
Adults/Male_Adult_07 Adults/Male_Adult_08 Adults/Male_Adult_09 Adults/Male_Adult_10 Adults/Male_Adult_12 Adults/Male_Adult_14
Adults/Male_Adult_16 Adults/Male_Adult_17 Adults/Male_Adult_18 Adults/Male_Adult_20 Professions/Business_Male_02 Professions/Sports_Male_04
Professions/Construction_Male_05 Professions/Construction_Male_08 Professions/Police_Male_02 Professions/Police_Male_03
Professions/Military_Male_01 Professions/Military_Male_03 Adults/Female_Adult_01 Adults/Female_Adult_02 Adults/Female_Adult_04
Adults/Female_Adult_05 Adults/Female_Adult_07 Adults/Female_Adult_08 Adults/Female_Adult_09 Adults/Female_Adult_12 Adults/Female_Adult_13
Adults/Female_Adult_17 Adults/Female_Party_01 Professions/Medical_Female_01 Professions/Security_Female_01 Professions/Police_Female_01
Professions/Business_Female_01"
TREE="$OUT/rocketbox/.tree.txt"
if [ ! -s "$TREE" ]; then
  # file list of the repository (names only) from a blob-less clone
  TMP=$(mktemp -d) && git clone -q --filter=blob:none --no-checkout --depth 1 https://github.com/microsoft/Microsoft-Rocketbox "$TMP/rb" \
    && git -C "$TMP/rb" ls-tree -r --name-only HEAD > "$TREE"; rm -rf "$TMP"
fi
get "$RB/LICENSE.md" "$OUT/rocketbox/LICENSE.md"
for a in $AVATARS; do
  n=$(basename "$a"); mkdir -p "$OUT/rocketbox/$n"
  for f in $(grep "^Assets/Avatars/$a/" "$TREE" | grep -E "/Export/${n}\.fbx$|_color(_[a-z]+)?\.tga$" | grep -v opacity); do
    get "$RB/$f" "$OUT/rocketbox/$n/$(basename "$f")" &
  done
  wait
done
for c in m_idle_neutral_01 f_idle_neutral_01 m_gestic_talk_neutral_01 f_gestic_talk_neutral_01; do
  get "$RB/Assets/Animations/all_animations_max_motextr_static/$c.max.fbx" "$OUT/anims/$c.fbx"
done
get https://raw.githubusercontent.com/mrdoob/three.js/r172/examples/models/gltf/Xbot.glb "$OUT/three/Xbot.glb"
get https://raw.githubusercontent.com/mrdoob/three.js/r172/LICENSE "$OUT/three/LICENSE"
echo done
