import type { CoreConfig, IncomingImage } from "./types.ts";
import { DEFAULT_CORE_CONFIG } from "./types.ts";

/** Pi prompt image payload. Kept local so channel-core does not import pi-ai types. */
export interface PiImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

export interface ImageLimitOptions {
  maxImagesPerMessage?: number;
  maxImageBytes?: number;
  allowedImageMimeTypes?: string[];
}

function limitsFrom(opts?: ImageLimitOptions | Pick<CoreConfig, "maxImagesPerMessage" | "maxImageBytes" | "allowedImageMimeTypes">) {
  return {
    maxImagesPerMessage: opts?.maxImagesPerMessage ?? DEFAULT_CORE_CONFIG.maxImagesPerMessage,
    maxImageBytes: opts?.maxImageBytes ?? DEFAULT_CORE_CONFIG.maxImageBytes,
    allowedImageMimeTypes: opts?.allowedImageMimeTypes ?? DEFAULT_CORE_CONFIG.allowedImageMimeTypes,
  };
}

export function normalizeImageMimeType(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const mime = String(raw).split(";")[0]!.trim().toLowerCase();
  if (!mime) return undefined;
  if (mime === "image/jpg") return "image/jpeg";
  return mime;
}

export function isAllowedImageMimeType(
  mimeType: string | undefined,
  allowed: string[] = DEFAULT_CORE_CONFIG.allowedImageMimeTypes,
): mimeType is string {
  if (!mimeType) return false;
  return allowed.includes(mimeType);
}

/** Keep inbound images within shared size / count / mime limits. */
export function clampIncomingImages(
  images: IncomingImage[] | undefined,
  opts?: ImageLimitOptions | Pick<CoreConfig, "maxImagesPerMessage" | "maxImageBytes" | "allowedImageMimeTypes">,
): IncomingImage[] | undefined {
  if (!images?.length) return undefined;
  const limits = limitsFrom(opts);
  const out: IncomingImage[] = [];
  for (const image of images) {
    if (out.length >= limits.maxImagesPerMessage) break;
    const mimeType = normalizeImageMimeType(image.mimeType);
    if (!isAllowedImageMimeType(mimeType, limits.allowedImageMimeTypes)) continue;
    if (!(image.bytes instanceof Uint8Array) || image.bytes.byteLength === 0) continue;
    if (image.bytes.byteLength > limits.maxImageBytes) continue;
    out.push({
      ...image,
      mimeType,
    });
  }
  return out.length ? out : undefined;
}

function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

/** Convert normalized inbound images into Pi prompt images. */
export function toPiImages(
  images: IncomingImage[] | undefined,
  opts?: ImageLimitOptions | Pick<CoreConfig, "maxImagesPerMessage" | "maxImageBytes" | "allowedImageMimeTypes">,
): PiImageContent[] | undefined {
  const clamped = clampIncomingImages(images, opts);
  if (!clamped?.length) return undefined;
  return clamped.map((image) => ({
    type: "image" as const,
    data: bytesToBase64(image.bytes),
    mimeType: image.mimeType,
  }));
}

/** Unknown / missing input capability is treated as accepting images. */
export function modelAcceptsImages(model: { input?: readonly string[] } | null | undefined): boolean {
  if (!model || !Array.isArray(model.input)) return true;
  return model.input.includes("image");
}

/** Append a short note when images cannot be sent to the active model. */
export function appendImageUnsupportedNote(prompt: string, imageCount: number): string {
  const note = `[附带 ${imageCount} 张图片，但当前模型不支持看图]`;
  const base = prompt.trim();
  return base ? `${base}\n\n${note}` : note;
}
