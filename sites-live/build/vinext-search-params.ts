import type { Plugin } from "vite";

// vinext 0.0.50's generated RSC entry reads searchParamsObject, but its
// collectAppPageSearchParams helper returns pageSearchParams. Keep this
// narrow compatibility fix in source so both local and hosted builds retain
// preview flags and membership deep links. It is a no-op once upstream fixes it.
export function vinextSearchParams(): Plugin {
  return {
    name: "taplex-vinext-search-params",
    enforce: "pre",
    transform(code) {
      const broken = "__collectAppPageSearchParams(searchParams).searchParamsObject";
      if (!code.includes(broken)) return null;
      return { code: code.replaceAll(broken, "__collectAppPageSearchParams(searchParams).pageSearchParams"), map: null };
    },
  };
}
