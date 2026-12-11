import { requireBucket } from "@/lib/runtime";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

export async function storeProductImage(file: File) {
  return storeImage(file, "taplex-product", "Product");
}

export async function storeProfileImage(file: File) {
  return storeImage(file, "taplex-profile", "Profile");
}

export async function storeGalleryImage(file: File) {
  return storeImage(file, "taplex-gallery", "Gallery");
}

export async function storeExperienceImage(file: File, ownerEmail: string) {
  return storeImage(file, "taplex-experience", "Experience", ownerEmail.toLowerCase());
}

export async function storeExperienceMedia(file: File, ownerEmail: string) {
  if (file.type.startsWith("image/")) return storeExperienceImage(file, ownerEmail);
  const types: Record<string,string> = { "audio/mpeg":"mp3", "audio/wav":"wav", "audio/ogg":"ogg", "video/mp4":"mp4", "video/webm":"webm" };
  const extension=types[file.type];
  if(!extension || file.size<=0 || file.size>20*1024*1024) throw new Error("Use an MP3, WAV, OGG, MP4, or WebM file up to 20 MB.");
  const header=new Uint8Array(await file.slice(0,16).arrayBuffer());
  const ascii=(a:number,b:number)=>String.fromCharCode(...header.slice(a,b));
  const valid=extension==="mp3"?(ascii(0,3)==="ID3"||(header[0]===255&&(header[1]&224)===224)):
    extension==="wav"?ascii(0,4)==="RIFF"&&ascii(8,12)==="WAVE":extension==="ogg"?ascii(0,4)==="OggS":
    extension==="mp4"?ascii(4,8)==="ftyp":header[0]===26&&header[1]===69&&header[2]===223&&header[3]===163;
  if(!valid)throw new Error("The file contents do not match its media type.");
  const key=crypto.randomUUID()+"."+extension;
  await requireBucket().put(key,file.stream(),{httpMetadata:{contentType:file.type},customMetadata:{uploadedFor:"taplex-experience",ownerEmail:ownerEmail.toLowerCase()}});
  return key;
}

async function storeImage(file: File, uploadedFor: string, label: string, ownerEmail?: string) {
  const extension = IMAGE_TYPES.get(file.type);
  if (!extension) throw new Error(`Use a JPG, PNG, or WebP ${label.toLowerCase()} image.`);
  if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) throw new Error(`${label} images must be smaller than 5 MB.`);

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasValidImageSignature(bytes, file.type)) throw new Error("The uploaded file is not a valid image.");

  const key = `${crypto.randomUUID()}.${extension}`;
  await requireBucket().put(key, bytes, {
    httpMetadata: { contentType: file.type },
    customMetadata: { uploadedFor, ...(ownerEmail ? { ownerEmail } : {}) },
  });
  return key;
}

export async function deleteProductImage(key: string | null) {
  return deleteStoredImage(key);
}

export async function deleteStoredImage(key: string | null) {
  if (!key || key.startsWith("static:")) return;
  await requireBucket().delete(key);
}

function hasValidImageSignature(bytes: Uint8Array, type: string) {
  if (type === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === "image/png") return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (type === "image/webp") {
    return String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  }
  return false;
}
