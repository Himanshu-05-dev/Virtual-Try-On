import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { getConfig } from '../config.js';
import { createSupabaseAdmin } from '../lib/supabase.js';
import {
  AVATARS_BASE_BUCKET,
  getDefaultManifestPath,
  getPreviewPath,
  loadAvatarManifest,
} from '../modules/avatar/index.js';

export const PREVIEW_WIDTH = 768;
export const PREVIEW_HEIGHT = 1024;
export const PREVIEW_WEBP_QUALITY = 80;
const EXPECTED_ASPECT_RATIO = 3 / 4;
const ASPECT_RATIO_TOLERANCE = 0.002;

export interface StorageUploader {
  upload(
    objectPath: string,
    body: Buffer,
    contentType: string,
  ): Promise<{ error: { message: string } | null }>;
}

export interface SyncAvatarAssetsOptions {
  manifestPath?: string;
  imagesDir?: string;
  dryRun?: boolean;
  uploader?: StorageUploader;
  log?: (message: string) => void;
}

export interface SyncAvatarAssetSummary {
  key: string;
  sourcePath: string;
  previewPath: string;
  sourceWidth: number;
  sourceHeight: number;
  previewBytes: number;
}

export interface SyncAvatarAssetsResult {
  dryRun: boolean;
  count: number;
  sourceDimensions: { width: number; height: number };
  items: SyncAvatarAssetSummary[];
}

export function getDefaultImagesDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, '../../assets/avatars/images');
}

export async function syncAvatarAssets(
  options: SyncAvatarAssetsOptions = {},
): Promise<SyncAvatarAssetsResult> {
  const manifestPath = options.manifestPath ?? getDefaultManifestPath();
  const imagesDir = options.imagesDir ?? getDefaultImagesDir();
  const dryRun = options.dryRun ?? false;
  const log = options.log ?? ((msg: string) => console.log(msg));

  const manifest = loadAvatarManifest(manifestPath);

  let expectedDimensions: { width: number; height: number } | null = null;
  const prepared: Array<{
    key: string;
    file: string;
    previewPath: string;
    sourceBuffer: Buffer;
    previewBuffer: Buffer;
    width: number;
    height: number;
  }> = [];

  for (const entry of manifest.assets) {
    const filePath = path.join(imagesDir, entry.file);
    let sourceBuffer: Buffer;
    try {
      sourceBuffer = await fs.readFile(filePath);
    } catch {
      throw new Error(`Missing source avatar image for "${entry.key}": ${filePath}`);
    }

    const meta = await sharp(sourceBuffer).metadata();
    if (meta.format !== 'png') {
      throw new Error(
        `Invalid format for "${entry.file}": expected png, got ${meta.format ?? 'unknown'}`,
      );
    }

    const width = meta.width;
    const height = meta.height;
    if (!width || !height) {
      throw new Error(`Could not determine dimensions for "${entry.file}"`);
    }

    const ratio = width / height;
    if (Math.abs(ratio - EXPECTED_ASPECT_RATIO) > ASPECT_RATIO_TOLERANCE) {
      throw new Error(
        `Invalid aspect ratio for "${entry.file}": got ${width}x${height} (${ratio.toFixed(4)}), expected 3:4 (0.7500)`,
      );
    }

    if (!expectedDimensions) {
      expectedDimensions = { width, height };
    } else if (width !== expectedDimensions.width || height !== expectedDimensions.height) {
      throw new Error(
        `Dimension mismatch for "${entry.file}": expected ${expectedDimensions.width}x${expectedDimensions.height} to match other assets, got ${width}x${height}`,
      );
    }

    const previewBuffer = await sharp(sourceBuffer)
      .resize(PREVIEW_WIDTH, PREVIEW_HEIGHT, { fit: 'cover' })
      .webp({ quality: PREVIEW_WEBP_QUALITY })
      .toBuffer();

    prepared.push({
      key: entry.key,
      file: entry.file,
      previewPath: getPreviewPath(entry.key),
      sourceBuffer,
      previewBuffer,
      width,
      height,
    });
  }

  if (!expectedDimensions) {
    throw new Error('Manifest contains no assets to sync');
  }

  if (!dryRun && !options.uploader) {
    throw new Error('Storage uploader is required when dryRun is false');
  }

  const items: SyncAvatarAssetSummary[] = [];

  for (const item of prepared) {
    if (!dryRun && options.uploader) {
      const origRes = await options.uploader.upload(item.file, item.sourceBuffer, 'image/png');
      if (origRes.error) {
        throw new Error(`Failed uploading original "${item.file}": ${origRes.error.message}`);
      }

      const prevRes = await options.uploader.upload(
        item.previewPath,
        item.previewBuffer,
        'image/webp',
      );
      if (prevRes.error) {
        throw new Error(`Failed uploading preview "${item.previewPath}": ${prevRes.error.message}`);
      }
    }

    log(
      `${dryRun ? '[dry-run] ' : ''}Verified ${item.file} (${item.width}x${item.height}) -> ${item.previewPath} (${item.previewBuffer.byteLength} bytes)`,
    );

    items.push({
      key: item.key,
      sourcePath: item.file,
      previewPath: item.previewPath,
      sourceWidth: item.width,
      sourceHeight: item.height,
      previewBytes: item.previewBuffer.byteLength,
    });
  }

  return {
    dryRun,
    count: items.length,
    sourceDimensions: expectedDimensions,
    items,
  };
}

async function runCli(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');

  let uploader: StorageUploader | undefined;
  if (!dryRun) {
    const config = getConfig();
    const supabaseAdmin = createSupabaseAdmin(config.SUPABASE_URL, config.SUPABASE_SECRET_KEY);
    uploader = {
      async upload(objectPath: string, body: Buffer, contentType: string) {
        const { error } = await supabaseAdmin.storage
          .from(AVATARS_BASE_BUCKET)
          .upload(objectPath, body, { contentType, upsert: true });
        return { error: error ? { message: error.message } : null };
      },
    };
  }

  const result = await syncAvatarAssets({ dryRun, uploader });
  console.log(
    `${result.dryRun ? '[dry-run] ' : ''}Completed: ${result.count} assets (${result.sourceDimensions.width}x${result.sourceDimensions.height})`,
  );
}

const isMainModule =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : 'Asset sync failed');
    process.exit(1);
  });
}
