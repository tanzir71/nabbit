import { pathToFileURL } from "node:url";
import process from "node:process";

// Fixture definitions can be reused without starting their screenshot CLI.
export function isMain(url) {
  return Boolean(process.argv[1] && pathToFileURL(process.argv[1]).href === url);
}
