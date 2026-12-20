import { fileType, MAX_FILE_BYTES } from '../../../shared/uploads';

// O envio só começa quando o ficheiro cabe no limite da API. O original no aparelho não muda.
export async function prepareUpload(file: File, allowPdf: boolean, avatar = false): Promise<File> {
  if (!file.size) throw new Error('O ficheiro está vazio. Escolha outro.');
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const type = fileType(head);
  if (type === 'application/pdf') {
    if (!allowPdf) throw new Error('Nesta etapa é necessária uma fotografia.');
    if (file.size > MAX_FILE_BYTES) throw new Error('O PDF tem mais de 4 MB. Escolha uma versão mais pequena.');
    return file.type === type ? file : new File([file], file.name, { type });
  }
  // HEIC/AVIF podem ser convertidos quando o navegador tem um descodificador nativo.
  const modern = String.fromCharCode(...head.slice(4, 8)) === 'ftyp' &&
    /^(heic|heix|hevc|hevx|mif1|msf1|avif|avis)$/.test(String.fromCharCode(...head.slice(8, 12)));
  if (!type && !modern) throw new Error(allowPdf ? 'Escolha uma imagem JPG, PNG, WEBP ou um PDF.' : 'Escolha uma fotografia JPG, PNG ou WEBP.');
  const source = type && type !== file.type ? new File([file], file.name, { type }) : file;
  const url = URL.createObjectURL(source);
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Não foi possível abrir a imagem. Escolha outra ou guarde-a em JPG.'));
      img.src = url;
    });
    if (type && file.size <= MAX_FILE_BYTES && !avatar) return source;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Não foi possível reduzir a imagem neste aparelho. Escolha uma foto até 4 MB.');
    for (const edge of avatar ? [512] : [2560, 1920, 1280]) {
      const scale = Math.min(1, edge / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const jpeg = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.89));
      if (jpeg?.size && jpeg.size <= MAX_FILE_BYTES) {
        canvas.width = canvas.height = 0;
        return new File([jpeg], file.name.replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg' });
      }
    }
    throw new Error('Não foi possível reduzir a imagem. Escolha uma foto até 4 MB.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
