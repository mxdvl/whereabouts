// Wrangler bundles these file types (see `rules` in wrangler.jsonc).
declare module "*.topojson" {
  const text: string;
  export default text;
}
declare module "*.br" {
  const bytes: ArrayBuffer;
  export default bytes;
}
declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}
declare module "*.ttf" {
  const bytes: ArrayBuffer;
  export default bytes;
}
