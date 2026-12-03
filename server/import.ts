import { ApiError, cleanPath, excludedPath, classify, MAX_TEXT } from './paths';
import { readArchive, type ImportedFile } from './zip';

export async function readImport(
  filename: string,
  bytes: Buffer,
  preserveRoot = false,
): Promise<{
  files: ImportedFile[];
  replace: boolean;
  name: string;
}> {
  if (/\.zip$/i.test(filename))
    return {
      files: await readArchive(bytes, preserveRoot),
      replace: true,
      name: filename.slice(0, -4),
    };
  if (!/\.(md|mdown|markdown|markdn|txt)$/i.test(filename))
    throw new ApiError(400, '请选择 Markdown、文本或 ZIP 文件');
  const path = cleanPath(filename);
  if (path.includes('/') || excludedPath(path)) throw new ApiError(400, '文件名无效');
  if (bytes.length > MAX_TEXT) throw new ApiError(413, '文本文件不得超过 2 MB');
  if (!classify(path, bytes).isText) throw new ApiError(400, '文件需要 UTF-8 文本编码');
  return {
    files: [{ path, bytes }],
    replace: false,
    name: path.replace(/\.(md|mdown|markdown|markdn|txt)$/i, ''),
  };
}
