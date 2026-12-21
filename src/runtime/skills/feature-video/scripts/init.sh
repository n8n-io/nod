#!/bin/zsh
set -e
if [[ $# -lt 2 ]]; then
  echo "usage: init.sh <work-dir> <template> [name]"
  echo "templates: $(ls ${0:A:h}/../templates/*.html | xargs -n1 basename | sed 's/.html//' | tr '\n' ' ')"
  exit 1
fi
skill=${0:A:h}/..
work=$1
template=$2
name=${3:-$template}
mkdir -p "$work/assets"
repo=$skill
while [[ ! -f "$repo/docs/src/assets/landing/reply-collage.png" && $repo != / ]]; do repo=${repo:h}; done
bundled() {
  [[ -f "$skill/assets/$1" ]] && cp "$skill/assets/$1" "$work/assets/$1"
}
bundled dot-grid.svg
if [[ -f "$skill/assets/collage.jpg" ]]; then
  cp "$skill/assets/collage.jpg" "$work/assets/collage.jpg"
elif [[ -f "$repo/docs/src/assets/landing/reply-collage.png" ]]; then
  ffmpeg -y -loglevel error -i "$repo/docs/src/assets/landing/reply-collage.png" -vf "scale=900:-1" -q:v 4 "$work/assets/collage.jpg"
else
  ffmpeg -y -loglevel error -f lavfi -i "gradients=size=1200x1200:c0=0xFF91AC:c1=0xF1F1F1:c2=0x464646:c3=0xFFD0D9:nb_colors=4" -frames:v 1 -q:v 4 "$work/assets/collage.jpg"
fi
for font in InterVariable.woff2 GeistMono-Variable.woff2; do
  if [[ -f "$skill/assets/$font" ]]; then
    cp "$skill/assets/$font" "$work/assets/$font"
  elif [[ -n "$NOD_CAPTURE_URL" ]] && curl -fsS "$NOD_CAPTURE_URL/fonts/$font" -o "$work/assets/$font" 2>/dev/null; then
    :
  elif [[ -f "$repo/public/fonts/$font" ]]; then
    cp "$repo/public/fonts/$font" "$work/assets/$font"
  fi
done
cp "$skill/templates/$template.html" "$work/$name.html"
[[ -f "$skill/templates/$template.music.mjs" ]] && cp "$skill/templates/$template.music.mjs" "$work/$name.music.mjs"
echo "ready: $work/$name.html"
