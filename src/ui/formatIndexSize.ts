export function formatIndexSize(bytes: number, language: string): string {
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  const [scale, unit] = bytes >= gb ? [gb, 'GB'] : bytes >= mb ? [mb, 'MB'] : [kb, 'KB'];
  const number = new Intl.NumberFormat(language, {
    maximumFractionDigits: bytes < kb ? 3 : 2,
  });
  return `${number.format(bytes / scale)} ${unit}`;
}
