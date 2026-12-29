const nothing = () => {};
const yes = () => true;

export default function Absent() {
  return new.target ? undefined : new Absent();
}

Object.assign(Absent.prototype, {
  hasMasks: false,
  isLoaded: true,
  addChars: nothing,
  addFonts: nothing,
  destroy: nothing,
  getEffects: () => [],
  loadAssets: nothing,
  loadedFootages: yes,
  loadedImages: yes,
  pause: nothing,
  registerComposition: nothing,
  resume: nothing,
  setAssetsPath: nothing,
  setCacheType: nothing,
  setPath: nothing,
  setRate: nothing,
});
