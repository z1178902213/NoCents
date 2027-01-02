const MIB = 1024 * 1024;
const fileLimit = 20 * MIB;
const totalLimit = 80 * MIB;
const passwordMessage = '请输入账单解锁密码';
const valid = /\.(?:xlsx?|csv|tsv|txt|pdf|jpe?g|png|webp|heic|heif|bmp|gif|tiff?)$/i;
const tooLarge = '每个账单最多 20 MB，一次最多 30 个文件、合计 80 MB';

async function openPdf(file: File, password?: string): Promise<File> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { isEncrypted, decryptPDF } = await import('@pdfsmaller/pdf-decrypt');
  if (!(await isEncrypted(bytes)).encrypted) return file;
  if (!password) throw new Error(passwordMessage);
  try {
    const pdf = new Uint8Array(await decryptPDF(bytes, password));
    if ((await isEncrypted(pdf)).encrypted) throw new Error();
    return new File([pdf], file.name, { type: 'application/pdf', lastModified: file.lastModified });
  } catch {
    throw new Error(passwordMessage);
  }
}

// Passwords exist only during this operation. Upload callers receive ordinary files.
export async function unpackStatements(files: File[], password?: string): Promise<File[]> {
  if (files.length > 30 || files.reduce((sum, f) => sum + f.size, 0) > totalLimit) throw new Error(tooLarge);
  const result: File[] = [];
  let total = 0;
  function check(size: number) {
    if (result.length >= 30 || size > fileLimit || size + total > totalLimit) throw new Error(tooLarge);
  }
  async function add(file: File) {
    check(file.size);
    if (!file.size) throw new Error('账单文件为空，请重新导出');
    if (!valid.test(file.name) && !file.type.startsWith('image/')) throw new Error('请选择表格、PDF、截图或账单 ZIP');
    const opened = /\.pdf$/i.test(file.name) || file.type === 'application/pdf' ? await openPdf(file, password) : file;
    check(opened.size);
    result.push(opened);
    total += opened.size;
  }
  for (const file of files) {
    // XLSX is also a ZIP container. Its contents belong to the spreadsheet parser.
    if (!/\.zip$/i.test(file.name)) {
      await add(file);
      continue;
    }
    const { ZipReader, BlobReader } = await import('@zip.js/zip.js');
    const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false });
    const count = result.length;
    try {
      let entries = 0;
      for await (const entry of reader.getEntriesGenerator()) {
        if (++entries > 200) throw new Error(tooLarge);
        const path = entry.filename.replace(/\\/g, '/');
        if (/^\/|^[a-z]:|[\x00-\x1f]/i.test(path) || path.split('/').includes('..')) throw new Error('压缩包内文件路径不安全');
        const name = path.split('/').pop();
        if (entry.directory || !name || name.startsWith('.') || path.startsWith('__MACOSX/')) continue;
        if (/\.zip$/i.test(name)) throw new Error('请先解开多层压缩包');
        if (!valid.test(name)) continue;
        check(entry.uncompressedSize);
        if (entry.encrypted && !password) throw new Error(passwordMessage);
        let size = 0;
        const chunks: BlobPart[] = [];
        const stream = new WritableStream<Uint8Array>({ write(data) {
          size += data.length;
          check(size);
          chunks.push(new Uint8Array(data));
        } });
        try {
          await entry.getData(stream, { password: entry.encrypted ? password : undefined, checkSignature: true });
        } catch (error) {
          if (error instanceof Error && error.message === tooLarge) throw error;
          throw new Error(entry.encrypted ? passwordMessage : '无法读取 ZIP 中的账单，请重新导出');
        }
        await add(new File(chunks, name, { lastModified: entry.lastModDate?.getTime() || file.lastModified }));
      }
    } catch (error) {
      if (error instanceof Error && /[\u4e00-\u9fa5]/.test(error.message)) throw error;
      throw new Error('无法读取 ZIP，请检查文件是否完整');
    } finally {
      await reader.close();
    }
    if (result.length === count) throw new Error('压缩包里没有可读取的账单');
  }
  return result;
}
