// v0.126.0's `maestro update` imports this path after the runtime swap and calls scaffoldRoom; without it the first update to this version fails.
export { scaffoldHub as scaffoldRoom } from "./hub-files.ts";
