// Blood builds the fixed-ABI adapter into the executable and links system libcurl.
export const httpFiles = ["runtime.blood", "json.blood", "native_http.c"];

export function httpPackage(entry = false): string {
  return `Package {
    name: "sdk",
    ${entry ? 'entry: "sdk.main",\n    ' : ""}ffi: Ffi {
        symbols: ["sdk_http_*"],
        common: Link { c_sources: ["native_http.c"], libs: ["curl"] }
    }
}
`;
}
