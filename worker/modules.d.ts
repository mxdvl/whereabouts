// Wrangler bundles these file types (see `rules` in wrangler.jsonc).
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
declare module "*.arcs.bin" {
  const bytes: ArrayBuffer;
  export default bytes;
}
declare module "*.head.txt" {
  const text: string;
  export default text;
}
declare module "*.txt" {
  const text: string;
  export default text;
}
