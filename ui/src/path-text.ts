// Keep the last few characters with the extension on narrow lines.
export function pathParts(path: string): [string, string] {
  const tail = path.match(/[\p{L}\p{N}_-]{0,5}\.[a-z0-9]{1,10}$/iu);
  return tail ? [path.slice(0, tail.index), tail[0]] : [path, ""];
}
