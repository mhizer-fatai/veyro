import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { files, pictures } from "../src/ui/art";

const read = (file: string) => readFileSync(new URL(`../public/art/${file}.webp`, import.meta.url));
/** Width and height from a WebP file with transparency. */
const size = (webp: Buffer) => [webp.readUIntLE(24, 3) + 1, webp.readUIntLE(27, 3) + 1];

describe("card pictures", () => {
  it("has every file the cards ask for", () => {
    expect(files.filter((file) => !existsSync(new URL(`../public/art/${file}.webp`, import.meta.url)))).toEqual([]);
  });

  it("cuts every sheet into frames of the picture's shape", () => {
    for (const file of files) {
      const [width, height] = size(read(file)) as [number, number];
      const side = file.endsWith("-opens") ? 4 : (pictures as readonly string[]).includes(file) || file.endsWith("-open") ? 1 : 5;
      expect([file, width % side, height % side, width / height]).toEqual([file, 0, 0, 1.25]);
    }
  });
});
