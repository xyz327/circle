import assert from "node:assert/strict";
import {
  appendImageUnsupportedNote,
  clampIncomingImages,
  modelAcceptsImages,
  normalizeImageMimeType,
  toPiImages,
} from "../src/images.ts";
import type { IncomingImage } from "../src/types.ts";

function img(partial: Partial<IncomingImage> & Pick<IncomingImage, "id" | "mimeType" | "bytes">): IncomingImage {
  return partial;
}

assert.equal(normalizeImageMimeType("image/JPG; charset=binary"), "image/jpeg");
assert.equal(normalizeImageMimeType(""), undefined);

const png = img({
  id: "m1:0",
  mimeType: "image/png",
  bytes: new Uint8Array([1, 2, 3]),
  source: "image",
});
const huge = img({
  id: "m1:1",
  mimeType: "image/png",
  bytes: new Uint8Array(9 * 1024 * 1024),
});
const badMime = img({
  id: "m1:2",
  mimeType: "application/pdf",
  bytes: new Uint8Array([1]),
});

const clamped = clampIncomingImages([png, huge, badMime, png], {
  maxImagesPerMessage: 1,
  maxImageBytes: 8 * 1024 * 1024,
  allowedImageMimeTypes: ["image/png", "image/jpeg"],
});
assert.equal(clamped?.length, 1);
assert.equal(clamped?.[0]?.id, "m1:0");

const pi = toPiImages([png]);
assert.equal(pi?.[0]?.type, "image");
assert.equal(pi?.[0]?.mimeType, "image/png");
assert.equal(pi?.[0]?.data, Buffer.from([1, 2, 3]).toString("base64"));

assert.equal(modelAcceptsImages({ input: ["text", "image"] }), true);
assert.equal(modelAcceptsImages({ input: ["text"] }), false);
assert.equal(modelAcceptsImages(null), true);

assert.equal(
  appendImageUnsupportedNote("看看这张图", 2),
  "看看这张图\n\n[附带 2 张图片，但当前模型不支持看图]",
);
assert.equal(
  appendImageUnsupportedNote("", 1),
  "[附带 1 张图片，但当前模型不支持看图]",
);

console.log("images check: PASS");
