export function instantiateRustWasm(
  encoded: string,
  imports?: WebAssembly.Imports
): WebAssembly.Exports {
  const bytes = Uint8Array.from(atob(encoded), (byte) => byte.charCodeAt(0))
  return new WebAssembly.Instance(new WebAssembly.Module(bytes), imports).exports
}
